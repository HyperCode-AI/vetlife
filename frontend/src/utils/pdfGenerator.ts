import { Order, CollectionLabel, ReportTemplate } from '../types';
import {
  buildReferenceSnapshotFromRefs,
  DEFAULT_MERGED_REPORT_TEMPLATE,
  renderReportHtmlWithDynamicTags,
} from '../services/api';
import { Signature } from '../services/signaturesApi';

const DEFAULT_FALLBACK_TEMPLATE: ReportTemplate = {
  id: 'default',
  ...DEFAULT_MERGED_REPORT_TEMPLATE,
  is_default: true,
};

const REPORT_SCOPED_CSS = `
  .vetlife-report-root,
  .vetlife-report-root * {
    box-sizing: border-box !important;
    max-width: 100% !important;
  }
  .vetlife-report-root {
    width: 100% !important;
    overflow-wrap: break-word;
    word-wrap: break-word;
  }
  .vetlife-report-root h1,
  .vetlife-report-root h2,
  .vetlife-report-root h3,
  .vetlife-report-root h4 {
    display: block !important;
    position: static !important;
    line-height: 1.4 !important;
    margin-top: 12px !important;
    margin-bottom: 10px !important;
    clear: both !important;
  }
  .vetlife-report-root p {
    line-height: 1.45;
    margin-top: 4px;
    margin-bottom: 6px;
  }
  .vetlife-report-root table {
    width: 100% !important;
    max-width: 100% !important;
    margin-top: 8px;
    margin-bottom: 10px;
    border-collapse: collapse;
    table-layout: fixed;
  }
  .vetlife-report-root th,
  .vetlife-report-root td {
    overflow-wrap: anywhere;
    word-wrap: break-word;
    word-break: break-word;
  }
  .vetlife-report-root img {
    max-width: 100% !important;
    height: auto;
  }
  .vetlife-report-root input,
  .vetlife-report-root textarea,
  .vetlife-report-root select,
  .vetlife-report-root button {
    display: none !important;
  }
  .vetlife-report-footer {
    break-inside: avoid !important;
    page-break-inside: avoid !important;
  }
  [data-pdf-page-break="before"] {
    break-before: page !important;
    page-break-before: always !important;
  }
  [data-pdf-keep-together="true"] {
    break-inside: avoid !important;
    page-break-inside: avoid !important;
  }
`;

/**
 * Normalizes order results before rendering HTML/PDF so that:
 * - auto-matched references (reference_snapshot / matched_reference / matched_references) are always populated
 * - empty/blank dynamic_content entries are omitted (preserving 0 and false)
 * - dynamic_content keys follow each exam's configured input_fields display_order
 */
function normalizeOrderForPdf(order: Order): Order {
  const normalizedResults = (order.results || []).map((res) => {
    const fields = [...(res.input_fields || res.exam?.input_fields || [])].sort(
      (a, b) => (a.display_order ?? 0) - (b.display_order ?? 0)
    );

    const rawContent = res.dynamic_content || {};
    const orderedContent: Record<string, string | number | boolean> = {};
    const seenKeys = new Set<string>();

    const isNonEmpty = (val: unknown): boolean =>
      val !== undefined && val !== null && String(val).trim() !== '';

    for (const f of fields) {
      if (Object.prototype.hasOwnProperty.call(rawContent, f.field_name)) {
        const val = rawContent[f.field_name];
        seenKeys.add(f.field_name);
        if (isNonEmpty(val)) {
          orderedContent[f.field_name] = val;
        }
      }
    }

    for (const [k, val] of Object.entries(rawContent)) {
      if (seenKeys.has(k)) continue;
      if (isNonEmpty(val)) {
        orderedContent[k] = val;
      }
    }

    const matchedRefsList = res.matched_references;
    const matchedRefsSnapshot = buildReferenceSnapshotFromRefs(matchedRefsList);
    const hasLabeledMatchedRefs =
      Array.isArray(matchedRefsList) &&
      matchedRefsList.some((ref) => Boolean(ref?.parameter_name && ref.parameter_name.trim()));

    const resolvedRefSnapshot =
      (hasLabeledMatchedRefs && matchedRefsSnapshot) ||
      (res.reference_snapshot && res.reference_snapshot.trim()) ||
      (res.matched_reference?.reference_text_content &&
        res.matched_reference.reference_text_content.trim()) ||
      matchedRefsSnapshot ||
      '';

    return {
      ...res,
      dynamic_content: orderedContent,
      rich_report_html: res.rich_report_html ?? rawContent.__rich_report_html__ ?? null,
      reference_snapshot: resolvedRefSnapshot || res.reference_snapshot,
    };
  });

  return {
    ...order,
    results: normalizedResults,
  };
}

