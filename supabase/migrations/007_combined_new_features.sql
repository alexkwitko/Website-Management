-- Combined Migration: Tenant Invitations + Multiple Prices Support
-- Run this in Supabase SQL Editor

-- ============================================
-- PART 1: Add phone and address to tenants
-- ============================================
ALTER TABLE tenants 
ADD COLUMN IF NOT EXISTS phone TEXT,
ADD COLUMN IF NOT EXISTS address TEXT;

-- ============================================
-- PART 2: Tenant invitations table
-- ============================================
CREATE TABLE IF NOT EXISTS tenant_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  name TEXT,
  phone TEXT,
  address TEXT,
  plan_id UUID REFERENCES plans(id),
  invitation_token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '7 days'),
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  accepted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_tenant_invitations_token ON tenant_invitations(invitation_token);
CREATE INDEX IF NOT EXISTS idx_tenant_invitations_email ON tenant_invitations(email);
CREATE INDEX IF NOT EXISTS idx_tenant_invitations_tenant ON tenant_invitations(tenant_id);

-- RLS for tenant_invitations
ALTER TABLE tenant_invitations ENABLE ROW LEVEL SECURITY;

-- Super admin can view all invitations
DROP POLICY IF EXISTS "Super admin can view all invitations" ON tenant_invitations;
CREATE POLICY "Super admin can view all invitations"
  ON tenant_invitations FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM platform_users
      WHERE user_id = auth.uid()
      AND role = 'super_admin'
    )
  );

-- Anyone with the token can view their invitation (for onboarding)
DROP POLICY IF EXISTS "Users can view their own invitation by token" ON tenant_invitations;
CREATE POLICY "Users can view their own invitation by token"
  ON tenant_invitations FOR SELECT
  TO authenticated
  USING (true); -- Token will be validated in application code

-- ============================================
-- PART 3: Multiple prices per plan support
-- ============================================
CREATE TABLE IF NOT EXISTS plan_prices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id UUID NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  stripe_price_id TEXT NOT NULL UNIQUE,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'usd',
  interval TEXT CHECK (interval IN ('month', 'year') OR interval IS NULL),
  active BOOLEAN NOT NULL DEFAULT true,
  is_default BOOLEAN NOT NULL DEFAULT false, -- Default price for this plan
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_plan_prices_plan ON plan_prices(plan_id);
CREATE INDEX IF NOT EXISTS idx_plan_prices_active ON plan_prices(plan_id, active);

-- Migrate existing stripe_price_id to plan_prices
INSERT INTO plan_prices (plan_id, stripe_price_id, amount_cents, currency, interval, is_default, active)
SELECT 
  id,
  stripe_price_id,
  amount_cents,
  currency,
  interval,
  true, -- Mark as default
  active
FROM plans
WHERE stripe_price_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM plan_prices WHERE plan_prices.stripe_price_id = plans.stripe_price_id
  )
ON CONFLICT (stripe_price_id) DO NOTHING;

-- RLS for plan_prices
ALTER TABLE plan_prices ENABLE ROW LEVEL SECURITY;

-- Super admin can view all plan prices
DROP POLICY IF EXISTS "Super admin can view all plan prices" ON plan_prices;
CREATE POLICY "Super admin can view all plan prices"
  ON plan_prices FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM platform_users
      WHERE user_id = auth.uid()
      AND role = 'super_admin'
    )
  );

-- Function to update updated_at timestamp for plan_prices
CREATE OR REPLACE FUNCTION update_plan_prices_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger for updated_at on plan_prices
DROP TRIGGER IF EXISTS update_plan_prices_updated_at_trigger ON plan_prices;
CREATE TRIGGER update_plan_prices_updated_at_trigger
  BEFORE UPDATE ON plan_prices
  FOR EACH ROW
  EXECUTE FUNCTION update_plan_prices_updated_at();
