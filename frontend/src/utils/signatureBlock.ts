import { Signature } from '../services/signaturesApi';

export const MAX_SIGNATURES = 6;
export const MAX_SIGNATURES_PER_ROW = 3;

function escapeAttr(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Returns active signatures sorted by display_order asc then created_at asc,
 * capped at 6 items and split into at most 2 rows of at most 3 items each:
 * 1 -> [1], 2 -> [2], 3 -> [3], 4 -> [3, 1], 5 -> [3, 2], 6 -> [3, 3].
 */
export function getSignatureRows(signatures: Signature[]): Signature[][] {
  if (!Array.isArray(signatures) || signatures.length === 0) {
    return [];
  }

  const active = signatures
    .filter((sig) => Boolean(sig && sig.is_active === true && sig.image_data_url))
    .sort((a, b) => {
      const orderDiff = (a.display_order ?? 0) - (b.display_order ?? 0);
      if (orderDiff !== 0) return orderDiff;
      return (a.created_at || '').localeCompare(b.created_at || '');
    })
    .slice(0, MAX_SIGNATURES);

  if (active.length === 0) {
    return [];
  }

  const row1 = active.slice(0, MAX_SIGNATURES_PER_ROW);
  const row2 = active.slice(MAX_SIGNATURES_PER_ROW, MAX_SIGNATURES);

  return row2.length > 0 ? [row1, row2] : [row1];
}

/**
 * Builds print/PDF-safe HTML tables for active signatures.
 * Renders ONLY the centered signature image per cell (no duplicate name or top line),
 * because uploaded signature images already include handwritten signature + full name + CRBM/CRMV.
 */
export function buildSignaturesHtml(signatures: Signature[]): string {
  const rows = getSignatureRows(signatures);
  if (rows.length === 0) {
    return '';
  }

  const tablesHtml = rows
    .map((row) => {
      const count = row.length;
      const colWidth = (100 / count).toFixed(4).replace(/\.?0+$/, '');
      const cells = row
        .map((sig) => {
          const safeSrc = escapeAttr(sig.image_data_url);
          const safeAlt = escapeAttr(sig.name || 'Assinatura');
          return `<td style="width: ${colWidth}%; text-align: center; vertical-align: middle; padding: 6px 10px;"><img src="${safeSrc}" alt="${safeAlt}" style="max-height: 76px; max-width: 220px; width: auto; height: auto; object-fit: contain; display: inline-block; margin: 0 auto;" /></td>`;
        })
        .join('');

      return `<table style="width: 100%; border-collapse: collapse; table-layout: fixed; margin-top: 12px;"><tr>${cells}</tr></table>`;
    })
    .join('');

  return `<div class="vetlife-signatures-block" style="width: 100%; margin-top: 8px; margin-bottom: 10px;">${tablesHtml}</div>`;
}