/**
 * Live DOM cleanup pass before html2canvas / print to guarantee zero form inputs,
 * zero literal &nbsp; artifacts, zero empty spacer rows/blocks, and zero negative-margin overlaps.
 */
function cleanupRenderedReportDom(root: HTMLElement): void {
  const doc = root.ownerDocument || document;

  // 1. Replace input / textarea / select with plain text (or remove if empty) and remove buttons
  const formControls = Array.from(root.querySelectorAll('input, textarea, select, button'));
  for (const el of formControls) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'button') {
      el.remove();
      continue;
    }

    let val = '';
    if (tag === 'input') {
      const inputEl = el as HTMLInputElement;
      const inputType = (inputEl.getAttribute('type') || 'text').toLowerCase();
      if (
        inputType !== 'hidden' &&
        inputType !== 'submit' &&
        inputType !== 'button' &&
        inputType !== 'reset' &&
        inputType !== 'image' &&
        inputType !== 'file'
      ) {
        val = inputEl.value || inputEl.getAttribute('value') || '';
      }
    } else if (tag === 'textarea') {
      const taEl = el as HTMLTextAreaElement;
      val = taEl.value || taEl.textContent || '';
    } else if (tag === 'select') {
      const selEl = el as HTMLSelectElement;
      const selectedOpt = selEl.options?.[selEl.selectedIndex];
      val = selectedOpt ? selectedOpt.textContent || '' : '';
    }

    const cleanedVal = val
      .replace(/&amp;nbsp;?/gi, ' ')
      .replace(/&nbsp;?/gi, ' ')
      .replace(/\u00a0/g, ' ')
      .trim();

    if (cleanedVal) {
      el.replaceWith(doc.createTextNode(cleanedVal));
    } else {
      el.remove();
    }
  }

  // 2. Walk text nodes and replace any stray literal &nbsp; or &nbsp with a regular space
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let currentNode = walker.nextNode();
  while (currentNode) {
    if (currentNode.nodeValue && /&(?:amp;)?nbsp;?/i.test(currentNode.nodeValue)) {
      currentNode.nodeValue = currentNode.nodeValue
        .replace(/&amp;nbsp;?/gi, ' ')
        .replace(/&nbsp;?/gi, ' ');
    }
    currentNode = walker.nextNode();
  }

  // 3. Remove empty <tr> rows whose cells contain only whitespace / nbsp
  const rows = Array.from(root.querySelectorAll('tr'));
  for (const tr of rows) {
    if (tr.querySelector('img, hr, svg')) continue;
    const text = (tr.textContent || '').replace(/\u00a0/g, ' ').trim();
    if (text === '') {
      tr.remove();
    }
  }

  // 4. Remove empty leaf <p> and <div> blocks (bottom-up so empty wrappers collapse too)
  const blocks = Array.from(root.querySelectorAll('p, div')).reverse();
  for (const el of blocks) {
    if (el === root || el.classList.contains('vetlife-report-root')) continue;
    if (el.querySelector('img, table, hr, svg')) continue;
    const htmlEl = el as HTMLElement;
    const inlineStyle = (htmlEl.getAttribute('style') || '').toLowerCase();
    // Preserve thin decorative bars and signature lines
    if (inlineStyle.includes('background') || inlineStyle.includes('border')) continue;
    const text = (el.textContent || '').replace(/\u00a0/g, ' ').trim();
    if (text === '') {
      el.remove();
    }
  }

  // 5. Reset negative margins, excessive min-height/min-width, nowrap, and fixed widths that overflow A4
  const allElements = Array.from(root.querySelectorAll<HTMLElement>('*'));
  for (const el of allElements) {
    const tag = el.tagName.toLowerCase();
    const mt = parseFloat(el.style.marginTop || '');
    if (!Number.isNaN(mt) && mt < 0) {
      el.style.marginTop = '0px';
    }
    const mb = parseFloat(el.style.marginBottom || '');
    if (!Number.isNaN(mb) && mb < 0) {
      el.style.marginBottom = '0px';
    }
    if (tag !== 'img') {
      if (el.style.minHeight) {
        el.style.minHeight = '';
      }
      if (el.style.minWidth) {
        el.style.minWidth = '';
      }
    }
    if (el.style.whiteSpace === 'nowrap') {
      el.style.whiteSpace = 'normal';
    }
    if (tag === 'table') {
      el.removeAttribute('width');
      el.style.width = '100%';
      el.style.maxWidth = '100%';
    } else if (tag === 'td' || tag === 'th' || tag === 'col') {
      const attrW = el.getAttribute('width');
      if (attrW && !attrW.includes('%')) {
        el.removeAttribute('width');
      }
      if (el.style.width && /px$/i.test(el.style.width.trim())) {
        const pxVal = parseFloat(el.style.width);
        if (!Number.isNaN(pxVal) && pxVal > 300) {
          el.style.width = '';
        }
      }
    } else if (tag !== 'img' && el.style.width && /px$/i.test(el.style.width.trim())) {
      const pxVal = parseFloat(el.style.width);
      if (!Number.isNaN(pxVal) && pxVal > 700) {
        el.style.width = '100%';
      }
    }
  }
}

