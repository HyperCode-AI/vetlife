import { Quote, QuoteItem } from '../types';

function formatCurrencyBRL(value: number): string {
  const num = Number.isFinite(Number(value)) ? Number(value) : 0;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(num);
}

function escapeHtml(input?: string | null): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function extractDateYMD(iso?: string | null): string {
  if (!iso) return '';
  const trimmed = String(iso).trim();
  if (trimmed.length >= 10 && /^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    return trimmed.slice(0, 10);
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

export function formatQuoteDateBR(iso?: string | null): string {
  const ymd = extractDateYMD(iso);
  if (!ymd) return '—';
  const [yyyy, mm, dd] = ymd.split('-');
  return `${dd}/${mm}/${yyyy}`;
}

export function formatQuoteDeliveryLabel(item: Pick<QuoteItem, 'delivery_days' | 'delivery_time_label'>): string {
  if (item.delivery_time_label && item.delivery_time_label.trim()) {
    return item.delivery_time_label.trim();
  }
  const days = Math.max(0, Number(item.delivery_days || 0));
  if (days === 0) return 'Mesmo dia';
  return `${days} dia${days === 1 ? '' : 's'} útil${days === 1 ? '' : 'eis'}`;
}

export function getQuoteMaxDeliveryDays(items: Array<Pick<QuoteItem, 'delivery_days'>>): number {
  if (!Array.isArray(items) || items.length === 0) return 0;
  return items.reduce((max, item) => Math.max(max, Number(item.delivery_days || 0)), 0);
}

export function isQuoteExpired(quote: Pick<Quote, 'valid_until' | 'status'>): boolean {
  if (quote.status === 'convertido' || quote.status === 'cancelado') return false;
  const validYmd = extractDateYMD(quote.valid_until);
  if (!validYmd) return false;
  const now = new Date();
  const todayYmd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
  return validYmd < todayYmd;
}

export function buildQuotePrintHtml(quote: Quote): string {
  const items = Array.isArray(quote.items) ? quote.items : [];
  const maxDays = getQuoteMaxDeliveryDays(items);
  const maxDaysLabel =
    maxDays === 0 ? 'Mesmo dia' : `${maxDays} dia${maxDays === 1 ? '' : 's'} útil${maxDays === 1 ? '' : 'eis'}`;

  const recipientRows: Array<[string, string]> = [];
  if (quote.client_name) recipientRows.push(['Cliente / Solicitante', quote.client_name]);
  if (quote.clinic_name) recipientRows.push(['Clínica / Hospital', quote.clinic_name]);
  if (quote.phone) recipientRows.push(['WhatsApp / Telefone', quote.phone]);
  if (quote.email) recipientRows.push(['E-mail', quote.email]);
  if (quote.patient_name) recipientRows.push(['Paciente', quote.patient_name]);
  if (quote.species) recipientRows.push(['Espécie', quote.species]);

  const rowsHtml = items
    .map((item) => {
      const qty = Math.max(1, Number(item.quantity || 1));
      const unitPrice = Number(item.unit_price || 0);
      const subtotal = Number(item.subtotal ?? unitPrice * qty);
      return `
        <tr>
          <td class="mono bold">${escapeHtml(item.exam_code || '—')}</td>
          <td class="bold">${escapeHtml(item.exam_name || 'Exame')}</td>
          <td>${escapeHtml(item.tube_type || 'Conforme protocolo')}</td>
          <td>${escapeHtml(formatQuoteDeliveryLabel(item))}</td>
          <td class="center mono">${qty}</td>
          <td class="right mono">${escapeHtml(formatCurrencyBRL(unitPrice))}</td>
          <td class="right mono bold">${escapeHtml(formatCurrencyBRL(subtotal))}</td>
        </tr>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>Orçamento ${escapeHtml(quote.quote_number)} — VetLife Diagnósticos Veterinários</title>
  <style>
    @page { size: A4; margin: 14mm 14mm 16mm 14mm; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #0b2240;
      margin: 0;
      padding: 0;
      background: #ffffff;
      font-size: 11.5px;
      line-height: 1.45;
    }
    .page { max-width: 794px; margin: 0 auto; padding: 8px 4px; }
    .header {
      background: #0b2240;
      color: #ffffff;
      border-radius: 14px;
      padding: 18px 22px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
    }
    .brand-title { font-size: 19px; font-weight: 800; letter-spacing: 0.4px; margin: 0; }
    .brand-sub { font-size: 11px; color: #7fdbea; margin-top: 3px; }
    .quote-badge { text-align: right; }
    .quote-tag {
      display: inline-block;
      background: rgba(127, 219, 234, 0.18);
      color: #7fdbea;
      border: 1px solid rgba(127, 219, 234, 0.4);
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.8px;
      text-transform: uppercase;
    }
    .quote-num { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 16px; font-weight: 800; margin-top: 6px; }
    .quote-dates { font-size: 10.5px; color: rgba(255,255,255,0.82); margin-top: 2px; }

    .section-card {
      margin-top: 14px;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      padding: 12px 16px;
      background: #f8fafc;
    }
    .section-title {
      font-size: 10px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.6px;
      color: #1d9496;
      margin: 0 0 8px 0;
    }
    .info-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px 14px;
    }
    .info-item-label { font-size: 9.5px; color: #64748b; text-transform: uppercase; font-weight: 600; }
    .info-item-val { font-size: 11.5px; color: #0b2240; font-weight: 600; margin-top: 1px; }

    table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 14px;
      font-size: 11px;
    }
    thead th {
      background: #0b2240;
      color: #ffffff;
      text-align: left;
      padding: 8px 8px;
      font-size: 9.5px;
      text-transform: uppercase;
      letter-spacing: 0.4px;
      font-weight: 700;
    }
    thead th:first-child { border-radius: 8px 0 0 0; }
    thead th:last-child { border-radius: 0 8px 0 0; }
    tbody td {
      padding: 8px 8px;
      border-bottom: 1px solid #e2e8f0;
      vertical-align: top;
    }
    tbody tr:nth-child(even) { background: #f8fafc; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    .bold { font-weight: 700; }
    .center { text-align: center; }
    .right { text-align: right; }

    .summary-row {
      margin-top: 14px;
      display: flex;
      justify-content: space-between;
      align-items: stretch;
      gap: 12px;
    }
    .summary-meta {
      flex: 1;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      padding: 12px 14px;
      background: #ffffff;
    }
    .summary-total {
      min-width: 240px;
      background: #0b2240;
      color: #ffffff;
      border-radius: 12px;
      padding: 12px 16px;
      text-align: right;
      display: flex;
      flex-direction: column;
      justify-content: center;
    }
    .summary-total-label { font-size: 10px; text-transform: uppercase; color: #7fdbea; font-weight: 700; letter-spacing: 0.5px; }
    .summary-total-value { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 20px; font-weight: 800; margin-top: 3px; }

    .notes-box {
      margin-top: 14px;
      border: 1px solid #cbd5e1;
      border-left: 4px solid #1d9496;
      border-radius: 8px;
      padding: 10px 14px;
      background: #f8fafc;
      white-space: pre-wrap;
    }
    .footer {
      margin-top: 22px;
      padding-top: 10px;
      border-top: 1px solid #cbd5e1;
      font-size: 10px;
      color: #64748b;
      display: flex;
      justify-content: space-between;
      gap: 12px;
    }
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      <div>
        <h1 class="brand-title">VetLife Diagnósticos Veterinários</h1>
        <div class="brand-sub">Laboratório de Análises Clínicas Veterinárias • vetlifelab.com.br</div>
      </div>
      <div class="quote-badge">
        <div class="quote-tag">Orçamento de Exames</div>
        <div class="quote-num">${escapeHtml(quote.quote_number)}</div>
        <div class="quote-dates">
          Emissão: ${escapeHtml(formatQuoteDateBR(quote.created_at))} • Validade: ${escapeHtml(
    formatQuoteDateBR(quote.valid_until)
  )}
        </div>
      </div>
    </div>

    ${
      recipientRows.length > 0
        ? `
      <div class="section-card">
        <div class="section-title">Dados do Destinatário</div>
        <div class="info-grid">
          ${recipientRows
            .map(
              ([label, val]) => `
            <div>
              <div class="info-item-label">${escapeHtml(label)}</div>
              <div class="info-item-val">${escapeHtml(val)}</div>
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    `
        : ''
    }

    <table>
      <thead>
        <tr>
          <th style="width: 10%;">Código</th>
          <th style="width: 27%;">Nome do Exame</th>
          <th style="width: 20%;">Tubo / Amostra</th>
          <th style="width: 14%;">Prazo</th>
          <th class="center" style="width: 6%;">Qtd</th>
          <th class="right" style="width: 11%;">Valor Unit.</th>
          <th class="right" style="width: 12%;">Subtotal</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>

    <div class="summary-row">
      <div class="summary-meta">
        <div class="section-title" style="margin-bottom: 4px;">Resumo de Prazos e Condições</div>
        <div><strong>Quantidade de Exames:</strong> ${items.reduce(
          (acc, it) => acc + Math.max(1, Number(it.quantity || 1)),
          0
        )} exame(s) (${items.length} item(ns))</div>
        <div><strong>Maior Prazo Estimado:</strong> ${escapeHtml(maxDaysLabel)}</div>
        <div><strong>Validade deste Orçamento:</strong> até ${escapeHtml(
          formatQuoteDateBR(quote.valid_until)
        )}</div>
      </div>
      <div class="summary-total">
        <div class="summary-total-label">Total Geral</div>
        <div class="summary-total-value">${escapeHtml(formatCurrencyBRL(Number(quote.total_amount || 0)))}</div>
      </div>
    </div>

    ${
      quote.notes && quote.notes.trim()
        ? `
      <div class="notes-box">
        <div class="section-title" style="margin-bottom: 4px;">Observações / Orientações de Preparo</div>
        <div>${escapeHtml(quote.notes.trim())}</div>
      </div>
    `
        : ''
    }

    <div class="footer">
      <span>VetLife Diagnósticos Veterinários — Orçamento sujeito a confirmação na recepção da amostra.</span>
      <span>Emitido eletronicamente em ${escapeHtml(new Date().toLocaleString('pt-BR'))}</span>
    </div>
  </div>
</body>
</html>`;
}

export function openQuotePrintView(quote: Quote): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const html = buildQuotePrintHtml(quote);

  const printWin = window.open('', '_blank', 'width=900,height=720');
  if (printWin) {
    printWin.document.open();
    printWin.document.write(html);
    printWin.document.close();
    printWin.focus();
    setTimeout(() => {
      try {
        printWin.print();
      } catch {
        // ignore print errors
      }
    }, 250);
    return true;
  }

  // Fallback via hidden iframe if popup was blocked
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (doc) {
    doc.open();
    doc.write(html);
    doc.close();
    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        setTimeout(() => document.body.removeChild(iframe), 1500);
      }
    }, 250);
    return true;
  }
  document.body.removeChild(iframe);
  return false;
}

function toPlainAscii(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ');
}

function sanitizePdfText(input: string): string {
  return toPlainAscii(input)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function truncateText(input: string, maxLen: number): string {
  const clean = toPlainAscii(input).replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  if (maxLen <= 3) return clean.slice(0, maxLen);
  return `${clean.slice(0, maxLen - 3)}...`;
}

export function downloadQuoteFallbackPdf(quote: Quote): void {
  const items = Array.isArray(quote.items) ? quote.items : [];
  const maxDays = getQuoteMaxDeliveryDays(items);
  const SEP_HEAVY =
    '============================================================================================';
  const SEP_LIGHT =
    '--------------------------------------------------------------------------------------------';

  const lines: Array<{ text: string; size: number; bold?: boolean }> = [
    { text: 'VETLIFE DIAGNOSTICOS VETERINARIOS - vetlifelab.com.br', size: 13, bold: true },
    { text: `ORCAMENTO DE EXAMES - ${quote.quote_number}`, size: 11, bold: true },
    {
      text: `Emissao: ${formatQuoteDateBR(quote.created_at)} | Validade: ${formatQuoteDateBR(
        quote.valid_until
      )}`,
      size: 8.5,
    },
    { text: SEP_HEAVY, size: 8.5 },
  ];

  if (quote.client_name || quote.clinic_name || quote.patient_name) {
    lines.push({ text: 'DADOS DO DESTINATARIO', size: 9.5, bold: true });
    if (quote.client_name) lines.push({ text: `Cliente:  ${quote.client_name}`, size: 8.5 });
    if (quote.clinic_name) lines.push({ text: `Clinica:  ${quote.clinic_name}`, size: 8.5 });
    if (quote.phone || quote.email) {
      lines.push({
        text: `Contato:  ${[quote.phone, quote.email].filter(Boolean).join(' | ')}`,
        size: 8.5,
      });
    }
    if (quote.patient_name || quote.species) {
      lines.push({
        text: `Paciente: ${[quote.patient_name, quote.species].filter(Boolean).join(' - ')}`,
        size: 8.5,
      });
    }
    lines.push({ text: SEP_LIGHT, size: 8.5 });
  }

  lines.push({
    text: 'COD    | EXAME                     | TUBO / AMOSTRA      | PRAZO    | QTD | SUBTOTAL',
    size: 8,
    bold: true,
  });
  lines.push({ text: SEP_LIGHT, size: 8 });

  for (const item of items) {
    const code = truncateText(item.exam_code || '-', 6).padEnd(6, ' ');
    const name = truncateText(item.exam_name || 'Exame', 25).padEnd(25, ' ');
    const tube = truncateText(item.tube_type || '-', 19).padEnd(19, ' ');
    const prazo = truncateText(formatQuoteDeliveryLabel(item), 8).padEnd(8, ' ');
    const qty = String(Math.max(1, Number(item.quantity || 1))).padStart(3, ' ');
    const sub = toPlainAscii(
      formatCurrencyBRL(Number(item.subtotal ?? Number(item.unit_price || 0) * Math.max(1, Number(item.quantity || 1))))
    ).padStart(11, ' ');
    lines.push({
      text: `${code} | ${name} | ${tube} | ${prazo} | ${qty} | ${sub}`,
      size: 7.8,
    });
  }

  lines.push({ text: SEP_HEAVY, size: 8.5 });
  lines.push({
    text: `TOTAL GERAL: ${toPlainAscii(formatCurrencyBRL(Number(quote.total_amount || 0)))}   |   MAIOR PRAZO: ${
      maxDays === 0 ? 'Mesmo dia' : `${maxDays} dia(s) util(eis)`
    }`,
    size: 10,
    bold: true,
  });
  if (quote.notes && quote.notes.trim()) {
    lines.push({ text: ' ', size: 6 });
    lines.push({ text: `OBSERVACOES: ${truncateText(quote.notes, 80)}`, size: 8.5 });
  }
  lines.push({ text: ' ', size: 6 });
  lines.push({
    text: 'Documento gerado eletronicamente por VetLife Diagnosticos Veterinarios.',
    size: 8,
  });

  let y = 800;
  const streamCommands: string[] = ['BT'];
  for (const line of lines) {
    if (y < 48) break;
    const font = line.bold ? '/F2' : '/F1';
    streamCommands.push(`${font} ${line.size} Tf`);
    streamCommands.push(`1 0 0 1 36 ${y.toFixed(1)} Tm`);
    streamCommands.push(`(${sanitizePdfText(line.text)}) Tj`);
    y -= line.size + 4.5;
  }
  streamCommands.push('ET');
  const streamContent = streamCommands.join('\n');

  const objects: string[] = [
    '',
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [5 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>\nendobj\n',
    '5 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    `6 0 obj\n<< /Length ${streamContent.length} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = pdf.length;
    pdf += objects[i];
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  const blob = new Blob([pdf], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `orcamento-${quote.quote_number || 'vetlife'}.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export function buildQuoteWhatsAppMessage(
  quote: Quote,
  pdfUrl?: string | null
): string {
  const items = Array.isArray(quote.items) ? quote.items : [];
  const maxDays = getQuoteMaxDeliveryDays(items);
  const maxDaysLabel =
    maxDays === 0 ? 'Mesmo dia' : `${maxDays} dia${maxDays === 1 ? '' : 's'} útil${maxDays === 1 ? '' : 'eis'}`;

  const parts: string[] = [
    `*VetLife Diagnósticos Veterinários — Orçamento ${quote.quote_number}*`,
    '',
  ];

  if (quote.client_name) parts.push(`• *Cliente:* ${quote.client_name}`);
  if (quote.clinic_name) parts.push(`• *Clínica:* ${quote.clinic_name}`);
  if (quote.patient_name) {
    parts.push(
      `• *Paciente:* ${quote.patient_name}${quote.species ? ` (${quote.species})` : ''}`
    );
  }
  if (quote.client_name || quote.clinic_name || quote.patient_name) {
    parts.push('');
  }

  parts.push(`*Exames Orçados (${items.length}):*`);
  for (const item of items) {
    const qty = Math.max(1, Number(item.quantity || 1));
    const subtotal = Number(item.subtotal ?? Number(item.unit_price || 0) * qty);
    const qtyText = qty > 1 ? ` (${qty}x)` : '';
    parts.push(
      `• [${item.exam_code || 'EXM'}] ${item.exam_name}${qtyText} — Tubo: ${
        item.tube_type || 'Conforme protocolo'
      } | Prazo: ${formatQuoteDeliveryLabel(item)} | ${formatCurrencyBRL(subtotal)}`
    );
  }

  parts.push(
    '',
    `*Total Geral:* ${formatCurrencyBRL(Number(quote.total_amount || 0))}`,
    `*Maior Prazo:* ${maxDaysLabel}`,
    `*Validade:* até ${formatQuoteDateBR(quote.valid_until)}`
  );

  if (quote.notes && quote.notes.trim()) {
    parts.push('', `*Observações / Preparo:* ${quote.notes.trim()}`);
  }

  const finalPdfUrl = (pdfUrl || quote.pdf_url || '').trim();
  if (finalPdfUrl) {
    parts.push('', `*Orçamento em PDF:* ${finalPdfUrl}`);
  }

  parts.push('', '_VetLife Diagnósticos Veterinários • vetlifelab.com.br_');
  return parts.join('\n');
}

export function openQuoteWhatsApp(params: {
  quote: Quote;
  phone?: string | null;
  pdfUrl?: string | null;
}): { ok: boolean; url: string; message: string } {
  const message = buildQuoteWhatsAppMessage(params.quote, params.pdfUrl);
  const rawDigits = String(params.phone ?? params.quote.phone ?? '').replace(/\D/g, '');

  let waNumber = rawDigits;
  if (
    (rawDigits.length === 10 || rawDigits.length === 11) &&
    !rawDigits.startsWith('55')
  ) {
    waNumber = `55${rawDigits}`;
  }

  const encodedText = encodeURIComponent(message);
  const url =
    waNumber.length >= 10
      ? `https://wa.me/${waNumber}?text=${encodedText}`
      : `https://wa.me/?text=${encodedText}`;

  if (typeof window === 'undefined') {
    return { ok: true, url, message };
  }

  try {
    window.open(url, '_blank', 'noopener,noreferrer');
    return { ok: true, url, message };
  } catch {
    return { ok: false, url, message };
  }
}
