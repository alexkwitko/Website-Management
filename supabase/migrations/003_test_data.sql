-- Test Data Setup Script
-- Run this in Supabase SQL Editor after creating users in Auth

-- IMPORTANT: First create users in Supabase Dashboard → Authentication → Users
-- Then note their User IDs and replace the placeholders below

-- Example: Create a test tenant
-- Replace '<TENANT_USER_ID>' with actual user ID from Supabase Auth
DO $$
DECLARE
  tenant_user_id UUID := '<TENANT_USER_ID>'; -- Replace with actual user ID
  tenant_id_var UUID;
BEGIN
  -- Create tenant
  INSERT INTO tenants (name, domain)
  VALUES ('Test Tenant', 'test.example.com')
  RETURNING id INTO tenant_id_var;

  -- Link user to tenant as owner
  INSERT INTO tenant_users (tenant_id, user_id, role)
  VALUES (tenant_id_var, tenant_user_id, 'owner');

  RAISE NOTICE 'Tenant created with ID: %', tenant_id_var;
END $$;

-- Example: Create a super admin
-- Replace '<ADMIN_USER_ID>' with actual user ID from Supabase Auth
-- INSERT INTO platform_users (user_id, role)
-- VALUES ('<ADMIN_USER_ID>', 'super_admin');

-- Quick helper: Get user IDs from auth.users
-- SELECT id, email FROM auth.users;
