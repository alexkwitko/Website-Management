/**
 * Stripe Webhook Handler
 * POST /functions/v1/billing-stripe-webhook
 * 
 * Handles Stripe events and updates billing state
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import Stripe from 'https://esm.sh/stripe@14.21.0?target=deno'

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY') || '', {
  apiVersion: '2023-10-16',
  httpClient: Stripe.createFetchHttpClient()
})

const webhookSecret = Deno.env.get('STRIPE_WEBHOOK_SECRET') || ''

serve(async (req) => {
  try {
    const body = await req.text()
    const signature = req.headers.get('stripe-signature')

    if (!signature) {
      return new Response(
        JSON.stringify({ error: 'Missing stripe-signature header' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      )
    }

    // Verify webhook signature
    let event: Stripe.Event
    try {
      event = stripe.webhooks.constructEvent(body, signature, webhookSecret)
    } catch (err) {
      return new Response(
        JSON.stringify({ error: `Webhook signature verification failed: ${err.message}` }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      )
    }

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

    // Handle different event types
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session
        const tenantId = session.metadata?.tenant_id
        const planId = session.metadata?.plan_id

        if (!tenantId || !planId) {
          console.error('Missing tenant_id or plan_id in checkout session metadata')
          break
        }

        // Get subscription ID if it's a subscription
        const subscriptionId = session.subscription as string | null

        if (subscriptionId) {
          // Update tenant_billing
          await supabaseClient
            .from('tenant_billing')
            .upsert({
              tenant_id: tenantId,
              plan_id: planId,
              stripe_customer_id: session.customer as string,
              stripe_subscription_id: subscriptionId,
              status: 'active'
            })

          // Get subscription to get period end
          const subscription = await stripe.subscriptions.retrieve(subscriptionId)
          await supabaseClient
            .from('tenant_billing')
            .update({
              current_period_end: new Date(subscription.current_period_end * 1000).toISOString()
            })
            .eq('tenant_id', tenantId)
        }

        // Create invoice for one-time payments
        if (!subscriptionId && session.payment_intent) {
          const paymentIntent = await stripe.paymentIntents.retrieve(session.payment_intent as string)
          
          const invoiceData = {
            tenant_id: tenantId,
            stripe_payment_intent_id: session.payment_intent as string,
            plan_id: planId,
            amount_cents: paymentIntent.amount,
            currency: paymentIntent.currency,
            tax_cents: 0,
            total_cents: paymentIntent.amount,
            status: 'paid' as const,
            invoice_date: new Date().toISOString(),
            paid_at: new Date().toISOString(),
            billing_type: 'one_time' as const,
            metadata: {
              checkout_session_id: session.id,
            }
          }

          await supabaseClient
            .from('invoices')
            .insert(invoiceData)
        }

        // Log billing event
        await supabaseClient
          .from('billing_events')
          .insert({
            tenant_id: tenantId,
            type: 'checkout.completed',
            payload: event.data.object
          })

        break
      }

      case 'customer.subscription.created':
      case 'customer.subscription.updated': {
        const subscription = event.data.object as Stripe.Subscription
        const customerId = subscription.customer as string

        // Find tenant by customer ID
        const { data: billing } = await supabaseClient
          .from('tenant_billing')
          .select('tenant_id, plan_id')
          .eq('stripe_customer_id', customerId)
          .single()

        if (billing) {
          // Get tenant info for notifications
          const { data: tenant } = await supabaseClient
            .from('tenants')
            .select('id, name')
            .eq('id', billing.tenant_id)
            .single()

          // Determine status - handle all Stripe subscription states per docs
          // https://docs.stripe.com/billing/subscriptions/overview#subscription-statuses
          let status = 'active'
          if (subscription.status === 'trialing') {
            status = 'trialing'
          } else if (subscription.status === 'incomplete') {
            status = 'incomplete'
          } else if (subscription.status === 'incomplete_expired') {
            status = 'incomplete_expired'
          } else if (subscription.status === 'past_due') {
            status = 'past_due'
          } else if (subscription.status === 'unpaid') {
            status = 'unpaid'
          } else if (subscription.status === 'canceled') {
            status = subscription.cancel_at_period_end ? 'canceled_at_period_end' : 'canceled'
          } else if (subscription.status === 'paused') {
            status = 'paused'
          }

          const wasCanceled = subscription.cancel_at_period_end && event.type === 'customer.subscription.updated'

          await supabaseClient
            .from('tenant_billing')
            .update({
              status,
              stripe_subscription_id: subscription.id,
              current_period_end: new Date(subscription.current_period_end * 1000).toISOString(),
              cancel_at_period_end: subscription.cancel_at_period_end
            })
            .eq('tenant_id', billing.tenant_id)

          await supabaseClient
            .from('billing_events')
            .insert({
              tenant_id: billing.tenant_id,
              type: `subscription.${event.type.split('.').pop()}`,
              payload: subscription
            })

          // Notify admins if subscription was canceled
          if (wasCanceled && tenant) {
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
                  tenant_id: billing.tenant_id,
                  tenant_name: tenant.name,
                  subscription_id: subscription.id,
                  cancel_at: new Date(subscription.current_period_end * 1000).toISOString(),
                },
                read: false,
              }))

              await supabaseClient
                .from('notifications')
                .insert(notifications)
            }
          }
        }
        break
      }

      case 'customer.subscription.deleted': {
        const subscription = event.data.object as Stripe.Subscription
        const customerId = subscription.customer as string

        const { data: billing } = await supabaseClient
          .from('tenant_billing')
          .select('tenant_id')
          .eq('stripe_customer_id', customerId)
          .single()

        if (billing) {
          // Get tenant info
          const { data: tenant } = await supabaseClient
            .from('tenants')
            .select('id, name')
            .eq('id', billing.tenant_id)
            .single()

          await supabaseClient
            .from('tenant_billing')
            .update({
              status: 'canceled',
              stripe_subscription_id: null
            })
            .eq('tenant_id', billing.tenant_id)

          await supabaseClient
            .from('billing_events')
            .insert({
              tenant_id: billing.tenant_id,
              type: 'subscription.deleted',
              payload: subscription
            })

          // Notify all super admins
          if (tenant) {
            const { data: superAdmins } = await supabaseClient
              .from('platform_users')
              .select('user_id')
              .eq('role', 'super_admin')

            if (superAdmins && superAdmins.length > 0) {
              const notifications = superAdmins.map(admin => ({
                to: admin.user_id,
                type: 'subscription_canceled',
                title: 'Subscription Canceled',
                message: `Tenant "${tenant.name}" subscription has been canceled.`,
                metadata: {
                  tenant_id: billing.tenant_id,
                  tenant_name: tenant.name,
                  subscription_id: subscription.id,
                },
                read: false,
              }))

              await supabaseClient
                .from('notifications')
                .insert(notifications)
            }
          }
        }
        break
      }

      case 'invoice.created':
      case 'invoice.finalized': {
        // Sync invoice to our system when created or finalized (before payment)
        const invoice = event.data.object as Stripe.Invoice
        const customerId = invoice.customer as string
        const subscriptionId = invoice.subscription as string | null

        const { data: billing } = await supabaseClient
          .from('tenant_billing')
          .select('tenant_id, plan_id')
          .eq('stripe_customer_id', customerId)
          .single()

        if (billing) {
          // Check if invoice already exists
          const { data: existingInvoice } = await supabaseClient
            .from('invoices')
            .select('id')
            .eq('stripe_invoice_id', invoice.id)
            .single()

          if (!existingInvoice) {
            // Determine invoice status based on Stripe invoice status
            let invoiceStatus = 'pending'
            if (invoice.status === 'paid') invoiceStatus = 'paid'
            else if (invoice.status === 'open') invoiceStatus = 'pending'
            else if (invoice.status === 'draft') invoiceStatus = 'draft'
            else if (invoice.status === 'void') invoiceStatus = 'void'
            else if (invoice.status === 'uncollectible') invoiceStatus = 'failed'

            // Use Stripe invoice number if available, prefix with 'STRIPE-' to avoid conflicts
            // If Stripe number exists, use it; otherwise let trigger generate one
            const stripeInvoiceNumber = invoice.number ? `STRIPE-${invoice.number}` : null

            // Create invoice record from Stripe invoice
            const invoiceData: any = {
              tenant_id: billing.tenant_id,
              stripe_invoice_id: invoice.id,
              stripe_payment_intent_id: invoice.payment_intent as string | null,
              plan_id: billing.plan_id,
              amount_cents: invoice.subtotal || invoice.amount_due,
              currency: invoice.currency,
              tax_cents: invoice.tax || 0,
              total_cents: invoice.total,
              status: invoiceStatus,
              invoice_date: new Date(invoice.created * 1000).toISOString(),
              due_date: invoice.due_date ? new Date(invoice.due_date * 1000).toISOString() : null,
              paid_at: invoice.status_transitions?.paid_at ? new Date(invoice.status_transitions.paid_at * 1000).toISOString() : null,
              billing_type: subscriptionId ? 'subscription' as const : 'one_time' as const,
              period_start: invoice.period_start ? new Date(invoice.period_start * 1000).toISOString() : null,
              period_end: invoice.period_end ? new Date(invoice.period_end * 1000).toISOString() : null,
              pdf_url: invoice.invoice_pdf || null, // Store Stripe PDF URL directly
              metadata: {
                stripe_invoice_url: invoice.hosted_invoice_url,
                stripe_invoice_pdf: invoice.invoice_pdf,
                stripe_status: invoice.status,
                stripe_invoice_number: invoice.number, // Store original Stripe number separately
                line_items: invoice.lines?.data?.map(item => ({
                  description: item.description,
                  amount: item.amount,
                  quantity: item.quantity,
                  price_id: item.price?.id,
                  product_id: item.price?.product
                })) || [],
                customer_email: invoice.customer_email,
                customer_name: invoice.customer_name
              }
            }

            // Only set invoice_number if Stripe provided one (trigger will generate if null)
            if (stripeInvoiceNumber) {
              invoiceData.invoice_number = stripeInvoiceNumber
            }

            await supabaseClient
              .from('invoices')
              .insert(invoiceData)

            await supabaseClient
              .from('billing_events')
              .insert({
                tenant_id: billing.tenant_id,
                type: `invoice.${event.type.split('.').pop()}`,
                payload: invoice
              })
          }
        }
        break
      }

      case 'invoice.payment_succeeded': {
        const invoice = event.data.object as Stripe.Invoice
        const customerId = invoice.customer as string
        const subscriptionId = invoice.subscription as string | null

        const { data: billing } = await supabaseClient
          .from('tenant_billing')
          .select('tenant_id, plan_id')
          .eq('stripe_customer_id', customerId)
          .single()

        if (billing) {
          // Update existing invoice or create if it doesn't exist
          const { data: existingInvoice } = await supabaseClient
            .from('invoices')
            .select('id')
            .eq('stripe_invoice_id', invoice.id)
            .single()

          if (existingInvoice) {
            // Update invoice status to paid
            await supabaseClient
              .from('invoices')
              .update({
                status: 'paid',
                paid_at: invoice.status_transitions?.paid_at ? new Date(invoice.status_transitions.paid_at * 1000).toISOString() : new Date().toISOString(),
                pdf_url: invoice.invoice_pdf || null,
                metadata: {
                  stripe_invoice_url: invoice.hosted_invoice_url,
                  stripe_invoice_pdf: invoice.invoice_pdf,
                  stripe_status: invoice.status,
                  payment_intent_id: invoice.payment_intent
                }
              })
              .eq('id', existingInvoice.id)
          } else {
            // Invoice doesn't exist - create it (this shouldn't happen if invoice.created was handled)
            // Use Stripe invoice number if available
            const stripeInvoiceNumber = invoice.number ? `STRIPE-${invoice.number}` : null
            const invoiceData: any = {
              tenant_id: billing.tenant_id,
              stripe_invoice_id: invoice.id,
              stripe_payment_intent_id: invoice.payment_intent as string | null,
              plan_id: billing.plan_id,
              amount_cents: invoice.amount_paid,
              currency: invoice.currency,
              tax_cents: invoice.tax || 0,
              total_cents: invoice.total,
              status: 'paid',
              invoice_date: new Date(invoice.created * 1000).toISOString(),
              due_date: invoice.due_date ? new Date(invoice.due_date * 1000).toISOString() : null,
              paid_at: invoice.status_transitions?.paid_at ? new Date(invoice.status_transitions.paid_at * 1000).toISOString() : new Date().toISOString(),
              billing_type: subscriptionId ? 'subscription' as const : 'one_time' as const,
              period_start: invoice.period_start ? new Date(invoice.period_start * 1000).toISOString() : null,
              period_end: invoice.period_end ? new Date(invoice.period_end * 1000).toISOString() : null,
              pdf_url: invoice.invoice_pdf || null,
              metadata: {
                stripe_invoice_url: invoice.hosted_invoice_url,
                stripe_invoice_pdf: invoice.invoice_pdf,
                stripe_status: invoice.status,
                stripe_invoice_number: invoice.number
              }
            }

            if (stripeInvoiceNumber) {
              invoiceData.invoice_number = stripeInvoiceNumber
            }

            await supabaseClient
              .from('invoices')
              .insert(invoiceData)
          }

          // Record payment
          await supabaseClient
            .from('payments')
            .insert({
              tenant_id: billing.tenant_id,
              stripe_invoice_id: invoice.id,
              stripe_payment_intent_id: invoice.payment_intent as string | null,
              amount_cents: invoice.amount_paid,
              currency: invoice.currency,
              status: 'succeeded',
              paid_at: invoice.status_transitions?.paid_at ? new Date(invoice.status_transitions.paid_at * 1000).toISOString() : new Date().toISOString()
            })

          // Update billing status to active
          if (subscriptionId) {
            await supabaseClient
              .from('tenant_billing')
              .update({
                status: 'active',
                grace_until: null
              })
              .eq('tenant_id', billing.tenant_id)
          }

          await supabaseClient
            .from('billing_events')
            .insert({
              tenant_id: billing.tenant_id,
              type: 'payment.succeeded',
              payload: invoice
            })
        }
        break
      }

      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice
        const customerId = invoice.customer as string

        const { data: billing } = await supabaseClient
          .from('tenant_billing')
          .select('tenant_id')
          .eq('stripe_customer_id', customerId)
          .single()

        if (billing) {
          // Update invoice status to failed
          await supabaseClient
            .from('invoices')
            .update({
              status: 'failed',
              pdf_url: invoice.invoice_pdf || null,
              metadata: {
                stripe_invoice_url: invoice.hosted_invoice_url,
                stripe_invoice_pdf: invoice.invoice_pdf,
                stripe_status: invoice.status,
                attempt_count: invoice.attempt_count,
                next_payment_attempt: invoice.next_payment_attempt
              }
            })
            .eq('stripe_invoice_id', invoice.id)

          // Set grace period (7 days)
          const graceUntil = new Date()
          graceUntil.setDate(graceUntil.getDate() + 7)

          await supabaseClient
            .from('tenant_billing')
            .update({
              status: 'past_due',
              grace_until: graceUntil.toISOString()
            })
            .eq('tenant_id', billing.tenant_id)

          // Record failed payment
          await supabaseClient
            .from('payments')
            .insert({
              tenant_id: billing.tenant_id,
              stripe_invoice_id: invoice.id,
              amount_cents: invoice.amount_due,
              currency: invoice.currency,
              status: 'failed'
            })

          await supabaseClient
            .from('billing_events')
            .insert({
              tenant_id: billing.tenant_id,
              type: 'payment.failed',
              payload: invoice
            })

          // TODO: Trigger n8n webhook for immediate alert
        }
        break
      }

      case 'invoice.voided':
      case 'invoice.marked_uncollectible': {
        // Handle voided/uncollectible invoices
        const invoice = event.data.object as Stripe.Invoice
        const customerId = invoice.customer as string

        const { data: billing } = await supabaseClient
          .from('tenant_billing')
          .select('tenant_id')
          .eq('stripe_customer_id', customerId)
          .single()

        if (billing) {
          // Update invoice status
          const invoiceStatus = event.type === 'invoice.voided' ? 'void' : 'failed'

          await supabaseClient
            .from('invoices')
            .update({
              status: invoiceStatus,
              pdf_url: invoice.invoice_pdf || null,
              metadata: {
                stripe_invoice_url: invoice.hosted_invoice_url,
                stripe_invoice_pdf: invoice.invoice_pdf,
                stripe_status: invoice.status,
                voided_at: event.type === 'invoice.voided' ? new Date().toISOString() : undefined,
                marked_uncollectible_at: event.type === 'invoice.marked_uncollectible' ? new Date().toISOString() : undefined
              }
            })
            .eq('stripe_invoice_id', invoice.id)

          await supabaseClient
            .from('billing_events')
            .insert({
              tenant_id: billing.tenant_id,
              type: `invoice.${event.type.split('.').pop()}`,
              payload: invoice
            })
        }
        break
      }
    }

    return new Response(JSON.stringify({ received: true }), {
      headers: { 'Content-Type': 'application/json' }
    })
  } catch (error) {
    console.error('Webhook error:', error)
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    )
  }
})
