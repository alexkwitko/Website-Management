/**
 * Generate Invoice PDF
 * POST /functions/v1/generate-invoice
 * 
 * Generates a PDF invoice for a given invoice ID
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
    
    // Use anon key client to verify JWT
    const anonClient = createClient(supabaseUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    })
    
    const { data: { user }, error: authError } = await anonClient.auth.getUser(token)

    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: 'Invalid authentication' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Use service role client for database operations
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

    const { invoice_id } = await req.json()

    if (!invoice_id) {
      return new Response(
        JSON.stringify({ error: 'Missing invoice_id' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Get invoice with tenant and plan info
    const { data: invoice, error: invoiceError } = await supabaseClient
      .from('invoices')
      .select(`
        *,
        tenants (id, name, domain, phone, address),
        plans (id, name, billing_type)
      `)
      .eq('id', invoice_id)
      .single()

    if (invoiceError || !invoice) {
      return new Response(
        JSON.stringify({ error: 'Invoice not found' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Verify user has access (tenant member or super admin)
    const { data: platformUser } = await supabaseClient
      .from('platform_users')
      .select('role')
      .eq('user_id', user.id)
      .single()

    const isSuperAdmin = platformUser?.role === 'super_admin'

    if (!isSuperAdmin) {
      const { data: tenantUser } = await supabaseClient
        .from('tenant_users')
        .select('tenant_id')
        .eq('user_id', user.id)
        .eq('tenant_id', invoice.tenant_id)
        .single()

      if (!tenantUser) {
        return new Response(
          JSON.stringify({ error: 'Access denied' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
    }

    // Generate HTML invoice
    const html = generateInvoiceHTML(invoice)

    // For now, return HTML. In production, you'd convert to PDF using a service like:
    // - Puppeteer/Playwright
    // - PDFKit
    // - A third-party service like PDFShift, DocRaptor, etc.
    
    return new Response(html, {
      headers: {
        ...corsHeaders,
        'Content-Type': 'text/html',
      }
    })
  } catch (error) {
    console.error('Generate invoice error:', error)
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})

function generateInvoiceHTML(invoice: any): string {
  const tenant = invoice.tenants
  const plan = invoice.plans
  const invoiceDate = new Date(invoice.invoice_date).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  })
  const dueDate = invoice.due_date 
    ? new Date(invoice.due_date).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric'
      })
    : null

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Invoice ${invoice.invoice_number}</title>
  <style>
    body {
      font-family: Arial, sans-serif;
      max-width: 800px;
      margin: 0 auto;
      padding: 20px;
      color: #333;
    }
    .header {
      display: flex;
      justify-content: space-between;
      margin-bottom: 40px;
      border-bottom: 2px solid #333;
      padding-bottom: 20px;
    }
    .invoice-title {
      font-size: 32px;
      font-weight: bold;
    }
    .invoice-number {
      font-size: 18px;
      color: #666;
    }
    .company-info {
      margin-top: 20px;
    }
    .billing-info {
      display: flex;
      justify-content: space-between;
      margin: 40px 0;
    }
    .bill-to {
      flex: 1;
    }
    .invoice-details {
      flex: 1;
      text-align: right;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 30px 0;
    }
    th, td {
      padding: 12px;
      text-align: left;
      border-bottom: 1px solid #ddd;
    }
    th {
      background-color: #f5f5f5;
      font-weight: bold;
    }
    .total-row {
      font-weight: bold;
      font-size: 18px;
    }
    .footer {
      margin-top: 40px;
      padding-top: 20px;
      border-top: 1px solid #ddd;
      color: #666;
      font-size: 12px;
    }
    .status {
      display: inline-block;
      padding: 4px 12px;
      border-radius: 4px;
      font-size: 12px;
      font-weight: bold;
      text-transform: uppercase;
    }
    .status-paid {
      background-color: #d4edda;
      color: #155724;
    }
    .status-pending {
      background-color: #fff3cd;
      color: #856404;
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="invoice-title">INVOICE</div>
      <div class="invoice-number">${invoice.invoice_number}</div>
    </div>
    <div class="company-info">
      <strong>LUX-HUB</strong><br>
      Billing Department<br>
      support@lux-hub.com
    </div>
  </div>

  <div class="billing-info">
    <div class="bill-to">
      <strong>Bill To:</strong><br>
      ${tenant.name}<br>
      ${tenant.domain ? tenant.domain + '<br>' : ''}
      ${tenant.address ? tenant.address.replace(/\n/g, '<br>') + '<br>' : ''}
      ${tenant.phone ? tenant.phone : ''}
    </div>
    <div class="invoice-details">
      <strong>Invoice Date:</strong> ${invoiceDate}<br>
      ${dueDate ? `<strong>Due Date:</strong> ${dueDate}<br>` : ''}
      <strong>Status:</strong> 
      <span class="status status-${invoice.status}">${invoice.status}</span>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th>Description</th>
        <th style="text-align: right;">Amount</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>
          ${plan ? plan.name : 'Service'} - ${invoice.billing_type === 'subscription' ? 'Subscription' : 'One-time Payment'}
          ${invoice.period_start && invoice.period_end ? `<br><small>Period: ${new Date(invoice.period_start).toLocaleDateString()} - ${new Date(invoice.period_end).toLocaleDateString()}</small>` : ''}
        </td>
        <td style="text-align: right;">$${(invoice.amount_cents / 100).toFixed(2)}</td>
      </tr>
      ${invoice.tax_cents > 0 ? `
      <tr>
        <td>Tax</td>
        <td style="text-align: right;">$${(invoice.tax_cents / 100).toFixed(2)}</td>
      </tr>
      ` : ''}
      <tr class="total-row">
        <td>Total</td>
        <td style="text-align: right;">$${(invoice.total_cents / 100).toFixed(2)} ${invoice.currency.toUpperCase()}</td>
      </tr>
    </tbody>
  </table>

  ${invoice.paid_at ? `
  <div style="margin-top: 30px; padding: 15px; background-color: #d4edda; border-radius: 4px;">
    <strong>Payment Received:</strong> ${new Date(invoice.paid_at).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    })}
  </div>
  ` : ''}

  <div class="footer">
    <p>Thank you for your business!</p>
    <p>If you have any questions about this invoice, please contact support@lux-hub.com</p>
  </div>
</body>
</html>
  `
}
