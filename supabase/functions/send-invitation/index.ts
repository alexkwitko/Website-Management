/**
 * Send Tenant Invitation Email
 * POST /functions/v1/send-invitation
 * 
 * Requires: Super admin authentication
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
    const { data: { user }, error: authError } = await supabaseClient.auth.getUser(token)

    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: 'Invalid authentication' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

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

    const { invitation_id } = await req.json()

    if (!invitation_id) {
      return new Response(
        JSON.stringify({ error: 'Missing invitation_id' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Get invitation details
    const { data: invitation, error: invError } = await supabaseClient
      .from('tenant_invitations')
      .select(`
        id,
        email,
        name,
        invitation_token,
        tenants (name),
        plans (name)
      `)
      .eq('id', invitation_id)
      .single()

    if (invError || !invitation) {
      return new Response(
        JSON.stringify({ error: 'Invitation not found' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Generate invitation URL
    const appUrl = Deno.env.get('NEXT_PUBLIC_APP_URL') || 'http://localhost:3000'
    const inviteUrl = `${appUrl}/invite/${invitation.invitation_token}`

    // TODO: Send email via Supabase email or external service
    // For now, we'll just log it and add to notifications queue
    const tenantName = (invitation.tenants as any)?.name || 'your organization'
    const planName = (invitation.plans as any)?.name || 'selected plan'

    // Add to notifications queue
    await supabaseClient
      .from('notifications')
      .insert({
        channel: 'email',
        to: invitation.email,
        subject: `Invitation to join ${tenantName}`,
        message: `
Hello ${invitation.name || invitation.email},

You have been invited to join ${tenantName} on LUX-HUB.

${invitation.plans ? `You've been assigned the ${planName} plan.` : ''}

Click the link below to accept your invitation and set up your account:
${inviteUrl}

This invitation will expire in 7 days.

If you didn't expect this invitation, you can safely ignore this email.

Best regards,
LUX-HUB Team
        `.trim(),
      })

    return new Response(
      JSON.stringify({ 
        success: true,
        invite_url: inviteUrl,
        message: 'Invitation email queued for delivery'
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
