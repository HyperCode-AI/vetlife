-- =============================================================================
-- Migration: Add Invoice Percentage Discounts & Admin Quotes Module
-- Date: 2026-12-21
-- Idempotent: safe to run multiple times
-- =============================================================================

-- 1. Invoice discount columns (discounts apply ONLY on Invoices, never on orders/quotes)
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS subtotal_amount NUMERIC(10,2) NOT NULL DEFAULT 0.00;

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS discount_percent NUMERIC(5,2) NOT NULL DEFAULT 0.00;

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(10,2) NOT NULL DEFAULT 0.00;

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS discount_reason TEXT NOT NULL DEFAULT '';

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES public.users(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_invoices_discount_percent_range'
  ) THEN
    ALTER TABLE public.invoices
      ADD CONSTRAINT chk_invoices_discount_percent_range
      CHECK (discount_percent >= 0 AND discount_percent <= 100);
  END IF;
END $$;

-- Backfill subtotal_amount for legacy invoices that had no discount
UPDATE public.invoices
SET subtotal_amount = total_amount
WHERE subtotal_amount = 0
  AND total_amount > 0
  AND discount_percent = 0;

-- 2. Quotes (Orçamentos — Admin Only)
CREATE TABLE IF NOT EXISTS public.quotes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  quote_number VARCHAR(40) NOT NULL UNIQUE,
  vet_id UUID REFERENCES public.vets(id) ON DELETE SET NULL,
  price_table_id UUID REFERENCES public.price_tables(id) ON DELETE SET NULL,
  client_name VARCHAR(150) NOT NULL DEFAULT '',
  clinic_name VARCHAR(150) NOT NULL DEFAULT '',
  phone VARCHAR(40) NOT NULL DEFAULT '',
  email VARCHAR(150) NOT NULL DEFAULT '',
  patient_name VARCHAR(120) NOT NULL DEFAULT '',
  species VARCHAR(50) NOT NULL DEFAULT '',
  total_amount NUMERIC(10,2) NOT NULL DEFAULT 0.00 CHECK (total_amount >= 0),
  valid_until DATE DEFAULT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'rascunho'
    CHECK (status IN ('rascunho', 'enviado', 'aprovado', 'convertido', 'cancelado')),
  notes TEXT NOT NULL DEFAULT '',
  pdf_url TEXT DEFAULT NULL,
  converted_order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quotes_created_at ON public.quotes(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quotes_status ON public.quotes(status);
CREATE INDEX IF NOT EXISTS idx_quotes_vet_id ON public.quotes(vet_id);

-- 3. Quote Items (Snapshot de Exames do Orçamento)
CREATE TABLE IF NOT EXISTS public.quote_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  quote_id UUID NOT NULL REFERENCES public.quotes(id) ON DELETE CASCADE,
  exam_id UUID REFERENCES public.exams(id) ON DELETE SET NULL,
  exam_code VARCHAR(30) NOT NULL DEFAULT '',
  exam_name VARCHAR(255) NOT NULL,
  tube_type VARCHAR(255) NOT NULL DEFAULT '',
  delivery_days INTEGER NOT NULL DEFAULT 1 CHECK (delivery_days >= 0),
  delivery_time_label TEXT NOT NULL DEFAULT '1 dia útil',
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  unit_price NUMERIC(10,2) NOT NULL DEFAULT 0.00 CHECK (unit_price >= 0),
  subtotal NUMERIC(10,2) NOT NULL DEFAULT 0.00 CHECK (subtotal >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quote_items_quote_id ON public.quote_items(quote_id);
