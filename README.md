# LUX-HUB

Multi-tenant SaaS platform for website management, AI-powered chat, blog generation, and booking automation.

## Architecture

- **Supabase**: Single project with hard tenant isolation via RLS
- **Stripe**: Billing and subscription management
- **Edge Functions**: Tenant-safe API layer
- **n8n**: Automation workflows (billing alerts, indexing, booking)
- **Frontend**: Tenant portal + Super Admin portal (Next.js)

## Phase 1: Billing + Auth + Tenant Portal

Phase 1 focuses on:
- Billing system (Stripe Checkout, Customer Portal, webhooks)
- Authentication (Supabase Auth with tenant users)
- Basic tenant portal (billing management, settings)
- Super Admin portal (tenant oversight)

## Quick Start

### Prerequisites

- Node.js 18+
- Supabase CLI
- Stripe account
- n8n instance (optional for Phase 1)

### Setup

1. Clone repository
2. Copy `env.example` to `.env` and fill in values
3. Run Supabase migrations: `supabase db reset`
4. Deploy Edge Functions: `supabase functions deploy`
5. Install frontend dependencies: `cd frontend && npm install`
6. Start development: `cd frontend && npm run dev`

## Documentation

- [Architecture](./docs/ARCHITECTURE.md)
- [Billing System](./docs/BILLING.md)
- [RLS Policies](./docs/RLS.md)
- [Deployment Guide](./docs/DEPLOYMENT.md)

## License

Proprietary
# Website-Management
