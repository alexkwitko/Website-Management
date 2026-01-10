# Deployment Guide

## Prerequisites

- Node.js 18+
- Supabase CLI (`npm install -g supabase`)
- Stripe account
- n8n instance (optional for Phase 1)

## Initial Setup

### 1. Clone and Install

```bash
git clone https://github.com/alexkwitko/Website-Management.git LUX-HUB
cd LUX-HUB
```

### 2. Supabase Setup

**Create new Supabase project:**
1. Go to https://supabase.com
2. Create new project
3. Copy project URL and API keys

**Link local project:**
```bash
supabase link --project-ref your-project-ref
```

**Run migrations:**
```bash
supabase db reset
```

This will:
- Create all tables
- Set up RLS policies
- Insert default plans

**Update plans with Stripe IDs:**
```sql
-- After creating products/prices in Stripe
UPDATE plans 
SET stripe_price_id = 'price_xxx', stripe_product_id = 'prod_xxx'
WHERE name = 'Starter';
```

### 3. Environment Variables

Copy `env.example` to `.env` and fill in:

```bash
cp env.example .env
```

Required values:
- `SUPABASE_URL` - Your Supabase project URL
- `SUPABASE_ANON_KEY` - Supabase anon/public key
- `SUPABASE_SERVICE_ROLE_KEY` - Supabase service role key (keep secret!)
- `STRIPE_SECRET_KEY` - Stripe secret key (starts with `sk_`)
- `STRIPE_WEBHOOK_SECRET` - From Stripe webhook configuration
- `NEXT_PUBLIC_APP_URL` - Your frontend URL

### 4. Deploy Edge Functions

```bash
# Deploy all functions
supabase functions deploy billing-checkout-session
supabase functions deploy billing-portal
supabase functions deploy billing-stripe-webhook

# Or deploy all at once
supabase functions deploy
```

### 5. Configure Stripe Webhook

1. In Stripe Dashboard → Webhooks
2. Add endpoint: `https://your-project.supabase.co/functions/v1/billing-stripe-webhook`
3. Select events (see BILLING.md)
4. Copy webhook secret to `.env`

### 6. Frontend Setup

```bash
cd frontend
npm install
npm run dev
```

Frontend will run on http://localhost:3000

### 7. Create First Super Admin

```sql
-- After creating a user via Supabase Auth
INSERT INTO platform_users (user_id, role)
VALUES ('user-uuid-from-auth', 'super_admin');
```

## Production Deployment

### Supabase

1. Push migrations:
   ```bash
   supabase db push
   ```

2. Deploy functions:
   ```bash
   supabase functions deploy --project-ref your-project-ref
   ```

### Frontend

Deploy to Vercel/Netlify:
- Set environment variables in platform dashboard
- Connect GitHub repository
- Deploy automatically on push

### n8n

1. Import workflows from `n8n/` directory
2. Configure webhook URLs
3. Set up cron triggers

## Monitoring

### Check Billing Health

```sql
-- View all tenant billing status
SELECT 
  t.name,
  tb.status,
  tb.current_period_end,
  tb.grace_until
FROM tenants t
LEFT JOIN tenant_billing tb ON t.id = tb.tenant_id;
```

### View Recent Payments

```sql
SELECT 
  t.name,
  p.amount_cents,
  p.status,
  p.created_at
FROM payments p
JOIN tenants t ON p.tenant_id = t.id
ORDER BY p.created_at DESC
LIMIT 20;
```

### Check Failed Payments

```sql
SELECT 
  t.name,
  p.amount_cents,
  p.created_at
FROM payments p
JOIN tenants t ON p.tenant_id = t.id
WHERE p.status = 'failed'
ORDER BY p.created_at DESC;
```

## Troubleshooting

**Edge Functions not working:**
- Check function logs: `supabase functions logs <function-name>`
- Verify environment variables are set
- Check Stripe webhook signature verification

**RLS blocking access:**
- Verify user is in `tenant_users` table
- Check JWT is valid
- Review RLS policies

**Stripe webhooks not received:**
- Verify webhook URL is correct
- Check webhook secret matches
- Test with Stripe CLI locally first
