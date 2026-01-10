-- Add missing Stripe subscription statuses per Stripe docs:
-- https://docs.stripe.com/billing/subscriptions/overview#subscription-statuses
-- incomplete: Customer must pay within 23 hours
-- incomplete_expired: Payment failed after 23 hours
-- paused: Trial ended without payment method

-- Drop the old CHECK constraint
ALTER TABLE tenant_billing
  DROP CONSTRAINT IF EXISTS tenant_billing_status_check;

-- Add new CHECK constraint with all Stripe subscription statuses
ALTER TABLE tenant_billing
  ADD CONSTRAINT tenant_billing_status_check
  CHECK (status IN (
    'trialing',      -- Trial period active
    'active',        -- Subscription active and paid
    'incomplete',    -- Payment required within 23 hours (3DS, card error)
    'incomplete_expired', -- Payment failed after 23 hours
    'past_due',      -- Latest invoice payment failed
    'unpaid',        -- Invoice unpaid, subscription paused
    'canceled',      -- Subscription canceled
    'canceled_at_period_end', -- Canceled but active until period end
    'paused',        -- Trial ended without payment method
    'inactive'       -- No subscription
  ));
