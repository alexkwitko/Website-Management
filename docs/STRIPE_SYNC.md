# Stripe Plans Sync Guide

## Do Plans Need to be Synced with Stripe?

**Short answer: Yes, but it's a one-time setup per plan.**

## How It Works

### 1. Plans in Database vs Stripe Products/Prices

- **Database (`plans` table)**: Stores plan metadata (name, pricing, features)
- **Stripe**: Stores actual billable products and prices
- **Connection**: Plans table has `stripe_price_id` and `stripe_product_id` columns

### 2. Initial Setup Flow

1. **Create Plans in Database** (already done via migration)
   - Plans are created with `stripe_price_id = NULL` initially
   - This allows you to create tenants and assign plans before Stripe setup

2. **Create Products/Prices in Stripe Dashboard**
   - Go to Stripe Dashboard → Products
   - Create a Product for each plan (e.g., "Starter", "Pro")
   - Create a Price for each product (recurring monthly/yearly)
   - Copy the Price ID (starts with `price_...`)

3. **Update Database with Stripe IDs**
   ```sql
   UPDATE plans 
   SET stripe_price_id = 'price_xxxxx', 
       stripe_product_id = 'prod_xxxxx'
   WHERE name = 'Starter';
   ```

### 3. Ongoing Sync

**You DON'T need to continuously sync** because:
- Plan changes (name, description) → Update database only
- Price changes → Create new Price in Stripe, update `stripe_price_id` in database
- New plans → Create in both places, link via `stripe_price_id`

## Best Practices

### When to Update Stripe vs Database

| Change Type | Update Database | Update Stripe | Notes |
|------------|----------------|---------------|-------|
| Plan name/description | ✅ Yes | ❌ No | Metadata only |
| Price amount | ✅ Yes | ✅ Create new Price | Keep old prices for existing customers |
| Add new plan | ✅ Yes | ✅ Create Product+Price | Link via `stripe_price_id` |
| Remove plan | ✅ Set `active = false` | ❌ No | Don't delete, archive instead |

### Price Changes Strategy

When you need to change a plan's price:

1. **Create new Price in Stripe** (don't modify existing)
2. **Update `stripe_price_id` in database** for the plan
3. **Existing subscriptions** continue on old price (Stripe handles this)
4. **New subscriptions** use new price automatically

## Current Plans in Database

From migration `001_billing_schema.sql`:

- **Starter**: $29/month (subscription)
- **Pro**: $99/month (subscription)

Both currently have `stripe_price_id = NULL` and need to be linked.

## Setup Checklist

- [ ] Create "Starter" product in Stripe
- [ ] Create monthly price for Starter ($29)
- [ ] Update `plans` table with Starter's `stripe_price_id`
- [ ] Create "Pro" product in Stripe
- [ ] Create monthly price for Pro ($99)
- [ ] Update `plans` table with Pro's `stripe_price_id`
- [ ] Test checkout flow with both plans

## SQL to Update Plans

After creating Stripe products/prices:

```sql
-- Update Starter plan
UPDATE plans 
SET stripe_price_id = 'price_YOUR_STARTER_PRICE_ID',
    stripe_product_id = 'prod_YOUR_STARTER_PRODUCT_ID'
WHERE name = 'Starter';

-- Update Pro plan
UPDATE plans 
SET stripe_price_id = 'price_YOUR_PRO_PRICE_ID',
    stripe_product_id = 'prod_YOUR_PRO_PRODUCT_ID'
WHERE name = 'Pro';
```

## One-Time Payments

You mentioned you don't have one-time payments. That's fine! The current schema supports it via `billing_type` field, but you can:

1. **Only create subscription plans** (current setup)
2. **Set `billing_type = 'subscription'`** for all plans
3. **Filter plans** in UI to only show subscriptions

The system is ready for one-time payments if you add them later - just create a plan with `billing_type = 'one_time'` and a Stripe one-time Price.
