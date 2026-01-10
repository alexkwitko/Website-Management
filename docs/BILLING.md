# Billing System Documentation

## Overview

LUX-HUB uses Stripe for all billing operations. The system supports subscription plans and one-time payments.

## Stripe Setup

### 1. Create Products and Prices

In Stripe Dashboard:

1. Create Product: "LUX-HUB Starter"
   - Create Price: $29/month (recurring)
   - Copy `price_xxx` ID

2. Create Product: "LUX-HUB Pro"
   - Create Price: $99/month (recurring)
   - Copy `price_xxx` ID

3. Update `plans` table with Stripe IDs:
   ```sql
   UPDATE plans 
   SET stripe_price_id = 'price_xxx', stripe_product_id = 'prod_xxx'
   WHERE name = 'Starter';
   ```

### 2. Configure Webhook

1. In Stripe Dashboard → Webhooks
2. Add endpoint: `https://your-project.supabase.co/functions/v1/billing-stripe-webhook`
3. Select events:
   - `checkout.session.completed`
   - `customer.subscription.created`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `invoice.payment_succeeded`
   - `invoice.payment_failed`
4. Copy webhook signing secret → Add to `.env` as `STRIPE_WEBHOOK_SECRET`

## Billing States

### Status Values

- `trialing` - Free trial period
- `active` - Paid and current
- `past_due` - Payment failed, within grace period
- `unpaid` - Payment failed, grace period expired
- `canceled` - Subscription canceled
- `inactive` - No subscription

### Grace Period

When payment fails:
- Status set to `past_due`
- `grace_until` set to 7 days from failure
- Tenant retains access during grace period
- After grace: Status → `unpaid`, access blocked

## Access Enforcement

**Allowed Access:**
- Status = `active` OR `trialing`
- Status = `past_due` AND `now() < grace_until`

**Blocked Access:**
- Status = `unpaid`, `canceled`, `inactive`
- Status = `past_due` AND `now() >= grace_until`

Edge Functions check billing before processing requests and return `402 Payment Required` if blocked.

## API Endpoints

### Create Checkout Session

```typescript
POST /functions/v1/billing-checkout-session
Authorization: Bearer <jwt>
Body: {
  tenant_id: "uuid",
  plan_id: "uuid",
  success_url?: "string",
  cancel_url?: "string"
}
Response: { url: "https://checkout.stripe.com/..." }
```

### Customer Portal

```typescript
POST /functions/v1/billing-portal
Authorization: Bearer <jwt>
Body: { tenant_id: "uuid" }
Response: { url: "https://billing.stripe.com/..." }
```

### Webhook (Stripe → Supabase)

```typescript
POST /functions/v1/billing-stripe-webhook
Headers: { "stripe-signature": "..." }
Body: <Stripe event>
```

## Testing

### Test Cards (Stripe Test Mode)

- Success: `4242 4242 4242 4242`
- Decline: `4000 0000 0000 0002`
- Requires 3D Secure: `4000 0025 0000 3155`

### Test Webhooks

Use Stripe CLI:
```bash
stripe listen --forward-to localhost:54321/functions/v1/billing-stripe-webhook
```

## Monitoring

Check billing health:
```sql
-- Past due tenants
SELECT t.name, tb.status, tb.grace_until
FROM tenants t
JOIN tenant_billing tb ON t.id = tb.tenant_id
WHERE tb.status = 'past_due';

-- Grace period ending soon
SELECT t.name, tb.grace_until
FROM tenants t
JOIN tenant_billing tb ON t.id = tb.tenant_id
WHERE tb.status = 'past_due'
AND tb.grace_until < now() + interval '1 day';
```
