# Fix Plans RLS Policies

## Problem
Super admins are getting 403 errors when trying to view/create/update plans because RLS policies don't allow it.

## Solution
Run this SQL in your Supabase SQL Editor:

```sql
-- Fix RLS policies for plans table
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
```

## How to Apply

1. Go to Supabase Dashboard: https://supabase.com/dashboard/project/sqrktyyzfsziboynnhyt
2. Click on "SQL Editor" in the left sidebar
3. Paste the SQL above
4. Click "Run"

This will fix the 403 errors when creating/updating plans.
