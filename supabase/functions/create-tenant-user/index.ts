/**
 * Create Tenant and User
 * POST /functions/v1/create-tenant-user
 * 
 * Creates tenant, user, and links them together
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
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    
    if (!anonKey) {
      console.error('SUPABASE_ANON_KEY not found in environment')
      return new Response(
        JSON.stringify({ error: 'Server configuration error' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }
    
    // Use anon key client to verify JWT (same pattern as other functions)
    const anonClient = createClient(supabaseUrl, anonKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false
      }
    })

    // Verify user token - this works in Supabase JS v2
    const { data: { user: adminUser }, error: authError } = await anonClient.auth.getUser(token)

    if (authError || !adminUser) {
      console.error('Auth error:', {
        error: authError?.message,
        code: authError?.status,
        tokenLength: token.length,
        tokenPrefix: token.substring(0, 20)
      })
      return new Response(
        JSON.stringify({ 
          error: 'Invalid authentication', 
          details: authError?.message || 'Token verification failed. Please log out and log back in.',
          code: authError?.status || 401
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
      .eq('user_id', adminUser.id)
      .single()

    if (!platformUser || platformUser.role !== 'super_admin') {
      return new Response(
        JSON.stringify({ error: 'Insufficient permissions' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const { tenant_name, email, phone, address, domain, subscription_plan_id, one_time_plan_id, user_id } = await req.json()

    if (!tenant_name) {
      return new Response(
        JSON.stringify({ error: 'Missing tenant_name' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    if (!email && !user_id) {
      return new Response(
        JSON.stringify({ error: 'Must provide either email (for new user) or user_id (for existing user)' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Create tenant
    const { data: tenant, error: tenantError } = await supabaseClient
      .from('tenants')
      .insert({
        name: tenant_name,
        domain: domain || null,
        phone: phone || null,
        address: address || null,
      })
      .select()
      .single()

    if (tenantError) throw tenantError

    let userId: string
    let existingUser: any = null

    // If user_id provided, use existing user
    if (user_id) {
      // Verify user exists
      const { data: userData, error: userError } = await supabaseClient.auth.admin.getUserById(user_id)
      if (userError || !userData.user) {
        throw new Error('User not found')
      }
      userId = user_id
      existingUser = userData.user
    } else if (email) {
      // Check if user with email already exists - prevent duplicates
      const { data: existingUsers } = await supabaseClient.auth.admin.listUsers()
      const foundUser = existingUsers?.users.find(u => u.email?.toLowerCase() === email.toLowerCase())

      if (foundUser) {
        // Check if user is already linked to a tenant
        const { data: existingTenantUser } = await supabaseClient
          .from('tenant_users')
          .select('tenant_id')
          .eq('user_id', foundUser.id)
          .single()
        
        if (existingTenantUser) {
          return new Response(
            JSON.stringify({ 
              error: 'A user with this email already exists and is linked to a tenant. Please use "Select existing user" instead.' 
            }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          )
        }
        
        userId = foundUser.id
        existingUser = foundUser
      } else {
        // Create new user
        const { data: newUser, error: userError } = await supabaseClient.auth.admin.createUser({
          email,
          email_confirm: true,
          user_metadata: {
            name: tenant_name,
          },
        })

        if (userError) throw userError
        if (!newUser.user) throw new Error('Failed to create user')
        userId = newUser.user.id
      }
    } else {
      throw new Error('Must provide either email or user_id')
    }

    // Link user to tenant
    const { error: linkError } = await supabaseClient
      .from('tenant_users')
      .insert({
        tenant_id: tenant.id,
        user_id: userId,
        role: 'owner',
      })

    if (linkError && !linkError.message.includes('duplicate')) {
      throw linkError
    }

    // Get user email for invitation
    const userEmail = email || existingUser?.email || ''
    
    // Create invitations for plans (can have both subscription and one-time)
    let invitationUrl = null
    
    // Create invitation with the primary plan (subscription takes priority, or first one-time)
    const primaryPlanId = subscription_plan_id || one_time_plan_id
    if (primaryPlanId && userEmail) {
      const invitationToken = crypto.randomUUID()
      const { data: invitation } = await supabaseClient
        .from('tenant_invitations')
        .insert({
          tenant_id: tenant.id,
          email: userEmail,
          name: tenant_name,
          phone: phone || null,
          address: address || null,
          plan_id: primaryPlanId, // Primary plan for invitation
          invitation_token: invitationToken,
          created_by: adminUser.id,
        })
        .select()
        .single()

      const appUrl = Deno.env.get('NEXT_PUBLIC_APP_URL') || 'http://localhost:3000'
      invitationUrl = `${appUrl}/invite/${invitationToken}`

      // Store subscription plan in tenant_billing if provided
      if (subscription_plan_id) {
        await supabaseClient
          .from('tenant_billing')
          .upsert({
            tenant_id: tenant.id,
            plan_id: subscription_plan_id,
            status: 'inactive', // Will be activated after payment
          })
      }

      // For one-time payments, we'll create a separate invitation or handle in the payment flow
      // Store one-time plan info in tenant_invitations metadata or create a separate record
      // The user will see both plans when they accept the invitation
      if (one_time_plan_id && one_time_plan_id !== primaryPlanId) {
        // Create a second invitation for the one-time payment, or store in a separate table
        // For simplicity, we'll create another invitation record
        const oneTimeToken = crypto.randomUUID()
        await supabaseClient
          .from('tenant_invitations')
          .insert({
            tenant_id: tenant.id,
            email: userEmail,
            name: tenant_name,
            phone: phone || null,
            address: address || null,
            plan_id: one_time_plan_id,
            invitation_token: oneTimeToken,
            created_by: adminUser.id,
          })
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        tenant_id: tenant.id,
        user_id: userId,
        invitation_url: invitationUrl,
        subscription_plan_id: subscription_plan_id || null,
        one_time_plan_id: one_time_plan_id || null,
        message: existingUser 
          ? 'Tenant created! User already exists and has been linked.'
          : 'Tenant and user created successfully!'
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (error) {
    console.error('Create tenant error:', error)
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
