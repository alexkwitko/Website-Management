-- Create invoices table for billing history
CREATE TABLE IF NOT EXISTS invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invoice_number TEXT NOT NULL UNIQUE, -- Format: INV-YYYYMMDD-XXXX
  stripe_invoice_id TEXT, -- Stripe invoice ID if from Stripe
  stripe_payment_intent_id TEXT, -- Stripe payment intent ID
  plan_id UUID REFERENCES plans(id),
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'usd',
  tax_cents INTEGER DEFAULT 0,
  total_cents INTEGER NOT NULL, -- amount + tax
  status TEXT NOT NULL CHECK (status IN ('draft', 'pending', 'paid', 'failed', 'void')),
  invoice_date TIMESTAMPTZ NOT NULL DEFAULT now(),
  due_date TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  billing_type TEXT NOT NULL CHECK (billing_type IN ('subscription', 'one_time')),
  period_start TIMESTAMPTZ, -- For subscription invoices
  period_end TIMESTAMPTZ, -- For subscription invoices
  pdf_url TEXT, -- URL to stored PDF invoice
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_invoices_tenant ON invoices(tenant_id);
CREATE INDEX idx_invoices_tenant_status ON invoices(tenant_id, status);
CREATE INDEX idx_invoices_invoice_number ON invoices(invoice_number);
CREATE INDEX idx_invoices_stripe_invoice ON invoices(stripe_invoice_id);
CREATE INDEX idx_invoices_created ON invoices(tenant_id, created_at DESC);

-- Function to generate invoice number
CREATE OR REPLACE FUNCTION generate_invoice_number()
RETURNS TEXT AS $$
DECLARE
  date_part TEXT;
  sequence_num INTEGER;
  invoice_num TEXT;
BEGIN
  date_part := TO_CHAR(now(), 'YYYYMMDD');
  
  -- Get the next sequence number for today
  SELECT COALESCE(MAX(CAST(SUBSTRING(invoice_number FROM 15) AS INTEGER)), 0) + 1
  INTO sequence_num
  FROM invoices
  WHERE invoice_number LIKE 'INV-' || date_part || '-%';
  
  invoice_num := 'INV-' || date_part || '-' || LPAD(sequence_num::TEXT, 4, '0');
  RETURN invoice_num;
END;
$$ LANGUAGE plpgsql;

-- Trigger to auto-generate invoice number
CREATE OR REPLACE FUNCTION set_invoice_number()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.invoice_number IS NULL OR NEW.invoice_number = '' THEN
    NEW.invoice_number := generate_invoice_number();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER set_invoice_number_trigger
  BEFORE INSERT ON invoices
  FOR EACH ROW
  EXECUTE FUNCTION set_invoice_number();

-- Trigger for updated_at
CREATE TRIGGER update_invoices_updated_at BEFORE UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- RLS for invoices
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;

-- Tenants can view their own invoices
CREATE POLICY "Tenants can view their own invoices"
  ON invoices FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM tenant_users
      WHERE tenant_id = invoices.tenant_id
      AND user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM platform_users
      WHERE user_id = auth.uid()
      AND role = 'super_admin'
    )
  );

-- Super admin can manage all invoices
CREATE POLICY "Super admin can manage invoices"
  ON invoices FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM platform_users
      WHERE user_id = auth.uid()
      AND role = 'super_admin'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM platform_users
      WHERE user_id = auth.uid()
      AND role = 'super_admin'
    )
  );
