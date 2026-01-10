-- Fix user tracking trigger that's causing 500 errors on login
-- The issue is with the trigger function that runs on auth.users updates
-- The problem: Referencing user_activity.login_count in UPDATE causes issues

-- Drop the problematic trigger first
DROP TRIGGER IF EXISTS on_user_activity_update ON auth.users;

-- Create a safer version of the function that handles errors gracefully
CREATE OR REPLACE FUNCTION update_user_activity()
RETURNS TRIGGER AS $$
DECLARE
  current_count INTEGER := 0;
BEGIN
  -- Wrap in exception handling to prevent 500 errors from breaking login
  BEGIN
    -- Only update if this is a sign-in event (last_sign_in_at was updated)
    IF NEW.last_sign_in_at IS NOT NULL AND (OLD.last_sign_in_at IS NULL OR NEW.last_sign_in_at > OLD.last_sign_in_at) THEN
      -- Get current login count first
      SELECT COALESCE(login_count, 0) INTO current_count
      FROM user_activity
      WHERE user_id = NEW.id;
      
      -- Insert or update user activity
      INSERT INTO user_activity (user_id, last_login_at, login_count, updated_at)
      VALUES (NEW.id, NEW.last_sign_in_at, current_count + 1, now())
      ON CONFLICT (user_id) DO UPDATE
      SET 
        last_login_at = EXCLUDED.last_login_at,
        login_count = user_activity.login_count + 1,
        updated_at = EXCLUDED.updated_at;
    END IF;
    
    -- Handle new user creation (ONLY on INSERT, not UPDATE)
    IF TG_OP = 'INSERT' AND OLD IS NULL THEN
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
      -- Log the error but don't fail the login - critical!
      -- Supabase Auth requires triggers to not throw errors
      RAISE WARNING 'Error updating user activity for user %: %', NEW.id, SQLERRM;
      -- Continue and return NEW to allow login to proceed
  END;
  
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Recreate the trigger with proper timing
CREATE TRIGGER on_user_activity_update
  AFTER INSERT OR UPDATE ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION update_user_activity();