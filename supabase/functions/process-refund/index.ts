/**
 * Process Refund
 * POST /functions/v1/process-refund
 * 
 * Allows super admin to process refunds:
 * - Full or partial refunds for one-time payments
 * - Refund subscription payments
 * - Only super admin can process refunds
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
        JSON.stringify({ error: 'Super admin access required for refunds' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const { 
      tenant_id,
      payment_id, // ID from payments table
      invoice_id, // Stripe invoice ID (for subscription payments)
      payment_intent_id, // Stripe payment intent ID (for one-time payments)
      amount_cents, // Optional: partial refund amount, null for full refund
      reason, // Refund reason
      refund_type // 'payment' or 'subscription'
    } = await req.json()

    if (!tenant_id) {
      return new Response(
        JSON.stringify({ error: 'Missing tenant_id' }),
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

    let refund: Stripe.Refund | Stripe.Invoice | null = null
    let refundAmount = 0
    let paymentMethod = ''

    if (refund_type === 'subscription' && invoice_id) {
      // Refund subscription payment (via invoice)
      const invoice = await stripe.invoices.retrieve(invoice_id)
      
      if (invoice.payment_intent && typeof invoice.payment_intent === 'string') {
        const paymentIntent = await stripe.paymentIntents.retrieve(invoice.payment_intent)
        
        if (!paymentIntent.charges || paymentIntent.charges.data.length === 0) {
          throw new Error('No charge found for this payment')
        }

        const chargeId = paymentIntent.charges.data[0].id
        refundAmount = amount_cents || invoice.amount_paid
        
        refund = await stripe.refunds.create({
          charge: chargeId,
          amount: refundAmount,
          reason: reason || 'requested_by_customer',
          metadata: {
            tenant_id,
            refunded_by: user.id,
            refund_reason: reason || '',
            invoice_id
          }
        })
        
        paymentMethod = 'subscription'
      } else {
        throw new Error('Invoice does not have a payment intent')
      }
    } else if (payment_intent_id) {
      // Refund one-time payment
      const paymentIntent = await stripe.paymentIntents.retrieve(payment_intent_id)
      
      if (!paymentIntent.charges || paymentIntent.charges.data.length === 0) {
        throw new Error('No charge found for this payment intent')
      }

      const chargeId = paymentIntent.charges.data[0].id
      
      // Get original payment amount from database if available
      if (payment_id) {
        const { data: payment } = await supabaseClient
          .from('payments')
          .select('amount_cents')
          .eq('id', payment_id)
          .single()
        
        refundAmount = amount_cents || payment?.amount_cents || paymentIntent.amount
      } else {
        refundAmount = amount_cents || paymentIntent.amount
      }
      
      refund = await stripe.refunds.create({
        charge: chargeId,
        amount: refundAmount,
        reason: reason || 'requested_by_customer',
        metadata: {
          tenant_id,
          refunded_by: user.id,
          refund_reason: reason || '',
          payment_intent_id
        }
      })
      
      paymentMethod = 'one_time'
    } else if (payment_id) {
      // Get payment from database to find Stripe payment intent
      const { data: payment } = await supabaseClient
        .from('payments')
        .select('stripe_payment_intent_id, amount_cents')
        .eq('id', payment_id)
        .single()

      if (!payment || !payment.stripe_payment_intent_id) {
        throw new Error('Payment not found or missing Stripe payment intent ID')
      }

      const paymentIntent = await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id)
      
      if (!paymentIntent.charges || paymentIntent.charges.data.length === 0) {
        throw new Error('No charge found for this payment')
      }

      const chargeId = paymentIntent.charges.data[0].id
      refundAmount = amount_cents || payment.amount_cents
      
      refund = await stripe.refunds.create({
        charge: chargeId,
        amount: refundAmount,
        reason: reason || 'requested_by_customer',
        metadata: {
          tenant_id,
          payment_id,
          refunded_by: user.id,
          refund_reason: reason || ''
        }
      })
      
      paymentMethod = 'one_time'
    } else {
      throw new Error('Must provide payment_id, invoice_id, or payment_intent_id')
    }

    if (!refund) {
      throw new Error('Failed to create refund')
    }

    // Update payment status in database
    if (payment_id) {
      await supabaseClient
        .from('payments')
        .update({
          status: 'refunded',
          refunded_at: new Date().toISOString(),
          refund_amount_cents: refundAmount,
          stripe_refund_id: (refund as Stripe.Refund).id
        })
        .eq('id', payment_id)
    }

    // Update invoice status if applicable
    if (invoice_id) {
      // Update invoice in invoices table if it exists
      const { data: invoice } = await supabaseClient
        .from('invoices')
        .select('id, total_cents')
        .eq('stripe_invoice_id', invoice_id)
        .single()

      if (invoice) {
        await supabaseClient
          .from('invoices')
          .update({
            status: 'refunded',
            refunded_at: new Date().toISOString(),
            refund_amount_cents: refundAmount || invoice.total_cents
          })
          .eq('id', invoice.id)
      }
    }

    // Create refund record in payments table
    await supabaseClient
      .from('payments')
      .insert({
        tenant_id,
        stripe_payment_intent_id: 'refund_' + (refund as Stripe.Refund).id,
        amount_cents: -refundAmount, // Negative for refunds
        currency: 'usd',
        status: 'refunded',
        paid_at: new Date().toISOString(),
        metadata: {
          refund_id: (refund as Stripe.Refund).id,
          original_payment_id: payment_id,
          refund_type: paymentMethod,
          refunded_by: user.id,
          reason: reason || ''
        }
      })

    // Log billing event
    await supabaseClient
      .from('billing_events')
      .insert({
        tenant_id,
        type: 'refund.processed',
        payload: {
          refund_id: (refund as Stripe.Refund).id,
          amount_cents: refundAmount,
          reason,
          refunded_by: user.id,
          payment_method: paymentMethod,
          payment_id,
          invoice_id,
          payment_intent_id
        }
      })

    return new Response(
      JSON.stringify({
        success: true,
        message: `Refund of $${(refundAmount / 100).toFixed(2)} processed successfully`,
        refund: {
          id: (refund as Stripe.Refund).id,
          amount: refundAmount,
          status: (refund as Stripe.Refund).status,
          reason: (refund as Stripe.Refund).reason
        }
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (error) {
    console.error('Process refund error:', error)
    return new Response(
      JSON.stringify({ error: error.message || 'Failed to process refund' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
