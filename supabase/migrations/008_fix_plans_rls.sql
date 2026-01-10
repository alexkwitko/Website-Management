-- Fix RLS policies for plans table
-- Super admins need full access to manage plans

-- Drop existing policy
DROP POLICY IF EXISTS "Plans are viewable by authenticated users" ON plans;

-- Super admin can view all plans (active and inactive)
CREATE POLICY "Super admin can view all plans"
  ON plans FOR SELECT
  TO authenticated
  USING (is_super_admin());

-- Regular users can view active plans
CREATE POLICY "Active plans are viewable by authenticated users"
  ON plans FOR SELECT
  TO authenticated
  USING (active = true);

-- Super admin can insert plans
CREATE POLICY "Super admin can insert plans"
  ON plans FOR INSERT
  TO authenticated
  WITH CHECK (is_super_admin());

-- Super admin can update plans
CREATE POLICY "Super admin can update plans"
  ON plans FOR UPDATE
  TO authenticated
  USING (is_super_admin())
  WITH CHECK (is_super_admin());

-- Super admin can delete plans
CREATE POLICY "Super admin can delete plans"
  ON plans FOR DELETE
  TO authenticated
  USING (is_super_admin());
