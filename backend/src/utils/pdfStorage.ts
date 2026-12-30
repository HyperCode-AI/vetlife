import { randomUUID } from 'crypto';
import zlib from 'zlib';
import { Invoice, Order, Quote, ReportTemplate, SampleLabel, Signature } from '../domain/entities';
import { getSupabaseClient } from '../infrastructure/database/supabaseClient';
import {
  buildDualCultureSections,
  buildHemogramaAndExtraSections,
  decodeHtmlEntities,
  expandInlineReferenceSegments,
  isDualCultureExam,
  isHemogramaStructuredExam,
  isMaterialOrMethodKey,
  resolveExamReportMaterialAndMethod,
  resolveSideBySideReference,
  stripFormControlsToText,
} from '../domain/services/ReportRendererService';

export interface PdfEmbeddedImage {
  width: number;
  height: number;
  colorSpace: '/DeviceRGB' | '/DeviceGray' | '/DeviceCMYK';
  bitsPerComponent: number;
  filter: '/DCTDecode' | '/FlateDecode';
  data: Buffer;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodeJpegForPdf(buf: Buffer): PdfEmbeddedImage | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset++;
      continue;
    }
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) break;
    const marker = buf[offset++];
    if (marker === 0xd9 || marker === 0xda) break;
    if (offset + 2 > buf.length) break;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) break;

    if (
      marker === 0xc0 ||
      marker === 0xc1 ||
      marker === 0xc2 ||
      marker === 0xc3 ||
      marker === 0xc5 ||
      marker === 0xc6 ||
      marker === 0xc7 ||
      marker === 0xc9 ||
      marker === 0xca ||
      marker === 0xcb
    ) {
      if (offset + 8 > buf.length) return null;
      const bitsPerComponent = buf[offset + 2];
      const height = buf.readUInt16BE(offset + 3);
      const width = buf.readUInt16BE(offset + 5);
      const components = buf[offset + 7];
      if (!width || !height) return null;
      const colorSpace: PdfEmbeddedImage['colorSpace'] =
        components === 1 ? '/DeviceGray' : components === 4 ? '/DeviceCMYK' : '/DeviceRGB';
      return {
        width,
        height,
        colorSpace,
        bitsPerComponent: bitsPerComponent || 8,
        filter: '/DCTDecode',
        data: buf,
      };
    }
    offset += segLen;
  }
  return null;
}

function decodePngForPdf(buf: Buffer): PdfEmbeddedImage | null {
  // PNG 8-byte magic header
  if (
    buf.length < 33 ||
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47 ||
    buf[4] !== 0x0d ||
    buf[5] !== 0x0a ||
    buf[6] !== 0x1a ||
    buf[7] !== 0x0a
  ) {
    return null;
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;
  const idatChunks: Buffer[] = [];

  let offset = 8;
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) break;

    if (type === 'IHDR' && length >= 13) {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      interlace = buf[dataStart + 12];
    } else if (type === 'PLTE') {
      palette = buf.subarray(dataStart, dataEnd);
    } else if (type === 'tRNS') {
      trns = buf.subarray(dataStart, dataEnd);
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4;
  }

  if (!width || !height || bitDepth !== 8 || interlace !== 0 || idatChunks.length === 0) {
    return null;
  }

  const channelsByColorType: Record<number, number> = {
    0: 1, // Grayscale
    2: 3, // RGB
    3: 1, // Indexed
    4: 2, // Grayscale + Alpha
    6: 4, // RGBA
  };
  const bpp = channelsByColorType[colorType];
  if (!bpp) return null;

  let inflated: Buffer;
  try {
    inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  } catch {
    return null;
  }

  const stride = width * bpp;
  if (inflated.length < height * (stride + 1)) {
    return null;
  }

  const raw = Buffer.alloc(height * stride);
  for (let row = 0; row < height; row++) {
    const filterType = inflated[row * (stride + 1)];
    const srcRowStart = row * (stride + 1) + 1;
    const dstRowStart = row * stride;

    for (let i = 0; i < stride; i++) {
      const x = inflated[srcRowStart + i];
      const a = i >= bpp ? raw[dstRowStart + i - bpp] : 0;
      const b = row > 0 ? raw[dstRowStart - stride + i] : 0;
      const c = row > 0 && i >= bpp ? raw[dstRowStart - stride + i - bpp] : 0;

      let recon = x;
      if (filterType === 1) {
        recon = (x + a) & 0xff;
      } else if (filterType === 2) {
        recon = (x + b) & 0xff;
      } else if (filterType === 3) {
        recon = (x + ((a + b) >> 1)) & 0xff;
      } else if (filterType === 4) {
        recon = (x + paethPredictor(a, b, c)) & 0xff;
      }
      raw[dstRowStart + i] = recon;
    }
  }

  // Convert to opaque 24-bit RGB composited on white (#ffffff) for universal PDF compatibility
  const rgb = Buffer.alloc(width * height * 3);
  let outIdx = 0;
  for (let row = 0; row < height; row++) {
    const rowStart = row * stride;
    for (let col = 0; col < width; col++) {
      const px = rowStart + col * bpp;
      let r = 255;
      let g = 255;
      let b = 255;
      let a = 255;

      if (colorType === 6) {
        r = raw[px];
        g = raw[px + 1];
        b = raw[px + 2];
        a = raw[px + 3];
      } else if (colorType === 2) {
        r = raw[px];
        g = raw[px + 1];
        b = raw[px + 2];
        if (trns && trns.length >= 6) {
          const tr = trns.readUInt16BE(0) & 0xff;
          const tg = trns.readUInt16BE(2) & 0xff;
          const tb = trns.readUInt16BE(4) & 0xff;
          if (r === tr && g === tg && b === tb) a = 0;
        }
      } else if (colorType === 4) {
        r = g = b = raw[px];
        a = raw[px + 1];
      } else if (colorType === 0) {
        r = g = b = raw[px];
        if (trns && trns.length >= 2 && r === (trns.readUInt16BE(0) & 0xff)) {
          a = 0;
        }
      } else if (colorType === 3 && palette) {
        const idx = raw[px];
        if (idx * 3 + 2 < palette.length) {
          r = palette[idx * 3];
          g = palette[idx * 3 + 1];
          b = palette[idx * 3 + 2];
        }
        if (trns && idx < trns.length) {
          a = trns[idx];
        }
      }

      if (a === 255) {
        rgb[outIdx++] = r;
        rgb[outIdx++] = g;
        rgb[outIdx++] = b;
      } else if (a === 0) {
        rgb[outIdx++] = 255;
        rgb[outIdx++] = 255;
        rgb[outIdx++] = 255;
      } else {
        const inv = 255 - a;
        rgb[outIdx++] = Math.round((r * a + 255 * inv) / 255);
        rgb[outIdx++] = Math.round((g * a + 255 * inv) / 255);
        rgb[outIdx++] = Math.round((b * a + 255 * inv) / 255);
      }
    }
  }

  return {
    width,
    height,
    colorSpace: '/DeviceRGB',
    bitsPerComponent: 8,
    filter: '/FlateDecode',
    data: zlib.deflateSync(rgb),
  };
}

/**
 * Decodifica uma assinatura em Data URL (PNG ou JPEG) para objeto XObject de imagem PDF 1.4.
 */
export function decodeImageDataUrlForPdf(dataUrl?: string | null): PdfEmbeddedImage | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.trim().match(/^data:image\/(png|jpeg|jpg);base64,([\s\S]+)$/i);
  if (!match) return null;

  const mime = match[1].toLowerCase();
  let buf: Buffer;
  try {
    buf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  } catch {
    return null;
  }
  if (!buf || buf.length < 16) return null;

  if (mime === 'png') {
    return decodePngForPdf(buf);
  }
  return decodeJpegForPdf(buf);
}

const localPdfStore = new Map<string, Buffer>();

const CP1252_SPECIAL_MAP: Record<number, number> = {
  0x20ac: 0x80, // €
  0x201a: 0x82, // ‚
  0x0192: 0x83, // ƒ
  0x201e: 0x84, // „
  0x2026: 0x85, // …
  0x2020: 0x86, // †
  0x2021: 0x87, // ‡
  0x02c6: 0x88, // ˆ
  0x2030: 0x89, // ‰
  0x0160: 0x8a, // Š
  0x2039: 0x8b, // ‹
  0x0152: 0x8c, // Œ
  0x017d: 0x8e, // Ž
  0x2018: 0x91, // ‘
  0x2019: 0x92, // ’
  0x201c: 0x93, // “
  0x201d: 0x94, // ”
  0x2022: 0x95, // •
  0x2013: 0x96, // –
  0x2014: 0x97, // —
  0x02dc: 0x98, // ˜
  0x2122: 0x99, // ™
  0x0161: 0x9a, // š
  0x203a: 0x9b, // ›
  0x0153: 0x9c, // œ
  0x017e: 0x9e, // ž
  0x0178: 0x9f, // Ÿ
  0x03bc: 0xb5, // Greek μ -> micro sign µ (WinAnsi 0xB5)
};

function unicodeCodePointToWinAnsiByte(cp: number): number | null {
  if (cp >= 0x20 && cp <= 0x7e) return cp;
  if (cp >= 0xa0 && cp <= 0xff) return cp;
  const mapped = CP1252_SPECIAL_MAP[cp];
  return mapped !== undefined ? mapped : null;
}

/**
 * Normaliza texto HTML/Unicode para texto limpo compatível com WinAnsi (CP1252),
 * preservando integralmente toda acentuação em português e símbolos clínicos (º, ª, °, ², ³, µ, –, —, •).
 */
function toPlainPdfText(input: string): string {
  const withoutControls = stripFormControlsToText(String(input || ''));
  const decoded = decodeHtmlEntities(withoutControls.replace(/<[^>]+>/g, ' '))
    .replace(/\u2264/g, '<=')
    .replace(/\u2265/g, '>=')
    .replace(/\u03bc/g, '\u00b5') // Greek μ -> µ
    .normalize('NFC');

  let out = '';
  for (const ch of decoded) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    if (cp === 0x09 || cp === 0x0a || cp === 0x0d) {
      out += ' ';
      continue;
    }
    if (unicodeCodePointToWinAnsiByte(cp) !== null) {
      out += ch;
      continue;
    }
    // Fallback seguro apenas para caracteres realmente fora do CP1252
    const asciiFallback = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (asciiFallback && /^[\x20-\x7E]+$/.test(asciiFallback)) {
      out += asciiFallback;
    } else {
      out += ' ';
    }
  }

  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Codifica uma string Unicode como literal PDF 1.4 em WinAnsiEncoding (CP1252),
 * usando escapes octais \ooo para bytes >= 0x80 (ex.: ç -> \347, ã -> \343, é -> \351).
 */
export function encodePdfWinAnsiLiteral(plain: string): string {
  const normalized = String(plain || '').normalize('NFC');
  let out = '';
  for (const ch of normalized) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    let byte = unicodeCodePointToWinAnsiByte(cp);
    if (byte === null) {
      const asciiFallback = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (asciiFallback && asciiFallback.length === 1) {
        byte = unicodeCodePointToWinAnsiByte(asciiFallback.codePointAt(0)!);
      }
    }
    if (byte === null) {
      out += ' ';
      continue;
    }
    if (byte === 0x5c) {
      out += '\\\\';
    } else if (byte === 0x28) {
      out += '\\(';
    } else if (byte === 0x29) {
      out += '\\)';
    } else if (byte >= 0x80) {
      out += `\\${byte.toString(8).padStart(3, '0')}`;
    } else {
      out += String.fromCharCode(byte);
    }
  }
  return out;
}

function sanitizePdfText(input: string): string {
  return encodePdfWinAnsiLiteral(toPlainPdfText(input));
}

function wrapLine(text: string, maxChars = 92): string[] {
  const clean = toPlainPdfText(text);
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

function toPlainAsciiPdf(input: string): string {
  return toPlainPdfText(input);
}

function escapePdfLiteral(plain: string): string {
  return encodePdfWinAnsiLiteral(plain);
}

function estimateHelveticaWidth(text: string, fontSize: number, bold = false): number {
  let factor = 0;
  for (const ch of text) {
    const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '') || ch;
    if ('ilI1.,:;|\'!` '.includes(base)) {
      factor += 0.28;
    } else if ('fjrt()[]/\\-–'.includes(base)) {
      factor += 0.36;
    } else if ('MWmw@%—'.includes(base)) {
      factor += 0.85;
    } else if (base >= 'A' && base <= 'Z') {
      factor += 0.70;
    } else {
      factor += 0.56;
    }
  }
  return factor * fontSize * (bold ? 1.08 : 1.0);
}