/**
 * Finds a clean white horizontal row near targetEndY (scanning upward within maxLookbackPx)
 * so multi-page PDF slicing avoids cutting through lines of text where avoidable.
 */
function findCleanPageBreakY(
  canvas: HTMLCanvasElement,
  startY: number,
  targetEndY: number,
  maxLookbackPx: number
): number {
  const ctx = canvas.getContext('2d');
  if (!ctx) return targetEndY;

  const width = canvas.width;
  const searchTop = Math.max(startY + Math.floor((targetEndY - startY) * 0.65), targetEndY - maxLookbackPx);
  const bandHeight = targetEndY - searchTop;
  if (bandHeight <= 4) return targetEndY;

  const imgData = ctx.getImageData(0, searchTop, width, bandHeight).data;
  const stepX = 4;
  const samplesPerRow = Math.ceil(width / stepX);

  const isNearlyWhiteRow = (localY: number): boolean => {
    const rowOffset = localY * width * 4;
    let nonWhite = 0;
    const maxNonWhite = Math.max(2, Math.floor(samplesPerRow * 0.025));
    for (let x = 0; x < width; x += stepX) {
      const idx = rowOffset + x * 4;
      if (imgData[idx] < 242 || imgData[idx + 1] < 242 || imgData[idx + 2] < 242) {
        nonWhite += 1;
        if (nonWhite > maxNonWhite) return false;
      }
    }
    return true;
  };

  // Prefer a small 3px white gap so we don't break on a 1px fluke inside a glyph
  for (let localY = bandHeight - 2; localY >= 2; localY--) {
    if (
      isNearlyWhiteRow(localY) &&
      isNearlyWhiteRow(localY - 1) &&
      isNearlyWhiteRow(localY + 1)
    ) {
      return searchTop + localY;
    }
  }

  return targetEndY;
}

function sanitizePdfText(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

async function waitForImagesLoaded(container: HTMLElement, timeoutMs = 4500): Promise<void> {
  const images = Array.from(container.querySelectorAll('img'));
  if (images.length === 0) return;

  await Promise.all(
    images.map(
      (img) =>
        new Promise<void>((resolve) => {
          const finishAfterDecode = () => {
            if (typeof img.decode === 'function') {
              img.decode().catch(() => undefined).finally(() => resolve());
            } else {
              resolve();
            }
          };
          if (img.complete && img.naturalWidth > 0) {
            finishAfterDecode();
            return;
          }
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            img.removeEventListener('load', finish);
            img.removeEventListener('error', finish);
            finishAfterDecode();
          };
          img.addEventListener('load', finish);
          img.addEventListener('error', finish);
          setTimeout(() => {
            if (settled) return;
            settled = true;
            img.removeEventListener('load', finish);
            img.removeEventListener('error', finish);
            resolve();
          }, timeoutMs);
        })
    )
  );
}

/**
 * Renders the order's HTML report template offscreen at A4 width, captures it in full color
 * via html2canvas, slices cleanly across A4 pages with jsPDF, and returns { blob, base64, filename }.
 */
