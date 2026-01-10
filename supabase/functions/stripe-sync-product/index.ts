// @deno-types="https://deno.land/x/types/index.d.ts"
/**
 * Sync Product with Stripe
 * POST /functions/v1/stripe-sync-product
 * 
 * Creates or updates a product/price in Stripe and syncs with database
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import Stripe from 'https://esm.sh/stripe@14.21.0?target=deno'

const stripeSecretKey = Deno.env.get('STRIPE_SECRET_KEY')
if (!stripeSecretKey) {
  console.error('STRIPE_SECRET_KEY environment variable is not set')
}

const stripe = new Stripe(stripeSecretKey || '', {
  apiVersion: '2023-10-16',
  httpClient: Stripe.createFetchHttpClient()
})

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    // Get authenticated user first with anon key (can verify JWTs)
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'Missing authorization header' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const token = authHeader.replace('Bearer ', '')
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    
    const anonClient = createClient(supabaseUrl, anonKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false
      }
    })
    
    const { data: { user }, error: authError } = await anonClient.auth.getUser(token)

    if (authError || !user) {
      console.error('Auth error:', authError)
      return new Response(
        JSON.stringify({ error: 'Invalid authentication', details: authError?.message }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Now use service role for database operations
    const supabaseClient = createClient(
      supabaseUrl,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false
        }
      }
    )

    // Verify super admin
    const { data: platformUser } = await supabaseClient
      .from('platform_users')
      .select('role')
      .eq('user_id', user.id)
      .single()

    if (!platformUser || platformUser.role !== 'super_admin') {
      return new Response(
        JSON.stringify({ error: 'Insufficient permissions' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Parse request body
    const { plan_id, action } = await req.json()

    if (!plan_id) {
      return new Response(
        JSON.stringify({ error: 'Missing plan_id' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Get plan from database
    const { data: plan, error: planError } = await supabaseClient
      .from('plans')
      .select('*')
      .eq('id', plan_id)
      .single()

    if (planError || !plan) {
      return new Response(
        JSON.stringify({ error: 'Plan not found' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    let productId = plan.stripe_product_id
    let priceId = plan.stripe_price_id

    // Check if Stripe key is configured
    if (!stripeSecretKey) {
      return new Response(
        JSON.stringify({ 
          error: 'Stripe secret key not configured',
          details: 'Please set STRIPE_SECRET_KEY environment variable in Supabase Dashboard → Edge Functions → Settings → Secrets'
        }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Create or update product in Stripe
    if (!productId) {
      // Create new product
      const product = await stripe.products.create({
        name: plan.name,
        description: `Subscription plan: ${plan.name}`,
        metadata: {
          plan_id: plan.id,
          source: 'lux-hub'
        }
      })
      productId = product.id
    } else {
      // Update existing product
      try {
        await stripe.products.update(productId, {
          name: plan.name,
          description: `Subscription plan: ${plan.name}`,
          metadata: {
            plan_id: plan.id,
            source: 'lux-hub'
          }
        })
      } catch (err: any) {
        // Product might not exist, create new one
        if (err.code === 'resource_missing') {
          const product = await stripe.products.create({
            name: plan.name,
            description: `Subscription plan: ${plan.name}`,
            metadata: {
              plan_id: plan.id,
              source: 'lux-hub'
            }
          })
          productId = product.id
        } else {
          throw err
        }
      }
    }

    // Handle price
    if (action === 'archive') {
      // Archive price (set active=false)
      if (priceId) {
        try {
          await stripe.prices.update(priceId, { active: false })
        } catch (err: any) {
          console.log('Price not found for archiving:', err.message)
        }
      }
      
      // Update database
      await supabaseClient
        .from('plans')
        .update({
          stripe_product_id: productId,
          stripe_price_id: null,
          active: false
        })
        .eq('id', plan_id)

      return new Response(
        JSON.stringify({ 
          success: true,
          message: 'Plan archived',
          product_id: productId
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Create or update price
    const needsNewPrice = !priceId || action === 'update_price'

    if (needsNewPrice) {
      // Deactivate old price if exists
      if (priceId && action === 'update_price') {
        try {
          await stripe.prices.update(priceId, { active: false })
        } catch (err: any) {
          console.log('Could not deactivate old price:', err.message)
        }
      }

      // Create new price
      const priceParams: any = {
        product: productId,
        unit_amount: plan.amount_cents,
        currency: plan.currency || 'usd',
        metadata: {
          plan_id: plan.id,
          source: 'lux-hub'
        }
      }

      if (plan.billing_type === 'subscription' && plan.interval) {
        priceParams.recurring = {
          interval: plan.interval
        }
      }

      const price = await stripe.prices.create(priceParams)
      priceId = price.id
    } else {
      // Verify existing price is still valid
      try {
        const existingPrice = await stripe.prices.retrieve(priceId)
        if (!existingPrice.active) {
          // Price was deactivated, create new one
          const priceParams: any = {
            product: productId,
            unit_amount: plan.amount_cents,
            currency: plan.currency || 'usd',
            metadata: {
              plan_id: plan.id,
              source: 'lux-hub'
            }
          }

          if (plan.billing_type === 'subscription' && plan.interval) {
            priceParams.recurring = {
              interval: plan.interval
            }
          }

          const price = await stripe.prices.create(priceParams)
          priceId = price.id
        }
      } catch (err: any) {
        // Price doesn't exist, create new one
        if (err.code === 'resource_missing') {
          const priceParams: any = {
            product: productId,
            unit_amount: plan.amount_cents,
            currency: plan.currency || 'usd',
            metadata: {
              plan_id: plan.id,
              source: 'lux-hub'
            }
          }

          if (plan.billing_type === 'subscription' && plan.interval) {
            priceParams.recurring = {
              interval: plan.interval
            }
          }

          const price = await stripe.prices.create(priceParams)
          priceId = price.id
        } else {
          throw err
        }
      }
    }

    // Update database with Stripe IDs
    await supabaseClient
      .from('plans')
      .update({
        stripe_product_id: productId,
        stripe_price_id: priceId
      })
      .eq('id', plan_id)

    return new Response(
      JSON.stringify({ 
        success: true,
        message: action === 'update_price' ? 'Price updated (new price created)' : 'Product synced',
        product_id: productId,
        price_id: priceId
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (error: any) {
    console.error('Stripe sync error:', error)
    return new Response(
      JSON.stringify({ 
        error: error.message || 'Unknown error occurred'
      }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
