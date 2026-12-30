-- ============================================================================
-- Migration: 20261229_performance_indexes_rich_html_and_rls.sql
-- Purpose:
--   1. Add missing foreign-key, composite, partial, and functional indexes
--   2. Ensure exam_results.rich_report_html column exists in production
--   3. Remove redundant indexes already covered by UNIQUE constraints
--   4. Enable RLS on invoices, quotes, quote_items, exam_label_templates
-- ============================================================================

-- 1. Foreign keys sem índice (evita Seq Scan em JOINs e ON DELETE CASCADE/SET NULL)
CREATE INDEX IF NOT EXISTS idx_exams_reference_template_id ON public.exams(reference_template_id);
CREATE INDEX IF NOT EXISTS idx_exam_prices_exam_id ON public.exam_prices(exam_id);
CREATE INDEX IF NOT EXISTS idx_orders_price_table_id ON public.orders(price_table_id);
CREATE INDEX IF NOT EXISTS idx_exam_results_released_by ON public.exam_results(released_by);
CREATE INDEX IF NOT EXISTS idx_invoices_created_by ON public.invoices(created_by);
CREATE INDEX IF NOT EXISTS idx_quotes_price_table_id ON public.quotes(price_table_id);
CREATE INDEX IF NOT EXISTS idx_quotes_converted_order_id ON public.quotes(converted_order_id);
CREATE INDEX IF NOT EXISTS idx_quotes_created_by ON public.quotes(created_by);
CREATE INDEX IF NOT EXISTS idx_quote_items_exam_id ON public.quote_items(exam_id);

-- 2. Índices compostos e parciais para listagens e filtros reais
CREATE INDEX IF NOT EXISTS idx_orders_vet_active_created
  ON public.orders(vet_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_orders_status_active_created
  ON public.orders(status, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_orders_invoice_active
  ON public.orders(invoice_id) WHERE invoice_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_patients_created_at ON public.patients(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vets_created_at ON public.vets(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quote_items_quote_created ON public.quote_items(quote_id, created_at ASC);

-- 3. Índices funcionais para lookups case-insensitive
CREATE INDEX IF NOT EXISTS idx_orders_protocol_lower_active
  ON public.orders(LOWER(protocol_code)) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_users_email_lower ON public.users(LOWER(email));
CREATE INDEX IF NOT EXISTS idx_vets_email_lower ON public.vets(LOWER(email));
CREATE INDEX IF NOT EXISTS idx_exam_references_exam_species_lower
  ON public.exam_references(exam_id, LOWER(species));

-- 4. Garantir coluna rich_report_html em produção (evita HTML grande dentro de dynamic_content)
ALTER TABLE public.exam_results ADD COLUMN IF NOT EXISTS rich_report_html TEXT DEFAULT NULL;

-- 5. Remover índices redundantes já cobertos por UNIQUE constraints
DROP INDEX IF EXISTS public.idx_users_email;
DROP INDEX IF EXISTS public.idx_exams_code;
DROP INDEX IF EXISTS public.idx_orders_protocol_code;

-- 6. Habilitar RLS nas tabelas que ainda não tinham ENABLE ROW LEVEL SECURITY
ALTER TABLE IF EXISTS public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.quote_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.exam_label_templates ENABLE ROW LEVEL SECURITY;
