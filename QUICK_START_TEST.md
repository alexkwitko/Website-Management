# Quick Start: Run Comprehensive E2E Test

## 🚨 IMPORTANT: Fix RLS Issue First!

Before running tests, **apply the RLS fix** to prevent 500 errors:

### Option 1: Via Supabase Dashboard (Recommended)
1. Go to Supabase Dashboard → SQL Editor
2. Copy and paste the contents of `supabase/migrations/014_fix_tenant_users_rls_recursion.sql`
3. Click "Run"

### Option 2: Via Supabase CLI
```bash
cd /Users/alexkwitko/Documents/Apps/LUX-HUB
supabase db push
```

### Option 3: Quick Fix (Temporary)
If you need immediate fix, run this SQL:
```sql
DROP POLICY IF EXISTS "Tenant users viewable by members" ON tenant_users;

CREATE POLICY "Tenant users viewable by members"
  ON tenant_users FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR is_super_admin()
  );
```

## 🧪 Run the Comprehensive Test

```bash
cd frontend
npx playwright test comprehensive-e2e.spec.ts --ui
```

This will:
- ✅ Create a tenant with test email
- ✅ Assign subscription and one-time plans
- ✅ Verify admin portal
- ✅ Verify tenant portal (after manual login)
- ✅ Check billing records
- ✅ Check invoices
- ✅ Check notifications
- ✅ Test refund functionality
- ✅ Provide instructions for recurring payment testing

## 📝 What to Expect

### Automated (No Manual Intervention)
- Admin login
- Tenant creation
- Admin portal verification
- Billing records check
- Notifications check
- Refund functionality check

### Manual Steps Required
1. **Tenant Login**: User needs to set password via invitation email
   - Check email for invitation link
   - Set password
   - Log in as tenant
   
2. **Payment Setup**: Stripe Checkout requires browser interaction
   - Click payment setup button
   - Enter test card: `4242 4242 4242 4242`
   - Complete checkout

3. **Recurring Payment Testing**: Use Stripe CLI
   ```bash
   cd frontend/tests
   ./test-recurring-payments.sh
   ```

## 🔍 Verify Results

After test completes, check:

1. **Database**:
   ```sql
   SELECT * FROM tenants WHERE name LIKE 'E2E Test%';
   SELECT * FROM payments WHERE tenant_id = '...';
   SELECT * FROM invoices WHERE tenant_id = '...';
   SELECT * FROM notifications WHERE metadata->>'tenant_name' LIKE 'E2E Test%';
   ```

2. **Admin Portal**: `/admin/tenants`
   - Tenant should appear in list
   - Tenant detail page should show billing info
   - Payment history should be visible

3. **Tenant Portal**: `/tenant/dashboard` (after login)
   - Dashboard loads
   - Billing page shows plans
   - Settings page accessible

## 🐛 Troubleshooting

**Test fails at step 1 (Admin Login)**:
- Check credentials: `alexkwitko@gmail.com` / `Mestre@2214`
- Verify user has super_admin role in `platform_users` table

**Test fails at step 3 (Tenant Creation)**:
- Check RLS fix has been applied
- Verify plans exist in database
- Check browser console for errors
- See screenshot in `test-results/` folder

**App shows 500 error**:
- RLS recursion issue not fixed
- Apply migration `014_fix_tenant_users_rls_recursion.sql`
- Restart frontend server

**No refund buttons visible**:
- Need successful payments first
- Complete payment setup manually
- Check payment status in database

## 📚 Full Documentation

See `frontend/tests/TEST_GUIDE.md` for comprehensive documentation.

## ✅ Ready to Test?

1. ✅ RLS fix applied
2. ✅ Frontend running (`npm run dev`)
3. ✅ Test plans exist ($50/month, $1500 one-time)
4. ✅ Admin credentials ready
5. ✅ Stripe keys configured (for payment testing)

Run: `npx playwright test comprehensive-e2e.spec.ts --ui`
