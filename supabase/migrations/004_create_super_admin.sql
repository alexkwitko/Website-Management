-- Create Super Admin for alexkwitko@gmail.com
-- Run this after creating the user in Supabase Auth Dashboard

-- Step 1: First, create the user in Supabase Dashboard → Authentication → Users
-- Then get the user ID by running:
-- SELECT id, email FROM auth.users WHERE email = 'alexkwitko@gmail.com';

-- Step 2: Replace <USER_ID> below with the actual user ID from Step 1, then run:

-- INSERT INTO platform_users (user_id, role)
-- VALUES ('<USER_ID>', 'super_admin')
-- ON CONFLICT (user_id) DO UPDATE SET role = 'super_admin';

-- Or use this automated version (will work if user exists):
DO $$
DECLARE
  user_id_var UUID;
BEGIN
  -- Find user by email
  SELECT id INTO user_id_var
  FROM auth.users
  WHERE email = 'alexkwitko@gmail.com'
  LIMIT 1;

  IF user_id_var IS NULL THEN
    RAISE EXCEPTION 'User with email alexkwitko@gmail.com not found. Please create the user in Supabase Dashboard → Authentication → Users first.';
  END IF;

  -- Insert or update platform_users
  INSERT INTO platform_users (user_id, role)
  VALUES (user_id_var, 'super_admin')
  ON CONFLICT (user_id) DO UPDATE SET role = 'super_admin';

  RAISE NOTICE 'Super admin created successfully for alexkwitko@gmail.com (User ID: %)', user_id_var;
END $$;