export async function generateOrderPdfBlob(
  order: Order,
  customTemplate?: ReportTemplate,
  signatures?: Signature[]
): Promise<{ blob: Blob; base64: string; filename: string }> {
  const normalizedOrder = normalizeOrderForPdf(order);
  const resolvedTemplate = customTemplate || normalizedOrder.template || DEFAULT_FALLBACK_TEMPLATE;
  const renderedHtml = renderReportHtmlWithDynamicTags(resolvedTemplate, normalizedOrder, signatures);

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-10000px';
  container.style.top = '0';
  container.style.width = '794px';
  container.style.padding = '28px 34px';
  container.style.boxSizing = 'border-box';
  container.style.overflowX = 'hidden';
  container.style.background = '#ffffff';
  container.style.fontFamily = 'Arial, Helvetica, sans-serif';
  container.style.color = '#0f172a';
  container.style.zIndex = '-1';

  container.innerHTML = `
    <style>${REPORT_SCOPED_CSS}</style>
    <div style="position:relative;width:100%;max-width:100%;overflow-x:hidden;background:#ffffff;">
      <div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;z-index:0;opacity:0.045;">
        <img src="/images/vetlife-logo.jpg" alt="" style="width:340px;height:auto;object-fit:contain;" />
      </div>
      <div class="vetlife-report-root" style="position:relative;z-index:1;width:100%;max-width:100%;">
        ${renderedHtml}
      </div>
    </div>
  `;

  document.body.appendChild(container);

  try {
    const reportRoot = container.querySelector('.vetlife-report-root') as HTMLElement | null;
    if (reportRoot) {
      cleanupRenderedReportDom(reportRoot);
    }

    await waitForImagesLoaded(container);

    const footerEl = container.querySelector('.vetlife-report-footer') as HTMLElement | null;
    const containerRect = container.getBoundingClientRect();
    let footerTopCssPx: number | null = null;
    if (footerEl) {
      const footerRect = footerEl.getBoundingClientRect();
      if (footerRect.height > 4 && footerRect.top > containerRect.top) {
        footerTopCssPx = Math.floor(footerRect.top - containerRect.top);
      }
    }

    const pageBreakBeforeCssYs = Array.from(
      container.querySelectorAll<HTMLElement>('[data-pdf-page-break="before"]')
    )
      .map((el) => Math.floor(el.getBoundingClientRect().top - containerRect.top))
      .filter((top) => top > 0 && (footerTopCssPx === null || top < footerTopCssPx))
      .sort((a, b) => a - b);

    const keepTogetherCssBlocks = Array.from(
      container.querySelectorAll<HTMLElement>('[data-pdf-keep-together="true"]')
    )
      .map((el) => {
        const rect = el.getBoundingClientRect();
        const top = Math.floor(rect.top - containerRect.top);
        const bottom = Math.ceil(rect.bottom - containerRect.top);
        return { top, bottom, height: Math.max(0, bottom - top) };
      })
      .filter(
        (b) =>
          b.height > 8 &&
          b.top >= 0 &&
          (footerTopCssPx === null || b.top < footerTopCssPx)
      )
      .sort((a, b) => a.top - b.top);

    const [{ jsPDF }, { default: html2canvas }] = await Promise.all([
      import('jspdf'),
      import('html2canvas'),
    ]);

    const canvas = await html2canvas(container, {
      scale: 2,
      width: 794,
      windowWidth: 794,
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
    });

    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const pageWidthMm = 210;
    const pageHeightMm = 297;
    const topMarginMm = 6;
    const bottomMarginMm = 12;
    const printableHeightMm = pageHeightMm - topMarginMm - bottomMarginMm;

    const pxPerMm = canvas.width / pageWidthMm;
    const cssToCanvasScale = canvas.width / 794;
    const sliceHeightPx = Math.max(1, Math.floor(printableHeightMm * pxPerMm));
    const maxBreakLookbackPx = Math.floor(sliceHeightPx * 0.14);

    const drawCanvasSlice = (srcY: number, srcH: number, destYMm: number) => {
      const sliceCanvas = document.createElement('canvas');
      sliceCanvas.width = canvas.width;
      sliceCanvas.height = srcH;

      const ctx = sliceCanvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
        ctx.drawImage(
          canvas,
          0,
          srcY,
          canvas.width,
          srcH,
          0,
          0,
          canvas.width,
          srcH
        );
      }

      const sliceHeightMm = srcH / pxPerMm;
      const sliceDataUrl = sliceCanvas.toDataURL('image/jpeg', 0.92);
      pdf.addImage(sliceDataUrl, 'JPEG', 0, destYMm, pageWidthMm, sliceHeightMm, undefined, 'FAST');
    };

    const footerTopPx =
      footerTopCssPx !== null
        ? Math.min(canvas.height, Math.max(0, Math.round(footerTopCssPx * cssToCanvasScale)))
        : null;
    const footerHeightPx = footerTopPx !== null ? canvas.height - footerTopPx : 0;
    const anchorFooterSeparately =
      footerTopPx !== null && footerHeightPx > 0 && footerHeightPx <= sliceHeightPx;

    const bodyEndPx = anchorFooterSeparately ? footerTopPx! : canvas.height;
    const pageBreakBeforePxYs = pageBreakBeforeCssYs
      .map((y) => Math.round(y * cssToCanvasScale))
      .filter((y) => y > 0 && y < bodyEndPx);
    const keepTogetherPxBlocks = keepTogetherCssBlocks.map((b) => ({
      top: Math.round(b.top * cssToCanvasScale),
      bottom: Math.min(bodyEndPx, Math.round(b.bottom * cssToCanvasScale)),
      height: Math.round(b.height * cssToCanvasScale),
    }));

    const minPageContentPx = Math.round(24 * cssToCanvasScale);
    const keepTogetherPadPx = Math.round(4 * cssToCanvasScale);

    let yOffsetPx = 0;
    let pageIdx = 0;
    let lastBodySlicePx = 0;

    while (yOffsetPx < bodyEndPx) {
      const remainingPx = bodyEndPx - yOffsetPx;
      let targetEndY = Math.min(bodyEndPx, yOffsetPx + sliceHeightPx);
      let usedExplicitBreak = false;

      // 1. Honor explicit [data-pdf-page-break="before"] markers within the current page
      const forcedBreakY = pageBreakBeforePxYs.find(
        (by) => by > yOffsetPx + minPageContentPx && by < targetEndY
      );
      if (forcedBreakY !== undefined) {
        targetEndY = forcedBreakY;
        usedExplicitBreak = true;
      }

      // 2. Avoid slicing [data-pdf-keep-together="true"] blocks across page boundaries
      if (targetEndY < bodyEndPx) {
        const straddling = keepTogetherPxBlocks.find(
          (b) =>
            b.top > yOffsetPx + minPageContentPx &&
            b.top < targetEndY &&
            b.bottom > targetEndY &&
            b.height <= sliceHeightPx
        );
        if (straddling) {
          targetEndY = Math.max(yOffsetPx + 1, straddling.top - keepTogetherPadPx);
          usedExplicitBreak = true;
        }
      }

      let currentSlicePx = Math.max(1, targetEndY - yOffsetPx);
      if (!usedExplicitBreak && remainingPx > sliceHeightPx) {
        const cleanEndY = findCleanPageBreakY(
          canvas,
          yOffsetPx,
          yOffsetPx + sliceHeightPx,
          maxBreakLookbackPx
        );
        const adjustedSlicePx = cleanEndY - yOffsetPx;
        if (adjustedSlicePx >= Math.floor(sliceHeightPx * 0.6)) {
          currentSlicePx = adjustedSlicePx;
        }
      }

      if (pageIdx > 0) {
        pdf.addPage();
      }

      drawCanvasSlice(yOffsetPx, currentSlicePx, topMarginMm);
      lastBodySlicePx = currentSlicePx;
      yOffsetPx += currentSlicePx;
      pageIdx += 1;
    }

    if (anchorFooterSeparately) {
      const minGapPx = Math.round(10 * cssToCanvasScale);
      const footerHeightMm = footerHeightPx / pxPerMm;
      const anchoredFooterYMm = Math.max(
        topMarginMm,
        topMarginMm + printableHeightMm - footerHeightMm
      );

      if (pageIdx === 0) {
        drawCanvasSlice(footerTopPx!, footerHeightPx, anchoredFooterYMm);
      } else if (lastBodySlicePx + minGapPx + footerHeightPx <= sliceHeightPx) {
        drawCanvasSlice(footerTopPx!, footerHeightPx, anchoredFooterYMm);
      } else {
        pdf.addPage();
        drawCanvasSlice(footerTopPx!, footerHeightPx, anchoredFooterYMm);
      }
    }

    const totalPages = pdf.getNumberOfPages();
    for (let p = 1; p <= totalPages; p++) {
      pdf.setPage(p);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      pdf.setTextColor(100, 116, 139);
      pdf.text(
        `VetLife Laboratório Veterinário • Protocolo ${order.protocol_code}`,
        10,
        pageHeightMm - 6
      );
      pdf.text(`Página ${p} de ${totalPages}`, pageWidthMm - 10, pageHeightMm - 6, {
        align: 'right',
      });
    }

    const blob = pdf.output('blob');
    const dataUri = pdf.output('datauristring');
    const commaIdx = dataUri.indexOf(',');
    const base64 = commaIdx >= 0 ? dataUri.slice(commaIdx + 1) : dataUri;
    const safePatient = (order.patient?.name || 'Paciente')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'Paciente';
    const filename = `Laudo-${order.protocol_code}-${safePatient}.pdf`;

    return { blob, base64, filename };
  } finally {
    if (container.parentNode) {
      container.parentNode.removeChild(container);
    }
  }
}

