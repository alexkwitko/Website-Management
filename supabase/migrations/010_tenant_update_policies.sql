-- Allow tenants to update their own tenant information (phone, address)
-- Only owner/admin roles can update

-- Drop existing policy if it exists
DROP POLICY IF EXISTS "Tenants can update their own information" ON tenants;

-- Create policy for tenant owners/admins to update phone and address
CREATE POLICY "Tenant owners/admins can update tenant info"
  ON tenants FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM tenant_users
      WHERE tenant_id = tenants.id
      AND user_id = auth.uid()
      AND role IN ('owner', 'admin')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM tenant_users
      WHERE tenant_id = tenants.id
      AND user_id = auth.uid()
      AND role IN ('owner', 'admin')
    )
  );
