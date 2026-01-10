/**
 * Access Control Helper for Edge Functions
 * Enforces tenant isolation, billing status, and role permissions
 */

import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'

interface AccessCheckResult {
  allowed: boolean
  tenantId?: string
  error?: string
  statusCode?: number
}

interface BillingStatus {
  status: string
  graceUntil?: string | null
}

/**
 * Resolve tenant from API key or JWT
 */
export async function resolveTenant(
  supabase: SupabaseClient,
  apiKey?: string,
  userId?: string
): Promise<{ tenantId: string | null; error?: string }> {
  // If API key provided, look up tenant
  if (apiKey) {
    // TODO: Implement API key lookup from tenant_api_keys table
    // For now, return error
    return { tenantId: null, error: 'API key authentication not yet implemented' }
  }

  // If user ID provided, get tenant from tenant_users
  if (userId) {
    const { data, error } = await supabase
      .from('tenant_users')
      .select('tenant_id')
      .eq('user_id', userId)
      .limit(1)
      .single()

    if (error || !data) {
      return { tenantId: null, error: 'User not associated with any tenant' }
    }

    return { tenantId: data.tenant_id }
  }

  return { tenantId: null, error: 'No authentication provided' }
}

/**
 * Check billing status - allow if active/trialing OR past_due within grace period
 */
export async function checkBillingStatus(
  supabase: SupabaseClient,
  tenantId: string
): Promise<{ allowed: boolean; billing?: BillingStatus; error?: string }> {
  const { data, error } = await supabase
    .from('tenant_billing')
    .select('status, grace_until')
    .eq('tenant_id', tenantId)
    .single()

  if (error || !data) {
    return { allowed: false, error: 'Billing record not found' }
  }

  const status = data.status
  const graceUntil = data.grace_until

  // Allow if active or trialing (per Stripe docs)
  if (status === 'active' || status === 'trialing') {
    return { allowed: true, billing: { status, graceUntil } }
  }

  // Allow if incomplete (customer has 23 hours to pay per Stripe docs)
  // https://docs.stripe.com/billing/subscriptions/overview#subscription-statuses
  if (status === 'incomplete') {
    return { allowed: true, billing: { status, graceUntil } }
  }

  // Allow if canceled_at_period_end (still active until period ends)
  if (status === 'canceled_at_period_end') {
    return { allowed: true, billing: { status, graceUntil } }
  }

  // Allow if past_due but within grace period
  if (status === 'past_due' && graceUntil) {
    const graceDate = new Date(graceUntil)
    const now = new Date()
    if (now < graceDate) {
      return { allowed: true, billing: { status, graceUntil } }
    }
  }

  // Block for: incomplete_expired, unpaid, canceled, paused, inactive
  return {
    allowed: false,
    billing: { status, graceUntil },
    error: status === 'incomplete_expired' 
      ? 'Payment failed. Please update your payment method to continue.'
      : status === 'unpaid'
      ? 'Payment required. Please update your billing to continue.'
      : status === 'paused'
      ? 'Subscription paused. Please add a payment method to resume.'
      : 'Billing inactive or past due. Please update billing to continue.'
  }
}

/**
 * Check user role permissions
 */
export async function checkRole(
  supabase: SupabaseClient,
  tenantId: string,
  userId: string,
  requiredRoles: string[] = ['owner', 'admin']
): Promise<{ allowed: boolean; role?: string; error?: string }> {
  const { data, error } = await supabase
    .from('tenant_users')
    .select('role')
    .eq('tenant_id', tenantId)
    .eq('user_id', userId)
    .single()

  if (error || !data) {
    return { allowed: false, error: 'User not found in tenant' }
  }

  const hasRole = requiredRoles.includes(data.role)
  return {
    allowed: hasRole,
    role: data.role,
    error: hasRole ? undefined : `Requires role: ${requiredRoles.join(' or ')}`
  }
}

/**
 * Comprehensive access check for Edge Functions
 */
export async function checkAccess(
  supabase: SupabaseClient,
  options: {
    apiKey?: string
    userId?: string
    requireBilling?: boolean
    requireRoles?: string[]
  }
): Promise<AccessCheckResult> {
  const { apiKey, userId, requireBilling = true, requireRoles } = options

  // Resolve tenant
  const { tenantId, error: tenantError } = await resolveTenant(supabase, apiKey, userId)
  if (!tenantId || tenantError) {
    return {
      allowed: false,
      error: tenantError || 'Tenant not found',
      statusCode: 401
    }
  }

  // Check billing if required
  if (requireBilling) {
    const { allowed, error: billingError } = await checkBillingStatus(supabase, tenantId)
    if (!allowed) {
      return {
        allowed: false,
        tenantId,
        error: billingError || 'Billing check failed',
        statusCode: 402 // Payment Required
      }
    }
  }

  // Check role if required
  if (requireRoles && userId) {
    const { allowed, error: roleError } = await checkRole(supabase, tenantId, userId, requireRoles)
    if (!allowed) {
      return {
        allowed: false,
        tenantId,
        error: roleError || 'Insufficient permissions',
        statusCode: 403
      }
    }
  }

  return {
    allowed: true,
    tenantId
  }
}

/**
 * Create error response for access denied
 */
export function accessDeniedResponse(result: AccessCheckResult) {
  return new Response(
    JSON.stringify({
      error: result.error || 'Access denied',
      code: result.statusCode === 402 ? 'billing_inactive' : 'access_denied'
    }),
    {
      status: result.statusCode || 403,
      headers: { 'Content-Type': 'application/json' }
    }
  )
}
