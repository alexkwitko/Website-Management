# LUX-HUB Architecture

## Overview

LUX-HUB is a multi-tenant SaaS platform that provides website management, AI-powered chat, blog generation, and booking automation for businesses.

## Core Components

### 1. Supabase (Backend)

**Single Project, Multi-tenant Architecture**
- One Supabase project serves all tenants
- Hard tenant isolation via Row Level Security (RLS)
- PostgreSQL with pgvector extension (for future RAG)
- Supabase Auth for user authentication
- Storage for media files (blog images, uploads)

**Key Tables:**
- `tenants` - Business/site tenants
- `tenant_billing` - Billing state per tenant
- `tenant_users` - Tenant membership + roles
- `plans` - Subscription plans
- `payments` - Payment ledger
- `billing_events` - Audit trail

### 2. Edge Functions (API Layer)

**Tenant-Safe API Endpoints:**
- `/billing-checkout-session` - Create Stripe Checkout
- `/billing-portal` - Customer Portal link
- `/billing-stripe-webhook` - Handle Stripe events
- Future: `/chat`, `/blog/*`, `/ingest/*`, `/booking/*`

**Security:**
- Resolve tenant from API key or JWT
- Check billing status before allowing access
- Enforce role permissions
- Service role bypasses RLS (with application-level tenant filtering)

### 3. Stripe (Billing)

**Integration Points:**
- Checkout Sessions for new subscriptions
- Customer Portal for subscription management
- Webhooks for real-time billing updates

**Webhook Events Handled:**
- `checkout.session.completed`
- `customer.subscription.created/updated/deleted`
- `invoice.payment_succeeded`
- `invoice.payment_failed`

### 4. n8n (Automation)

**Workflows:**
- Daily billing alerts (past due, grace ending, period ending)
- Immediate alerts on payment failures
- Future: Site indexing, blog generation, booking automation

### 5. Frontend (Tenant Portal + Admin)

**Tech Stack:**
- Next.js 14+ (App Router)
- React
- Tailwind CSS
- Supabase Auth helpers

**Portals:**
- **Tenant Portal**: Billing, settings, future: blogs, chat logs
- **Super Admin Portal**: Tenant management, billing oversight

## Data Flow

### Typical Request Flow

1. **User visits tenant site** → Chatbot/form calls Edge Function with tenant key
2. **Edge Function resolves tenant** → Checks billing status → Reads tenant-scoped data
3. **If needed** → Edge Function triggers n8n webhook for heavy workflows
4. **All writes** → Go to Supabase with strict RLS enforcement

### Billing Flow

1. **Tenant subscribes** → Frontend calls `/billing-checkout-session`
2. **Stripe Checkout** → User completes payment
3. **Webhook received** → `/billing-stripe-webhook` updates `tenant_billing`
4. **Access granted** → Tenant can use platform features
5. **Payment fails** → Status set to `past_due`, grace period starts
6. **Alerts sent** → n8n workflow notifies tenant owner + admin

## Tenancy Model

### Isolation Strategy

**Every row includes `tenant_id`:**
- All tenant-scoped tables have `tenant_id UUID`
- RLS policies enforce: `tenant_id = current_tenant_id()`
- Service role queries must filter by `tenant_id` in application code

### Enforcement Layers

1. **Edge Functions**: Resolve tenant, check billing, check roles
2. **RLS Policies**: Database-level isolation (can't be bypassed by bugs)
3. **Super Admin**: Can read all tenants (for support/debugging)

## Security

- **Tenant Isolation**: RLS + application-level checks
- **API Keys**: Stored as hashes in `tenant_api_keys` table
- **Stripe Webhooks**: Signature verification required
- **Grace Period**: 7 days after payment failure before cutoff
- **Audit Trail**: All billing events logged in `billing_events`

## Future Phases

- **Phase 2**: RAG (website indexing, embeddings, chat)
- **Phase 3**: Blog generation with AI
- **Phase 4**: Booking automation
- **Phase 5**: Advanced analytics and reporting
