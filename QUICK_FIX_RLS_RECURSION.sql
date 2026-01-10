-- IMMEDIATE FIX: Drop the problematic RLS policy to stop infinite recursion
-- This will allow the app to load again
-- Run this in Supabase SQL Editor immediately

DROP POLICY IF EXISTS "Tenant users viewable by members" ON tenant_users;

-- Temporary policy that doesn't cause recursion
-- Users can see their own row, super admins see all
CREATE POLICY "Tenant users viewable by members"
  ON tenant_users FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()  -- Users see their own row
    OR is_super_admin()   -- Super admins see all
  );
