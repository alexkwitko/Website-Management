-- Add refund support to payments table
-- Allow 'refunded' status and add refund tracking fields

-- Update payments status constraint to include 'refunded'
ALTER TABLE payments
DROP CONSTRAINT IF EXISTS payments_status_check;

ALTER TABLE payments
ADD CONSTRAINT payments_status_check 
CHECK (status IN ('succeeded', 'failed', 'pending', 'refunded'));

-- Add refund tracking fields if they don't exist
DO $$ 
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_name = 'payments' AND column_name = 'refunded_at'
  ) THEN
    ALTER TABLE payments ADD COLUMN refunded_at TIMESTAMPTZ;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_name = 'payments' AND column_name = 'refund_amount_cents'
  ) THEN
    ALTER TABLE payments ADD COLUMN refund_amount_cents INTEGER;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_name = 'payments' AND column_name = 'stripe_refund_id'
  ) THEN
    ALTER TABLE payments ADD COLUMN stripe_refund_id TEXT;
  END IF;
END $$;

-- Update invoices status constraint to include 'refunded'
ALTER TABLE invoices
DROP CONSTRAINT IF EXISTS invoices_status_check;

ALTER TABLE invoices
ADD CONSTRAINT invoices_status_check 
CHECK (status IN ('draft', 'pending', 'paid', 'failed', 'void', 'refunded'));

-- Add refund tracking fields to invoices if they don't exist
DO $$ 
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_name = 'invoices' AND column_name = 'refunded_at'
  ) THEN
    ALTER TABLE invoices ADD COLUMN refunded_at TIMESTAMPTZ;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_name = 'invoices' AND column_name = 'refund_amount_cents'
  ) THEN
    ALTER TABLE invoices ADD COLUMN refund_amount_cents INTEGER;
  END IF;
END $$;

-- Create index for refund tracking
CREATE INDEX IF NOT EXISTS idx_payments_refunded ON payments(tenant_id, refunded_at) WHERE refunded_at IS NOT NULL;