function wrapHelveticaText(
  input: string,
  maxWidthPt: number,
  fontSize: number,
  bold = false
): string[] {
  const clean = toPlainAsciiPdf(input);
  if (!clean) return [''];
  if (estimateHelveticaWidth(clean, fontSize, bold) <= maxWidthPt) return [clean];

  const words = clean.split(' ');
  const out: string[] = [];
  let current = '';

  for (const word of words) {
    if (estimateHelveticaWidth(word, fontSize, bold) > maxWidthPt) {
      if (current) {
        out.push(current);
        current = '';
      }
      let chunk = '';
      for (const ch of word) {
        const next = chunk + ch;
        if (chunk && estimateHelveticaWidth(next, fontSize, bold) > maxWidthPt) {
          out.push(chunk);
          chunk = ch;
        } else {
          chunk = next;
        }
      }
      if (chunk) current = chunk;
      continue;
    }

    const candidate = current ? `${current} ${word}` : word;
    if (estimateHelveticaWidth(candidate, fontSize, bold) > maxWidthPt) {
      if (current) out.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }

  if (current) out.push(current);
  return out.length > 0 ? out : [''];
}

/**
 * Divide referencias que contenham '|' ou quebras de linha para que cada parametro
 * seja renderizado em sua propria linha dentro da tabela e da secao de referencias,
 * preservando cabecalhos entre colchetes [...] intactos em linha propria e
 * convertendo tabelas HTML em linhas limpas sem tags cruas.
 */
function splitPipeReferenceLines(
  rawRef: string,
  maxWidthPt: number,
  fontSize: number
): string[] {
  const withoutControls = stripFormControlsToText(String(rawRef || ''));
  const stripped = decodeHtmlEntities(
    withoutControls
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(td|th)>\s*<(td|th)\b[^>]*>/gi, ' - ')
      .replace(/<\/(p|div|li|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  );

  const normalized = stripped.replace(/\[([^\]]+)\]/g, (_match, inner: string) => {
    const cleanedInner = inner
      .split('|')
      .map((part) => part.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join(' - ');
    return cleanedInner ? `\n[${cleanedInner}]\n` : '';
  });

  const segments: string[] = [];
  for (const rawLine of normalized.split(/\r?\n/)) {
    for (const seg of expandInlineReferenceSegments(rawLine)) {
      const cleaned = toPlainAsciiPdf(seg);
      if (cleaned.length > 0 && !/^[-_.:|]+$/.test(cleaned)) {
        segments.push(cleaned);
      }
    }
  }

  if (segments.length === 0) {
    return ['-'];
  }

  const lines: string[] = [];
  for (const seg of segments) {
    const wrapped = wrapHelveticaText(seg, maxWidthPt, fontSize, false).filter((l) => l.trim().length > 0);
    lines.push(...wrapped);
  }
  return lines.length > 0 ? lines : ['-'];
}

function resolveResultReferenceSnapshot(res: NonNullable<Order['results']>[number]): string {
  const fromMatchedList =
    Array.isArray(res.matched_references) && res.matched_references.length > 0
      ? res.matched_references
          .filter((ref) => ref?.reference_text_content && ref.reference_text_content.trim())
          .map((ref) => {
            const rangeLabel = `${ref.species} | Sexo: ${ref.gender} | Idade: ${ref.min_age_days} a ${ref.max_age_days} dias`;
            const content = ref.reference_text_content.trim();
            const paramName = String(ref.parameter_name || '').trim();
            const isMultiOrKeyed = /[|\n;:]/.test(content);
            const formatted = paramName && !isMultiOrKeyed ? `${paramName}: ${content}` : content;
            return `[${rangeLabel}] ${formatted}`;
          })
          .join('\n')
          .trim()
      : '';

  if (fromMatchedList) {
    return fromMatchedList;
  }

  const rawSnap = typeof res.reference_snapshot === 'string' ? res.reference_snapshot.trim() : '';
  const isGenericFallback = /^valores de refer[eê]ncia padr[aã]o\b/i.test(rawSnap);
  if (rawSnap && !isGenericFallback) {
    return rawSnap;
  }

  const singleRef = (res as any).matched_reference?.reference_text_content;
  if (typeof singleRef === 'string' && singleRef.trim()) {
    return singleRef.trim();
  }

  return rawSnap;
}

function formatOrderDateBr(iso?: string | null): string {
  if (!iso) return new Date().toLocaleDateString('pt-BR');
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatOrderDateTimeBr(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

export interface PdfHeaderFooterConfig {
  labTitle: string;
  labSubtitle: string;
  labTagline: string;
  headerRightLines: Array<{ text: string; style: 'dark' | 'teal' | 'navy' | 'muted' }>;
  footerCols: [
    { heading: string; lines: string[] },
    { heading: string; lines: string[] },
    { heading: string; lines: string[] },
  ];
  footerDisclaimer: string;
  footerBrandPrefix: string;
}

function extractBalancedSlotHtml(html: string, slotName: string): string | null {
  if (!html) return null;
  const openRe = new RegExp(
    `<([a-z][a-z0-9]*)\\b[^>]*\\bdata-slot\\s*=\\s*(?:"${slotName}"|'${slotName}')[^>]*>`,
    'i'
  );
  const m = openRe.exec(html);
  if (!m || m.index === undefined) return null;
  const tagName = m[1].toLowerCase();
  const contentStart = m.index + m[0].length;
  const tagRe = new RegExp(`<(\\/?)${tagName}\\b[^>]*>`, 'gi');
  tagRe.lastIndex = contentStart;
  let depth = 1;
  let tm: RegExpExecArray | null;
  while ((tm = tagRe.exec(html)) !== null) {
    if (tm[1] === '/') {
      depth--;
      if (depth === 0) {
        return html.slice(contentStart, tm.index);
      }
    } else if (!tm[0].endsWith('/>')) {
      depth++;
    }
  }
  return null;
}

function htmlFragmentToCleanLines(fragment: string): string[] {
  const withoutControls = stripFormControlsToText(String(fragment || ''));
  const withBreaks = withoutControls
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(withBreaks)
    .split(/\r?\n/)
    .map((line) => toPlainPdfText(line))
    .filter((line) => line.length > 0 && !/^\{\{assinaturas\}\}$/i.test(line));
}

function applyTemplateInlineTags(
  text: string,
  vars: { protocolCode: string; releaseStr: string; orderDateStr: string }
): string {
  return String(text || '')
    .split('{{protocolo}}').join(vars.protocolCode)
    .split('{{data}}').join(vars.releaseStr)
    .split('{{data_liberacao}}').join(vars.releaseStr)
    .split('{{data_pedido}}').join(vars.orderDateStr)
    .replace(/\{\{[a-z0-9_]+\}\}/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extrai cabeçalho e rodapé editáveis de um ReportTemplate (via `data-slot`
 * com fallback inteligente para HTML livre editado pelo cliente), preservando
 * integralmente o layout visual aprovado do PDF oficial VetLife.
 */
export function extractPdfHeaderFooterFromTemplate(
  template?: ReportTemplate | null,
  vars: { protocolCode: string; releaseStr: string; orderDateStr: string } = {
    protocolCode: 'VET-2026',
    releaseStr: '',
    orderDateStr: '',
  }
): PdfHeaderFooterConfig {
  const defaults: PdfHeaderFooterConfig = {
    labTitle: 'VETLIFE',
    labSubtitle: 'DIAGNÓSTICOS VETERINÁRIOS',
    labTagline: 'Laboratório Clínico Veterinário',
    headerRightLines: [
      {
        text: 'R. La Salles, 424 - Mocoquinha, São Sebastião do Paraíso - MG',
        style: 'dark',
      },
      {
        text: 'WhatsApp: (35) 98458-1997 | vetlifelab.com.br',
        style: 'teal',
      },
      {
        text: `Protocolo: ${vars.protocolCode} | Emissão: ${vars.releaseStr}`,
        style: 'navy',
      },
    ],
    footerCols: [
      {
        heading: 'ENDEREÇO',
        lines: ['R. La Salles, 424 - Mocoquinha', 'São Sebastião do Paraíso - MG, 37950-000'],
      },
      {
        heading: 'CONTATO',
        lines: ['Recepção / Técnico: (35) 98458-1997', 'Financeiro: (35) 98445-1372 | vetlifelab.com.br'],
      },
      {
        heading: 'HORÁRIOS',
        lines: ['Seg a Sex: 09:00 - 17:00 | Sáb: 09:00 - 11:00', 'Plantões 24h | Consulta de laudos online 24h'],
      },
    ],
    footerDisclaimer:
      'Este laudo possui caráter técnico-laboratorial e deve ser interpretado exclusivamente por Médico Veterinário. Documento validado eletronicamente.',
    footerBrandPrefix: 'VetLife Diagnósticos Veterinários',
  };

  if (!template) {
    return defaults;
  }

  const headerHtml = String(template.header_html || '');
  const footerHtml = String(template.footer_html || '');

  // 1. Left header slots (lab-title, lab-subtitle, lab-tagline)
  const titleSlot = extractBalancedSlotHtml(headerHtml, 'lab-title');
  const subtitleSlot = extractBalancedSlotHtml(headerHtml, 'lab-subtitle');
  const taglineSlot = extractBalancedSlotHtml(headerHtml, 'lab-tagline');

  const labTitle = titleSlot
    ? applyTemplateInlineTags(htmlFragmentToCleanLines(titleSlot).join(' '), vars) || defaults.labTitle
    : defaults.labTitle;
  const labSubtitle = subtitleSlot
    ? applyTemplateInlineTags(htmlFragmentToCleanLines(subtitleSlot).join(' '), vars) || defaults.labSubtitle
    : defaults.labSubtitle;
  const labTagline = taglineSlot !== null
    ? applyTemplateInlineTags(htmlFragmentToCleanLines(taglineSlot).join(' '), vars)
    : defaults.labTagline;

  // 2. Right header lines (supports data-slot="header-right-*" + any extra custom lines added inside the right <td>)
  let headerRightLines = defaults.headerRightLines;
  const rightTdMatch = headerHtml.match(
    /<td\b[^>]*>(?:(?!<\/td>)[\s\S])*?data-slot\s*=\s*["']header-(?:right-1|right-2|meta)["'](?:(?!<\/td>)[\s\S])*?<\/td>/i
  );

  if (rightTdMatch) {
    const rawLines = htmlFragmentToCleanLines(rightTdMatch[0])
      .map((l) => applyTemplateInlineTags(l, vars))
      .filter(Boolean);
    if (rawLines.length > 0) {
      headerRightLines = rawLines.slice(0, 5).map((text, idx) => {
        if (/protocolo\s*:/i.test(text) || idx === rawLines.length - 1) {
          return { text, style: 'navy' as const };
        }
        if (/whatsapp|vetlifelab\.com|https?:\/\//i.test(text) || idx === 1) {
          return { text, style: 'teal' as const };
        }
        if (idx === 0) {
          return { text, style: 'dark' as const };
        }
        return { text, style: 'muted' as const };
      });
    }
  } else {
    const r1 = extractBalancedSlotHtml(headerHtml, 'header-right-1');
    const r2 = extractBalancedSlotHtml(headerHtml, 'header-right-2');
    const r3 = extractBalancedSlotHtml(headerHtml, 'header-right-3');
    const rMeta = extractBalancedSlotHtml(headerHtml, 'header-meta');
    if (r1 !== null || r2 !== null || r3 !== null || rMeta !== null) {
      const collected: PdfHeaderFooterConfig['headerRightLines'] = [];
      if (r1) {
        const t = applyTemplateInlineTags(htmlFragmentToCleanLines(r1).join(' '), vars);
        if (t) collected.push({ text: t, style: 'dark' });
      }
      if (r2) {
        const t = applyTemplateInlineTags(htmlFragmentToCleanLines(r2).join(' '), vars);
        if (t) collected.push({ text: t, style: 'teal' });
      }
      if (r3) {
        const t = applyTemplateInlineTags(htmlFragmentToCleanLines(r3).join(' '), vars);
        if (t) collected.push({ text: t, style: 'muted' });
      }
      if (rMeta) {
        const t = applyTemplateInlineTags(htmlFragmentToCleanLines(rMeta).join(' '), vars);
        if (t) collected.push({ text: t, style: 'navy' });
      }
      if (collected.length > 0) {
        headerRightLines = collected;
      }
    }
  }

  // 3. Footer 3 columns (footer-col-1, footer-col-2, footer-col-3) + fallback to 3-cell <table>
  const footerCols: PdfHeaderFooterConfig['footerCols'] = [
    { ...defaults.footerCols[0], lines: [...defaults.footerCols[0].lines] },
    { ...defaults.footerCols[1], lines: [...defaults.footerCols[1].lines] },
    { ...defaults.footerCols[2], lines: [...defaults.footerCols[2].lines] },
  ];

  let foundAnyFooterColSlot = false;
  for (let c = 0; c < 3; c++) {
    const slotHtml = extractBalancedSlotHtml(footerHtml, `footer-col-${c + 1}`);
    if (slotHtml !== null) {
      foundAnyFooterColSlot = true;
      const colLines = htmlFragmentToCleanLines(slotHtml)
        .map((l) => applyTemplateInlineTags(l, vars))
        .filter(Boolean);
      if (colLines.length > 0) {
        footerCols[c] = {
          heading: colLines[0],
          lines: colLines.slice(1, 3),
        };
      }
    }
  }

  if (!foundAnyFooterColSlot && footerHtml) {
    const tableMatches = footerHtml.match(/<table\b[^>]*>[\s\S]*?<\/table>/gi) || [];
    for (const tbl of tableMatches) {
      const tds = tbl.match(/<td\b[^>]*>[\s\S]*?<\/td>/gi) || [];
      if (tds.length === 3) {
        for (let c = 0; c < 3; c++) {
          const colLines = htmlFragmentToCleanLines(tds[c])
            .map((l) => applyTemplateInlineTags(l, vars))
            .filter(Boolean);
          if (colLines.length > 0) {
            footerCols[c] = {
              heading: colLines[0],
              lines: colLines.slice(1, 3),
            };
          }
        }
        break;
      }
    }
  }

  // 4. Footer disclaimer
  const disclaimerSlot = extractBalancedSlotHtml(footerHtml, 'footer-disclaimer');
  let footerDisclaimer = defaults.footerDisclaimer;
  if (disclaimerSlot !== null) {
    const txt = applyTemplateInlineTags(htmlFragmentToCleanLines(disclaimerSlot).join(' '), vars);
    if (txt) {
      footerDisclaimer = txt;
    }
  }

  const footerBrandPrefix =
    labTitle.toUpperCase() === 'VETLIFE' && labSubtitle.toUpperCase() === 'DIAGNÓSTICOS VETERINÁRIOS'
      ? defaults.footerBrandPrefix
      : `${labTitle} ${labSubtitle}`.trim();

  return {
    labTitle,
    labSubtitle,
    labTagline,
    headerRightLines,
    footerCols,
    footerDisclaimer,
    footerBrandPrefix,
  };
}

/**
 * Gera um documento PDF 1.4 valido (binario) com identidade visual VetLife
 * (Navy #0b2240 + Teal #118a8a + Soft Tint #f0f8f8, Helvetica/Helvetica-Bold)
 * alimentado pelos textos editáveis do ReportTemplate cadastrado no banco,
 * para um exame especifico (singleResultId) ou concatenando todos os exames do atendimento.
 */
export function buildOrderPdfBuffer(
  order: Order,
  singleResultId?: string,
  activeSignatures?: Signature[],
  template?: ReportTemplate | null
): Buffer {
  const W = 595;
  const H = 842;
  const M_LEFT = 36;
  const M_RIGHT = 36;
  const CONTENT_W = W - M_LEFT - M_RIGHT; // 523 pt
  const BOTTOM_LIMIT = 104;

  // VetLife brand palette
  const NAVY_FILL = '0.043 0.133 0.251 rg';
  const NAVY_STROKE = '0.043 0.133 0.251 RG';
  const TEAL_FILL = '0.067 0.541 0.541 rg';
  const TEAL_STROKE = '0.067 0.541 0.541 RG';
  const SOFT_TINT_FILL = '0.941 0.973 0.973 rg';
  const ZEBRA_FILL = '0.969 0.984 0.988 rg';
  const WHITE_FILL = '1 1 1 rg';
  const BORDER_STROKE = '0.820 0.863 0.894 RG';
  const TEXT_DARK = '0.118 0.161 0.231 rg';
  const TEXT_MUTED = '0.392 0.455 0.545 rg';

  const resultsToInclude = singleResultId
    ? (order.results || []).filter((r) => r.id === singleResultId)
    : order.results || [];

  const releaseStr = formatOrderDateTimeBr(new Date().toISOString());
  const orderDateStr = formatOrderDateBr(order.created_at);
  const protocolCode = toPlainAsciiPdf(order.protocol_code || order.id || 'VET-2026');
  const statusUpper = toPlainAsciiPdf((order.status || 'pendente').toUpperCase());

  const patientName = toPlainAsciiPdf(order.patient?.name || '-');
  const patientSpecies = toPlainAsciiPdf(order.patient?.species || '-');
  const patientBreed = toPlainAsciiPdf(order.patient?.breed || '-');
  const patientGender =
    order.patient?.gender === 'M'
      ? 'Macho'
      : order.patient?.gender === 'F'
      ? 'Fêmea'
      : toPlainAsciiPdf(order.patient?.gender || '-');
  const patientAge = toPlainAsciiPdf(
    order.patient?.age_label ||
      (order.patient?.age_days ? `${order.patient.age_days} dias` : '-')
  );
  const tutorName = toPlainAsciiPdf(order.patient?.tutor_name || '-');
  const tutorPhone = toPlainAsciiPdf(order.patient?.tutor_phone || '-');
  const vetName = toPlainAsciiPdf(order.vet?.name || '-');
  const vetCrmv = toPlainAsciiPdf(order.vet?.crmv || '-');
  const vetClinic = toPlainAsciiPdf(order.vet?.clinic_name || 'Clínica Parceira');

  const effectiveTemplate = template !== undefined ? template : order.template || null;
  const tplCfg = extractPdfHeaderFooterFromTemplate(effectiveTemplate, {
    protocolCode,
    releaseStr,
    orderDateStr,
  });

  const pages: string[][] = [];
  let cmds: string[] = [];
  let y = 0;

  const drawText = (
    text: string,
    x: number,
    yPos: number,
    size: number,
    bold: boolean,
    colorCmd: string
  ) => {
    const clean = toPlainAsciiPdf(text);
    if (!clean) return;
    const font = bold ? '/F2' : '/F1';
    cmds.push(
      `${colorCmd}\nBT ${font} ${size.toFixed(1)} Tf 1 0 0 1 ${x.toFixed(2)} ${yPos.toFixed(
        2
      )} Tm (${escapePdfLiteral(clean)}) Tj ET`
    );
  };

  const drawRightText = (
    text: string,
    rightX: number,
    yPos: number,
    size: number,
    bold: boolean,
    colorCmd: string
  ) => {
    const clean = toPlainAsciiPdf(text);
    if (!clean) return;
    const w = estimateHelveticaWidth(clean, size, bold);
    const x = Math.max(M_LEFT, rightX - w);
    drawText(clean, x, yPos, size, bold, colorCmd);
  };

  const drawRectFill = (x: number, yBottom: number, w: number, h: number, fillCmd: string) => {
    cmds.push(`${fillCmd}\n${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  };

  const drawRectStroke = (
    x: number,
    yBottom: number,
    w: number,
    h: number,
    strokeCmd: string,
    lineWidth = 0.6
  ) => {
    cmds.push(
      `${lineWidth.toFixed(2)} w ${strokeCmd}\n${x.toFixed(2)} ${yBottom.toFixed(
        2
      )} ${w.toFixed(2)} ${h.toFixed(2)} re S`
    );
  };

  const drawLine = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    strokeCmd: string,
    lineWidth = 0.8
  ) => {
    cmds.push(
      `${lineWidth.toFixed(2)} w ${strokeCmd}\n${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(
        2
      )} ${y2.toFixed(2)} l S`
    );
  };

  const startNewPage = () => {
    cmds = [];
    pages.push(cmds);

    // Top branded dual-tone header band (Navy + Teal)
    drawRectFill(0, H - 8, W, 8, NAVY_FILL);
    drawRectFill(0, H - 11, W, 3, TEAL_FILL);

    // Left brand identity with Teal accent bar (alimentado pelo ReportTemplate)
    drawRectFill(M_LEFT, 777, 4, 42, TEAL_FILL);
    drawText(tplCfg.labTitle, M_LEFT + 10, 804, 18, true, NAVY_FILL);
    drawText(tplCfg.labSubtitle, M_LEFT + 10, 791, 9, true, TEAL_FILL);
    if (tplCfg.labTagline) {
      drawText(tplCfg.labTagline, M_LEFT + 10, 780, 7.2, false, TEXT_MUTED);
    }

    // Right-aligned lines (alimentado pelo ReportTemplate, suportando linhas extras)
    const rightEdge = W - M_RIGHT;
    const rightCount = tplCfg.headerRightLines.length;
    const yPositionsByCount: Record<number, number[]> = {
      1: [796],
      2: [804, 788],
      3: [809, 796, 783],
      4: [813, 802, 791, 780],
      5: [815, 806, 797, 788, 779],
    };
    const rightYs = yPositionsByCount[rightCount] || yPositionsByCount[4];
    tplCfg.headerRightLines.forEach((line, idx) => {
      const yPos = rightYs[idx] ?? 780;
      const isBold = line.style === 'teal' || line.style === 'navy';
      const fontSize = isBold ? 7.4 : 7.2;
      const colorCmd =
        line.style === 'teal'
          ? TEAL_FILL
          : line.style === 'navy'
            ? NAVY_FILL
            : line.style === 'muted'
              ? TEXT_MUTED
              : TEXT_DARK;
      drawRightText(line.text, rightEdge, yPos, fontSize, isBold, colorCmd);
    });

    // Navy divider rule
    drawLine(M_LEFT, 769, W - M_RIGHT, 769, NAVY_STROKE, 1.5);

    y = 758;
  };

  const ensureSpace = (neededPt: number): boolean => {
    if (y - neededPt < BOTTOM_LIMIT) {
      startNewPage();
      return true;
    }
    return false;
  };

  const drawTableHeader = (speciesLabel: string) => {
    const rowH = 18;
    drawRectFill(M_LEFT, y - rowH, CONTENT_W, rowH, TEAL_FILL);
    drawRectStroke(M_LEFT, y - rowH, CONTENT_W, rowH, TEAL_STROKE, 0.5);
    const textY = y - 12.2;
    drawText('PARÂMETRO ANALISADO', M_LEFT + 6, textY, 7.8, true, WHITE_FILL);
    drawText('RESULTADO OBTIDO', M_LEFT + 178, textY, 7.8, true, WHITE_FILL);
    const refHeader =
      wrapHelveticaText(`VALORES DE REFERÊNCIA (${speciesLabel})`, CONTENT_W - 298 - 6, 7.8, true)[0] ||
      'VALORES DE REFERÊNCIA';
    drawText(refHeader, M_LEFT + 298, textY, 7.8, true, WHITE_FILL);
    y -= rowH;
  };

  // Start Page 1
  startNewPage();

  // Structured 2-pair patient info grid (Navy & Teal label cells + crisp borders)
  const colL1 = 76;
  const colV1 = 185;
  const colL2 = 80;
  const colV2 = CONTENT_W - colL1 - colV1 - colL2; // 182 pt
  const gridRowH = 18;

  const infoRows: Array<[string, string, string, string]> = [
    ['PACIENTE', patientName, 'PROTOCOLO', protocolCode],
    ['ESPÉCIE / RAÇA', `${patientSpecies} / ${patientBreed}`, 'SEXO / IDADE', `${patientGender} / ${patientAge}`],
    ['TUTOR(A)', tutorName, 'CONTATO', tutorPhone],
    ['VETERINÁRIO', `${vetName} (${vetCrmv})`, 'CLÍNICA / DATA', `${vetClinic} | ${orderDateStr}`],
  ];

  infoRows.forEach(([l1, v1, l2, v2], rowIdx) => {
    const rowBottom = y - gridRowH;
    const valBg = rowIdx % 2 === 0 ? SOFT_TINT_FILL : WHITE_FILL;

    // Label 1 (Navy)
    drawRectFill(M_LEFT, rowBottom, colL1, gridRowH, NAVY_FILL);
    // Value 1
    drawRectFill(M_LEFT + colL1, rowBottom, colV1, gridRowH, valBg);
    // Label 2 (Teal)
    drawRectFill(M_LEFT + colL1 + colV1, rowBottom, colL2, gridRowH, TEAL_FILL);
    // Value 2
    drawRectFill(M_LEFT + colL1 + colV1 + colL2, rowBottom, colV2, gridRowH, valBg);

    // Crisp cell borders
    drawRectStroke(M_LEFT, rowBottom, CONTENT_W, gridRowH, BORDER_STROKE, 0.6);
    drawLine(M_LEFT + colL1, rowBottom, M_LEFT + colL1, y, BORDER_STROKE, 0.5);
    drawLine(M_LEFT + colL1 + colV1, rowBottom, M_LEFT + colL1 + colV1, y, BORDER_STROKE, 0.5);
    drawLine(
      M_LEFT + colL1 + colV1 + colL2,
      rowBottom,
      M_LEFT + colL1 + colV1 + colL2,
      y,
      BORDER_STROKE,
      0.5
    );

    const textY = rowBottom + 5.6;
    drawText(l1, M_LEFT + 5, textY, 7.0, true, WHITE_FILL);
    const v1Clip = wrapHelveticaText(v1, colV1 - 10, 7.6, rowIdx === 0)[0] || '-';
    drawText(v1Clip, M_LEFT + colL1 + 5, textY, 7.6, rowIdx === 0, TEXT_DARK);

    drawText(l2, M_LEFT + colL1 + colV1 + 5, textY, 7.0, true, WHITE_FILL);
    const v2Clip = wrapHelveticaText(v2, colV2 - 10, 7.6, rowIdx === 0)[0] || '-';
    drawText(v2Clip, M_LEFT + colL1 + colV1 + colL2 + 5, textY, 7.6, rowIdx === 0, TEXT_DARK);

    y = rowBottom;
  });

  y -= 10;

  // Navy RESULTADO(S) Banner
  const bannerH = 21;
  drawRectFill(M_LEFT, y - bannerH, CONTENT_W, bannerH, NAVY_FILL);
  const bannerTitle = singleResultId
    ? 'RESULTADO(S) ANALÍTICO(S) - LAUDO INDIVIDUAL'
    : `RESULTADO(S) ANALÍTICO(S) - LAUDO COMPLETO (${resultsToInclude.length} EXAME(S))`;
  drawText(bannerTitle, M_LEFT + 8, y - 14.2, 8.8, true, WHITE_FILL);
  drawRightText(`STATUS: ${statusUpper}`, W - M_RIGHT - 8, y - 14.2, 7.8, true, '0.678 0.929 0.929 rg');
  y -= bannerH + 10;

  // Results per exam
  const c1W = 172;
  const c2W = 120;
  const c3W = CONTENT_W - c1W - c2W; // 231 pt
  let prevExamWasHemogramaOrMixed = false;

  resultsToInclude.forEach((res, idx) => {
    const examCode = toPlainAsciiPdf(res.exam?.code || (res as any).exam_code || 'EXM');
    const examName = toPlainAsciiPdf(res.exam?.name || (res as any).exam_name || 'Exame Laboratorial');
    const examSection = toPlainAsciiPdf(res.exam?.section || (res as any).section || 'Geral');
    const examTitleLines = wrapHelveticaText(
      `${idx + 1}. [${examCode}] ${examName}`,
      CONTENT_W - 22,
      9.2,
      true
    );

    const calloutH = examTitleLines.length * 11.8 + 18;
    const rawDynamicForBreak = res.dynamic_content || {};
    const currIsHemograma = isHemogramaStructuredExam(res.exam, rawDynamicForBreak);

    // Em laudos com múltiplos exames, inicia o próximo exame em página limpa se o anterior
    // foi Hemograma/Painel Misto ou se não houver espaço confortável para o cabeçalho + primeiras linhas
    if (idx > 0 && prevExamWasHemogramaOrMixed) {
      startNewPage();
    } else {
      ensureSpace(calloutH + (idx > 0 ? 110 : 44));
    }
    prevExamWasHemogramaOrMixed = currIsHemograma;

    // Exam callout box with Teal left accent bar
    drawRectFill(M_LEFT, y - calloutH, CONTENT_W, calloutH, SOFT_TINT_FILL);
    drawRectStroke(M_LEFT, y - calloutH, CONTENT_W, calloutH, BORDER_STROKE, 0.6);
    drawRectFill(M_LEFT, y - calloutH, 4, calloutH, TEAL_FILL);

    let ty = y - 12.5;
    for (const tl of examTitleLines) {
      drawText(tl, M_LEFT + 10, ty, 9.2, true, NAVY_FILL);
      ty -= 11.8;
    }
    const releasedLabel = res.released_at
      ? ` | Liberado em: ${formatOrderDateTimeBr(res.released_at)}`
      : '';
    drawText(`Setor: ${examSection}${releasedLabel}`, M_LEFT + 10, ty - 1, 7.3, false, TEAL_FILL);
    y -= calloutH + 8;

    const fields = [...(res.exam?.input_fields || (res as any).input_fields || [])].sort(
      (a: any, b: any) => (a?.display_order ?? 0) - (b?.display_order ?? 0)
    );
    const rawDynamic = res.dynamic_content || {};
    const orderedEntries: Array<[string, string | number | boolean]> = [];
    const seenKeys = new Set<string>();
    const isNonEmpty = (v: unknown): boolean =>
      v !== undefined && v !== null && String(v).trim() !== '';

    for (const f of fields) {
      if (f?.field_name && Object.prototype.hasOwnProperty.call(rawDynamic, f.field_name)) {
        seenKeys.add(f.field_name);
        if (isMaterialOrMethodKey(f.field_name)) continue;
        const val = rawDynamic[f.field_name];
        if (isNonEmpty(val)) {
          orderedEntries.push([f.field_name, val]);
        }
      }
    }
    for (const [k, val] of Object.entries(rawDynamic)) {
      if (k === '__rich_report_html__') continue;
      if (seenKeys.has(k)) continue;
      if (isMaterialOrMethodKey(k)) continue;
      if (isNonEmpty(val)) {
        orderedEntries.push([k, val]);
      }
    }
    const entries = orderedEntries;
    const resolvedRefSnapshot = resolveResultReferenceSnapshot(res);
    const rawRichHtml =
      typeof res.rich_report_html === 'string' && res.rich_report_html.trim().length > 0
        ? res.rich_report_html.trim()
        : typeof rawDynamic.__rich_report_html__ === 'string' &&
            String(rawDynamic.__rich_report_html__).trim().length > 0
          ? String(rawDynamic.__rich_report_html__).trim()
          : '';

    if (rawRichHtml) {
      const richLines = splitPipeReferenceLines(rawRichHtml, CONTENT_W - 18, 8.0);
      const richLineStep = 11.2;
      const boxH = richLines.length * richLineStep + 16;
      ensureSpace(Math.min(boxH, 120));
      for (const rl of richLines) {
        ensureSpace(16);
        drawText(rl, M_LEFT + 6, y - 10, 8.0, false, TEXT_DARK);
        y -= richLineStep;
      }
      y -= 10;
    } else if (entries.length === 0) {
      ensureSpace(24);
      drawRectFill(M_LEFT, y - 20, CONTENT_W, 20, WHITE_FILL);
      drawRectStroke(M_LEFT, y - 20, CONTENT_W, 20, BORDER_STROKE, 0.5);
      drawText(
        'Parâmetros em processamento na bancada técnica.',
        M_LEFT + 8,
        y - 13,
        8.0,
        false,
        TEXT_MUTED
      );
      y -= 28;
    } else if (isHemogramaStructuredExam(res.exam, rawDynamic)) {
      const hC1W = 152;
      const hC2W = 92;
      const hAbsW = 78;
      const hC3W = CONTENT_W - hC1W - hC2W - hAbsW; // 201 pt
      const SECTION_BG_FILL = '0.902 0.957 0.957 rg';

      const drawHemogramaHeader = (speciesLabel: string) => {
        const rowH = 18;
        drawRectFill(M_LEFT, y - rowH, CONTENT_W, rowH, TEAL_FILL);
        drawRectStroke(M_LEFT, y - rowH, CONTENT_W, rowH, TEAL_STROKE, 0.5);
        const textY = y - 12.2;
        drawText('PARÂMETRO ANALISADO', M_LEFT + 6, textY, 7.6, true, WHITE_FILL);
        drawRightText('RESULTADO', M_LEFT + hC1W + hC2W - 6, textY, 7.6, true, WHITE_FILL);
        drawRightText('ABSOLUTO', M_LEFT + hC1W + hC2W + hAbsW - 6, textY, 7.6, true, WHITE_FILL);
        const refHeader =
          wrapHelveticaText(`REFERÊNCIA (${speciesLabel})`, hC3W - 12, 7.6, true)[0] || 'REFERÊNCIA';
        drawText(refHeader, M_LEFT + hC1W + hC2W + hAbsW + 6, textY, 7.6, true, WHITE_FILL);
        y -= rowH;
      };

      const { hemogramaRows, extraEntries } = buildHemogramaAndExtraSections({
        fields,
        dynamicContent: rawDynamic,
        referenceSnapshot: resolvedRefSnapshot,
        matchedReferences: res.matched_references,
      });

      ensureSpace(38);
      drawHemogramaHeader(patientSpecies);

      let zebraIdx = 0;
      for (const row of hemogramaRows) {
        if (row.kind === 'section') {
          zebraIdx = 0;
          const secH = 16;
          if (ensureSpace(secH + 20)) {
            drawHemogramaHeader(patientSpecies);
          }
          const secBottom = y - secH;
          drawRectFill(M_LEFT, secBottom, CONTENT_W, secH, SECTION_BG_FILL);
          drawRectStroke(M_LEFT, secBottom, CONTENT_W, secH, BORDER_STROKE, 0.45);
          drawText(row.label, M_LEFT + 6, y - 11, 7.5, true, NAVY_FILL);
          y = secBottom;
          continue;
        }

        const labelLines = wrapHelveticaText(row.label, hC1W - 10, 7.6, true);
        const valLines = wrapHelveticaText(row.valueText || '', hC2W - 10, 7.8, true);
        const absLines = row.absoluteText
          ? wrapHelveticaText(row.absoluteText, hAbsW - 10, 7.6, false)
          : [''];
        const refLines =
          row.kind === 'observation'
            ? ['-']
            : splitPipeReferenceLines(row.referenceText || '-', hC3W - 10, 7.2);

        const maxLines = Math.max(labelLines.length, valLines.length, absLines.length, refLines.length);
        const lineStep = 10.4;
        const rowH = Math.max(19, maxLines * lineStep + 8);

        if (ensureSpace(rowH)) {
          drawHemogramaHeader(patientSpecies);
        }

        const rowBottom = y - rowH;
        drawRectFill(
          M_LEFT,
          rowBottom,
          CONTENT_W,
          rowH,
          zebraIdx++ % 2 === 1 ? ZEBRA_FILL : WHITE_FILL
        );
        drawRectStroke(M_LEFT, rowBottom, CONTENT_W, rowH, BORDER_STROKE, 0.45);
        drawLine(M_LEFT + hC1W, rowBottom, M_LEFT + hC1W, y, BORDER_STROKE, 0.4);
        drawLine(M_LEFT + hC1W + hC2W, rowBottom, M_LEFT + hC1W + hC2W, y, BORDER_STROKE, 0.4);
        drawLine(
          M_LEFT + hC1W + hC2W + hAbsW,
          rowBottom,
          M_LEFT + hC1W + hC2W + hAbsW,
          y,
          BORDER_STROKE,
          0.4
        );

        let ly = y - 11.5;
        for (const l of labelLines) {
          drawText(l, M_LEFT + 6, ly, 7.6, true, TEXT_DARK);
          ly -= lineStep;
        }

        let vy = y - 11.5;
        for (const v of valLines) {
          drawRightText(v, M_LEFT + hC1W + hC2W - 6, vy, 7.8, true, TEAL_FILL);
          vy -= lineStep;
        }

        if (row.absoluteText) {
          let ay = y - 11.5;
          for (const a of absLines) {
            drawRightText(a, M_LEFT + hC1W + hC2W + hAbsW - 6, ay, 7.6, false, TEXT_DARK);
            ay -= lineStep;
          }
        }

        let ry = y - 11.5;
        for (const r of refLines) {
          drawText(r, M_LEFT + hC1W + hC2W + hAbsW + 6, ry, 7.2, false, TEXT_MUTED);
          ry -= lineStep;
        }

        y = rowBottom;
      }

      // Em painéis mistos (Hemograma + Bioquímica), inicia OUTROS PARÂMETROS / BIOQUÍMICA
      // em uma nova página limpa para não misturar nem cortar no fim da página do Hemograma
      if (extraEntries.length > 0) {
        if (hemogramaRows.length > 0) {
          startNewPage();
        } else {
          y -= 8;
          ensureSpace(54);
        }
        const secH = 16;
        const secBottom = y - secH;
        drawRectFill(M_LEFT, secBottom, CONTENT_W, secH, SECTION_BG_FILL);
        drawRectStroke(M_LEFT, secBottom, CONTENT_W, secH, BORDER_STROKE, 0.45);
        drawText('OUTROS PARÂMETROS / BIOQUÍMICA', M_LEFT + 6, y - 11, 7.5, true, NAVY_FILL);
        y = secBottom;

        drawTableHeader(patientSpecies);

        extraEntries.forEach((item, extraIdx) => {
          const labelLines = wrapHelveticaText(item.label, c1W - 12, 7.8, true);
          const valLines = wrapHelveticaText(item.valueText, c2W - 12, 8.0, true);
          const refLines = item.isObservation
            ? ['-']
            : splitPipeReferenceLines(item.referenceText || '-', c3W - 12, 7.4);

          const maxLines = Math.max(labelLines.length, valLines.length, refLines.length);
          const lineStep = 10.6;
          const rowH = Math.max(20, maxLines * lineStep + 9);

          if (ensureSpace(rowH)) {
            drawTableHeader(patientSpecies);
          }

          const rowBottom = y - rowH;
          drawRectFill(
            M_LEFT,
            rowBottom,
            CONTENT_W,
            rowH,
            extraIdx % 2 === 1 ? ZEBRA_FILL : WHITE_FILL
          );
          drawRectStroke(M_LEFT, rowBottom, CONTENT_W, rowH, BORDER_STROKE, 0.45);
          drawLine(M_LEFT + c1W, rowBottom, M_LEFT + c1W, y, BORDER_STROKE, 0.4);
          drawLine(M_LEFT + c1W + c2W, rowBottom, M_LEFT + c1W + c2W, y, BORDER_STROKE, 0.4);

          let ly = y - 12;
          for (const l of labelLines) {
            drawText(l, M_LEFT + 6, ly, 7.8, true, TEXT_DARK);
            ly -= lineStep;
          }

          let vy = y - 12;
          for (const v of valLines) {
            drawText(v, M_LEFT + c1W + 6, vy, 8.0, true, TEAL_FILL);
            vy -= lineStep;
          }

          let ry = y - 12;
          for (const r of refLines) {
            drawText(r, M_LEFT + c1W + c2W + 6, ry, 7.4, false, TEXT_MUTED);
            ry -= lineStep;
          }

          y = rowBottom;
        });
      }

      y -= 10;
    } else if (isDualCultureExam(res.exam, rawDynamic)) {
      const cultureSections = buildDualCultureSections(fields, rawDynamic);
      const culC1W = Math.round(CONTENT_W * 0.38);
      const culC2W = CONTENT_W - culC1W;
      const SECTION_BG_FILL = '0.902 0.957 0.957 rg';

      const drawCultureTableHeader = () => {
        const rowH = 18;
        drawRectFill(M_LEFT, y - rowH, CONTENT_W, rowH, TEAL_FILL);
        drawRectStroke(M_LEFT, y - rowH, CONTENT_W, rowH, TEAL_STROKE, 0.5);
        const textY = y - 12.2;
        drawText('PARÂMETRO ANALISADO', M_LEFT + 6, textY, 7.6, true, WHITE_FILL);
        drawText('RESULTADO', M_LEFT + culC1W + 6, textY, 7.6, true, WHITE_FILL);
        y -= rowH;
      };

      for (const sec of cultureSections) {
        const secH = 17;
        ensureSpace(secH + 38);
        const secBottom = y - secH;
        drawRectFill(M_LEFT, secBottom, CONTENT_W, secH, SECTION_BG_FILL);
        drawRectStroke(M_LEFT, secBottom, CONTENT_W, secH, BORDER_STROKE, 0.45);
        drawText(sec.title, M_LEFT + 6, y - 11.5, 7.6, true, NAVY_FILL);
        y = secBottom;

        drawCultureTableHeader();

        sec.rows.forEach((row, rIdx) => {
          const labelLines = wrapHelveticaText(row.label, culC1W - 12, 7.8, true);
          const valLines = wrapHelveticaText(row.valueText, culC2W - 12, 8.0, false);
          const maxLines = Math.max(labelLines.length, valLines.length);
          const lineStep = 10.6;
          const rowH = Math.max(20, maxLines * lineStep + 9);

          if (ensureSpace(rowH)) {
            drawCultureTableHeader();
          }

          const rowBottom = y - rowH;
          drawRectFill(
            M_LEFT,
            rowBottom,
            CONTENT_W,
            rowH,
            rIdx % 2 === 1 ? ZEBRA_FILL : WHITE_FILL
          );
          drawRectStroke(M_LEFT, rowBottom, CONTENT_W, rowH, BORDER_STROKE, 0.45);
          drawLine(M_LEFT + culC1W, rowBottom, M_LEFT + culC1W, y, BORDER_STROKE, 0.4);

          let ly = y - 12;
          for (const l of labelLines) {
            drawText(l, M_LEFT + 6, ly, 7.8, true, TEXT_DARK);
            ly -= lineStep;
          }

          let vy = y - 12;
          for (const v of valLines) {
            drawText(v, M_LEFT + culC1W + 6, vy, 8.0, false, TEXT_DARK);
            vy -= lineStep;
          }

          y = rowBottom;
        });

        y -= 10;
      }
    } else {
      ensureSpace(38);
      drawTableHeader(patientSpecies);

      entries.forEach(([key, val], entryIdx) => {
        const meta = fields.find((f: any) => f.field_name === key);
        const rawLabel = meta?.field_label || key;
        const unit = meta?.unit ? ` ${meta.unit}` : '';
        const valText = `${val ?? ''}${unit}`;
        const paramRef = resolveSideBySideReference(
          key,
          rawLabel,
          resolvedRefSnapshot,
          res.matched_references
        );

        const labelLines = wrapHelveticaText(rawLabel, c1W - 12, 7.8, true);
        const valLines = wrapHelveticaText(valText, c2W - 12, 8.0, true);
        // CRITICAL: split on '|' so each parameter reference renders on its own line
        const refLines = splitPipeReferenceLines(paramRef, c3W - 12, 7.4);

        const maxLines = Math.max(labelLines.length, valLines.length, refLines.length);
        const lineStep = 10.6;
        const rowH = Math.max(20, maxLines * lineStep + 9);

        if (ensureSpace(rowH)) {
          drawTableHeader(patientSpecies);
        }

        const rowBottom = y - rowH;
        drawRectFill(
          M_LEFT,
          rowBottom,
          CONTENT_W,
          rowH,
          entryIdx % 2 === 1 ? ZEBRA_FILL : WHITE_FILL
        );
        drawRectStroke(M_LEFT, rowBottom, CONTENT_W, rowH, BORDER_STROKE, 0.45);
        drawLine(M_LEFT + c1W, rowBottom, M_LEFT + c1W, y, BORDER_STROKE, 0.4);
        drawLine(M_LEFT + c1W + c2W, rowBottom, M_LEFT + c1W + c2W, y, BORDER_STROKE, 0.4);

        let ly = y - 12;
        for (const l of labelLines) {
          drawText(l, M_LEFT + 6, ly, 7.8, true, TEXT_DARK);
          ly -= lineStep;
        }

        let vy = y - 12;
        for (const v of valLines) {
          drawText(v, M_LEFT + c1W + 6, vy, 8.0, true, TEAL_FILL);
          vy -= lineStep;
        }

        let ry = y - 12;
        for (const r of refLines) {
          drawText(r, M_LEFT + c1W + c2W + 6, ry, 7.4, false, TEXT_MUTED);
          ry -= lineStep;
        }

        y = rowBottom;
      });
      y -= 10;
    }

    // Material e Método configuráveis do exame / override no laudo (ZERO hardcoded)
    // Também exibidos em exames descritivos / rich_text quando não estiverem já no texto rico
    {
      const { material: resolvedMat, method: resolvedMeth } = resolveExamReportMaterialAndMethod(
        res.exam,
        rawDynamic
      );
      const richPlain = rawRichHtml
        ? decodeHtmlEntities(rawRichHtml.replace(/<[^>]+>/g, ' '))
        : '';
      const showMat = Boolean(resolvedMat) && (!rawRichHtml || !/\bmaterial\s*:/i.test(richPlain));
      const showMeth =
        Boolean(resolvedMeth) && (!rawRichHtml || !/\bm[eé]todo(?:logia)?\s*:/i.test(richPlain));

      if (showMat || showMeth) {
        const metaLines: string[] = [];
        if (showMat) {
          metaLines.push(...wrapHelveticaText(`Material: ${resolvedMat}`, CONTENT_W - 12, 7.4, false));
        }
        if (showMeth) {
          metaLines.push(...wrapHelveticaText(`Método: ${resolvedMeth}`, CONTENT_W - 12, 7.4, false));
        }
        const metaStep = 10.2;
        ensureSpace(metaLines.length * metaStep + 8);
        for (const ml of metaLines) {
          drawText(ml, M_LEFT + 4, y - 9, 7.4, false, TEXT_DARK);
          y -= metaStep;
        }
        y -= 6;
      }
    }

    // Reference Snapshot Section with '|' split onto separate lines (paginated cleanly)
    if (resolvedRefSnapshot) {
      const refSectionLines = splitPipeReferenceLines(
        resolvedRefSnapshot,
        CONTENT_W - 18,
        7.3
      );
      const hasMeaningfulRef =
        refSectionLines.length > 0 && !(refSectionLines.length === 1 && refSectionLines[0] === '-');

      if (hasMeaningfulRef) {
        const refLineStep = 10.2;
        const headerPad = 22;
        const bottomPad = 6;
        const fullRefBoxH = headerPad + refSectionLines.length * refLineStep + bottomPad;
        const maxSinglePageH = 758 - BOTTOM_LIMIT;

        // Se a caixa inteira de Valores de Referência cabe em 1 página mas não cabe no espaço restante,
        // move a caixa inteira para a próxima página para NUNCA sair cortada ao meio
        if (fullRefBoxH <= maxSinglePageH && y - fullRefBoxH < BOTTOM_LIMIT) {
          startNewPage();
        }

        let lineIdx = 0;
        let isFirstChunk = true;

        while (lineIdx < refSectionLines.length) {
          const minChunkH = (isFirstChunk ? headerPad : 10) + refLineStep + bottomPad;
          if (y - minChunkH < BOTTOM_LIMIT) {
            startNewPage();
          }

          const topPad = isFirstChunk ? headerPad : 10;
          const availH = y - BOTTOM_LIMIT - topPad - bottomPad;
          const maxChunkLines = Math.max(1, Math.floor(availH / refLineStep));
          const chunk = refSectionLines.slice(lineIdx, lineIdx + maxChunkLines);
          const boxH = topPad + chunk.length * refLineStep + bottomPad;

          drawRectFill(M_LEFT, y - boxH, CONTENT_W, boxH, SOFT_TINT_FILL);
          drawRectStroke(M_LEFT, y - boxH, CONTENT_W, boxH, BORDER_STROKE, 0.45);
          drawRectFill(M_LEFT, y - boxH, 2.5, boxH, TEAL_FILL);

          let refY = y - 12;
          if (isFirstChunk) {
            drawText(
              `Valores de Referência (${patientSpecies}):`,
              M_LEFT + 8,
              refY,
              7.5,
              true,
              NAVY_FILL
            );
            refY -= 11;
          }

          for (const rl of chunk) {
            drawText(rl, M_LEFT + 8, refY, 7.3, false, TEXT_DARK);
            refY -= refLineStep;
          }

          y -= boxH + 10;
          lineIdx += chunk.length;
          isFirstChunk = false;
        }
      }
    }

    if (res.attachments && res.attachments.length > 0) {
      ensureSpace(18);
      drawText(
        `Anexos complementares: ${res.attachments.map((a) => a.name).join(', ')}`,
        M_LEFT + 4,
        y - 10,
        7.3,
        false,
        TEXT_MUTED
      );
      y -= 18;
    }

    y -= 8;
  });

  // Clinical / lab observations if present (order-level and per-exam notes)
  const collectedNotes: string[] = [];
  if (order.notes && toPlainAsciiPdf(order.notes).length > 0) {
    collectedNotes.push(order.notes.trim());
  }
  for (const res of resultsToInclude) {
    const resNotes = (res as any).notes;
    if (typeof resNotes === 'string' && toPlainAsciiPdf(resNotes).length > 0) {
      const examTitle = res.exam?.name || (res as any).exam_name || 'Exame';
      const noteLine = `${examTitle}: ${resNotes.trim()}`;
      if (!collectedNotes.includes(noteLine) && !collectedNotes.includes(resNotes.trim())) {
        collectedNotes.push(noteLine);
      }
    }
  }

  if (collectedNotes.length > 0) {
    const obsLines = collectedNotes.flatMap((note) =>
      splitPipeReferenceLines(note, CONTENT_W - 18, 7.6)
    );
    const obsLineStep = 10.4;
    const obsH = obsLines.length * obsLineStep + 20;
    ensureSpace(obsH + 8);
    drawRectFill(M_LEFT, y - obsH, CONTENT_W, obsH, SOFT_TINT_FILL);
    drawRectStroke(M_LEFT, y - obsH, CONTENT_W, obsH, BORDER_STROKE, 0.5);
    drawRectFill(M_LEFT, y - obsH, 3, obsH, NAVY_FILL);
    drawText('OBSERVAÇÕES CLÍNICAS / LABORATORIAIS', M_LEFT + 8, y - 12, 7.5, true, NAVY_FILL);
    let oy = y - 23;
    for (const ol of obsLines) {
      drawText(ol, M_LEFT + 8, oy, 7.6, false, TEXT_DARK);
      oy -= obsLineStep;
    }
    y -= obsH + 12;
  }

  // Embedded signature images (PDF 1.4 XObjects)
  const pdfImages: Array<{ name: string; image: PdfEmbeddedImage }> = [];

  // Dynamic Active Signatures Block (max 6, max 3 per row, max 2 rows centered)
  // Always anchored to the bottom of the last page, right above the footer rule (y = 88 / BOTTOM_LIMIT = 104).
  const resolvedActiveSigs = Array.isArray(activeSignatures)
    ? [...activeSignatures]
        .filter((s) => s && s.is_active)
        .sort((a, b) => Number(a.display_order ?? 0) - Number(b.display_order ?? 0))
        .slice(0, 6)
    : [];

  if (resolvedActiveSigs.length > 0) {
    const sigRows: Signature[][] = [resolvedActiveSigs.slice(0, 3)];
    if (resolvedActiveSigs.length > 3) {
      sigRows.push(resolvedActiveSigs.slice(3, 6));
    }

    const preparedRows = sigRows.map((row) => {
      const decodedRow = row.map((sig) => ({
        sig,
        decoded: decodeImageDataUrlForPdf(sig.image_data_url),
      }));
      const hasAnyImage = decodedRow.some((item) => item.decoded !== null);
      const rowBoxH = hasAnyImage ? 62 : 34;
      return { decodedRow, rowBoxH };
    });

    const rowGap = 8;
    const totalSigBlockH =
      preparedRows.reduce((acc, r) => acc + r.rowBoxH, 0) +
      Math.max(0, preparedRows.length - 1) * rowGap +
      10;

    // Se o bloco completo de assinaturas não couber na página atual, abre nova página
    ensureSpace(totalSigBlockH);

    // Ancora o bloco de assinaturas na base da última página (acima do rodapé institucional)
    const anchoredTopY = BOTTOM_LIMIT + totalSigBlockH;
    if (y > anchoredTopY) {
      y = anchoredTopY;
    }

    for (let rIdx = 0; rIdx < preparedRows.length; rIdx++) {
      const { decodedRow, rowBoxH } = preparedRows[rIdx];
      y -= rIdx === 0 ? 6 : rowGap;
      const rowBottom = y - rowBoxH;
      const colW = CONTENT_W / decodedRow.length;

      decodedRow.forEach(({ sig, decoded }, colIdx) => {
        const colLeft = M_LEFT + colIdx * colW;
        if (decoded) {
          const imgName = `Im${pdfImages.length + 1}`;
          pdfImages.push({ name: imgName, image: decoded });

          const maxW = Math.min(165, colW - 14);
          const maxH = 56;
          const scale = Math.min(maxW / decoded.width, maxH / decoded.height);
          const drawW = Math.max(1, decoded.width * scale);
          const drawH = Math.max(1, decoded.height * scale);
          const drawX = colLeft + (colW - drawW) / 2;
          const drawY = rowBottom + (rowBoxH - drawH) / 2;

          cmds.push(
            `q ${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${drawX.toFixed(2)} ${drawY.toFixed(
              2
            )} cm /${imgName} Do Q`
          );
        } else {
          const sigLineY = rowBottom + 16;
          const linePad = Math.min(24, colW * 0.14);
          drawLine(colLeft + linePad, sigLineY, colLeft + colW - linePad, sigLineY, NAVY_STROKE, 0.7);
          const label = toPlainAsciiPdf(sig.name || 'Responsável Técnico');
          const labelW = estimateHelveticaWidth(label, 7.6, true);
          const centerX = colLeft + Math.max(4, (colW - labelW) / 2);
          drawText(label, centerX, sigLineY - 11, 7.6, true, NAVY_FILL);
        }
      });

      y = rowBottom;
    }
  } else if (activeSignatures === undefined) {
    const noteBlockH = 26;
    ensureSpace(noteBlockH);
    const anchoredTopY = BOTTOM_LIMIT + noteBlockH;
    if (y > anchoredTopY) {
      y = anchoredTopY;
    }
    const note = 'Documento assinado e validado eletronicamente — VetLife Diagnósticos Veterinários';
    const noteW = estimateHelveticaWidth(note, 7.2, false);
    drawText(note, M_LEFT + Math.max(0, (CONTENT_W - noteW) / 2), y - 16, 7.2, false, TEXT_MUTED);
    y -= noteBlockH;
  }

  // Append standardized VetLife Footer on EVERY page
  const totalPages = pages.length;
  for (let i = 0; i < totalPages; i++) {
    cmds = pages[i];

    // Teal rule above footer
    drawLine(M_LEFT, 88, W - M_RIGHT, 88, TEAL_STROKE, 1.1);

    // 3-column contact strip (alimentado pelo ReportTemplate)
    const colXs = [M_LEFT, M_LEFT + 186, M_LEFT + 356];
    const colHeadingColors = [NAVY_FILL, TEAL_FILL, NAVY_FILL];
    tplCfg.footerCols.forEach((col, cIdx) => {
      const cx = colXs[cIdx];
      drawText(col.heading, cx, 76, 6.8, true, colHeadingColors[cIdx]);
      if (col.lines[0]) {
        drawText(col.lines[0], cx, 66.5, 6.4, false, TEXT_MUTED);
      }
      if (col.lines[1]) {
        drawText(col.lines[1], cx, 58, 6.4, false, TEXT_MUTED);
      }
    });

    // Subtle divider before disclaimer
    drawLine(M_LEFT, 49, W - M_RIGHT, 49, BORDER_STROKE, 0.5);

    // Legal disclaimer (alimentado pelo ReportTemplate)
    const disclaimerLines = wrapHelveticaText(tplCfg.footerDisclaimer, CONTENT_W, 6.1, false).slice(0, 2);
    if (disclaimerLines.length === 1) {
      drawText(disclaimerLines[0], M_LEFT, 38, 6.1, false, TEXT_MUTED);
    } else {
      drawText(disclaimerLines[0], M_LEFT, 41, 6.0, false, TEXT_MUTED);
      drawText(disclaimerLines[1], M_LEFT, 33.5, 6.0, false, TEXT_MUTED);
    }

    // Bottom line with protocol and Página X de Y
    drawText(
      `${tplCfg.footerBrandPrefix} | Protocolo ${protocolCode}`,
      M_LEFT,
      23,
      6.8,
      true,
      NAVY_FILL
    );
    drawRightText(
      `Página ${i + 1} de ${totalPages}`,
      W - M_RIGHT,
      23,
      7.0,
      true,
      TEAL_FILL
    );
  }

  // Assemble PDF 1.4 binary objects with Helvetica, Helvetica-Bold (WinAnsiEncoding) & embedded Image XObjects
  const objectBuffers: Buffer[] = [];
  const pageObjectIds: number[] = [];
  const contentObjectIds: number[] = [];
  const imageObjectIds: number[] = [];
  let nextObjId = 5;

  for (let i = 0; i < totalPages; i++) {
    pageObjectIds.push(nextObjId++);
    contentObjectIds.push(nextObjId++);
  }
  for (let i = 0; i < pdfImages.length; i++) {
    imageObjectIds.push(nextObjId++);
  }

  objectBuffers[1] = Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'latin1');
  objectBuffers[2] = Buffer.from(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds
      .map((id) => `${id} 0 R`)
      .join(' ')}] /Count ${pageObjectIds.length} >>\nendobj\n`,
    'latin1'
  );
  objectBuffers[3] = Buffer.from(
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
    'latin1'
  );
  objectBuffers[4] = Buffer.from(
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
    'latin1'
  );

  const xObjectDict =
    pdfImages.length > 0
      ? ` /XObject << ${pdfImages
          .map((item, idx) => `/${item.name} ${imageObjectIds[idx]} 0 R`)
          .join(' ')} >>`
      : '';

  for (let i = 0; i < totalPages; i++) {
    const pId = pageObjectIds[i];
    const cId = contentObjectIds[i];
    const stream = pages[i].join('\n') + '\n';
    const streamBuf = Buffer.from(stream, 'latin1');

    objectBuffers[pId] = Buffer.from(
      `${pId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xObjectDict} >> /Contents ${cId} 0 R >>\nendobj\n`,
      'latin1'
    );
    objectBuffers[cId] = Buffer.concat([
      Buffer.from(`${cId} 0 obj\n<< /Length ${streamBuf.length} >>\nstream\n`, 'latin1'),
      streamBuf,
      Buffer.from('endstream\nendobj\n', 'latin1'),
    ]);
  }

  for (let i = 0; i < pdfImages.length; i++) {
    const imgId = imageObjectIds[i];
    const { image } = pdfImages[i];
    const header = `${imgId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace ${image.colorSpace} /BitsPerComponent ${image.bitsPerComponent} /Filter ${image.filter} /Length ${image.data.length} >>\nstream\n`;
    objectBuffers[imgId] = Buffer.concat([
      Buffer.from(header, 'latin1'),
      image.data,
      Buffer.from('\nendstream\nendobj\n', 'latin1'),
    ]);
  }

  const pdfChunks: Buffer[] = [Buffer.from('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n', 'latin1')];
  let byteOffset = pdfChunks[0].length;
  const offsets: number[] = [0];

  for (let id = 1; id < nextObjId; id++) {
    offsets[id] = byteOffset;
    pdfChunks.push(objectBuffers[id]);
    byteOffset += objectBuffers[id].length;
  }

  const xrefPos = byteOffset;
  let trailerStr = `xref\n0 ${nextObjId}\n0000000000 65535 f \n`;
  for (let id = 1; id < nextObjId; id++) {
    trailerStr += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  trailerStr += `trailer\n<< /Size ${nextObjId} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  pdfChunks.push(Buffer.from(trailerStr, 'latin1'));

  return Buffer.concat(pdfChunks);
}

/**
 * Faz upload do PDF para o Vercel Blob Storage (quando BLOB_READ_WRITE_TOKEN estiver configurado)
 * ou armazena no servidor de arquivos da API para download público imediato em desenvolvimento.
 */
export async function uploadPdfToVercelBlob(
  pathname: string,
  pdfBuffer: Buffer,
  fallbackOrigin: string
): Promise<{ url: string; pathname: string; storage: 'vercel-blob' | 'local-api' }> {
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  const cleanPath = pathname.replace(/^\/+/, '');

  if (token) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(`https://blob.vercel-storage.com/${encodeURI(cleanPath)}`, {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${token}`,
          'x-api-version': '7',
          'x-content-type': 'application/pdf',
          'x-add-random-suffix': '0',
          'x-allow-overwrite': '1',
          'x-cache-control-max-age': '0',
        },
        body: new Uint8Array(pdfBuffer),
        signal: controller.signal,
      });

      if (res.ok) {
        const data = (await res.json()) as { url: string; pathname: string };
        return {
          url: data.url,
          pathname: data.pathname || cleanPath,
          storage: 'vercel-blob',
        };
      }
    } catch {
      // Fallback seguro para armazenamento local da API em caso de indisponibilidade/timeout do Blob
    } finally {
      clearTimeout(timer);
    }
  }

  localPdfStore.set(cleanPath, pdfBuffer);
  const origin = fallbackOrigin.replace(/\/+$/, '');
  return {
    url: `${origin}/api/v1/public/pdfs?path=${encodeURIComponent(cleanPath)}`,
    pathname: cleanPath,
    storage: 'local-api',
  };
}

export function getLocalPdfBuffer(pathname: string): Buffer | null {
  const cleanPath = pathname.replace(/^\/+/, '');
  return localPdfStore.get(cleanPath) || null;
}

export function getContentTypeForStoragePath(pathname: string): string {
  const lower = String(pathname || '').trim().toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  return 'application/octet-stream';
}

function resolveAttachmentExtension(mime: string, fileName?: string): string {
  const m = String(mime || '').toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('webp')) return 'webp';
  if (m.includes('pdf')) return 'pdf';
  const extMatch = String(fileName || '').toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  if (extMatch && ['pdf', 'png', 'jpg', 'jpeg', 'webp'].includes(extMatch[1])) {
    return extMatch[1] === 'jpeg' ? 'jpg' : extMatch[1];
  }
  return 'pdf';
}

/**
 * Onda 2: Offload automático de anexos base64 (`data:<mime>;base64,...`) para
 * Vercel Blob (quando BLOB_READ_WRITE_TOKEN estiver configurado) ou Supabase Storage
 * (bucket `laudos`, caminho `anexos/{protocol}/{resultId}/{uuid}.{ext}`), retornando
 * URL leve e mantendo fallback seguro para o próprio data URL em ambientes locais/testes.
 */
export async function uploadAttachmentToStorage<
  T extends { id?: string; name?: string; type?: string; url?: string; data_url?: string }
>(
  orderProtocol: string,
  resultId: string,
  attachment: T,
  fallbackOrigin = 'https://vetlifelab.com.br'
): Promise<T & { url: string; storage?: 'vercel-blob' | 'supabase-storage' | 'inline-data-url' }> {
  const rawUrl = String(attachment?.url || attachment?.data_url || '').trim();
  const dataUrlMatch = rawUrl.match(/^data:([^;,\s]+);base64,([\s\S]+)$/i);
  if (!dataUrlMatch) {
    return { ...attachment, url: rawUrl };
  }

  const mime = dataUrlMatch[1].trim().toLowerCase();
  const base64Payload = dataUrlMatch[2].replace(/\s+/g, '');
  let buf: Buffer;
  try {
    buf = Buffer.from(base64Payload, 'base64');
  } catch {
    return { ...attachment, url: rawUrl, storage: 'inline-data-url' };
  }
  if (!buf.length) {
    return { ...attachment, url: rawUrl, storage: 'inline-data-url' };
  }

  const safeProtocol = String(orderProtocol || 'VET').replace(/[^a-zA-Z0-9_-]/g, '');
  const safeResultId = String(resultId || 'res').replace(/[^a-zA-Z0-9_-]/g, '');
  const ext = resolveAttachmentExtension(mime, attachment?.name);
  const cleanPath = `anexos/${safeProtocol}/${safeResultId}/${randomUUID()}.${ext}`;

  // 1. Vercel Blob Storage (preferencial em produção)
  const blobToken = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  if (blobToken) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`https://blob.vercel-storage.com/${encodeURI(cleanPath)}`, {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${blobToken}`,
          'x-api-version': '7',
          'x-content-type': mime,
          'x-add-random-suffix': '0',
          'x-allow-overwrite': '1',
          'x-cache-control-max-age': '31536000',
        },
        body: new Uint8Array(buf),
        signal: controller.signal,
      });
      if (res.ok) {
        const data = (await res.json()) as { url?: string };
        if (data?.url) {
          const out: any = { ...attachment, url: data.url, storage: 'vercel-blob' };
          delete out.data_url;
          return out;
        }
      }
    } catch {
      // tenta Supabase Storage abaixo
    } finally {
      clearTimeout(timer);
    }
  }

  // 2. Supabase Storage (bucket `laudos`)
  const sb = getSupabaseClient();
  if (sb) {
    try {
      const { error } = await sb.storage.from('laudos').upload(cleanPath, buf, {
        contentType: mime,
        upsert: true,
      });
      if (!error) {
        localPdfStore.set(cleanPath, buf);
        const origin = fallbackOrigin.replace(/\/+$/, '');
        const out: any = {
          ...attachment,
          url: `${origin}/api/v1/public/pdfs?path=${encodeURIComponent(cleanPath)}`,
          storage: 'supabase-storage',
        };
        delete out.data_url;
        return out;
      }
    } catch {
      // fallback seguro abaixo
    }
  }

  // 3. Fallback seguro em ambiente local/testes (preserva data URL sem perder o anexo)
  return { ...attachment, url: rawUrl, storage: 'inline-data-url' };
}

export async function downloadAttachmentFromStorage(pathname: string): Promise<Buffer | null> {
  const cleanPath = pathname.replace(/^\/+/, '');
  const cached = localPdfStore.get(cleanPath);
  if (cached) return cached;

  const sb = getSupabaseClient();
  if (!sb) return null;
  try {
    const { data, error } = await sb.storage.from('laudos').download(cleanPath);
    if (error || !data) return null;
    const arr = await data.arrayBuffer();
    const buf = Buffer.from(arr);
    localPdfStore.set(cleanPath, buf);
    return buf;
  } catch {
    return null;
  }
}

/**
 * Resolve o material biológico da etiqueta térmica priorizando o report_material
 * cadastrado pelo cliente no exame (sem sobrescrever com inferência fixa).
 */
function inferMaterialAndTube(label: SampleLabel): { material: string; tube: string } {
  const rawTube = (label.tube_type || label.material || 'Tubo Padrão').trim();
  const explicitReportMat =
    typeof label.report_material === 'string' ? label.report_material.trim() : '';
  if (explicitReportMat) {
    return { material: explicitReportMat, tube: rawTube };
  }

  const rawMat = (label.material || '').trim();
  if (rawMat && rawMat.toLowerCase() !== rawTube.toLowerCase()) {
    return { material: rawMat, tube: rawTube };
  }

  const lower = `${rawMat} ${rawTube}`.toLowerCase();
  let material = 'Amostra';
  if (lower.includes('soro') || lower.includes('amarelo') || lower.includes('vermelh')) {
    material = 'Soro';
  } else if (lower.includes('sangue') || lower.includes('edta') || lower.includes('roxo') || lower.includes('citrat') || lower.includes('heparin')) {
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

function formatShortDateTime(iso?: string): string {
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
 * Gera PDF 1.4 pronto para impressora térmica Zebra no tamanho exato 50mm x 30mm
 * (141.73 pt x 85.04 pt), 1 etiqueta por página, exclusivamente Preto e Branco,
 * cabeçalho branco com código maior, paciente+data+espécie na mesma linha e rodapé CÓDIGO | EXAME.
 */
export function buildThermalLabelsPdfBuffer(labels: SampleLabel[]): Buffer {
  const W = 141.73; // 50 mm in PostScript points
  const H = 85.04;  // 30 mm in PostScript points

  const safeLabels: SampleLabel[] =
    labels.length > 0
      ? labels
      : [
          {
            label_id: 'empty-1',
            protocol_code: 'VET-2026-0000',
            barcode_value: '',
            patient_name: 'PACIENTE',
            species: 'Canino',
            tutor_name: 'Tutor',
            vet_name: '',
            exam_code: '000',
            exam_name: 'Exame',
            section: 'Geral',
            tube_type: 'Tubo Padrao',
            label_index: 1,
            total_labels_for_exam: 1,
            created_at: new Date().toISOString(),
          },
        ];

  const objects: string[] = [];
  const pageObjectIds: number[] = [];
  const contentObjectIds: number[] = [];
  let nextObjId = 5;

  for (let i = 0; i < safeLabels.length; i++) {
    pageObjectIds.push(nextObjId++);
    contentObjectIds.push(nextObjId++);
  }

  objects[1] = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds
    .map((id) => `${id} 0 R`)
    .join(' ')}] /Count ${pageObjectIds.length} >>\nendobj\n`;
  objects[3] =
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n';
  objects[4] =
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n';

  for (let i = 0; i < safeLabels.length; i++) {
    const lbl = safeLabels[i];
    const pId = pageObjectIds[i];
    const cId = contentObjectIds[i];

    const patientUpper = encodePdfWinAnsiLiteral(
      toPlainPdfText((lbl.patient_name || 'PACIENTE').toUpperCase()).slice(0, 11)
    );
    const tutorText = encodePdfWinAnsiLiteral(
      toPlainPdfText(`Tutor: ${lbl.tutor_name || '-'}`).slice(0, 32)
    );
    const dateTimeStr = sanitizePdfText(formatShortDateTime(lbl.created_at));
    const speciesText = encodePdfWinAnsiLiteral(toPlainPdfText(lbl.species || '').slice(0, 9));
    const { material, tube } = inferMaterialAndTube(lbl);
    const matTubeLines = wrapLine(`Material: ${material}  Tubo: ${tube}`, 36)
      .slice(0, 2)
      .map((l) => encodePdfWinAnsiLiteral(l));
    const protocolText = sanitizePdfText(lbl.protocol_code || 'VET-2026');
    const examCodeRaw = toPlainPdfText(lbl.exam_code || '000');
    const examPipeLines = wrapLine(`${examCodeRaw} | ${lbl.exam_name || 'Exame'}`, 35)
      .slice(0, 2)
      .map((l) => encodePdfWinAnsiLiteral(l));
    const indexText = sanitizePdfText(`${lbl.label_index}/${lbl.total_labels_for_exam}`);

    const cmds: string[] = [];

    // 1. Cabeçalho branco com texto preto e Código do Protocolo maior
    cmds.push('0 g 0 G');
    cmds.push('BT /F2 6.8 Tf 4.5 75.2 Td (VETLIFE) Tj ET');
    cmds.push(`BT /F2 8.6 Tf 40.0 74.8 Td (${protocolText}) Tj ET`);
    cmds.push(`BT /F2 6.8 Tf 120.0 75.2 Td (${indexText}) Tj ET`);
    cmds.push('0.9 w 4.5 71.8 m 137.23 71.8 l S');

    // 2. Linha 1: Paciente (cortado se grande) + Data/Hora + Espécie na mesma linha com fonte maior
    cmds.push(`BT /F2 7.4 Tf 4.5 62.8 Td (${patientUpper}) Tj ET`);
    cmds.push(`BT /F2 6.2 Tf 53.0 62.8 Td (${dateTimeStr}) Tj ET`);
    if (speciesText) {
      cmds.push(`BT /F2 6.2 Tf 97.5 62.8 Td (ESP: ${speciesText}) Tj ET`);
    }

    // 3. Linha 2: Tutor + linha divisória
    cmds.push(`BT /F1 6.2 Tf 4.5 54.4 Td (${tutorText}) Tj ET`);
    cmds.push('0.5 w 4.5 51.0 m 137.23 51.0 l S');

    // 4. Linha 3: Material e Tubo (até 2 linhas)
    cmds.push(`BT /F1 5.8 Tf 4.5 43.8 Td (${matTubeLines[0] || ''}) Tj ET`);
    if (matTubeLines[1]) {
      cmds.push(`BT /F1 5.8 Tf 4.5 37.0 Td (${matTubeLines[1]}) Tj ET`);
    }

    // 5. Rodapé emoldurado: CÓDIGO | NOME/RESUMO DO EXAME (sem repetir protocolo, até 2 linhas)
    cmds.push('0.8 w 4.5 4.2 132.73 26.5 re S');
    cmds.push(`BT /F2 6.6 Tf 7.5 21.0 Td (${examPipeLines[0] || ''}) Tj ET`);
    if (examPipeLines[1]) {
      cmds.push(`BT /F1 6.0 Tf 7.5 11.5 Td (${examPipeLines[1]}) Tj ET`);
    }

    const stream = cmds.join('\n') + '\n';
    objects[pId] = `${pId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W.toFixed(
      2
    )} ${H.toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cId} 0 R >>\nendobj\n`;
    objects[cId] = `${cId} 0 obj\n<< /Length ${Buffer.byteLength(
      stream,
      'latin1'
    )} >>\nstream\n${stream}endstream\nendobj\n`;
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let id = 1; id < nextObjId; id++) {
    offsets[id] = Buffer.byteLength(pdf, 'latin1');
    pdf += objects[id];
  }

  const xrefPos = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${nextObjId}\n0000000000 65535 f \n`;
  for (let id = 1; id < nextObjId; id++) {
    pdf += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${nextObjId} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  return Buffer.from(pdf, 'latin1');
}

export interface BillingReportPdfFilters {
  scope: 'admin' | 'vet';
  status?: 'todos' | 'nao_faturado' | 'aguardando_pagamento' | 'pago' | 'cancelado' | string;
  start_date?: string;
  end_date?: string;
  vet_label?: string;
  patient_label?: string;
}

export interface BillingReportPdfSummary {
  invoices_count: number;
  orders_count: number;
  total_amount: number;
  gross_amount?: number;
  total_discounts?: number;
  paid_amount: number;
  pending_payment_amount: number;
  unbilled_amount: number;
  cancelled_amount: number;
}

export interface BillingReportPdfData {
  generated_at?: string;
  filters: BillingReportPdfFilters;
  summary: BillingReportPdfSummary;
  invoices: Invoice[];
  orders: Order[];
}

function toAsciiPlain(input: string): string {
  return toPlainPdfText(input);
}

function wrapPlainLine(text: string, maxChars: number): string[] {
  const clean = toAsciiPlain(text).trim();
  if (!clean) return [''];
  if (clean.length <= maxChars) return [clean];
  const words = clean.split(/\s+/);
  const out: string[] = [];
  let current = '';
  for (const w of words) {
    if (w.length > maxChars) {
      if (current) {
        out.push(current);
        current = '';
      }
      for (let i = 0; i < w.length; i += maxChars) {
        out.push(w.slice(i, i + maxChars));
      }
      continue;
    }
    const candidate = current ? `${current} ${w}` : w;
    if (candidate.length > maxChars) {
      if (current) out.push(current);
      current = w;
    } else {
      current = candidate;
    }
  }
  if (current) out.push(current);
  return out.length > 0 ? out : [''];
}

function formatBrl(value: number): string {
  const num = Number(value) || 0;
  const fixed = Math.abs(num).toFixed(2).replace('.', ',');
  const [intPart, decPart] = fixed.split(',');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${num < 0 ? '-' : ''}R$ ${grouped},${decPart}`;
}

function formatDateBr(isoOrDate?: string | null): string {
  if (!isoOrDate) return '-';
  const raw = String(isoOrDate).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    const [yyyy, mm, dd] = raw.slice(0, 10).split('-');
    return `${dd}/${mm}/${yyyy}`;
  }
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 10);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatDateTimeBr(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

function translateBillingStatus(status?: string): string {
  switch (status) {
    case 'pago':
      return 'Pago';
    case 'aguardando_pagamento':
      return 'Aguard. Pagto';
    case 'nao_faturado':
      return 'Nao Faturado';
    case 'cancelado':
      return 'Cancelado';
    case 'todos':
    case '':
    case undefined:
      return 'Todos';
    default:
      return String(status);
  }
}

/**
 * Gera um documento PDF 1.4 multi-pagina (A4 595x842 pt) de Relatorio de Faturamento
 * contendo filtros aplicados, resumo financeiro, tabela de faturas e pedidos/exames detalhados.
 */
export function buildBillingReportPdfBuffer(data: BillingReportPdfData): Buffer {
  const { filters, summary, invoices = [], orders = [] } = data;
  const generatedStr = formatDateTimeBr(data.generated_at);

  const periodLabel =
    filters.start_date && filters.end_date
      ? `${formatDateBr(filters.start_date)} a ${formatDateBr(filters.end_date)}`
      : filters.start_date
      ? `A partir de ${formatDateBr(filters.start_date)}`
      : filters.end_date
      ? `Ate ${formatDateBr(filters.end_date)}`
      : 'Todo o periodo';

  const scopeLabel = filters.scope === 'vet' ? 'Portal do Veterinario' : 'Administrativo';
  const statusLabel = translateBillingStatus(filters.status || 'todos');
  const vetLabel = filters.vet_label || 'Todos os veterinarios';
  const patientLabel = filters.patient_label || 'Todos os pacientes';

  const HR = '-----------------------------------------------------------------------------------------------------------';
  const EQ = '===========================================================================================================';

  const lines: Array<{ text: string; size: number; bold?: boolean }> = [
    { text: 'VETLIFE DIAGNOSTICOS VETERINARIOS - vetlifelab.com.br', size: 12, bold: true },
    { text: 'Relatório de Faturamento e Demonstrativo Financeiro', size: 8 },
    { text: `Emitido em: ${generatedStr}`, size: 8 },
    { text: EQ, size: 7.5 },
    { text: 'FILTROS APLICADOS', size: 9, bold: true },
    { text: `Escopo: ${scopeLabel}   |   Status: ${statusLabel}   |   Periodo: ${periodLabel}`, size: 8 },
  ];

  for (const wLine of wrapPlainLine(`Veterinario: ${vetLabel}   |   Paciente: ${patientLabel}`, 104)) {
    lines.push({ text: wLine, size: 8 });
  }

  lines.push({ text: HR, size: 7.5 });
  lines.push({ text: 'RESUMO FINANCEIRO', size: 9, bold: true });
  lines.push({
    text: `Qtd Faturas: ${String(summary.invoices_count).padEnd(8, ' ')} | Qtd Pedidos: ${String(
      summary.orders_count
    ).padEnd(8, ' ')} | Total Geral: ${formatBrl(summary.total_amount)}`,
    size: 8.5,
    bold: true,
  });
  lines.push({
    text: `Pago: ${formatBrl(summary.paid_amount).padEnd(16, ' ')} | Aguardando Pagamento: ${formatBrl(
      summary.pending_payment_amount
    )}`,
    size: 8,
  });
  lines.push({
    text: `Nao Faturado: ${formatBrl(summary.unbilled_amount).padEnd(14, ' ')} | Cancelado: ${formatBrl(
      summary.cancelled_amount
    )}`,
    size: 8,
  });
  const totalDiscountsVal = Number(summary.total_discounts || 0);
  const grossVal =
    summary.gross_amount !== undefined
      ? Number(summary.gross_amount)
      : Number(summary.total_amount || 0) + totalDiscountsVal;
  lines.push({
    text: `Total Bruto: ${formatBrl(grossVal).padEnd(15, ' ')} | Total de Descontos: ${formatBrl(
      totalDiscountsVal
    ).padEnd(14, ' ')} | Liquido: ${formatBrl(summary.total_amount)}`,
    size: 8,
    bold: totalDiscountsVal > 0,
  });

  // Secao 1: Faturas
  lines.push({ text: '', size: 6 });
  lines.push({ text: EQ, size: 7.5 });
  lines.push({ text: `FATURAS (${invoices.length})`, size: 9.5, bold: true });
  lines.push({ text: HR, size: 7.5 });

  if (invoices.length === 0) {
    lines.push({ text: 'Nenhuma fatura encontrada para os filtros aplicados.', size: 8 });
  } else {
    lines.push({
      text: `${'NUMERO'.padEnd(13, ' ')} | ${'MES REF.'.padEnd(8, ' ')} | ${'VETERINARIO'.padEnd(
        22,
        ' '
      )} | ${'EMISSAO'.padEnd(10, ' ')} | ${'VENCTO'.padEnd(10, ' ')} | ${'STATUS'.padEnd(
        13,
        ' '
      )} | ${'VALOR'.padStart(12, ' ')}`,
      size: 7.5,
      bold: true,
    });
    lines.push({ text: HR, size: 7.5 });

    for (const inv of invoices) {
      const numCol = toAsciiPlain(inv.invoice_number || inv.id || '-').slice(0, 13);
      const refCol = toAsciiPlain(inv.reference_month || '-').slice(0, 8);
      const vetNameRaw = inv.vet?.name || inv.vet_id || '-';
      const vetWrapped = wrapPlainLine(vetNameRaw, 22);
      const emiCol = formatDateBr(inv.created_at).slice(0, 10);
      const dueCol = formatDateBr(inv.due_date).slice(0, 10);
      const stCol = translateBillingStatus(inv.status).slice(0, 13);
      const valCol = formatBrl(Number(inv.total_amount || 0));

      for (let r = 0; r < vetWrapped.length; r++) {
        const c1 = (r === 0 ? numCol : '').padEnd(13, ' ');
        const c2 = (r === 0 ? refCol : '').padEnd(8, ' ');
        const c3 = (vetWrapped[r] || '').padEnd(22, ' ');
        const c4 = (r === 0 ? emiCol : '').padEnd(10, ' ');
        const c5 = (r === 0 ? dueCol : '').padEnd(10, ' ');
        const c6 = (r === 0 ? stCol : '').padEnd(13, ' ');
        const c7 = (r === 0 ? valCol : '').padStart(12, ' ');
        lines.push({ text: `${c1} | ${c2} | ${c3} | ${c4} | ${c5} | ${c6} | ${c7}`, size: 7.5 });
      }

      const discPct = Number(inv.discount_percent || 0);
      const discAmt = Number(inv.discount_amount || 0);
      if (discPct > 0 || discAmt > 0) {
        const subAmt = Number(inv.subtotal_amount || Number(inv.total_amount || 0) + discAmt);
        const reasonPart = inv.discount_reason ? ` | Motivo: ${inv.discount_reason}` : '';
        const discSummary = `   Desconto aplicado: Bruto ${formatBrl(subAmt)} | Desc. ${discPct
          .toFixed(2)
          .replace(/\.00$/, '')}% (-${formatBrl(discAmt)}) | Liquido ${formatBrl(
          Number(inv.total_amount || 0)
        )}${reasonPart}`;
        for (const dLine of wrapPlainLine(discSummary, 104)) {
          lines.push({ text: dLine, size: 7 });
        }
      }
    }
  }

  // Secao 2: Pedidos / Exames detalhados
  lines.push({ text: '', size: 6 });
  lines.push({ text: EQ, size: 7.5 });
  lines.push({ text: `PEDIDOS / EXAMES DETALHADOS (${orders.length})`, size: 9.5, bold: true });
  lines.push({ text: HR, size: 7.5 });

  if (orders.length === 0) {
    lines.push({ text: 'Nenhum pedido encontrado para os filtros aplicados.', size: 8 });
  } else {
    lines.push({
      text: `${'DATA'.padEnd(10, ' ')} | ${'PROTOCOLO'.padEnd(14, ' ')} | ${'PACIENTE / TUTOR'.padEnd(
        24,
        ' '
      )} | ${'VETERINARIO'.padEnd(20, ' ')} | ${'STATUS PAGTO'.padEnd(13, ' ')} | ${'VALOR'.padStart(
        12,
        ' '
      )}`,
      size: 7.5,
      bold: true,
    });
    lines.push({ text: HR, size: 7.5 });

    for (const ord of orders) {
      const dateCol = formatDateBr(ord.created_at).slice(0, 10);
      const protoCol = toAsciiPlain(ord.protocol_code || ord.id || '-').slice(0, 14);
      const patientName = ord.patient?.name || '-';
      const tutorName = ord.patient?.tutor_name ? ` (${ord.patient.tutor_name})` : '';
      const patWrapped = wrapPlainLine(`${patientName}${tutorName}`, 24);
      const vetWrapped = wrapPlainLine(ord.vet?.name || ord.vet_id || '-', 20);
      const payCol = translateBillingStatus(ord.payment_status || 'nao_faturado').slice(0, 13);
      const valCol = formatBrl(Number(ord.total_amount || 0));

      const rowLines = Math.max(patWrapped.length, vetWrapped.length);
      for (let r = 0; r < rowLines; r++) {
        const c1 = (r === 0 ? dateCol : '').padEnd(10, ' ');
        const c2 = (r === 0 ? protoCol : '').padEnd(14, ' ');
        const c3 = (patWrapped[r] || '').padEnd(24, ' ');
        const c4 = (vetWrapped[r] || '').padEnd(20, ' ');
        const c5 = (r === 0 ? payCol : '').padEnd(13, ' ');
        const c6 = (r === 0 ? valCol : '').padStart(12, ' ');
        lines.push({ text: `${c1} | ${c2} | ${c3} | ${c4} | ${c5} | ${c6}`, size: 7.5 });
      }

      const examNames = (ord.results || [])
        .map((res) => res.exam?.name || (res as any).exam_name || res.exam?.code || '')
        .filter(Boolean);
      if (examNames.length > 0) {
        for (const exLine of wrapPlainLine(`   Exames: ${examNames.join(', ')}`, 102)) {
          lines.push({ text: exLine, size: 7 });
        }
      }
    }
  }

  lines.push({ text: '', size: 6 });
  lines.push({ text: HR, size: 7.5 });
  lines.push({
    text: 'Documento gerado automaticamente pelo sistema VetLife Lab | vetlifelab.com.br',
    size: 7.5,
    bold: true,
  });

  // Paginar em blocos para caber em folhas A4 (595 x 842 pt) com margem inferior segura
  const pageChunks: Array<Array<{ text: string; size: number; bold?: boolean }>> = [];
  let currentChunk: Array<{ text: string; size: number; bold?: boolean }> = [];
  let yCursor = 804;

  for (const item of lines) {
    const step = item.size + 4.5;
    if (yCursor - step < 52) {
      pageChunks.push(currentChunk);
      currentChunk = [];
      yCursor = 804;
    }
    currentChunk.push(item);
    yCursor -= step;
  }
  if (currentChunk.length > 0) {
    pageChunks.push(currentChunk);
  }
  if (pageChunks.length === 0) {
    pageChunks.push([{ text: 'Relatorio de Faturamento VetLife', size: 10, bold: true }]);
  }

  const objects: string[] = [];
  const pageObjectIds: number[] = [];
  const contentObjectIds: number[] = [];
  let nextObjId = 5;

  for (let i = 0; i < pageChunks.length; i++) {
    pageObjectIds.push(nextObjId++);
    contentObjectIds.push(nextObjId++);
  }

  objects[1] = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds
    .map((id) => `${id} 0 R`)
    .join(' ')}] /Count ${pageObjectIds.length} >>\nendobj\n`;
  objects[3] =
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>\nendobj\n';
  objects[4] =
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>\nendobj\n';

  const totalPages = pageChunks.length;
  for (let i = 0; i < totalPages; i++) {
    const pId = pageObjectIds[i];
    const cId = contentObjectIds[i];
    const chunk = pageChunks[i];

    let stream = 'BT\n';
    let y = 804;
    for (const line of chunk) {
      const fontRef = line.bold ? '/F2' : '/F1';
      stream += `${fontRef} ${line.size} Tf\n1 0 0 1 36 ${y.toFixed(1)} Tm\n(${encodePdfWinAnsiLiteral(
        line.text
      )}) Tj\n`;
      y -= line.size + 4.5;
    }
    const footerText = `VetLife Diagnósticos Veterinários | Página ${i + 1} de ${totalPages}`;
    stream += `/F1 7.5 Tf\n1 0 0 1 36 28 Tm\n(${encodePdfWinAnsiLiteral(footerText)}) Tj\n`;
    stream += 'ET\n';

    objects[pId] = `${pId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cId} 0 R >>\nendobj\n`;
    objects[cId] = `${cId} 0 obj\n<< /Length ${Buffer.byteLength(
      stream,
      'latin1'
    )} >>\nstream\n${stream}endstream\nendobj\n`;
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let id = 1; id < nextObjId; id++) {
    offsets[id] = Buffer.byteLength(pdf, 'latin1');
    pdf += objects[id];
  }

  const xrefPos = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${nextObjId}\n0000000000 65535 f \n`;
  for (let id = 1; id < nextObjId; id++) {
    pdf += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${nextObjId} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  return Buffer.from(pdf, 'latin1');
}

function translateQuoteStatus(status?: string): string {
  switch (status) {
    case 'rascunho':
      return 'Rascunho';
    case 'enviado':
      return 'Enviado';
    case 'aprovado':
      return 'Aprovado';
    case 'convertido':
      return 'Convertido em Pedido';
    case 'cancelado':
      return 'Cancelado';
    default:
      return String(status || 'Rascunho');
  }
}

/**
 * Gera um documento PDF 1.4 A4 (595x842 pt) padronizado VetLife para Orçamentos (Quotes).
 * Exibe Cabeçalho VetLife, Dados do Destinatário, Tabela de Exames (Código, Exame,
 * Tubo/Amostra, Prazo, Qtd, Valor Unit., Subtotal), Total Geral, Maior Prazo, Validade e Observações.
 */
export function buildQuotePdfBuffer(quote: Quote): Buffer {
  const PAGE_W = 595;
  const PAGE_H = 842;
  const MARGIN_L = 32;
  const MARGIN_R = 32;
  const CONTENT_W = PAGE_W - MARGIN_L - MARGIN_R; // 531 pt

  const NAVY = '0.043 0.133 0.251'; // #0b2240
  const TEAL_DARK = '0.051 0.310 0.267'; // #0D4F44
  const TEAL = '0.067 0.541 0.541'; // #118a8a
  const MINT_BG = '0.910 0.957 0.949'; // #E8F4F2
  const SLATE_BG = '0.973 0.980 0.988'; // #F8FAFC
  const BORDER = '0.796 0.835 0.882'; // #CBD5E1
  const TEXT_DARK = '0.059 0.090 0.165'; // #0f172a
  const TEXT_MUTED = '0.392 0.455 0.545'; // #64748b
  const WHITE = '1 1 1';

  const rectFill = (x: number, y: number, w: number, h: number, rgb: string) =>
    `${rgb} rg\n${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f\n`;

  const rectStroke = (x: number, y: number, w: number, h: number, rgb: string, lw = 0.6) =>
    `${lw} w\n${rgb} RG\n${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re S\n`;

  const hLine = (x1: number, x2: number, y: number, rgb: string, lw = 0.7) =>
    `${lw} w\n${rgb} RG\n${x1.toFixed(1)} ${y.toFixed(1)} m ${x2.toFixed(1)} ${y.toFixed(1)} l S\n`;

  const drawText = (
    text: string,
    x: number,
    y: number,
    size: number,
    bold = false,
    rgb = TEXT_DARK
  ) => {
    const fontRef = bold ? '/F2' : '/F1';
    return `BT\n${rgb} rg\n${fontRef} ${size} Tf\n1 0 0 1 ${x.toFixed(1)} ${y.toFixed(
      1
    )} Tm\n(${encodePdfWinAnsiLiteral(text)}) Tj\nET\n`;
  };

  const drawTextRight = (
    text: string,
    rightX: number,
    y: number,
    size: number,
    bold = false,
    rgb = TEXT_DARK
  ) => {
    const approxWidth = text.length * size * (bold ? 0.54 : 0.50);
    const x = Math.max(MARGIN_L, rightX - approxWidth);
    return drawText(text, x, y, size, bold, rgb);
  };

  const items = Array.isArray(quote.items) ? quote.items : [];
  const emittedStr = formatDateBr(quote.created_at);
  const validUntilStr = quote.valid_until ? formatDateBr(quote.valid_until) : '15 dias a partir da emissão';

  let maxDeliveryDays = 0;
  let maxDeliveryLabel = 'A confirmar';
  for (const it of items) {
    const d = Number(it.delivery_days ?? 0);
    if (d >= maxDeliveryDays) {
      maxDeliveryDays = d;
      maxDeliveryLabel =
        it.delivery_time_label && it.delivery_time_label.trim()
          ? it.delivery_time_label.trim()
          : d === 0
          ? 'Mesmo dia'
          : d === 1
          ? '1 dia útil'
          : `${d} dias úteis`;
    }
  }
  if (items.length === 0) {
    maxDeliveryLabel = '-';
  }

  const pageStreams: string[] = [];
  let stream = '';
  let y = PAGE_H - 24;

  const drawHeader = (isFirstPage: boolean) => {
    stream += rectFill(0, PAGE_H - 8, PAGE_W, 8, NAVY);
    stream += rectFill(0, PAGE_H - 12, PAGE_W, 4, TEAL_DARK);

    y = PAGE_H - 28;
    stream += rectFill(MARGIN_L, y - 34, 4, 38, TEAL_DARK);
    stream += drawText('VETLIFE', MARGIN_L + 12, y - 8, 17, true, NAVY);
    stream += drawText('DIAGNÓSTICOS VETERINÁRIOS', MARGIN_L + 12, y - 20, 8.5, true, TEAL);
    stream += drawText('Laboratório Clínico Veterinário', MARGIN_L + 12, y - 30, 7.5, false, TEXT_MUTED);

    stream += drawTextRight(
      'R. La Salles, 424 - Mocoquinha, São Sebastião do Paraíso - MG',
      PAGE_W - MARGIN_R,
      y - 6,
      7.5,
      false,
      TEXT_DARK
    );
    stream += drawTextRight(
      'WhatsApp: (35) 98458-1997 | vetlifelab.com.br',
      PAGE_W - MARGIN_R,
      y - 17,
      8,
      true,
      TEAL
    );
    stream += drawTextRight(
      `ORÇAMENTO Nº ${quote.quote_number || quote.id}  |  Emissão: ${emittedStr}`,
      PAGE_W - MARGIN_R,
      y - 29,
      8.5,
      true,
      NAVY
    );

    y -= 44;
    stream += hLine(MARGIN_L, PAGE_W - MARGIN_R, y, NAVY, 1.4);
    y -= 14;

    if (isFirstPage) {
      stream += rectFill(MARGIN_L, y - 20, CONTENT_W, 22, MINT_BG);
      stream += rectStroke(MARGIN_L, y - 20, CONTENT_W, 22, BORDER, 0.5);
      stream += drawText(
        'PROPOSTA DE ORÇAMENTO LABORATORIAL',
        MARGIN_L + 10,
        y - 13,
        10.5,
        true,
        NAVY
      );
      stream += drawTextRight(
        `Status: ${translateQuoteStatus(quote.status)}   |   Validade: ${validUntilStr}`,
        PAGE_W - MARGIN_R - 10,
        y - 13,
        8,
        true,
        TEAL_DARK
      );
      y -= 30;

      const boxH = 62;
      stream += rectFill(MARGIN_L, y - boxH, CONTENT_W, boxH, SLATE_BG);
      stream += rectStroke(MARGIN_L, y - boxH, CONTENT_W, boxH, BORDER, 0.6);
      stream += rectFill(MARGIN_L, y - 16, CONTENT_W, 16, NAVY);
      stream += drawText('DADOS DO DESTINATÁRIO', MARGIN_L + 8, y - 11.5, 8, true, WHITE);

      const clientLabel = quote.client_name || quote.vet?.name || 'Não informado';
      const clinicLabel = quote.clinic_name || quote.vet?.clinic_name || '-';
      const phoneLabel = quote.phone || quote.vet?.phone || '-';
      const emailLabel = quote.email || quote.vet?.email || '-';
      const patientLabel = quote.patient_name || '-';
      const speciesLabel = quote.species || '-';
      const tableLabel = quote.price_table_name || 'Tabela Vigente VetLife';

      const col1X = MARGIN_L + 8;
      const col2X = MARGIN_L + 275;

      stream += drawText(`Cliente / Vet.: ${clientLabel.slice(0, 42)}`, col1X, y - 29, 8, true, TEXT_DARK);
      stream += drawText(`Clínica: ${clinicLabel.slice(0, 40)}`, col2X, y - 29, 8, false, TEXT_DARK);

      stream += drawText(`Telefone: ${phoneLabel.slice(0, 32)}`, col1X, y - 41, 8, false, TEXT_DARK);
      stream += drawText(`E-mail: ${emailLabel.slice(0, 42)}`, col2X, y - 41, 8, false, TEXT_DARK);

      stream += drawText(
        `Paciente: ${patientLabel.slice(0, 26)}   |   Espécie: ${speciesLabel.slice(0, 18)}`,
        col1X,
        y - 53,
        8,
        false,
        TEXT_DARK
      );
      stream += drawText(`Tabela: ${tableLabel.slice(0, 40)}`, col2X, y - 53, 8, false, TEXT_MUTED);

      y -= boxH + 14;
    }
  };

  const COL_X = {
    code: MARGIN_L,
    name: MARGIN_L + 46,
    tube: MARGIN_L + 208,
    prazo: MARGIN_L + 320,
    qty: MARGIN_L + 386,
    unit: MARGIN_L + 414,
    sub: MARGIN_L + 472,
  };

  const drawTableHeader = () => {
    const h = 18;
    stream += rectFill(MARGIN_L, y - h, CONTENT_W, h, TEAL_DARK);
    const ty = y - 12.5;
    stream += drawText('CÓDIGO', COL_X.code + 4, ty, 7.5, true, WHITE);
    stream += drawText('EXAME', COL_X.name + 4, ty, 7.5, true, WHITE);
    stream += drawText('TUBO / AMOSTRA', COL_X.tube + 4, ty, 7.5, true, WHITE);
    stream += drawText('PRAZO (DIAS)', COL_X.prazo + 3, ty, 7.5, true, WHITE);
    stream += drawText('QTD', COL_X.qty + 4, ty, 7.5, true, WHITE);
    stream += drawTextRight('VALOR UNIT.', COL_X.sub - 4, ty, 7.5, true, WHITE);
    stream += drawTextRight('SUBTOTAL', PAGE_W - MARGIN_R - 4, ty, 7.5, true, WHITE);
    y -= h;
  };

  const startNewPage = (withTableHeader: boolean) => {
    if (stream) {
      pageStreams.push(stream);
      stream = '';
    }
    drawHeader(false);
    if (withTableHeader) {
      drawTableHeader();
    }
  };

  drawHeader(true);
  drawTableHeader();

  if (items.length === 0) {
    stream += rectFill(MARGIN_L, y - 22, CONTENT_W, 22, SLATE_BG);
    stream += rectStroke(MARGIN_L, y - 22, CONTENT_W, 22, BORDER, 0.4);
    stream += drawText('Nenhum exame incluído neste orçamento.', MARGIN_L + 8, y - 14, 8, false, TEXT_MUTED);
    y -= 24;
  } else {
    items.forEach((item, idx) => {
      const nameLines = wrapPlainLine(item.exam_name || '-', 32);
      const tubeLines = wrapPlainLine(item.tube_type || 'Tubo Padrão', 22);
      const prazoText =
        item.delivery_time_label && item.delivery_time_label.trim()
          ? item.delivery_time_label.trim()
          : item.delivery_days === 0
          ? 'Mesmo dia'
          : item.delivery_days === 1
          ? '1 dia útil'
          : `${item.delivery_days} dias úteis`;
      const prazoLines = wrapPlainLine(prazoText, 13);

      const maxLines = Math.max(1, nameLines.length, tubeLines.length, prazoLines.length);
      const rowH = Math.max(18, maxLines * 10 + 7);

      if (y - rowH < 105) {
        startNewPage(true);
      }

      if (idx % 2 === 1) {
        stream += rectFill(MARGIN_L, y - rowH, CONTENT_W, rowH, SLATE_BG);
      }
      stream += rectStroke(MARGIN_L, y - rowH, CONTENT_W, rowH, BORDER, 0.35);

      const baseTextY = y - 11.5;
      stream += drawText(String(item.exam_code || '-').slice(0, 9), COL_X.code + 4, baseTextY, 7.5, true, NAVY);

      nameLines.forEach((ln, li) => {
        stream += drawText(ln, COL_X.name + 4, baseTextY - li * 10, 7.5, false, TEXT_DARK);
      });
      tubeLines.forEach((ln, li) => {
        stream += drawText(ln, COL_X.tube + 4, baseTextY - li * 10, 7, false, TEXT_MUTED);
      });
      prazoLines.forEach((ln, li) => {
        stream += drawText(ln, COL_X.prazo + 3, baseTextY - li * 10, 7, false, TEXT_DARK);
      });

      stream += drawText(String(item.quantity || 1), COL_X.qty + 8, baseTextY, 7.5, false, TEXT_DARK);
      stream += drawTextRight(
        formatBrl(Number(item.unit_price || 0)),
        COL_X.sub - 4,
        baseTextY,
        7.5,
        false,
        TEXT_DARK
      );
      stream += drawTextRight(
        formatBrl(Number(item.subtotal || 0)),
        PAGE_W - MARGIN_R - 4,
        baseTextY,
        7.5,
        true,
        NAVY
      );

      y -= rowH;
    });
  }

  y -= 12;
  if (y < 120) {
    startNewPage(false);
  }

  const summaryH = 48;
  stream += rectFill(MARGIN_L, y - summaryH, CONTENT_W, summaryH, MINT_BG);
  stream += rectStroke(MARGIN_L, y - summaryH, CONTENT_W, summaryH, TEAL, 0.8);

  stream += drawText('MAIOR PRAZO ESTIMADO', MARGIN_L + 10, y - 15, 7, true, TEXT_MUTED);
  stream += drawText(maxDeliveryLabel.slice(0, 28), MARGIN_L + 10, y - 30, 10, true, NAVY);

  stream += drawText('VALIDADE DO ORÇAMENTO', MARGIN_L + 195, y - 15, 7, true, TEXT_MUTED);
  stream += drawText(validUntilStr, MARGIN_L + 195, y - 30, 10, true, NAVY);

  stream += drawTextRight('TOTAL GERAL', PAGE_W - MARGIN_R - 12, y - 15, 7.5, true, TEAL_DARK);
  stream += drawTextRight(
    formatBrl(Number(quote.total_amount || 0)),
    PAGE_W - MARGIN_R - 12,
    y - 33,
    13,
    true,
    NAVY
  );

  y -= summaryH + 14;

  const obsLines = quote.notes && quote.notes.trim() ? wrapPlainLine(quote.notes.trim(), 96) : [];
  if (obsLines.length > 0) {
    const obsBoxH = Math.max(36, 20 + obsLines.length * 10.5);
    if (y - obsBoxH < 64) {
      startNewPage(false);
    }
    stream += rectFill(MARGIN_L, y - obsBoxH, CONTENT_W, obsBoxH, SLATE_BG);
    stream += rectStroke(MARGIN_L, y - obsBoxH, CONTENT_W, obsBoxH, BORDER, 0.5);
    stream += drawText('OBSERVAÇÕES', MARGIN_L + 8, y - 13, 8, true, NAVY);
    obsLines.forEach((ln, li) => {
      stream += drawText(ln, MARGIN_L + 8, y - 25 - li * 10.5, 7.8, false, TEXT_DARK);
    });
    y -= obsBoxH + 12;
  }

  if (y < 68) {
    startNewPage(false);
  }
  stream += drawText(
    'Valores sujeitos à confirmação de tabela vigente após a data de validade. Prazos contados em dias úteis após o recebimento da amostra no laboratório.',
    MARGIN_L,
    y - 4,
    7,
    false,
    TEXT_MUTED
  );

  if (stream) {
    pageStreams.push(stream);
  }

  const objects: string[] = [];
  const pageObjectIds: number[] = [];
  const contentObjectIds: number[] = [];
  let nextObjId = 5;

  for (let i = 0; i < pageStreams.length; i++) {
    pageObjectIds.push(nextObjId++);
    contentObjectIds.push(nextObjId++);
  }

  objects[1] = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds
    .map((id) => `${id} 0 R`)
    .join(' ')}] /Count ${pageObjectIds.length} >>\nendobj\n`;
  objects[3] =
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n';
  objects[4] =
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n';

  const totalPages = pageStreams.length;
  for (let i = 0; i < totalPages; i++) {
    const pId = pageObjectIds[i];
    const cId = contentObjectIds[i];
    let pageContent = pageStreams[i];

    pageContent += hLine(MARGIN_L, PAGE_W - MARGIN_R, 42, BORDER, 0.6);
    pageContent += drawText(
      'VetLife Diagnósticos Veterinários | vetlifelab.com.br | WhatsApp (35) 98458-1997',
      MARGIN_L,
      28,
      7.5,
      false,
      TEXT_MUTED
    );
    pageContent += drawTextRight(
      `Orçamento ${quote.quote_number || ''} | Página ${i + 1} de ${totalPages}`,
      PAGE_W - MARGIN_R,
      28,
      7.5,
      false,
      TEXT_MUTED
    );

    objects[pId] = `${pId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cId} 0 R >>\nendobj\n`;
    objects[cId] = `${cId} 0 obj\n<< /Length ${Buffer.byteLength(
      pageContent,
      'latin1'
    )} >>\nstream\n${pageContent}endstream\nendobj\n`;
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let id = 1; id < nextObjId; id++) {
    offsets[id] = Buffer.byteLength(pdf, 'latin1');
    pdf += objects[id];
  }

  const xrefPos = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${nextObjId}\n0000000000 65535 f \n`;
  for (let id = 1; id < nextObjId; id++) {
    pdf += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${nextObjId} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  return Buffer.from(pdf, 'latin1');
}
