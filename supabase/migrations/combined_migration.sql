-- LUX-HUB: Billing-First Schema
-- Phase 1: Core billing tables with tenant isolation

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Plans table (managed by platform)
CREATE TABLE plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  billing_type TEXT NOT NULL CHECK (billing_type IN ('subscription', 'one_time')),
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'usd',
  interval TEXT CHECK (interval IN ('month', 'year') OR interval IS NULL),
  stripe_price_id TEXT,
  stripe_product_id TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Tenants table
CREATE TABLE tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  domain TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Tenant billing (one row per tenant)
CREATE TABLE tenant_billing (
  tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  plan_id UUID REFERENCES plans(id),
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  status TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('trialing', 'active', 'past_due', 'unpaid', 'canceled', 'inactive')),
  current_period_end TIMESTAMPTZ,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT false,
  grace_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Payments ledger
CREATE TABLE payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  stripe_invoice_id TEXT,
  stripe_payment_intent_id TEXT,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'usd',
  status TEXT NOT NULL CHECK (status IN ('succeeded', 'failed', 'pending')),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Billing events audit trail
CREATE TABLE billing_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Tenant users (membership + roles)
CREATE TABLE tenant_users (
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'editor', 'viewer')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);

-- Platform users (super admin)
CREATE TABLE platform_users (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'super_admin' CHECK (role IN ('super_admin', 'support')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Notifications queue
CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
  "to" TEXT NOT NULL,
  subject TEXT,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes for performance
CREATE INDEX idx_tenant_billing_status ON tenant_billing(status);
CREATE INDEX idx_payments_tenant_created ON payments(tenant_id, created_at DESC);
CREATE INDEX idx_billing_events_tenant_created ON billing_events(tenant_id, created_at DESC);
CREATE INDEX idx_tenant_users_user_id ON tenant_users(user_id);
CREATE INDEX idx_notifications_tenant_status ON notifications(tenant_id, status, created_at DESC);

-- Function to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Triggers for updated_at
CREATE TRIGGER update_plans_updated_at BEFORE UPDATE ON plans
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_tenants_updated_at BEFORE UPDATE ON tenants
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_tenant_billing_updated_at BEFORE UPDATE ON tenant_billing
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Insert default plans (adjust Stripe IDs after creating in Stripe dashboard)
INSERT INTO plans (name, billing_type, amount_cents, interval, stripe_price_id, stripe_product_id) VALUES
  ('Starter', 'subscription', 2900, 'month', NULL, NULL), -- $29/month
  ('Pro', 'subscription', 9900, 'month', NULL, NULL); -- $99/month
-- LUX-HUB: Row Level Security Policies
-- Phase 1: Tenant isolation and access control

-- Enable RLS on all tenant-scoped tables
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_billing ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_users ENABLE ROW LEVEL SECURITY;

-- Helper function to get current tenant_id from JWT claims
CREATE OR REPLACE FUNCTION current_tenant_id()
RETURNS UUID AS $$
BEGIN
  RETURN (auth.jwt() ->> 'tenant_id')::UUID;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Helper function to check if user is super admin
CREATE OR REPLACE FUNCTION is_super_admin()
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM platform_users
    WHERE user_id = auth.uid()
    AND role = 'super_admin'
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Helper function to check if user is tenant owner/admin
CREATE OR REPLACE FUNCTION is_tenant_owner_or_admin(p_tenant_id UUID)
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM tenant_users
    WHERE tenant_id = p_tenant_id
    AND user_id = auth.uid()
    AND role IN ('owner', 'admin')
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Plans: Readable by all authenticated users (for plan selection)
CREATE POLICY "Plans are viewable by authenticated users"
  ON plans FOR SELECT
  TO authenticated
  USING (active = true);

-- Tenants: Users can only see tenants they belong to, super admin sees all
CREATE POLICY "Tenants are viewable by members or super admin"
  ON tenants FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM tenant_users
      WHERE tenant_id = tenants.id
      AND user_id = auth.uid()
    )
    OR is_super_admin()
  );

-- Tenant billing: Only tenant members can view, only owner/admin can update
CREATE POLICY "Tenant billing viewable by members"
  ON tenant_billing FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM tenant_users
      WHERE tenant_id = tenant_billing.tenant_id
      AND user_id = auth.uid()
    )
    OR is_super_admin()
  );

CREATE POLICY "Tenant billing updatable by owner/admin"
  ON tenant_billing FOR UPDATE
  TO authenticated
  USING (is_tenant_owner_or_admin(tenant_id))
  WITH CHECK (is_tenant_owner_or_admin(tenant_id));

-- Payments: Viewable by tenant members
CREATE POLICY "Payments viewable by members"
  ON payments FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM tenant_users
      WHERE tenant_id = payments.tenant_id
      AND user_id = auth.uid()
    )
    OR is_super_admin()
  );

-- Billing events: Viewable by tenant members
CREATE POLICY "Billing events viewable by members"
  ON billing_events FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM tenant_users
      WHERE tenant_id = billing_events.tenant_id
      AND user_id = auth.uid()
    )
    OR is_super_admin()
  );

-- Tenant users: Viewable by members of same tenant
CREATE POLICY "Tenant users viewable by members"
  ON tenant_users FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM tenant_users tu
      WHERE tu.tenant_id = tenant_users.tenant_id
      AND tu.user_id = auth.uid()
    )
    OR is_super_admin()
  );

-- Tenant users: Only owner/admin can manage
CREATE POLICY "Tenant users manageable by owner/admin"
  ON tenant_users FOR ALL
  TO authenticated
  USING (is_tenant_owner_or_admin(tenant_id))
  WITH CHECK (is_tenant_owner_or_admin(tenant_id));

-- Notifications: Viewable by tenant members
CREATE POLICY "Notifications viewable by members"
  ON notifications FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM tenant_users
      WHERE tenant_id = notifications.tenant_id
      AND user_id = auth.uid()
    )
    OR is_super_admin()
  );

-- Platform users: Only super admin can view
CREATE POLICY "Platform users viewable by super admin"
  ON platform_users FOR SELECT
  TO authenticated
  USING (is_super_admin());

-- Note: Service role (used by Edge Functions) bypasses RLS automatically
-- Edge Functions must enforce tenant isolation in application code
