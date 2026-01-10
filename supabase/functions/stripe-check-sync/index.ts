/**
 * Check Sync Status with Stripe
 * POST /functions/v1/stripe-check-sync
 * 
 * Verifies if products/prices exist in Stripe and are active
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
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    // Get authenticated user - use anon key to verify JWT
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'Missing authorization header' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const token = authHeader.replace('Bearer ', '')
    
    // Create client with anon key to verify JWT
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNxcmt0eXl6ZnN6aWJveW5uaHl0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njc5NzUxMzksImV4cCI6MjA4MzU1MTEzOX0.5XR8npeagxrMEfCYxJ-uw3mjoFTspCAE1V3JCuQUHl4'
    
    const anonClient = createClient(supabaseUrl, anonKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false
      }
    })
    
    // Verify user token
    const { data: { user }, error: authError } = await anonClient.auth.getUser(token)

    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: 'Invalid or expired token. Please log in again.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Now use service role for database operations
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

    const { plan_id } = await req.json()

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

    const syncStatus = {
      plan_id: plan.id,
      plan_name: plan.name,
      synced: false,
      product_synced: false,
      price_synced: false,
      product_active: false,
      price_active: false,
      product_id: plan.stripe_product_id,
      price_id: plan.stripe_price_id,
      errors: [] as string[]
    }

    // Check product
    if (plan.stripe_product_id) {
      try {
        const product = await stripe.products.retrieve(plan.stripe_product_id)
        syncStatus.product_synced = true
        syncStatus.product_active = product.active
      } catch (err: any) {
        syncStatus.errors.push(`Product not found in Stripe: ${err.message}`)
      }
    } else {
      syncStatus.errors.push('No Stripe product ID in database')
    }

    // Check price
    if (plan.stripe_price_id) {
      try {
        const price = await stripe.prices.retrieve(plan.stripe_price_id)
        syncStatus.price_synced = true
        syncStatus.price_active = price.active
        
        // Verify price matches product
        if (price.product !== plan.stripe_product_id) {
          syncStatus.errors.push('Price is not associated with the product')
        }
      } catch (err: any) {
        syncStatus.errors.push(`Price not found in Stripe: ${err.message}`)
      }
    } else {
      syncStatus.errors.push('No Stripe price ID in database')
    }

    // Overall sync status
    syncStatus.synced = syncStatus.product_synced && 
                       syncStatus.price_synced && 
                       syncStatus.product_active && 
                       syncStatus.price_active &&
                       syncStatus.errors.length === 0

    return new Response(
      JSON.stringify(syncStatus),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
