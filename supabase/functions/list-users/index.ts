/**
 * List All Users
 * GET /functions/v1/list-users
 * 
 * Returns all users with their tenant/platform associations
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'Missing authorization header' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const token = authHeader.replace('Bearer ', '')
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    
    // Anon key should be auto-set by Supabase, but we can also get it from the request
    // Edge Functions automatically have SUPABASE_ANON_KEY available
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    
    if (!anonKey) {
      console.error('SUPABASE_ANON_KEY not found in environment')
      return new Response(
        JSON.stringify({ error: 'Server configuration error' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }
    
    // Use anon key client to verify JWT
    const anonClient = createClient(supabaseUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    })
    
    const { data: { user }, error: authError } = await anonClient.auth.getUser(token)

    if (authError || !user) {
      console.error('Auth error:', {
        error: authError?.message,
        code: authError?.status,
        tokenLength: token.length,
        tokenPrefix: token.substring(0, 20)
      })
      return new Response(
        JSON.stringify({ 
          error: 'Invalid authentication', 
          details: authError?.message || 'Token verification failed',
          code: authError?.status
        }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Now use service role client for database operations
    const supabaseClient = createClient(
      supabaseUrl,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false
        }
      }
    )

    // Verify super admin
    const { data: platformUser } = await supabaseClient
      .from('platform_users')
      .select('role')
      .eq('user_id', user.id)
      .single()

    if (!platformUser || platformUser.role !== 'super_admin') {
      return new Response(
        JSON.stringify({ error: 'Insufficient permissions' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // List all users
    const { data: users, error: usersError } = await supabaseClient.auth.admin.listUsers()

    if (usersError) {
      throw usersError
    }

    // Get tenant associations
    const { data: tenantUsers } = await supabaseClient
      .from('tenant_users')
      .select('user_id, tenant_id, tenants(name)')

    // Get platform user associations
    const { data: platformUsers } = await supabaseClient
      .from('platform_users')
      .select('user_id, role')

    // Get user activity data
    const { data: userActivity } = await supabaseClient
      .from('user_activity')
      .select('user_id, created_at, last_login_at, login_count')

    // Map users with their associations
    const usersWithAssociations = users.users.map(u => {
      const tenantAssoc = tenantUsers?.find(tu => tu.user_id === u.id)
      const platformAssoc = platformUsers?.find(pu => pu.user_id === u.id)
      const activity = userActivity?.find(ua => ua.user_id === u.id)

      return {
        id: u.id,
        email: u.email,
        created_at: u.created_at,
        has_tenant: !!tenantAssoc,
        tenant_name: tenantAssoc?.tenants?.name || null,
        tenant_id: tenantAssoc?.tenant_id || null,
        is_platform_user: !!platformAssoc,
        platform_role: platformAssoc?.role || null,
        last_login_at: activity?.last_login_at || null,
        login_count: activity?.login_count || 0,
      }
    })

    return new Response(
      JSON.stringify({ users: usersWithAssociations }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (error) {
    console.error('List users error:', error)
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
