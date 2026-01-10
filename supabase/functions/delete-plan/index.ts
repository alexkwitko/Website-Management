/**
 * Delete/Archive Plan
 * POST /functions/v1/delete-plan
 * 
 * Archives or deletes a plan, but prevents deletion if:
 * - Plan is synced with Stripe AND has active tenant subscriptions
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

    const { plan_id, action } = await req.json() // action: 'archive', 'delete', or 'unarchive'

    if (!plan_id) {
      return new Response(
        JSON.stringify({ error: 'Missing plan_id' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    if (action && !['archive', 'delete', 'unarchive'].includes(action)) {
      return new Response(
        JSON.stringify({ error: 'Invalid action. Use "archive", "unarchive", or "delete"' }),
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

    // Check if plan has active subscriptions
    const { data: activeBilling, error: billingError } = await supabaseClient
      .from('tenant_billing')
      .select('tenant_id, status, stripe_subscription_id')
      .eq('plan_id', plan_id)
      .in('status', ['active', 'trialing', 'past_due'])

    const hasActiveSubscriptions = activeBilling && activeBilling.length > 0
    const isSynced = !!(plan.stripe_product_id || plan.stripe_price_id)

    // Prevent deletion if synced and has active subscriptions
    if (action === 'delete' && isSynced && hasActiveSubscriptions) {
      return new Response(
        JSON.stringify({ 
          error: 'Cannot delete plan',
          details: `This plan is synced with Stripe and has ${activeBilling.length} active subscription(s). Archive it instead.`,
          active_subscriptions: activeBilling.length
        }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    if (action === 'archive') {
      // Archive: set active=false, archive in Stripe if synced
      if (plan.stripe_product_id) {
        try {
          await stripe.products.update(plan.stripe_product_id, { active: false })
        } catch (err: any) {
          console.error('Error archiving Stripe product:', err)
        }
      }

      if (plan.stripe_price_id) {
        try {
          await stripe.prices.update(plan.stripe_price_id, { active: false })
        } catch (err: any) {
          console.error('Error archiving Stripe price:', err)
        }
      }

      await supabaseClient
        .from('plans')
        .update({ active: false })
        .eq('id', plan_id)

      return new Response(
        JSON.stringify({ 
          success: true,
          message: 'Plan archived successfully'
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    } else if (action === 'unarchive') {
      // Unarchive: set active=true, reactivate in Stripe if synced
      if (plan.stripe_product_id) {
        try {
          await stripe.products.update(plan.stripe_product_id, { active: true })
        } catch (err: any) {
          console.error('Error unarchiving Stripe product:', err)
          // Continue anyway - might fail if product was deleted in Stripe
        }
      }

      // Reactivate the latest active price or the main price
      if (plan.stripe_price_id) {
        try {
          await stripe.prices.update(plan.stripe_price_id, { active: true })
        } catch (err: any) {
          console.error('Error reactivating Stripe price:', err)
          // Price might have been deleted, that's okay
        }
      } else {
        // If no main price_id, check plan_prices table for active prices
        const { data: planPrices } = await supabaseClient
          .from('plan_prices')
          .select('stripe_price_id')
          .eq('plan_id', plan_id)
          .eq('active', true)
          .order('created_at', { ascending: false })
          .limit(1)

        if (planPrices && planPrices.length > 0 && planPrices[0].stripe_price_id) {
          try {
            await stripe.prices.update(planPrices[0].stripe_price_id, { active: true })
          } catch (err: any) {
            console.error('Error reactivating Stripe price from plan_prices:', err)
          }
        }
      }

      await supabaseClient
        .from('plans')
        .update({ active: true })
        .eq('id', plan_id)

      return new Response(
        JSON.stringify({ 
          success: true,
          message: 'Plan unarchived successfully'
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    } else if (action === 'delete') {
      // Delete: only if not synced or no active subscriptions
      if (isSynced) {
        // Archive in Stripe first
        if (plan.stripe_product_id) {
          try {
            await stripe.products.update(plan.stripe_product_id, { active: false })
          } catch (err: any) {
            console.error('Error archiving Stripe product:', err)
          }
        }
      }

      // Delete from database
      await supabaseClient
        .from('plans')
        .delete()
        .eq('id', plan_id)

      return new Response(
        JSON.stringify({ 
          success: true,
          message: 'Plan deleted successfully'
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    } else {
      return new Response(
        JSON.stringify({ error: 'Invalid action. Use "archive", "unarchive", or "delete"' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }
  } catch (error: any) {
    console.error('Delete plan error:', error)
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
