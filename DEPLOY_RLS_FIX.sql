-- ========================================
-- IMMEDIATE FIX - APPLY THIS IN SUPABASE SQL EDITOR NOW!
-- ========================================
-- This fixes the infinite recursion causing 500 errors
-- Copy and paste this entire block into Supabase SQL Editor and run it

-- Step 1: Drop the problematic policy
DROP POLICY IF EXISTS "Tenant users viewable by members" ON tenant_users;

-- Step 2: Drop old function if it exists
DROP FUNCTION IF EXISTS is_tenant_member(UUID);

-- Step 3: Create the fixed helper function with proper SECURITY DEFINER
-- SECURITY DEFINER bypasses RLS completely, preventing recursion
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
-- This avoids recursion because:
-- 1. user_id = auth.uid() checks the row itself (no SELECT query, no recursion)
-- 2. is_tenant_member() uses SECURITY DEFINER which bypasses RLS completely
-- 3. is_super_admin() queries platform_users (different table, no recursion)
CREATE POLICY "Tenant users viewable by members"
  ON tenant_users FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()  -- Users see their own row (no query needed)
    OR is_tenant_member(tenant_id)  -- Helper bypasses RLS via SECURITY DEFINER
    OR is_super_admin()  -- Different table, no recursion
  );

-- ✅ Done! The app should now work without 500 errors.
-- Refresh your browser and the app should load correctly.
