/**
 * Amend Subscription
 * POST /functions/v1/amend-subscription
 * 
 * Allows super admin to modify subscriptions:
 * - Add/remove items
 * - Change prices (increase or decrease)
 * - Schedule changes for specific date (immediate or future)
 * - Control proration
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
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    
    const anonClient = createClient(supabaseUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    })
    
    const { data: { user }, error: authError } = await anonClient.auth.getUser(token)

    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: 'Invalid authentication' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Verify super admin only
    const { data: platformUser } = await supabaseClient
      .from('platform_users')
      .select('role')
      .eq('user_id', user.id)
      .single()

    if (!platformUser || platformUser.role !== 'super_admin') {
      return new Response(
        JSON.stringify({ error: 'Super admin access required' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const { 
      tenant_id, 
      subscription_id, 
      new_price_id, 
      effective_date, // ISO date string, null for immediate
      proration_behavior, // 'always_invoice', 'create_prorations', 'none'
      items_to_add, // Array of { price_id, quantity }
      items_to_remove, // Array of subscription_item_ids
      metadata,
      reason
    } = await req.json()

    if (!tenant_id || !subscription_id) {
      return new Response(
        JSON.stringify({ error: 'Missing tenant_id or subscription_id' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Get tenant info
    const { data: tenant } = await supabaseClient
      .from('tenants')
      .select('id, name')
      .eq('id', tenant_id)
      .single()

    if (!tenant) {
      return new Response(
        JSON.stringify({ error: 'Tenant not found' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Get current subscription
    const currentSubscription = await stripe.subscriptions.retrieve(subscription_id)

    // Prepare update params
    const updateParams: Stripe.SubscriptionUpdateParams = {
      metadata: {
        ...currentSubscription.metadata,
        ...(metadata || {}),
        last_amended_by: user.id,
        last_amended_at: new Date().toISOString(),
        ...(reason ? { amendment_reason: reason } : {})
      }
    }

    // Handle price change
    if (new_price_id) {
      // Get subscription items
      const subscriptionItems = await stripe.subscriptionItems.list({
        subscription: subscription_id,
      })

      if (subscriptionItems.data.length > 0) {
        // Update existing subscription item
        const existingItem = subscriptionItems.data[0]
        
        if (effective_date) {
          // Schedule for future - use subscription schedule
          const scheduleDate = Math.floor(new Date(effective_date).getTime() / 1000)
          
          // Create or update subscription schedule
          const schedules = await stripe.subscriptionSchedules.list({
            subscription: subscription_id,
            limit: 1
          })

          if (schedules.data.length > 0) {
            // Update existing schedule
            const schedule = schedules.data[0]
            await stripe.subscriptionSchedules.update(schedule.id, {
              phases: [
                {
                  items: [{ price: existingItem.price.id, quantity: existingItem.quantity }],
                  start_date: schedule.current_phase.start_date,
                  end_date: scheduleDate,
                },
                {
                  items: [{ price: new_price_id, quantity: existingItem.quantity }],
                  start_date: scheduleDate,
                }
              ],
              metadata: {
                ...schedule.metadata,
                amendment_scheduled: 'true',
                amendment_price_id: new_price_id,
                amendment_effective_date: effective_date
              }
            })
          } else {
            // Create new schedule
            await stripe.subscriptionSchedules.create({
              from_subscription: subscription_id,
              phases: [
                {
                  items: [{ price: existingItem.price.id, quantity: existingItem.quantity }],
                  end_date: scheduleDate,
                },
                {
                  items: [{ price: new_price_id, quantity: existingItem.quantity }],
                  start_date: scheduleDate,
                }
              ],
              metadata: {
                amendment_scheduled: 'true',
                amendment_price_id: new_price_id,
                amendment_effective_date: effective_date
              }
            })
          }
        } else {
          // Immediate change
          await stripe.subscriptionItems.update(existingItem.id, {
            price: new_price_id,
            proration_behavior: proration_behavior || 'create_prorations',
          })
        }
      }
    }

    // Handle items to add
    if (items_to_add && items_to_add.length > 0) {
      for (const item of items_to_add) {
        await stripe.subscriptionItems.create({
          subscription: subscription_id,
          price: item.price_id,
          quantity: item.quantity || 1,
          proration_behavior: proration_behavior || 'create_prorations',
        })
      }
    }

    // Handle items to remove
    if (items_to_remove && items_to_remove.length > 0) {
      for (const itemId of items_to_remove) {
        await stripe.subscriptionItems.del(itemId, {
          proration_behavior: proration_behavior || 'create_prorations',
        })
      }
    }

    // Refresh subscription to get updated info
    const updatedSubscription = await stripe.subscriptions.retrieve(subscription_id)

    // Update database
    await supabaseClient
      .from('tenant_billing')
      .update({
        status: updatedSubscription.status,
        current_period_end: new Date(updatedSubscription.current_period_end * 1000).toISOString(),
        cancel_at_period_end: updatedSubscription.cancel_at_period_end
      })
      .eq('tenant_id', tenant_id)

    // Log billing event
    await supabaseClient
      .from('billing_events')
      .insert({
        tenant_id: tenant_id,
        type: 'subscription.amended',
        payload: {
          subscription_id,
          new_price_id,
          effective_date,
          proration_behavior,
          items_added: items_to_add?.length || 0,
          items_removed: items_to_remove?.length || 0,
          reason,
          amended_by: user.id,
          amended_at: new Date().toISOString()
        }
      })

    return new Response(
      JSON.stringify({
        success: true,
        message: effective_date 
          ? `Subscription amendment scheduled for ${new Date(effective_date).toLocaleDateString()}`
          : 'Subscription amended successfully',
        subscription: {
          id: updatedSubscription.id,
          status: updatedSubscription.status,
          current_period_end: new Date(updatedSubscription.current_period_end * 1000).toISOString(),
        },
        effective_date: effective_date || new Date().toISOString()
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (error) {
    console.error('Amend subscription error:', error)
    return new Response(
      JSON.stringify({ error: error.message || 'Failed to amend subscription' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
