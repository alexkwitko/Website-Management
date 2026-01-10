-- Fix infinite recursion in tenant_users RLS policy
-- The issue: Policy queries tenant_users table, which triggers the policy again, creating a loop
-- Solution: Use SECURITY DEFINER helper function that properly bypasses RLS

-- Drop the problematic policy first
DROP POLICY IF EXISTS "Tenant users viewable by members" ON tenant_users;

-- Drop old function if exists
DROP FUNCTION IF EXISTS is_tenant_member(UUID);

-- Create helper function that properly bypasses RLS using SECURITY DEFINER
-- SECURITY DEFINER means this function runs with the privileges of the function owner
-- which bypasses RLS completely. This allows us to check membership without recursion.
CREATE OR REPLACE FUNCTION is_tenant_member(p_tenant_id UUID)
RETURNS BOOLEAN AS $$
DECLARE
  current_user_id UUID;
BEGIN
  current_user_id := auth.uid();
  
  -- SECURITY DEFINER bypasses RLS completely
  -- This query will NOT trigger the RLS policy because it runs with owner privileges
  RETURN EXISTS (
    SELECT 1 
    FROM public.tenant_users
    WHERE tenant_id = p_tenant_id
    AND user_id = current_user_id
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public;

-- Recreate the policy using the helper function
-- This avoids recursion because:
-- 1. user_id = auth.uid() checks the row itself (no SELECT query needed, no recursion)
-- 2. is_tenant_member() uses SECURITY DEFINER which bypasses RLS completely
-- 3. is_super_admin() queries platform_users (different table, no recursion)
CREATE POLICY "Tenant users viewable by members"
  ON tenant_users FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()  -- Users can always see their own row (checks row attribute, no query)
    OR is_tenant_member(tenant_id)  -- Helper function bypasses RLS via SECURITY DEFINER
    OR is_super_admin()  -- Super admin check queries different table (platform_users)
  );
