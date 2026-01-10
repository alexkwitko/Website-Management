-- ========================================
-- IMMEDIATE FIX - APPLY THIS NOW!
-- ========================================
-- Copy and paste this entire block into Supabase SQL Editor and run it
-- This will fix the 500 error immediately

-- Step 1: Drop the problematic policy
DROP POLICY IF EXISTS "Tenant users viewable by members" ON tenant_users;

-- Step 2: Drop old function if it exists
DROP FUNCTION IF EXISTS is_tenant_member(UUID);

-- Step 3: Create the fixed helper function with proper SECURITY DEFINER
CREATE OR REPLACE FUNCTION is_tenant_member(p_tenant_id UUID)
RETURNS BOOLEAN AS $$
DECLARE
  current_user_id UUID;
BEGIN
  current_user_id := auth.uid();
  
  -- SECURITY DEFINER bypasses RLS completely - this query won't trigger recursion
  RETURN EXISTS (
    SELECT 1 
    FROM public.tenant_users
    WHERE tenant_id = p_tenant_id
    AND user_id = current_user_id
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public;

-- Step 4: Recreate the policy using the fixed helper
CREATE POLICY "Tenant users viewable by members"
  ON tenant_users FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR is_tenant_member(tenant_id)
    OR is_super_admin()
  );

-- Done! The app should now work without 500 errors.
