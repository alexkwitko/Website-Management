-- Trigger to notify super admins when a new user registers
-- This will fire when a new user is created in auth.users

-- Function to notify admins of new user registration
CREATE OR REPLACE FUNCTION notify_new_user_registration()
RETURNS TRIGGER AS $$
DECLARE
  admin_record RECORD;
BEGIN
  -- Only notify if this is a new user (not an update)
  IF TG_OP = 'INSERT' THEN
    -- Get all super admins
    FOR admin_record IN
      SELECT user_id FROM platform_users WHERE role = 'super_admin'
    LOOP
      -- Insert notification for each super admin
      INSERT INTO notifications (
        tenant_id,
        channel,
        "to",
        subject,
        message,
        status
      ) VALUES (
        NULL, -- No tenant_id for platform-level notifications
        'email',
        admin_record.user_id::TEXT,
        'New User Registration',
        'A new user has registered: ' || NEW.email || E'\n\nUser ID: ' || NEW.id::TEXT || E'\n\nPlease review and assign them to a tenant if needed.',
        'queued'
      );
    END LOOP;
  END IF;
  
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Create trigger on auth.users table
-- Note: This requires access to auth schema, which may need special permissions
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION notify_new_user_registration();
