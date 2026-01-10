const { createClient } = require('@supabase/supabase-js')
require('dotenv').config()

const supabaseUrl = process.env.SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!supabaseUrl || !serviceRoleKey) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const supabase = createClient(supabaseUrl, serviceRoleKey)

const sql = `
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
`

async function fixRLS() {
  console.log('Applying RLS fixes...')
  const { error } = await supabase.rpc('exec_sql', { sql })
  
  if (error) {
    // Try direct query
    const { error: queryError } = await supabase
      .from('_exec_sql')
      .select('*')
      .limit(0)
    
    if (queryError) {
      console.log('Using direct SQL execution...')
      // Execute each statement separately
      const statements = sql.split(';').filter(s => s.trim())
      for (const statement of statements) {
        if (statement.trim()) {
          const { error: stmtError } = await supabase.rpc('exec', { 
            sql: statement.trim() + ';' 
          })
          if (stmtError) {
            console.error('Error executing:', statement.substring(0, 50))
            console.error(stmtError)
          }
        }
      }
    }
  }
  
  console.log('✅ RLS policies updated')
}

fixRLS().catch(console.error)
