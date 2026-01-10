-- User tracking: last login and login count
-- Add columns to track user activity

-- Add last_login and login_count to tenant_users (if we want per-tenant tracking)
-- But actually, auth.users has last_sign_in_at already, so we'll create a view or function to track this

-- Create user activity tracking table
CREATE TABLE IF NOT EXISTS user_activity (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ,
  login_count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Create index for queries
CREATE INDEX IF NOT EXISTS idx_user_activity_last_login ON user_activity(last_login_at);
CREATE INDEX IF NOT EXISTS idx_user_activity_login_count ON user_activity(login_count);

-- Function to update user activity on login
CREATE OR REPLACE FUNCTION update_user_activity()
RETURNS TRIGGER AS $$
BEGIN
  -- Only update if this is a sign-in event
  IF NEW.last_sign_in_at IS NOT NULL AND (OLD.last_sign_in_at IS NULL OR NEW.last_sign_in_at > OLD.last_sign_in_at) THEN
    INSERT INTO user_activity (user_id, last_login_at, login_count, updated_at)
    VALUES (NEW.id, NEW.last_sign_in_at, 1, now())
    ON CONFLICT (user_id) DO UPDATE
    SET 
      last_login_at = NEW.last_sign_in_at,
      login_count = user_activity.login_count + 1,
      updated_at = now();
  END IF;
  
  -- Also update created_at if user is new
  IF OLD IS NULL THEN
    INSERT INTO user_activity (user_id, created_at, last_login_at, login_count, updated_at)
    VALUES (NEW.id, NEW.created_at, COALESCE(NEW.last_sign_in_at, NEW.created_at), 
            CASE WHEN NEW.last_sign_in_at IS NOT NULL THEN 1 ELSE 0 END, now())
    ON CONFLICT (user_id) DO NOTHING;
  END IF;
  
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Create trigger on auth.users to track activity
DROP TRIGGER IF EXISTS on_user_activity_update ON auth.users;
CREATE TRIGGER on_user_activity_update
  AFTER INSERT OR UPDATE ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION update_user_activity();

-- Initialize existing users (run once)
INSERT INTO user_activity (user_id, created_at, last_login_at, login_count, updated_at)
SELECT 
  id,
  created_at,
  last_sign_in_at,
  CASE WHEN last_sign_in_at IS NOT NULL THEN 1 ELSE 0 END,
  COALESCE(last_sign_in_at, created_at, now())
FROM auth.users
ON CONFLICT (user_id) DO NOTHING;

-- RLS for user_activity (super admins can see all, users can see their own)
ALTER TABLE user_activity ENABLE ROW LEVEL SECURITY;

-- Policy: Users can see their own activity
CREATE POLICY "Users can view own activity"
  ON user_activity FOR SELECT
  USING (auth.uid() = user_id);

-- Policy: Super admins can see all activity
CREATE POLICY "Super admins can view all activity"
  ON user_activity FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM platform_users
      WHERE platform_users.user_id = auth.uid()
      AND platform_users.role = 'super_admin'
    )
  );
