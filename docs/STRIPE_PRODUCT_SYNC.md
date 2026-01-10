# Stripe Product & Price Sync Guide

## Overview

This system automatically syncs your plans with Stripe products and prices using the Stripe API. You can create, update, archive, and check sync status directly from the admin interface.

## Key Concepts

### 1. Products vs Prices

- **Product**: Represents the service/plan (e.g., "Starter Plan", "Pro Plan")
- **Price**: Represents a specific pricing option for a product (e.g., $29/month, $99/month)

### 2. Same Product, Different Prices

**You do NOT need to create a new product for different prices!**

Instead:
- Create **ONE product** (e.g., "Starter Plan")
- Create **MULTIPLE prices** for that product:
  - Monthly: $29/month
  - Annual: $290/year
  - Different currencies: $29 USD, €25 EUR

**Example:**
```javascript
// Create product once
const product = await stripe.products.create({
  name: "Starter Plan"
})

// Create multiple prices for same product
const monthlyPrice = await stripe.prices.create({
  product: product.id,
  unit_amount: 2900, // $29
  currency: 'usd',
  recurring: { interval: 'month' }
})

const annualPrice = await stripe.prices.create({
  product: product.id,
  unit_amount: 29000, // $290
  currency: 'usd',
  recurring: { interval: 'year' }
})
```

### 3. Updating Prices

**Important:** Stripe does NOT allow modifying an existing price's amount.

**To update a price:**
1. Create a NEW price with the new amount
2. Deactivate the old price (`active: false`)
3. Update your database with the new `stripe_price_id`

**Why?** This ensures existing subscriptions continue on their original price, while new subscriptions use the new price.

### 4. Archiving

When you archive a plan:
- The price is set to `active: false` in Stripe
- The plan is marked as `active: false` in the database
- Existing subscriptions continue (Stripe handles this)
- New subscriptions cannot be created with this plan

## Using the Sync System

### Admin Interface: `/admin/plans`

The plans page shows:
- **Sync Status**: Green checkmark = synced, Yellow warning = not synced
- **Stripe IDs**: Product ID and Price ID (if synced)
- **Errors**: Any issues with sync status

### Actions Available

1. **Sync** (for unsynced plans)
   - Creates product in Stripe (if doesn't exist)
   - Creates price in Stripe (if doesn't exist)
   - Updates database with Stripe IDs
   - Updates product name/description if changed

2. **Update Price** (for synced plans)
   - Creates a NEW price with current amount
   - Deactivates the old price
   - Updates database with new price ID
   - Existing subscriptions keep old price

3. **Archive** (for active plans)
   - Deactivates price in Stripe
   - Marks plan as inactive in database
   - Plan no longer available for new subscriptions

4. **Check Status**
   - Verifies product exists in Stripe
   - Verifies price exists in Stripe
   - Checks if both are active
   - Shows any errors

## API Endpoints

### 1. Sync Product: `/functions/v1/stripe-sync-product`

**Request:**
```json
{
  "plan_id": "uuid",
  "action": "sync" | "update_price" | "archive"
}
```

**Response:**
```json
{
  "success": true,
  "message": "Product synced",
  "product_id": "prod_xxxxx",
  "price_id": "price_xxxxx"
}
```

### 2. Check Sync: `/functions/v1/stripe-check-sync`

**Request:**
```json
{
  "plan_id": "uuid"
}
```

**Response:**
```json
{
  "plan_id": "uuid",
  "plan_name": "Starter",
  "synced": true,
  "product_synced": true,
  "price_synced": true,
  "product_active": true,
  "price_active": true,
  "product_id": "prod_xxxxx",
  "price_id": "price_xxxxx",
  "errors": []
}
```

## Workflow Examples

### Example 1: Initial Sync

1. Plan exists in database with `stripe_product_id = NULL`
2. Click "Sync" button
3. System creates product in Stripe
4. System creates price in Stripe
5. Database updated with Stripe IDs
6. Status shows "✓ Synced"

### Example 2: Price Increase

1. Plan is synced, currently $29/month
2. Update `amount_cents` in database to 3900 ($39)
3. Click "Update Price"
4. System creates new price: $39/month
5. System deactivates old price: $29/month
6. Database updated with new price ID
7. Existing customers keep $29/month
8. New customers pay $39/month

### Example 3: Archive Plan

1. Plan is active and synced
2. Click "Archive"
3. System sets price to `active: false` in Stripe
4. System sets plan to `active: false` in database
5. Plan no longer appears for new subscriptions
6. Existing subscriptions continue

## Best Practices

1. **Always sync after creating a plan** in the database
2. **Check sync status** regularly to ensure everything is in sync
3. **Use "Update Price"** when changing amounts (don't manually edit Stripe)
4. **Archive instead of deleting** to preserve history
5. **Test in Stripe test mode** before going live

## Troubleshooting

### "Product not found in Stripe"
- Product ID in database doesn't exist in Stripe
- Click "Sync" to recreate it

### "Price not found in Stripe"
- Price ID in database doesn't exist in Stripe
- Click "Sync" to recreate it

### "Price is not associated with the product"
- Price exists but is linked to a different product
- Click "Sync" to fix the association

### Sync button doesn't work
- Check you're logged in as super admin
- Check Stripe API key is configured in `.env`
- Check browser console for errors

## FAQ

**Q: Do I need to create a new product for different prices?**  
A: No! Create one product, then multiple prices for that product.

**Q: Can I change a price's amount?**  
A: No, Stripe doesn't allow this. Create a new price and deactivate the old one.

**Q: What happens to existing subscriptions when I update price?**  
A: They continue on the old price. Only new subscriptions use the new price.

**Q: Can I delete a plan?**  
A: Use "Archive" instead. This deactivates it without losing history.

**Q: How do I add multiple prices for the same plan?**  
A: Currently, each plan has one price. For multiple prices (monthly/annual), you'd create separate plans or extend the system.
