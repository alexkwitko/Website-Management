# Row Level Security (RLS) Documentation

## Overview

RLS ensures hard tenant isolation at the database level. Even if application code has bugs, tenants cannot access each other's data.

## How It Works

### 1. Tenant Context

**For Portal Users (JWT-based):**
- User logs in via Supabase Auth
- JWT contains `user_id`
- `tenant_users` table maps `user_id` → `tenant_id`
- RLS policies check: `tenant_id IN (SELECT tenant_id FROM tenant_users WHERE user_id = auth.uid())`

**For Public API (API Key-based):**
- Edge Functions use service role (bypasses RLS)
- Application code enforces tenant filtering
- Always filter by `tenant_id` in WHERE clauses

### 2. Helper Functions

**`current_tenant_id()`**
- Returns tenant_id from JWT claims
- Used in RLS policies for portal users

**`is_super_admin()`**
- Checks if user is in `platform_users` with role `super_admin`
- Allows reading all tenants (for support)

**`is_tenant_owner_or_admin(tenant_id)`**
- Checks if user has owner/admin role for specific tenant
- Used for write operations

## Policy Examples

### Read Policy (Tenant Isolation)

```sql
CREATE POLICY "Tenants viewable by members"
ON tenants FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM tenant_users
    WHERE tenant_id = tenants.id
    AND user_id = auth.uid()
  )
  OR is_super_admin()
);
```

This allows:
- Users to see tenants they belong to
- Super admin to see all tenants

### Write Policy (Role-Based)

```sql
CREATE POLICY "Tenant billing updatable by owner/admin"
ON tenant_billing FOR UPDATE
TO authenticated
USING (is_tenant_owner_or_admin(tenant_id))
WITH CHECK (is_tenant_owner_or_admin(tenant_id));
```

This allows:
- Only owner/admin to update billing
- Prevents editors/viewers from modifying billing

## Service Role Usage

**Edge Functions use service role:**
- Bypasses RLS automatically
- **MUST** filter by `tenant_id` in application code
- Example:
  ```typescript
  const { data } = await supabase
    .from('payments')
    .select('*')
    .eq('tenant_id', resolvedTenantId) // CRITICAL: Always filter
  ```

## Testing RLS

### Test as Regular User

```sql
-- Set JWT claim (in Supabase SQL editor)
SET request.jwt.claim.sub = 'user-uuid-here';

-- Try to access another tenant's data (should fail)
SELECT * FROM payments WHERE tenant_id = 'other-tenant-id';
```

### Test as Super Admin

```sql
-- Add user to platform_users
INSERT INTO platform_users (user_id, role) 
VALUES ('user-uuid', 'super_admin');

-- Now user can see all tenants
SELECT * FROM tenants;
```

## Best Practices

1. **Always include `tenant_id` in WHERE clauses** (even with service role)
2. **Use RLS for portal users** (JWT-based access)
3. **Use application-level checks for Edge Functions** (service role)
4. **Test policies** with different user roles
5. **Log super admin access** for audit

## Common Issues

**"Permission denied" errors:**
- Check if user is in `tenant_users` table
- Verify JWT is valid and contains user_id
- Check if RLS is enabled on table

**"Can't see my data":**
- Verify `tenant_id` matches in `tenant_users`
- Check if user has correct role
- Ensure RLS policy allows the operation
