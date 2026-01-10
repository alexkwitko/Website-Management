/**
 * Cancel Subscription
 * POST /functions/v1/cancel-subscription
 * 
 * Cancels a Stripe subscription and notifies admins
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
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNxcmt0eXl6ZnN6aWJveW5uaHl0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njc5NzUxMzksImV4cCI6MjA4MzU1MTEzOX0.5XR8npeagxrMEfCYxJ-uw3mjoFTspCAE1V3JCuQUHl4'
    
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

    // Check if user is super admin or tenant member
    const { data: platformUser } = await supabaseClient
      .from('platform_users')
      .select('role')
      .eq('user_id', user.id)
      .single()

    const isSuperAdmin = platformUser?.role === 'super_admin'

    // If not super admin, verify user belongs to tenant
    if (!isSuperAdmin) {
      const { data: tenantUser } = await supabaseClient
        .from('tenant_users')
        .select('tenant_id, role')
        .eq('user_id', user.id)
        .single()

      if (!tenantUser) {
        return new Response(
          JSON.stringify({ error: 'User does not belong to a tenant' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
    }

    const { tenant_id, subscription_id } = await req.json()

    if (!tenant_id || !subscription_id) {
      return new Response(
        JSON.stringify({ error: 'Missing tenant_id or subscription_id' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // If not super admin, verify tenant matches user's tenant
    if (!isSuperAdmin) {
      const { data: tenantUser } = await supabaseClient
        .from('tenant_users')
        .select('tenant_id')
        .eq('user_id', user.id)
        .single()

      if (tenantUser?.tenant_id !== tenant_id) {
        return new Response(
          JSON.stringify({ error: 'Tenant mismatch' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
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

    // Cancel subscription at period end
    const subscription = await stripe.subscriptions.update(subscription_id, {
      cancel_at_period_end: true,
    })

    // Update billing status
    await supabaseClient
      .from('tenant_billing')
      .update({
        cancel_at_period_end: true,
        status: subscription.status === 'active' ? 'active' : subscription.status
      })
      .eq('tenant_id', tenant_id)

    // Notify all super admins
    const { data: superAdmins } = await supabaseClient
      .from('platform_users')
      .select('user_id')
      .eq('role', 'super_admin')

    if (superAdmins && superAdmins.length > 0) {
      const notifications = superAdmins.map(admin => ({
        to: admin.user_id,
        type: 'subscription_canceled',
        title: 'Subscription Canceled',
        message: `Tenant "${tenant.name}" has canceled their subscription. Access will end on ${new Date(subscription.current_period_end * 1000).toLocaleDateString()}.`,
        metadata: {
          tenant_id: tenant_id,
          tenant_name: tenant.name,
          subscription_id: subscription_id,
          cancel_at: new Date(subscription.current_period_end * 1000).toISOString(),
        },
        read: false,
      }))

      await supabaseClient
        .from('notifications')
        .insert(notifications)
    }

    // Log billing event
    await supabaseClient
      .from('billing_events')
      .insert({
        tenant_id: tenant_id,
        type: 'subscription.canceled',
        payload: subscription
      })

    return new Response(
      JSON.stringify({
        success: true,
        message: 'Subscription will be canceled at the end of the billing period',
        cancel_at: new Date(subscription.current_period_end * 1000).toISOString()
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (error) {
    console.error('Cancel subscription error:', error)
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
