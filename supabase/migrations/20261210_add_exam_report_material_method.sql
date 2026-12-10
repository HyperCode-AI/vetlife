-- =============================================================================
-- Migration: Add editable report_material and report_method columns to exams
-- Date: 2026-12-10
-- Idempotent: safe to run multiple times
-- =============================================================================

ALTER TABLE public.exams
  ADD COLUMN IF NOT EXISTS report_material TEXT DEFAULT NULL;

ALTER TABLE public.exams
  ADD COLUMN IF NOT EXISTS report_method TEXT DEFAULT NULL;

-- Pre-populate initial editable defaults ONLY for pure Hemograma exams
-- (never overwriting values already configured by the laboratory).
UPDATE public.exams
SET
  report_material = COALESCE(report_material, 'Sangue Total'),
  report_method = COALESCE(report_method, 'Analisador hematológico automático e microscopia óptica')
WHERE UPPER(TRIM(code)) IN ('057', '200', 'HEMO-01')
  AND (report_material IS NULL OR report_method IS NULL);
