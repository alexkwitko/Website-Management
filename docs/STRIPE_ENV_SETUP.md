# Setting Up Stripe Environment Variables

## Problem
If you see the error: "You did not provide an API key", it means the Stripe secret key is not configured in your Supabase Edge Functions.

## Solution

### Step 1: Get Your Stripe Secret Key
1. Go to [Stripe Dashboard](https://dashboard.stripe.com/apikeys)
2. Copy your **Secret Key** (starts with `sk_test_` for test mode or `sk_live_` for live mode)

### Step 2: Set Environment Variable in Supabase

#### Option A: Using Supabase Dashboard (Recommended)
1. Go to your Supabase project: https://supabase.com/dashboard/project/YOUR_PROJECT_ID
2. Navigate to **Edge Functions** in the left sidebar
3. Click on **Settings** (gear icon)
4. Scroll down to **Secrets** section
5. Click **Add Secret**
6. Add:
   - **Name**: `STRIPE_SECRET_KEY`
   - **Value**: Your Stripe secret key (e.g., `sk_test_...`)
7. Click **Save**

#### Option B: Using Supabase CLI
```bash
cd /Users/alexkwitko/Documents/Apps/LUX-HUB
npx supabase secrets set STRIPE_SECRET_KEY=sk_test_YOUR_KEY_HERE --project-ref sqrktyyzfsziboynnhyt
```

### Step 3: Verify
After setting the secret, redeploy your Edge Functions or wait a few minutes for the change to propagate.

### Required Environment Variables
Make sure these are set in Supabase Edge Functions:
- `STRIPE_SECRET_KEY` - Your Stripe secret key (required)
- `STRIPE_WEBHOOK_SECRET` - For webhook verification (optional, but recommended)
- `SUPABASE_URL` - Your Supabase project URL (auto-set)
- `SUPABASE_SERVICE_ROLE_KEY` - Service role key (auto-set)
- `SUPABASE_ANON_KEY` - Anon key (auto-set)

## Testing
After setting the secret, try syncing a plan again. The error should be resolved.
