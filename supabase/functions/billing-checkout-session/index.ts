/**
 * Create Stripe Checkout Session
 * POST /functions/v1/billing-checkout-session
 * 
 * Requires: Authenticated user with owner/admin role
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
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    // Initialize Supabase client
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

    // Parse request body
    const { tenant_id, plan_id, success_url, cancel_url } = await req.json()

    if (!tenant_id || !plan_id) {
      return new Response(
        JSON.stringify({ error: 'Missing tenant_id or plan_id' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Verify user is owner/admin of tenant
    const { data: tenantUser, error: tenantError } = await supabaseClient
      .from('tenant_users')
      .select('role')
      .eq('tenant_id', tenant_id)
      .eq('user_id', user.id)
      .single()

    if (tenantError || !tenantUser || !['owner', 'admin'].includes(tenantUser.role)) {
      return new Response(
        JSON.stringify({ error: 'Insufficient permissions' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Get plan details
    const { data: plan, error: planError } = await supabaseClient
      .from('plans')
      .select('*')
      .eq('id', plan_id)
      .single()

    if (planError || !plan || !plan.active) {
      return new Response(
        JSON.stringify({ error: 'Plan not found or inactive' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    if (!plan.stripe_price_id) {
      return new Response(
        JSON.stringify({ error: 'Plan not configured with Stripe price' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Get or create Stripe customer
    const { data: billing } = await supabaseClient
      .from('tenant_billing')
      .select('stripe_customer_id')
      .eq('tenant_id', tenant_id)
      .single()

    let customerId = billing?.stripe_customer_id

    if (!customerId) {
      // Get tenant info for customer creation
      const { data: tenant } = await supabaseClient
        .from('tenants')
        .select('name')
        .eq('id', tenant_id)
        .single()

      // Get user email
      const { data: { user: userData } } = await supabaseClient.auth.admin.getUserById(user.id)

      // Create Stripe customer
      const customer = await stripe.customers.create({
        email: userData?.email,
        name: tenant?.name,
        metadata: {
          tenant_id: tenant_id
        }
      })

      customerId = customer.id

      // Update tenant_billing with customer ID
      await supabaseClient
        .from('tenant_billing')
        .upsert({
          tenant_id,
          stripe_customer_id: customerId
        })
    }

    // Create Checkout session
    const appUrl = Deno.env.get('NEXT_PUBLIC_APP_URL') || 'http://localhost:3000'
    const defaultSuccessUrl = `${appUrl}/billing?success=true`
    const defaultCancelUrl = `${appUrl}/billing?canceled=true`

    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: plan.billing_type === 'subscription' ? 'subscription' : 'payment',
      line_items: [
        {
          price: plan.stripe_price_id,
          quantity: 1,
        },
      ],
      success_url: success_url || defaultSuccessUrl,
      cancel_url: cancel_url || defaultCancelUrl,
      metadata: {
        tenant_id: tenant_id,
        plan_id: plan_id
      },
      // Enable automatic email receipts for successful payments
      automatic_tax: {
        enabled: false, // Set to true if you want Stripe Tax
      },
      // For subscriptions: Stripe automatically sends invoice emails
      // For one-time payments: Stripe automatically sends receipt emails
      // Both are enabled by default in Stripe Dashboard settings
    })

    return new Response(
      JSON.stringify({ url: session.url }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
