-- IMMEDIATE FIX: Disable the problematic trigger to restore login
-- Copy and paste this into Supabase SQL Editor: https://supabase.com/dashboard/project/sqrktyyzfsziboynnhyt/sql

-- Simply drop the problematic trigger
DROP TRIGGER IF EXISTS on_user_activity_update ON auth.users;

-- Verify it's removed
SELECT trigger_name 
FROM information_schema.triggers 
WHERE trigger_name = 'on_user_activity_update';
-- Should return 0 rows
