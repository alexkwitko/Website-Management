-- Add support for multiple prices per plan
-- Each plan can have one product, but multiple prices (monthly, annual, etc.)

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

CREATE INDEX idx_plan_prices_plan ON plan_prices(plan_id);
CREATE INDEX idx_plan_prices_active ON plan_prices(plan_id, active);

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
ON CONFLICT (stripe_price_id) DO NOTHING;

-- RLS for plan_prices
ALTER TABLE plan_prices ENABLE ROW LEVEL SECURITY;

-- Super admin can view all plan prices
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

-- Service role can manage plan prices (for Edge Functions)
-- RLS is bypassed for service role, but we add policy for completeness
