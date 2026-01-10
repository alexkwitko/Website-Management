/**
 * Add User to Tenant
 * POST /functions/v1/add-tenant-user
 * 
 * Adds an existing user or creates a new user and links them to a tenant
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
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false
        }
      }
    )

    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'Missing authorization header' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const token = authHeader.replace('Bearer ', '')
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNxcmt0eXl6ZnN6aWJveW5uaHl0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njc5NzUxMzksImV4cCI6MjA4MzU1MTEzOX0.5XR8npeagxrMEfCYxJ-uw3mjoFTspCAE1V3JCuQUHl4'
    
    const anonClient = createClient(supabaseUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    })
    
    const { data: { user: adminUser }, error: authError } = await anonClient.auth.getUser(token)

    if (authError || !adminUser) {
      return new Response(
        JSON.stringify({ error: 'Invalid authentication' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Verify super admin
    const { data: platformUser } = await supabaseClient
      .from('platform_users')
      .select('role')
      .eq('user_id', adminUser.id)
      .single()

    if (!platformUser || platformUser.role !== 'super_admin') {
      return new Response(
        JSON.stringify({ error: 'Insufficient permissions' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const { tenant_id, user_id, email, plan_id } = await req.json()

    if (!tenant_id) {
      return new Response(
        JSON.stringify({ error: 'Missing tenant_id' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    if (!user_id && !email) {
      return new Response(
        JSON.stringify({ error: 'Must provide either user_id or email' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Verify tenant exists
    const { data: tenant, error: tenantError } = await supabaseClient
      .from('tenants')
      .select('id, name')
      .eq('id', tenant_id)
      .single()

    if (tenantError || !tenant) {
      return new Response(
        JSON.stringify({ error: 'Tenant not found' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    let userId: string
    let isNewUser = false

    // If user_id provided, use existing user
    if (user_id) {
      // Verify user exists and doesn't already have a tenant
      const { data: existingUser, error: userError } = await supabaseClient.auth.admin.getUserById(user_id)
      if (userError || !existingUser.user) {
        return new Response(
          JSON.stringify({ error: 'User not found' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      // Check if user already has a tenant
      const { data: existingTenantUser } = await supabaseClient
        .from('tenant_users')
        .select('tenant_id')
        .eq('user_id', user_id)
        .single()

      if (existingTenantUser) {
        return new Response(
          JSON.stringify({ error: 'User already belongs to a tenant' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      userId = user_id
    } else if (email) {
      // Check if user with email exists
      const { data: existingUsers } = await supabaseClient.auth.admin.listUsers()
      const existingUser = existingUsers?.users.find(u => u.email === email)

      if (existingUser) {
        // Check if user already has a tenant
        const { data: existingTenantUser } = await supabaseClient
          .from('tenant_users')
          .select('tenant_id')
          .eq('user_id', existingUser.id)
          .single()

        if (existingTenantUser) {
          return new Response(
            JSON.stringify({ error: 'User already belongs to a tenant' }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          )
        }

        userId = existingUser.id
      } else {
        // Create new user
        const { data: newUser, error: userError } = await supabaseClient.auth.admin.createUser({
          email,
          email_confirm: false, // They'll set password via invitation
          user_metadata: {
            name: tenant.name,
          },
        })

        if (userError) throw userError
        if (!newUser.user) throw new Error('Failed to create user')
        userId = newUser.user.id
        isNewUser = true
      }
    } else {
      return new Response(
        JSON.stringify({ error: 'Must provide either user_id or email' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Link user to tenant
    const { error: linkError } = await supabaseClient
      .from('tenant_users')
      .insert({
        tenant_id,
        user_id: userId,
        role: 'member',
      })

    if (linkError && !linkError.message.includes('duplicate')) {
      throw linkError
    }

    // Create invitation if plan is provided or if new user
    let invitationUrl = null
    if (plan_id || isNewUser) {
      const invitationToken = crypto.randomUUID()
      
      // Get user email
      const { data: userData } = await supabaseClient.auth.admin.getUserById(userId)
      const userEmail = userData?.user?.email || email

      const { data: invitation } = await supabaseClient
        .from('tenant_invitations')
        .insert({
          tenant_id,
          email: userEmail,
          name: tenant.name,
          plan_id: plan_id || null,
          invitation_token: invitationToken,
          created_by: adminUser.id,
        })
        .select()
        .single()

      const appUrl = Deno.env.get('NEXT_PUBLIC_APP_URL') || 'http://localhost:3000'
      invitationUrl = `${appUrl}/invite/${invitationToken}`
    }

    return new Response(
      JSON.stringify({
        success: true,
        user_id: userId,
        is_new_user: isNewUser,
        invitation_url: invitationUrl,
        message: isNewUser
          ? 'User created and added to tenant! Invitation email will be sent.'
          : plan_id
          ? 'User added to tenant! They will be notified to set up payment.'
          : 'User added to tenant successfully!'
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (error) {
    console.error('Add tenant user error:', error)
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
