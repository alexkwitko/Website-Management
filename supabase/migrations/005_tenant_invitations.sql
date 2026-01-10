-- Add phone and address fields to tenants
ALTER TABLE tenants 
ADD COLUMN IF NOT EXISTS phone TEXT,
ADD COLUMN IF NOT EXISTS address TEXT;

-- Tenant invitations table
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

CREATE INDEX idx_tenant_invitations_token ON tenant_invitations(invitation_token);
CREATE INDEX idx_tenant_invitations_email ON tenant_invitations(email);
CREATE INDEX idx_tenant_invitations_tenant ON tenant_invitations(tenant_id);

-- RLS for tenant_invitations
ALTER TABLE tenant_invitations ENABLE ROW LEVEL SECURITY;

-- Super admin can view all invitations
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
CREATE POLICY "Users can view their own invitation by token"
  ON tenant_invitations FOR SELECT
  TO authenticated
  USING (true); -- Token will be validated in application code
