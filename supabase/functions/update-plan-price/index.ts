/**
 * Update Plan Price
 * POST /functions/v1/update-plan-price
 * 
 * Creates a new price for an existing plan (Stripe doesn't allow updating prices)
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
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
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

    const { plan_id, new_amount_cents, currency } = await req.json()

    if (!plan_id || !new_amount_cents) {
      return new Response(
        JSON.stringify({ error: 'Missing plan_id or new_amount_cents' }),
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
        JSON.stringify({ error: 'Plan not synced with Stripe. Sync it first.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Deactivate old price if exists
    if (plan.stripe_price_id) {
      try {
        await stripe.prices.update(plan.stripe_price_id, { active: false })
      } catch (err: any) {
        console.error('Error deactivating old price:', err)
      }
    }

    // Create new price in Stripe
    const priceParams: any = {
      product: plan.stripe_product_id,
      unit_amount: new_amount_cents,
      currency: currency || plan.currency || 'usd',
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

    const newPrice = await stripe.prices.create(priceParams)

    // Update plan with new price
    await supabaseClient
      .from('plans')
      .update({
        amount_cents: new_amount_cents,
        stripe_price_id: newPrice.id,
        currency: currency || plan.currency || 'usd'
      })
      .eq('id', plan_id)

    // Also update plan_prices table if it exists
    const { data: existingPrice } = await supabaseClient
      .from('plan_prices')
      .select('id')
      .eq('plan_id', plan_id)
      .eq('stripe_price_id', plan.stripe_price_id)
      .single()

    if (existingPrice) {
      await supabaseClient
        .from('plan_prices')
        .update({ active: false })
        .eq('id', existingPrice.id)
    }

    // Add new price to plan_prices
    await supabaseClient
      .from('plan_prices')
      .insert({
        plan_id: plan_id,
        stripe_price_id: newPrice.id,
        amount_cents: new_amount_cents,
        currency: currency || plan.currency || 'usd',
        interval: plan.interval,
        active: true
      })

    return new Response(
      JSON.stringify({ 
        success: true,
        message: 'Price updated successfully. New price created in Stripe.',
        new_price_id: newPrice.id,
        old_price_id: plan.stripe_price_id
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (error: any) {
    console.error('Update plan price error:', error)
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
