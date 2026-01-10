/**
 * Create Additional Price for Existing Product
 * POST /functions/v1/stripe-create-price
 * 
 * Creates a new price for an existing Stripe product
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import Stripe from 'https://esm.sh/stripe@14.21.0?target=deno'

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY') || '', {
  apiVersion: '2023-10-16',
  httpClient: Stripe.createFetchHttpClient()
})

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    // Initialize Supabase client with service role (like billing-checkout-session)
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false
        }
      }
    )

    // Get authenticated user
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'Missing authorization header' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const token = authHeader.replace('Bearer ', '')
    const { data: { user }, error: authError } = await supabaseClient.auth.getUser(token)

    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: 'Invalid authentication' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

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

    const { plan_id, amount_cents, currency, interval, is_default } = await req.json()

    if (!plan_id || !amount_cents) {
      return new Response(
        JSON.stringify({ error: 'Missing plan_id or amount_cents' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Get plan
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

    if (!plan.stripe_product_id) {
      return new Response(
        JSON.stringify({ error: 'Plan must be synced with Stripe product first' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Create price in Stripe
    const priceParams: any = {
      product: plan.stripe_product_id,
      unit_amount: amount_cents,
      currency: currency || plan.currency || 'usd',
      metadata: {
        plan_id: plan.id,
        source: 'lux-hub'
      }
    }

    if (plan.billing_type === 'subscription' && interval) {
      priceParams.recurring = {
        interval: interval
      }
    }

    const price = await stripe.prices.create(priceParams)

    // If this is default, unset other defaults
    if (is_default) {
      await supabaseClient
        .from('plan_prices')
        .update({ is_default: false })
        .eq('plan_id', plan_id)
    }

    // Save to plan_prices table
    const { data: planPrice, error: saveError } = await supabaseClient
      .from('plan_prices')
      .insert({
        plan_id: plan.id,
        stripe_price_id: price.id,
        amount_cents: amount_cents,
        currency: currency || plan.currency || 'usd',
        interval: interval || null,
        is_default: is_default || false,
        active: true
      })
      .select()
      .single()

    if (saveError) {
      // If save fails, delete the Stripe price
      await stripe.prices.update(price.id, { active: false })
      throw saveError
    }

    return new Response(
      JSON.stringify({ 
        success: true,
        message: 'Price created successfully',
        price_id: price.id,
        plan_price_id: planPrice.id
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (error) {
    console.error('Create price error:', error)
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
