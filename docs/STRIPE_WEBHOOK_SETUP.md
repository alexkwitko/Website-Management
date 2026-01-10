# Stripe Webhook Setup Guide

This guide walks you through setting up Stripe webhooks for the LUX-HUB billing system.

## Prerequisites

- Stripe account (test or live mode)
- Supabase Edge Function deployed: `billing-stripe-webhook`
- Your Supabase project URL

## Step 1: Get Your Webhook Endpoint URL

Your webhook endpoint URL is:
```
https://[YOUR_PROJECT_REF].supabase.co/functions/v1/billing-stripe-webhook
```

Replace `[YOUR_PROJECT_REF]` with your actual Supabase project reference ID.

Example:
```
https://sqrktyyzfsziboynnhyt.supabase.co/functions/v1/billing-stripe-webhook
```

## Step 2: Create Webhook in Stripe Dashboard

1. Go to [Stripe Dashboard](https://dashboard.stripe.com)
2. Navigate to **Developers** → **Webhooks**
3. Click **Add endpoint**
4. Enter your webhook endpoint URL (from Step 1)
5. Select the following events to listen to:
   - `checkout.session.completed`
   - `customer.subscription.created`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `invoice.created` (NEW - syncs invoices when created)
   - `invoice.finalized` (NEW - syncs invoices when finalized)
   - `invoice.payment_succeeded`
   - `invoice.payment_failed`
   - `invoice.voided` (NEW - handles voided invoices)
   - `invoice.marked_uncollectible` (NEW - handles uncollectible invoices)

6. Click **Add endpoint**

## Step 3: Get Webhook Signing Secret

1. After creating the webhook, click on it to view details
2. Find the **Signing secret** section
3. Click **Reveal** to show the secret
4. Copy the secret (starts with `whsec_...`)

## Step 4: Update Environment Variables

Add the webhook signing secret to your `.env` file:

```bash
STRIPE_WEBHOOK_SECRET=whsec_your_secret_here
```

**Important:** 
- For local development, you may need to use Stripe CLI to forward webhooks
- For production, use the webhook secret from your production Stripe account

## Step 5: Test the Webhook

### Using Stripe CLI (Recommended for Development)

1. Install [Stripe CLI](https://stripe.com/docs/stripe-cli)

2. Login to Stripe:
   ```bash
   stripe login
   ```

3. Forward webhooks to your local endpoint:
   ```bash
   stripe listen --forward-to http://localhost:54321/functions/v1/billing-stripe-webhook
   ```

4. Trigger a test event:
   ```bash
   stripe trigger checkout.session.completed
   ```

### Using Stripe Dashboard

1. Go to your webhook in Stripe Dashboard
2. Click **Send test webhook**
3. Select an event type (e.g., `checkout.session.completed`)
4. Click **Send test webhook**
5. Check the webhook logs to verify it was received

## Step 6: Verify Webhook is Working

1. Check Supabase Edge Function logs:
   - Go to Supabase Dashboard → Edge Functions → `billing-stripe-webhook`
   - View the logs to see incoming webhook events

2. Verify database updates:
   - Check `tenant_billing` table for status updates
   - Check `payments` table for payment records
   - Check `billing_events` table for event audit trail

## Webhook Event Handling

The webhook handler processes the following events:

### `checkout.session.completed`
- Updates `tenant_billing` with subscription details
- Sets billing status to `active`
- Records billing event

### `customer.subscription.created` / `updated`
- Updates subscription status in `tenant_billing`
- Handles status transitions (active, trialing, past_due, canceled)
- Records billing event

### `customer.subscription.deleted`
- Sets billing status to `canceled`
- Clears subscription ID
- Records billing event

### `invoice.created` / `invoice.finalized`
- **NEW:** Creates invoice record in `invoices` table when Stripe generates invoice
- Stores Stripe invoice number, PDF URL, line items, and metadata
- Sets status to `pending` (open) or `draft` based on Stripe status
- Captures invoice BEFORE payment (for proper invoice history)
- Records billing event

### `invoice.payment_succeeded`
- Updates existing invoice record status to `paid`
- Records payment in `payments` table
- Updates Stripe invoice PDF URL if available
- Updates billing status to `active`
- Clears grace period if set
- Records billing event

### `invoice.payment_failed`
- Updates invoice status to `failed`
- Sets billing status to `past_due`
- Sets grace period (7 days from now)
- Records failed payment
- Records billing event
- **TODO:** Triggers n8n webhook for immediate alert

### `invoice.voided` / `invoice.marked_uncollectible`
- **NEW:** Updates invoice status to `void` or `failed` respectively
- Records billing event for audit trail
- Maintains invoice history even for voided/uncollectible invoices

## Troubleshooting

### Webhook Not Receiving Events

1. **Check endpoint URL**: Ensure it matches your deployed function URL
2. **Verify webhook secret**: Make sure `STRIPE_WEBHOOK_SECRET` is set correctly
3. **Check Stripe logs**: View webhook delivery attempts in Stripe Dashboard
4. **Check Supabase logs**: View Edge Function logs for errors

### Signature Verification Failed

- Ensure `STRIPE_WEBHOOK_SECRET` matches the secret from Stripe Dashboard
- For local testing, use Stripe CLI which provides a different secret

### Events Not Processing

- Check Edge Function logs for errors
- Verify database permissions (service role key should bypass RLS)
- Check that required tables exist and have correct schema

## Production Checklist

- [ ] Webhook endpoint created in Stripe Dashboard (production mode)
- [ ] Webhook signing secret added to production environment variables
- [ ] All required events selected in webhook configuration
- [ ] Webhook tested with test events
- [ ] Monitoring set up for webhook failures
- [ ] n8n webhook integration configured (for payment failed alerts)

## Security Notes

- Never commit webhook secrets to version control
- Use different webhook secrets for test and production
- Regularly rotate webhook secrets if compromised
- Monitor webhook logs for suspicious activity

## Next Steps

After webhook setup:
1. Create Stripe Products and Prices for your plans
2. Update `plans` table with Stripe Price IDs
3. Test the complete billing flow:
   - Create checkout session
   - Complete payment
   - Verify webhook updates database
   - Test subscription management via Customer Portal
