/**
 * Notify Super Admins of New User Registration
 * This function should be called via a database webhook or trigger
 * POST /functions/v1/notify-new-user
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

    const { user_id, email } = await req.json()

    if (!user_id || !email) {
      return new Response(
        JSON.stringify({ error: 'Missing user_id or email' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Get all super admins
    const { data: superAdmins } = await supabaseClient
      .from('platform_users')
      .select('user_id')
      .eq('role', 'super_admin')

    if (superAdmins && superAdmins.length > 0) {
      // Create notifications for each super admin
      const notifications = superAdmins.map(admin => ({
        tenant_id: null, // Platform-level notification
        channel: 'email' as const,
        "to": admin.user_id,
        subject: 'New User Registration',
        message: `A new user has registered on the platform:\n\nEmail: ${email}\nUser ID: ${user_id}\n\nPlease review and assign them to a tenant if needed.`,
        status: 'queued' as const,
      }))

      await supabaseClient
        .from('notifications')
        .insert(notifications)
    }

    return new Response(
      JSON.stringify({ success: true, message: 'Notifications sent to super admins' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (error) {
    console.error('Notify new user error:', error)
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