/**
 * Generates and downloads a full-color A4 PDF matching the active HTML report template 1:1.
 */
export async function downloadOrderPdf(
  order: Order,
  customTemplate?: ReportTemplate,
  signatures?: Signature[]
): Promise<void> {
  try {
    const { blob, filename } = await generateOrderPdfBlob(order, customTemplate, signatures);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  } catch (err) {
    console.error('[VetLife PDF] Falha ao gerar PDF via html2canvas/jsPDF, abrindo impressão:', err);
    printFormattedReportWindow(order, customTemplate, signatures);
  }
}

/**
 * Opens a formatted A4 print preview window rendering ONLY the active HTML template (1:1 parity).
 */
export function printFormattedReportWindow(
  order: Order,
  customTemplate?: ReportTemplate,
  signatures?: Signature[]
): void {
  const normalizedOrder = normalizeOrderForPdf(order);
  const resolvedTemplate = customTemplate || normalizedOrder.template || DEFAULT_FALLBACK_TEMPLATE;
  const renderedHtml = renderReportHtmlWithDynamicTags(resolvedTemplate, normalizedOrder, signatures);
  const win = window.open('', '_blank', 'width=940,height=780');
  if (!win) {
    void downloadOrderPdf(order, resolvedTemplate, signatures);
    return;
  }
  win.document.write(`
    <!doctype html>
    <html lang="pt-BR">
      <head>
        <meta charset="utf-8" />
        <title>Laudo Oficial ${order.protocol_code} — VetLife Lab</title>
        <style>
          @page { size: A4 portrait; margin: 10mm; }
          * {
            box-sizing: border-box;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          body {
            font-family: Arial, Helvetica, sans-serif;
            color: #0f172a;
            margin: 0;
            padding: 16px;
            background: #ffffff;
            line-height: 1.45;
          }
          .a4-shell {
            position: relative;
            max-width: 794px;
            min-height: 277mm;
            margin: 0 auto;
            background: #ffffff;
            display: flex;
            flex-direction: column;
          }
          .watermark {
            position: fixed;
            inset: 0;
            display: flex;
            align-items: center;
            justify-content: center;
            pointer-events: none;
            z-index: 0;
            opacity: 0.045;
          }
          .watermark img {
            width: 340px;
            height: auto;
            object-fit: contain;
          }
          .report-content {
            position: relative;
            z-index: 1;
            flex: 1 0 auto;
            display: flex;
            flex-direction: column;
          }
          .report-content > .vetlife-report-root {
            flex: 1 0 auto;
            display: flex;
            flex-direction: column;
          }
          .vetlife-report-body {
            flex: 1 0 auto;
          }
          .vetlife-report-footer {
            margin-top: auto !important;
            padding-top: 12px;
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
          ${REPORT_SCOPED_CSS}
          @media print {
            body { padding: 0; }
            .a4-shell { max-width: none; }
          }
        </style>
      </head>
      <body>
        <div class="a4-shell">
          <div class="watermark">
            <img src="/images/vetlife-logo.jpg" alt="" />
          </div>
          <div class="report-content vetlife-report-root">${renderedHtml}</div>
        </div>
        <script>
          window.addEventListener('load', () => {
            try {
              const shell = document.querySelector('.a4-shell');
              if (shell) {
                const pageH = 1046;
                const pages = Math.max(1, Math.ceil(shell.scrollHeight / pageH));
                shell.style.minHeight = (pages * pageH) + 'px';
              }
            } catch (e) {}
            setTimeout(() => { window.print(); }, 350);
          });
        </script>
      </body>
    </html>
  `);
  win.document.close();
  try {
    const printRoot = win.document.querySelector('.vetlife-report-root') as HTMLElement | null;
    if (printRoot) {
      cleanupRenderedReportDom(printRoot);
    }
  } catch {
    // ignore cross-window cleanup errors if window closed immediately
  }
}

