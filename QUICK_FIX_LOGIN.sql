-- QUICK FIX: Disable the problematic trigger temporarily to restore login
-- Run this directly in Supabase SQL Editor: https://supabase.com/dashboard/project/sqrktyyzfsziboynnhyt/sql

-- Step 1: Disable the problematic trigger immediately
DROP TRIGGER IF EXISTS on_user_activity_update ON auth.users;

-- Step 2: Fix the function with proper error handling
CREATE OR REPLACE FUNCTION update_user_activity()
RETURNS TRIGGER AS $$
DECLARE
  current_count INTEGER := 0;
BEGIN
  -- Wrap in exception handling to prevent 500 errors from breaking login
  BEGIN
    -- Only update if this is a sign-in event (last_sign_in_at was updated)
    IF NEW.last_sign_in_at IS NOT NULL AND (OLD.last_sign_in_at IS NULL OR NEW.last_sign_in_at > OLD.last_sign_in_at) THEN
      -- Get current login count safely
      SELECT COALESCE(login_count, 0) INTO current_count
      FROM user_activity
      WHERE user_id = NEW.id;
      
      -- Insert or update user activity with proper conflict handling
      INSERT INTO user_activity (user_id, last_login_at, login_count, updated_at)
      VALUES (NEW.id, NEW.last_sign_in_at, current_count + 1, now())
      ON CONFLICT (user_id) DO UPDATE
      SET 
        last_login_at = EXCLUDED.last_login_at,
        login_count = user_activity.login_count + 1,
        updated_at = EXCLUDED.updated_at;
    END IF;
    
    -- Handle new user creation (ONLY on INSERT)
    IF TG_OP = 'INSERT' THEN
      INSERT INTO user_activity (user_id, created_at, last_login_at, login_count, updated_at)
      VALUES (
        NEW.id, 
        NEW.created_at, 
        COALESCE(NEW.last_sign_in_at, NEW.created_at), 
        CASE WHEN NEW.last_sign_in_at IS NOT NULL THEN 1 ELSE 0 END, 
        now()
      )
      ON CONFLICT (user_id) DO NOTHING;
    END IF;
  EXCEPTION
    WHEN OTHERS THEN
      -- CRITICAL: Don't fail the login! Just log a warning
      RAISE WARNING 'Error updating user activity for user %: %', NEW.id, SQLERRM;
  END;
  
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Step 3: Recreate the trigger with the fixed function
CREATE TRIGGER on_user_activity_update
  AFTER INSERT OR UPDATE ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION update_user_activity();

-- Verify the trigger is created
SELECT trigger_name, event_manipulation, event_object_table 
FROM information_schema.triggers 
WHERE trigger_name = 'on_user_activity_update';