function wrapPdfText(input: string, maxChars: number): string[] {
  const clean = sanitizePdfText(input);
  if (clean.length <= maxChars) return [clean];
  const words = clean.split(' ');
  const out: string[] = [];
  let current = '';
  for (const w of words) {
    if ((current + ' ' + w).trim().length > maxChars) {
      if (current) out.push(current);
      current = w;
    } else {
      current = (current + ' ' + w).trim();
    }
  }
  if (current) out.push(current);
  return out;
}

export function inferMaterialAndTube(lbl: CollectionLabel): { material: string; tube: string } {
  const rawTube = (lbl.tube_type || 'Tubo Padrao').trim();
  const explicitMaterial =
    (typeof lbl.report_material === 'string' && lbl.report_material.trim()) ||
    (typeof lbl.material === 'string' && lbl.material.trim()) ||
    '';
  if (explicitMaterial) {
    return { material: explicitMaterial, tube: rawTube };
  }

  const lower = rawTube.toLowerCase();
  let material = 'Amostra';
  if (lower.includes('soro') || lower.includes('amarelo') || lower.includes('vermelh')) {
    material = 'Soro';
  } else if (
    lower.includes('sangue') ||
    lower.includes('edta') ||
    lower.includes('roxo') ||
    lower.includes('citrat') ||
    lower.includes('heparin')
  ) {
    material = 'Sangue';
  } else if (lower.includes('urina')) {
    material = 'Urina';
  } else if (lower.includes('fezes') || lower.includes('copro')) {
    material = 'Fezes';
  } else if (lower.includes('swab') || lower.includes('raspado') || lower.includes('pele')) {
    material = 'Swab/Pele';
  } else if (lower.includes('biops') || lower.includes('histop') || lower.includes('citol')) {
    material = 'Tecido';
  }
  return { material, tube: rawTube };
}

function formatThermalDateTime(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yy = String(d.getFullYear()).slice(-2);
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yy}, ${hh}:${min}`;
}

/**
 * Gera e baixa PDF 1.4 no tamanho exato 50mm x 30mm (141.73 pt x 85.04 pt)
 * para impressora térmica Zebra (1 etiqueta por página, estritamente Preto e Branco,
 * cabeçalho branco com código maior, paciente+data+espécie na mesma linha e rodapé CÓDIGO | EXAME).
 */
export function downloadThermalLabelsPdf(
  labels: CollectionLabel[],
  protocolCode?: string
): void {
  if (!labels || labels.length === 0) return;

  const W = 141.73; // 50 mm
  const H = 85.04;  // 30 mm

  const objects: string[] = [];
  const pageObjectIds: number[] = [];
  const contentObjectIds: number[] = [];
  let nextObjId = 5;

  for (let i = 0; i < labels.length; i++) {
    pageObjectIds.push(nextObjId++);
    contentObjectIds.push(nextObjId++);
  }

  objects[1] = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds
    .map((id) => `${id} 0 R`)
    .join(' ')}] /Count ${pageObjectIds.length} >>\nendobj\n`;
  objects[3] = '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n';
  objects[4] = '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n';

  for (let i = 0; i < labels.length; i++) {
    const lbl = labels[i];
    const pId = pageObjectIds[i];
    const cId = contentObjectIds[i];

    const patientUpper = sanitizePdfText((lbl.patient_name || 'PACIENTE').toUpperCase()).slice(0, 11);
    const tutorText = sanitizePdfText(`Tutor: ${lbl.tutor_name || '-'}`).slice(0, 32);
    const dateTimeStr = sanitizePdfText(formatThermalDateTime(lbl.created_at));
    const speciesText = sanitizePdfText(lbl.species || '').slice(0, 9);
    const { material, tube } = inferMaterialAndTube(lbl);
    const matTubeLines = wrapPdfText(`Material: ${material}  Tubo: ${tube}`, 36).slice(0, 2);
    const proto = sanitizePdfText(lbl.protocol_code || protocolCode || 'VET-2026');
    const examCode = sanitizePdfText(lbl.exam_code || '000');
    const examPipeLines = wrapPdfText(`${examCode} | ${lbl.exam_name || 'Exame'}`, 35).slice(0, 2);
    const idxStr = sanitizePdfText(`${lbl.label_index}/${lbl.total_labels_for_exam}`);

    const cmds: string[] = [];
    // Cabeçalho branco com texto preto e código do protocolo maior
    cmds.push('0 g 0 G');
    cmds.push('BT /F2 6.8 Tf 4.5 75.2 Td (VETLIFE) Tj ET');
    cmds.push(`BT /F2 8.6 Tf 40.0 74.8 Td (${proto}) Tj ET`);
    cmds.push(`BT /F2 6.8 Tf 120.0 75.2 Td (${idxStr}) Tj ET`);
    cmds.push('0.9 w 4.5 71.8 m 137.23 71.8 l S');

    // Linha 1: Paciente (cortado se grande) + Data/Hora + Espécie na mesma linha com fonte maior
    cmds.push(`BT /F2 7.4 Tf 4.5 62.8 Td (${patientUpper}) Tj ET`);
    cmds.push(`BT /F2 6.2 Tf 53.0 62.8 Td (${dateTimeStr}) Tj ET`);
    if (speciesText) {
      cmds.push(`BT /F2 6.2 Tf 97.5 62.8 Td (ESP: ${speciesText}) Tj ET`);
    }

    // Linha 2: Tutor + linha divisória
    cmds.push(`BT /F1 6.2 Tf 4.5 54.4 Td (${tutorText}) Tj ET`);
    cmds.push('0.5 w 4.5 51.0 m 137.23 51.0 l S');

    // Material e Tubo
    cmds.push(`BT /F1 5.8 Tf 4.5 43.8 Td (${matTubeLines[0] || ''}) Tj ET`);
    if (matTubeLines[1]) {
      cmds.push(`BT /F1 5.8 Tf 4.5 37.0 Td (${matTubeLines[1]}) Tj ET`);
    }

    // Caixa de rodapé: CÓDIGO | NOME/RESUMO DO EXAME (sem repetir protocolo, até 2 linhas)
    cmds.push('0.8 w 4.5 4.2 132.73 26.5 re S');
    cmds.push(`BT /F2 6.6 Tf 7.5 21.0 Td (${examPipeLines[0] || ''}) Tj ET`);
    if (examPipeLines[1]) {
      cmds.push(`BT /F1 6.0 Tf 7.5 11.5 Td (${examPipeLines[1]}) Tj ET`);
    }

    const stream = cmds.join('\n') + '\n';
    objects[pId] = `${pId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W.toFixed(
      2
    )} ${H.toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cId} 0 R >>\nendobj\n`;
    objects[cId] = `${cId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}endstream\nendobj\n`;
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let id = 1; id < nextObjId; id++) {
    offsets[id] = pdf.length;
    pdf += objects[id];
  }

  const xrefStart = pdf.length;
  pdf += `xref\n0 ${nextObjId}\n0000000000 65535 f \n`;
  for (let id = 1; id < nextObjId; id++) {
    pdf += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${nextObjId} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  const blob = new Blob([pdf], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const code = (protocolCode || labels[0]?.protocol_code || 'VETLIFE').replace(/[^a-zA-Z0-9_-]/g, '');
  link.href = url;
  link.download = `Etiquetas-Zebra-50x30mm-${code}.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export function printCollectionLabelsWindow(labels: CollectionLabel[]): void {
  const win = window.open('', '_blank', 'width=480,height=640');
  if (!win) {
    downloadThermalLabelsPdf(labels);
    return;
  }
  const pagesHtml = labels
    .map((lbl) => {
      const { material, tube } = inferMaterialAndTube(lbl);
      const dt = formatThermalDateTime(lbl.created_at);
      return `
      <div class="label-page">
        <div class="bar">
          <span class="brand-name">VETLIFE</span>
          <span class="proto-header">${lbl.protocol_code}</span>
          <span class="idx-header">${lbl.label_index}/${lbl.total_labels_for_exam}</span>
        </div>
        <div class="patient-row">
          <span class="patient">${(lbl.patient_name || '').toUpperCase()}</span>
          <span class="dt">${dt}</span>
          <span class="esp"><strong>ESP:</strong> ${lbl.species || '-'}</span>
        </div>
        <div class="tutor"><strong>Tutor:</strong> ${lbl.tutor_name || '-'}</div>
        <div class="mat"><strong>Material:</strong> ${material} &nbsp; <strong>Tubo:</strong> ${tube}</div>
        <div class="footer-box">
          <div class="exam-pipe"><span class="exam-code">${lbl.exam_code}</span> | ${lbl.exam_name}</div>
        </div>
      </div>
    `;
    })
    .join('');

  win.document.write(`
    <!doctype html>
    <html lang="pt-BR">
      <head>
        <meta charset="utf-8" />
        <title>Etiquetas Térmicas Zebra 50x30mm — VetLife</title>
        <style>
          @page { size: 50mm 30mm; margin: 0; }
          * { box-sizing: border-box; color: #000 !important; }
          body { margin: 0; padding: 0; font-family: Arial, Helvetica, sans-serif; background: #fff; }
          .label-page {
            width: 50mm; height: 30mm; padding: 1.2mm 1.5mm;
            page-break-after: always; break-after: page;
            display: flex; flex-direction: column; justify-content: space-between;
            background: #fff; border: 0; overflow: hidden;
          }
          .label-page:last-child { page-break-after: auto; break-after: auto; }
          .bar {
            background: #fff !important; color: #000 !important;
            border-bottom: 0.35mm solid #000;
            display: flex; justify-content: space-between; align-items: baseline;
            padding: 0 0 0.5mm 0; font-family: monospace; font-weight: 700;
          }
          .brand-name { font-size: 6.6pt; }
          .proto-header { font-size: 8.6pt; font-weight: 800; }
          .idx-header { font-size: 6.6pt; }
          .patient-row {
            display: flex; justify-content: space-between; align-items: baseline; gap: 1mm;
            padding-top: 0.3mm;
          }
          .patient {
            font-size: 7.4pt; font-weight: 800; line-height: 1.1;
            max-width: 42%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
          }
          .dt { font-size: 6.2pt; font-weight: 600; white-space: nowrap; }
          .esp { font-size: 6.2pt; font-weight: 700; white-space: nowrap; }
          .tutor {
            font-size: 6.2pt; line-height: 1.1;
            white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
            border-bottom: 0.25mm solid #000; padding-bottom: 0.5mm;
          }
          .mat { font-size: 5.8pt; line-height: 1.15; max-height: 5.8mm; overflow: hidden; }
          .footer-box { border: 0.3mm solid #000; padding: 0.6mm 1.1mm; background: #fff; }
          .exam-pipe {
            font-size: 6.2pt; font-weight: 600; line-height: 1.15;
            max-height: 5.8mm; overflow: hidden;
            display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
          }
          .exam-code { font-size: 7.2pt; font-weight: 800; font-family: monospace; }
          @media screen {
            body { background: #e5e5e5; padding: 12px; display: flex; flex-wrap: wrap; gap: 10px; }
            .label-page { box-shadow: 0 1px 4px rgba(0,0,0,0.25); }
          }
        </style>
      </head>
      <body>
        ${pagesHtml}
        <script>setTimeout(() => { window.print(); }, 300);</script>
      </body>
    </html>
  `);
  win.document.close();
}
