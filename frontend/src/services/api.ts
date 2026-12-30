import {
  User,
  Vet,
  Exam,
  ExamLabelTemplate,
  ExamInputField,
  PriceTable,
  ExamReference,
  ReportTemplate,
  Patient,
  Order,
  Invoice,
  Quote,
  QuoteStatus,
  CollectionLabel,
  CollectionRequest,
  OperationalStats,
  FinancialStats,
  ExamAttachment,
  ExamResultItem,
} from '../types';
import { Signature } from './signaturesApi';
import { buildSignaturesHtml } from '../utils/signatureBlock';

const API_BASE = (import.meta as any).env?.VITE_API_URL || '/api/v1';

/**
 * Resolves attachment / PDF URLs whether they are absolute HTTP(S) URLs (e.g. Vercel Blob),
 * relative backend endpoints (`/api/v1/public/pdfs?path=anexos/...`), or legacy `data:...;base64,...` URLs.
 */
export function resolvePublicFileUrl(rawUrl?: string | null): string {
  const url = String(rawUrl || '').trim();
  if (!url) return '';
  if (/^(?:https?:|data:|blob:)/i.test(url)) return url;
  if (url.startsWith('/')) {
    if (/^https?:\/\//i.test(API_BASE)) {
      try {
        const origin = new URL(API_BASE).origin;
        return `${origin}${url}`;
      } catch {
        return url;
      }
    }
    if (typeof window !== 'undefined' && window.location?.origin) {
      return `${window.location.origin}${url}`;
    }
    return url;
  }
  return url;
}

const CATALOG_CACHE_TTL_MS = 60_000;
type CatalogCacheKey = 'exams' | 'priceTables' | 'reportTemplates';
const catalogCache: Partial<
  Record<CatalogCacheKey, { data: any; expiresAt: number }>
> = {};
const catalogInFlight: Partial<Record<CatalogCacheKey, Promise<any>>> = {};

export function invalidateCatalogCache(keys?: CatalogCacheKey[]): void {
  const targets: CatalogCacheKey[] = keys || ['exams', 'priceTables', 'reportTemplates'];
  for (const key of targets) {
    delete catalogCache[key];
    delete catalogInFlight[key];
  }
}

async function cachedCatalogFetch<T>(
  key: CatalogCacheKey,
  fetcher: () => Promise<T>,
  forceRefresh = false
): Promise<T> {
  const now = Date.now();
  const entry = catalogCache[key];
  if (!forceRefresh && entry && entry.expiresAt > now) {
    return entry.data as T;
  }
  if (!forceRefresh && catalogInFlight[key]) {
    return catalogInFlight[key] as Promise<T>;
  }
  const promise = fetcher()
    .then((data) => {
      catalogCache[key] = { data, expiresAt: Date.now() + CATALOG_CACHE_TTL_MS };
      delete catalogInFlight[key];
      return data;
    })
    .catch((err) => {
      delete catalogInFlight[key];
      throw err;
    });
  catalogInFlight[key] = promise;
  return promise;
}

const STORAGE_KEYS = {
  TOKEN: 'vetlife_token',
  USER: 'vetlife_user',
  VET: 'vetlife_vet',
  COLLECTIONS_CACHE: 'vetlife_collections_cache_v1',
};

type LocalCollectionStore = {
  overrides: Record<string, Partial<CollectionRequest>>;
  created: CollectionRequest[];
  deletedIds: string[];
};

function readLocalCollectionStore(): LocalCollectionStore {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.COLLECTIONS_CACHE);
    if (!raw) return { overrides: {}, created: [], deletedIds: [] };
    const parsed = JSON.parse(raw);
    return {
      overrides: parsed?.overrides && typeof parsed.overrides === 'object' ? parsed.overrides : {},
      created: Array.isArray(parsed?.created) ? parsed.created : [],
      deletedIds: Array.isArray(parsed?.deletedIds) ? parsed.deletedIds : [],
    };
  } catch {
    return { overrides: {}, created: [], deletedIds: [] };
  }
}

function writeLocalCollectionStore(store: LocalCollectionStore): void {
  try {
    localStorage.setItem(STORAGE_KEYS.COLLECTIONS_CACHE, JSON.stringify(store));
  } catch {
    // ignore storage errors
  }
}

function mergeCollectionsWithLocalStore(remoteList: CollectionRequest[]): CollectionRequest[] {
  const store = readLocalCollectionStore();
  const deletedSet = new Set(store.deletedIds);
  const remoteIds = new Set(remoteList.map((c) => c.id).filter(Boolean));
  const localCreatedOnly = store.created.filter((c) => c.id && !remoteIds.has(c.id));
  const combined = [...localCreatedOnly, ...remoteList];
  return combined
    .filter((c) => !c.id || !deletedSet.has(c.id))
    .map((c) => (c.id && store.overrides[c.id] ? { ...c, ...store.overrides[c.id], id: c.id } : c));
}

export function calculatePatientAgeDays(birthDate?: string, fallbackDays?: number): number {
  if (typeof fallbackDays === 'number' && fallbackDays > 0) return fallbackDays;
  if (!birthDate) return 730;
  const birth = new Date(birthDate).getTime();
  if (Number.isNaN(birth)) return 730;
  const diff = Date.now() - birth;
  return Math.max(1, Math.floor(diff / (1000 * 60 * 60 * 24)));
}

export function formatAgeLabel(ageDays?: number, birthDate?: string): string {
  const days = calculatePatientAgeDays(birthDate, ageDays);
  if (days < 60) return `${days} dias`;
  const months = Math.floor(days / 30);
  if (months < 24) return `${months} meses (${days} dias)`;
  const years = Math.floor(days / 365);
  const remMonths = Math.floor((days % 365) / 30);
  return remMonths > 0 ? `${years} anos e ${remMonths} meses` : `${years} anos`;
}

const GENERIC_SPECIES_VALUES = new Set(['', 'todos', 'todas', 'ambos', 'geral']);

function normalizeSpeciesKey(species: string | undefined | null): string {
  const s = String(species || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  if (s === 'canina' || s === 'cao' || s === 'caes') return 'canino';
  if (s === 'felina' || s === 'gato' || s === 'gata' || s === 'gatos') return 'felino';
  if (s === 'equina' || s === 'cavalo' || s === 'egua') return 'equino';
  if (s === 'bovina') return 'bovino';
  return s;
}

function normalizeGenderKey(gender: string | undefined | null): string {
  const g = String(gender || 'ambos')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  if (!g || g === 'ambos' || g === 'todos' || g === 'a') return 'AMBOS';
  if (g === 'm' || g === 'macho') return 'M';
  if (g === 'f' || g === 'femea') return 'F';
  return g.toUpperCase();
}

function isSpeciesCompatible(refSpecies: string | undefined | null, targetSpecies: string): boolean {
  const rSpec = normalizeSpeciesKey(refSpecies);
  const tSpec = normalizeSpeciesKey(targetSpecies);
  if (!tSpec) return true;
  return GENERIC_SPECIES_VALUES.has(rSpec) || rSpec === tSpec;
}

function deduplicateExamReferences(refs: ExamReference[], patientGender = 'AMBOS'): ExamReference[] {
  const normPatientGender = normalizeGenderKey(patientGender);
  const isProfileBlock = (r: ExamReference): boolean => {
    const param = String(r.parameter_name || '').trim();
    if (!param) return true;
    const raw = String(r.reference_text_content || '');
    if (/[|\n;•]/.test(raw)) return true;
    return /\b(canin[oa]|felin[oa]|equin[oa]|bovin[oa]|filhote|adulto|senior|s[eê]nior|idoso|perfil|painel|check[\s-]?up|hemograma|eritrograma|leucograma)\b/i.test(
      param
    );
  };

  const pickBetter = (a: ExamReference, b: ExamReference): ExamReference => {
    const aGender = normalizeGenderKey(a.gender);
    const bGender = normalizeGenderKey(b.gender);
    if (normPatientGender !== 'AMBOS') {
      const aExact = aGender === normPatientGender ? 1 : 0;
      const bExact = bGender === normPatientGender ? 1 : 0;
      if (aExact !== bExact) return bExact > aExact ? b : a;
    }
    const aMin = Number(a.min_age_days ?? 0);
    const bMin = Number(b.min_age_days ?? 0);
    if (aMin !== bMin) return bMin > aMin ? b : a;
    const aSpan = Number(a.max_age_days ?? 9125) - aMin;
    const bSpan = Number(b.max_age_days ?? 9125) - bMin;
    if (aSpan !== bSpan) return bSpan < aSpan ? b : a;
    return a;
  };

  const grouped = new Map<string, ExamReference>();
  const seenContentKeys = new Set<string>();

  for (const r of refs) {
    const cleanText = String(r.reference_text_content || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    const contentKey = `${r.exam_id}|${cleanText}`;
    if (cleanText && seenContentKeys.has(contentKey)) {
      continue;
    }
    if (cleanText) {
      seenContentKeys.add(contentKey);
    }

    const groupKey = [
      r.exam_id,
      normalizeSpeciesKey(r.species),
      isProfileBlock(r) ? '__profile__' : String(r.parameter_name || '').trim().toLowerCase(),
    ].join('|');

    const existing = grouped.get(groupKey);
    if (!existing) {
      grouped.set(groupKey, r);
    } else {
      grouped.set(groupKey, pickBetter(existing, r));
    }
  }
  return Array.from(grouped.values());
}

export function resolveReferencesForPatient(
  references: ExamReference[],
  examId: string,
  species: string,
  gender: string,
  ageDays: number
): ExamReference[] {
  const examRefs = references.filter(
    (r) => r.exam_id === examId && isSpeciesCompatible(r.species, species)
  );
  if (examRefs.length === 0) return [];

  const normGender = normalizeGenderKey(gender);

  const exactMatches = examRefs.filter((r) => {
    const rGender = normalizeGenderKey(r.gender);
    const genderMatch = rGender === 'AMBOS' || rGender === normGender;
    const ageMatch = ageDays >= r.min_age_days && ageDays <= r.max_age_days;
    return genderMatch && ageMatch;
  });
  if (exactMatches.length > 0) return deduplicateExamReferences(exactMatches, normGender);

  // Fallback ONLY within the same compatible species (NEVER cross-species, e.g. Canino != Felino)
  return deduplicateExamReferences(examRefs, normGender);
}

export function buildReferenceSnapshotFromRefs(refs?: ExamReference[] | null): string {
  if (!Array.isArray(refs) || refs.length === 0) return '';
  const lines: string[] = [];
  const seen = new Set<string>();

  for (const ref of refs) {
    const content = String(ref?.reference_text_content || '').trim();
    if (!content) continue;
    const paramName = String(ref?.parameter_name || '').trim();
    const isMultiLineOrDelimited = /[\n|;]/.test(content);
    const hasExplicitColon = /:/.test(content);
    const formatted =
      paramName && !isMultiLineOrDelimited && !hasExplicitColon
        ? `${paramName}: ${content}`
        : content;
    if (!seen.has(formatted)) {
      seen.add(formatted);
      lines.push(formatted);
    }
  }

  return lines.join('\n');
}

export function resolveReferenceForPatient(
  references: ExamReference[],
  examId: string,
  species: string,
  gender: string,
  ageDays: number
): ExamReference | null {
  const matched = resolveReferencesForPatient(references, examId, species, gender, ageDays);
  if (matched.length === 0) return null;
  const combinedContent = buildReferenceSnapshotFromRefs(matched);
  if (matched.length === 1 && combinedContent === matched[0].reference_text_content) {
    return matched[0];
  }
  return {
    ...matched[0],
    reference_text_content: combinedContent || matched[0].reference_text_content,
  };
}

export function sanitizeReferenceText(raw: string): string {
  if (!raw) return '';
  const withoutControls = stripFormControlsToText(String(raw));
  const withBreaks = withoutControls
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<\/(?:td|th)>\s*<(?:td|th)\b[^>]*>/gi, ': ')
    .replace(/<[^>]+>/g, ' ');

  const decoded = decodeHtmlEntities(withBreaks).replace(/&mu;?/gi, 'µ');

  return decoded
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

export function decodeHtmlEntities(str: string): string {
  if (!str) return '';
  let out = String(str);
  // Decode double-escaped ampersands first so sequences like &amp;nbsp; or &amp;nbsp decode cleanly
  out = out.replace(/&amp;/gi, '&');
  out = out
    .replace(/&nbsp;?/gi, ' ')
    .replace(/&#160;?/gi, ' ')
    .replace(/&#x0*a0;?/gi, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
  return out;
}

function escapeHtmlText(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripFormControlsToText(html: string): string {
  let out = String(html || '');

  // Remove <button>...</button> completely
  out = out.replace(/<button\b[^>]*>[\s\S]*?<\/button>/gi, '');

  // Replace <input ...> with its non-empty value (plain text), otherwise remove
  out = out.replace(/<input\b([^>]*)\/?>/gi, (_match, attrs: string) => {
    const typeMatch = attrs.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const inputType = (typeMatch?.[1] || typeMatch?.[2] || typeMatch?.[3] || 'text').toLowerCase();
    if (
      inputType === 'hidden' ||
      inputType === 'submit' ||
      inputType === 'button' ||
      inputType === 'reset' ||
      inputType === 'image' ||
      inputType === 'file'
    ) {
      return '';
    }
    const valMatch = attrs.match(/\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawVal = valMatch?.[1] ?? valMatch?.[2] ?? valMatch?.[3] ?? '';
    const cleanedVal = decodeHtmlEntities(rawVal).trim();
    return cleanedVal ? escapeHtmlText(cleanedVal) : '';
  });

  // Replace <textarea ...>content</textarea> with trimmed plain text, or remove if empty
  out = out.replace(/<textarea\b[^>]*>([\s\S]*?)<\/textarea>/gi, (_match, content: string) => {
    const cleaned = decodeHtmlEntities(content.replace(/<[^>]+>/g, ' ')).trim();
    return cleaned ? escapeHtmlText(cleaned) : '';
  });

  // Replace <select ...>...</select> with selected <option> text, or remove if none
  out = out.replace(/<select\b[^>]*>([\s\S]*?)<\/select>/gi, (_match, inner: string) => {
    const selectedOpt = inner.match(/<option\b[^>]*\bselected\b[^>]*>([\s\S]*?)<\/option>/i);
    if (!selectedOpt) return '';
    const cleaned = decodeHtmlEntities(selectedOpt[1].replace(/<[^>]+>/g, ' ')).trim();
    return cleaned ? escapeHtmlText(cleaned) : '';
  });

  return out;
}

export function sanitizeReportHtmlFragment(html: string): string {
  if (!html) return '';
  let out = String(html);

  // 1. Strip form controls (<input>, <textarea>, <select>, <button>)
  out = stripFormControlsToText(out);

  // 2. Decode &nbsp; / &nbsp / &#160; / &amp;nbsp; cleanly to regular spaces without corrupting HTML tags
  out = out
    .replace(/&amp;nbsp;?/gi, ' ')
    .replace(/&nbsp;?/gi, ' ')
    .replace(/&#160;?/gi, ' ')
    .replace(/&#x0*a0;?/gi, ' ')
    .replace(/\u00a0/g, ' ');

  // 3. Strip excessive inline min-height / height / negative margin styles on non-<img> elements
  out = out.replace(/<([a-z0-9]+)\b([^>]*)>/gi, (fullTag, tagName: string, attrs: string) => {
    const lowerTag = tagName.toLowerCase();
    if (lowerTag === 'img' || !/\bstyle\s*=/i.test(attrs)) {
      return fullTag;
    }
    const cleanedAttrs = attrs.replace(
      /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
      (_styleMatch, dQuoted: string, sQuoted: string) => {
        const rawStyle = dQuoted ?? sQuoted ?? '';
        const isDecorativeBar = /\bbackground(?:-color)?\s*:/i.test(rawStyle);
        const declarations = rawStyle
          .split(';')
          .map((d) => d.trim())
          .filter(Boolean)
          .filter((decl) => {
            const colonIdx = decl.indexOf(':');
            if (colonIdx === -1) return false;
            const prop = decl.slice(0, colonIdx).trim().toLowerCase();
            const val = decl.slice(colonIdx + 1).trim().toLowerCase();

            // Always remove min-height
            if (prop === 'min-height') return false;

            // Remove height unless it is a thin decorative bar (<= 6px) with background
            if (prop === 'height') {
              const pxMatch = val.match(/^(\d+(?:\.\d+)?)px$/);
              if (isDecorativeBar && pxMatch && parseFloat(pxMatch[1]) <= 6) {
                return true;
              }
              return false;
            }

            // Remove negative margins that cause overlapping headings/cards
            if (
              (prop === 'margin' ||
                prop === 'margin-top' ||
                prop === 'margin-bottom' ||
                prop === 'margin-left' ||
                prop === 'margin-right') &&
              /(?:^|\s)-\d/.test(val)
            ) {
              return false;
            }

            return true;
          });

        return declarations.length > 0 ? `style="${declarations.join(';')};"` : '';
      }
    );
    return `<${tagName}${cleanedAttrs}>`;
  });

  // 4. Remove empty <tr>...</tr> rows where all cells contain only whitespace/punctuation/empty tags
  out = out.replace(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi, (trHtml) => {
    if (/<(?:img|hr|svg)\b/i.test(trHtml)) return trHtml;
    const textOnly = decodeHtmlEntities(trHtml.replace(/<[^>]+>/g, ' '))
      .replace(/[\s\-–—:._|·•]+/g, '')
      .trim();
    return textOnly.length === 0 ? '' : trHtml;
  });

  // 5. Remove empty <p>, <div>, <span> blocks containing only whitespace / &nbsp; / <br>
  for (let pass = 0; pass < 3; pass++) {
    const before = out;
    out = out.replace(
      /<(p|div|span)\b([^>]*)>([\s\S]*?)<\/\1>/gi,
      (fullMatch, _tag: string, attrs: string, inner: string) => {
        // Preserve decorative bars / signature lines / elements with media or tables
        if (/\b(?:background|border)\b/i.test(attrs)) return fullMatch;
        if (/<(?:img|table|hr|svg)\b/i.test(inner)) return fullMatch;
        const innerClean = decodeHtmlEntities(
          inner.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')
        ).trim();
        return innerClean.length === 0 ? '' : fullMatch;
      }
    );
    if (out === before) break;
  }

  // 6. Collapse 2+ consecutive <br> tags into a single <br/>
  out = out.replace(/(?:<br\s*\/?>\s*){2,}/gi, '<br/>');

  // Trim leading/trailing <br/>
  out = out.replace(/^(?:\s*<br\s*\/?>\s*)+|(?:\s*<br\s*\/?>\s*)+$/gi, '').trim();

  return out;
}

const DESCRIPTIVE_FIELD_PATTERNS: RegExp[] = [
  /^observac/i,
  /^obs(?:\b|_|\.)/i,
  /\bobservac/i,
  /\bobs\b/i,
  /^nota(?:\b|_)/i,
  /^notas(?:\b|_)/i,
  /^comentario/i,
  /^conclusa/i,
  /^interpretac/i,
  /^morfologia/i,
  /^descricao/i,
  /^laudo/i,
  /^achado/i,
  /^impressao/i,
  /^material$/i,
  /^amostra$/i,
  /^metodo/i,
  /^metodologia/i,
  /^equipamento$/i,
];

const REFERENCE_ALIAS_GROUPS: string[][] = [
  ['hemacias', 'hemacia', 'eritrocitos', 'eritrocito', 'rbc', 'globulos vermelhos'],
  ['hemoglobina', 'hb', 'hgb'],
  ['hematocrito', 'ht', 'hct', 'vg', 'volume globular', 'hematocrito vg'],
  ['vcm', 'volume corpuscular medio'],
  ['hcm', 'hemoglobina corpuscular media'],
  ['chcm', 'concentracao de hemoglobina corpuscular media'],
  ['rdw', 'amplitude de distribuicao eritrocitaria'],
  ['plaquetas', 'plaqueta', 'plaq', 'contagem de plaquetas', 'contagem plaquetas', 'plaquetometria', 'trombocitos', 'trombocito', 'plt'],
  ['leucocitos totais', 'leucocitos', 'leucocito', 'leucocitos total', 'wbc', 'globulos brancos'],
  ['bastonetes', 'bastonete', 'neutrofilos bastonetes', 'neutrofilos em bastao'],
  ['segmentados', 'segmentado', 'neutrofilos segmentados', 'neutrofilos'],
  ['linfocitos', 'linfocito'],
  ['monocitos', 'monocito'],
  ['eosinofilos', 'eosinofilo'],
  ['basofilos', 'basofilo'],
  ['proteina plasmatica', 'proteinas plasmaticas', 'proteina plasmaticas', 'proteinas plasmaticas totais', 'ppt', 'pt plasmatica'],
  ['alt', 'tgp', 'alt/tgp', 'alt tgp', 'alanina aminotransferase'],
  ['ast', 'tgo', 'ast/tgo', 'ast tgo', 'aspartato aminotransferase'],
  ['creatinina', 'creatinina serica', 'crea', 'creat'],
  ['ureia', 'ureia serica', 'bun'],
  ['fosfatase alcalina', 'fa', 'fal', 'alp'],
  ['ggt', 'gama gt', 'gama glutamil transferase'],
  ['albumina', 'alb'],
  ['globulina', 'globulinas', 'glob'],
  ['proteinas totais', 'proteina total', 'proteinas total', 'pt'],
  ['bilirrubina total', 'bt'],
  ['bilirrubina direta', 'bd'],
  ['bilirrubina indireta', 'bi'],
  ['colesterol', 'colesterol total'],
  ['triglicerideos', 'triglicerides'],
  ['glicose', 'glicemia'],
  ['calcio', 'ca'],
  ['fosforo', 'p'],
  ['acido urico', 'urato'],
  ['t4 livre', 'tiroxina livre', 'ft4', 't4l'],
  ['t4 total', 'tiroxina total', 'tt4', 't4t'],
  ['tsh', 'tsh canino', 'tsh felino', 'hormonio tireoestimulante'],
];

const SECTION_HEADER_PREFIXES = new Set([
  'hemograma',
  'eritrograma',
  'leucograma',
  'bioquimico',
  'bioquimicos',
  'bioquimica',
  'perfil bioquimico',
  'perfil renal',
  'perfil hepatico',
  'urinalise',
  'exame fisico',
  'exame quimico',
  'sedimentoscopia',
]);

const NON_NUMERIC_DESCRIPTIVE_EXAM_RX =
  /\b(cultura|urocultura|coprocultura|hemocultura|antibiograma|microbiolog\w*|bacteriolog\w*|micolog\w*|fung\w*|citolog\w*|histopatolog\w*|biopsia|anatomopatolog\w*|necropsia|raspado|swab)\b/i;

const GENERIC_SINGLE_LINE_PREFIXES = new Set([
  'referencia',
  'referencias',
  'valor de referencia',
  'valores de referencia',
  'valor',
  'normal',
  'canino',
  'felino',
  'equino',
  'bovino',
  'silvestre',
  'adulto',
  'adultos',
  'filhote',
  'filhotes',
  'idoso',
  'macho',
  'femea',
  'ambos',
]);

function normalizeReferenceTerm(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s*-\s*/g, ' ')
    .replace(/[._()[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactAbbreviation(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isDescriptiveReferenceField(fieldName: string, fieldLabel?: string): boolean {
  const candidates = [
    normalizeReferenceTerm(fieldName.replace(/_/g, ' ')),
    normalizeReferenceTerm(fieldLabel || ''),
  ].filter(Boolean);

  return candidates.some((cand) => DESCRIPTIVE_FIELD_PATTERNS.some((rx) => rx.test(cand)));
}

function hasQualifierConflict(textA: string, textB: string): boolean {
  const a = normalizeReferenceTerm(textA);
  const b = normalizeReferenceTerm(textB);
  if (!a || !b) return false;

  // 1. Bilirrubina: direta vs indireta vs total
  const aIsBili = /\bbilirrubin\w*\b|\b(?:bd|bi|bt)\b/.test(a);
  const bIsBili = /\bbilirrubin\w*\b|\b(?:bd|bi|bt)\b/.test(b);
  if (aIsBili && bIsBili) {
    const aDir = /\bdiret[ao]s?\b|\bbd\b/.test(a);
    const bDir = /\bdiret[ao]s?\b|\bbd\b/.test(b);
    const aInd = /\bindiret[ao]s?\b|\bbi\b/.test(a);
    const bInd = /\bindiret[ao]s?\b|\bbi\b/.test(b);
    const aTot = /\btota(?:l|is)\b|\bbt\b/.test(a);
    const bTot = /\btota(?:l|is)\b|\bbt\b/.test(b);
    if (aDir !== bDir) return true;
    if (aInd !== bInd) return true;
    if ((aTot && (bDir || bInd)) || (bTot && (aDir || aInd))) return true;
  }

  // 2. Cálcio: iônico vs total
  const aIsCalc = /\bcalcio\b|\bca\b/.test(a);
  const bIsCalc = /\bcalcio\b|\bca\b/.test(b);
  if (aIsCalc && bIsCalc) {
    const aIon = /\bionic[ao]s?\b|\bionizad[ao]s?\b/.test(a);
    const bIon = /\bionic[ao]s?\b|\bionizad[ao]s?\b/.test(b);
    if (aIon !== bIon) return true;
  }

  // 3. T4: livre vs total
  const aIsT4 = /\bt4[lt]?\b|\bft4\b|\btt4\b|\btiroxina\b/.test(a);
  const bIsT4 = /\bt4[lt]?\b|\bft4\b|\btt4\b|\btiroxina\b/.test(b);
  if (aIsT4 && bIsT4) {
    const aLivre = /\blivres?\b|\bfree\b|\bft4\b|\bt4l\b/.test(a);
    const bLivre = /\blivres?\b|\bfree\b|\bft4\b|\bt4l\b/.test(b);
    if (aLivre !== bLivre) return true;
  }

  // 4. Colesterol: hdl / ldl / vldl vs total
  const aIsCol = /\bcolesterol\b|\bhdl\b|\bldl\b|\bvldl\b/.test(a);
  const bIsCol = /\bcolesterol\b|\bhdl\b|\bldl\b|\bvldl\b/.test(b);
  if (aIsCol && bIsCol) {
    const aHdl = /\bhdl\b/.test(a);
    const bHdl = /\bhdl\b/.test(b);
    const aLdl = /\bldl\b/.test(a);
    const bLdl = /\bldl\b/.test(b);
    const aVldl = /\bvldl\b/.test(a);
    const bVldl = /\bvldl\b/.test(b);
    if (aHdl !== bHdl || aLdl !== bLdl || aVldl !== bVldl) return true;
  }

  // 5. Proteína: plasmática vs total
  const aIsProt = /\bproteina\w*\b|\bppt\b|\bpt\b/.test(a);
  const bIsProt = /\bproteina\w*\b|\bppt\b|\bpt\b/.test(b);
  if (aIsProt && bIsProt) {
    const aPlas = /\bplasmatic[ao]s?\b|\bppt\b/.test(a);
    const bPlas = /\bplasmatic[ao]s?\b|\bppt\b/.test(b);
    if (aPlas !== bPlas) return true;
  }

  return false;
}

function buildParameterMatchTerms(fieldName: string, fieldLabel: string): string[] {
  const terms = new Set<string>();

  const addTerm = (raw: string) => {
    const norm = normalizeReferenceTerm(raw);
    if (norm) terms.add(norm);
    const compact = compactAbbreviation(raw);
    if (compact) terms.add(compact);
    const noSlash = compact.replace(/\//g, ' ').replace(/\s+/g, ' ').trim();
    if (noSlash) terms.add(noSlash);

    // Split on slash so "ALT/ TGP" yields "alt/tgp", "alt", "tgp"
    if (compact.includes('/')) {
      for (const part of compact.split('/')) {
        const cleanPart = normalizeReferenceTerm(part);
        if (cleanPart.length >= 2) terms.add(cleanPart);
      }
    }

    // Strip parenthetical method/qualifier notes so "T4 Livre (Quimioluminescência)" yields "t4 livre"
    const withoutParens = String(raw || '').replace(/\([^)]*\)/g, ' ').trim();
    if (withoutParens && withoutParens !== raw) {
      const normNoParens = normalizeReferenceTerm(withoutParens);
      if (normNoParens.length >= 2) terms.add(normNoParens);
    }

    // Strip trailing % / abs / rel qualifiers for base analyte matching
    // (Never strip "total"/"totais" so fractions like Bilirrubina Total/Direta/Indireta never collapse)
    const strippedQual = norm
      .replace(/\b(pct|rel|relativo|abs|absoluto|absoluta)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (strippedQual && strippedQual.length >= 3) {
      terms.add(strippedQual);
    }
  };

  addTerm(fieldLabel);
  addTerm(fieldName.replace(/_/g, ' '));

  // Expand with clinical alias groups (respecting mutual-exclusion qualifiers)
  const snapshot = Array.from(terms);
  for (const group of REFERENCE_ALIAS_GROUPS) {
    const normGroup = group.map(normalizeReferenceTerm);
    const hasConflictWithGroup = snapshot.some((t) =>
      normGroup.some((g) => hasQualifierConflict(t, g))
    );
    if (hasConflictWithGroup) continue;

    const hasOverlap = snapshot.some(
      (t) =>
        normGroup.includes(t) ||
        normGroup.some(
          (g) => g.length >= 4 && (t.includes(g) || (t.length >= 4 && g.includes(t)))
        )
    );
    if (hasOverlap) {
      for (const alias of normGroup) {
        terms.add(alias);
      }
    }
  }

  return Array.from(terms).filter(Boolean);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function headerMatchesParameter(segHeaderRaw: string, matchTerms: string[]): boolean {
  const headerNorm = normalizeReferenceTerm(segHeaderRaw);
  const headerCompact = compactAbbreviation(segHeaderRaw);
  if (!headerNorm && !headerCompact) return false;

  // Reject immediately if any qualifier conflicts (e.g. Bilirrubina Direta vs Total, Cálcio Iônico vs Total)
  if (matchTerms.some((term) => term && hasQualifierConflict(headerNorm, term))) {
    return false;
  }

  const headerVariants = new Set<string>([
    headerNorm,
    headerCompact,
    headerCompact.replace(/\//g, ' ').replace(/\s+/g, ' ').trim(),
  ]);

  for (const term of matchTerms) {
    if (!term) continue;
    for (const hv of headerVariants) {
      if (!hv) continue;
      if (hv === term) return true;
      // Exact word/token boundary match (safe for short codes like "alt", "tgp", "fa", "vg", "hb")
      const boundaryRx = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(term)}(?:$|[^a-z0-9])`, 'i');
      if (boundaryRx.test(hv)) return true;
      // Substring match only for longer descriptive tokens (>= 5 chars)
      if (term.length >= 5 && hv.includes(term)) return true;
    }
  }

  return false;
}

function textMentionsKnownOtherParameter(textRaw: string, matchTerms: string[]): boolean {
  const normText = normalizeReferenceTerm(textRaw);
  if (!normText) return false;
  if (headerMatchesParameter(normText, matchTerms)) return false;

  for (const group of REFERENCE_ALIAS_GROUPS) {
    for (const aliasRaw of group) {
      const alias = normalizeReferenceTerm(aliasRaw);
      if (alias.length < 4) continue;
      const rx = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(alias)}(?:$|[^a-z0-9])`, 'i');
      if (rx.test(normText)) {
        return true;
      }
    }
  }
  return false;
}

const TRAILING_SECTION_HEADER_RX =
  /\s+(?:BIOQU[IÍ]MIC[OA]S?|ERITROGRAMA|LEUCOGRAMA|HEMOGRAMA|PLAQUETAS|PROTE[IÍ]NA\s+PLASM[AÁ]TICA|PERFIL\s+BIOQU[IÍ]MICO|PERFIL\s+RENAL|PERFIL\s+HEP[AÁ]TICO|URIN[AÁ]LISE)\s*:?\s*$/i;

function stripTrailingSectionHeader(val: string): string {
  return String(val || '').replace(TRAILING_SECTION_HEADER_RX, '').trim();
}

function splitReferenceIntoSegments(raw: string): string[] {
  const isEmpty = (val: string) => {
    const t = val.trim();
    return !t || /^[\s\-–—:._|·•,]+$/.test(t);
  };

  const primaryPieces = raw
    .replace(
      /(?<=\S)\s+((?:BIOQU[IÍ]MIC[OA]S?|ERITROGRAMA|LEUCOGRAMA|HEMOGRAMA|PROTE[IÍ]NA\s+PLASM[AÁ]TICA|PERFIL\s+BIOQU[IÍ]MICO|PERFIL\s+RENAL|PERFIL\s+HEP[AÁ]TICO|URIN[AÁ]LISE)\s*:)/gi,
      '\n$1'
    )
    .split(/\||;|\n|•/)
    .map((s) => s.trim())
    .filter((s) => !isEmpty(s));

  const unwrapSectionPrefix = (seg: string): string => {
    let cur = seg.trim();
    for (let pass = 0; pass < 2; pass++) {
      const colonIdx = cur.indexOf(':');
      if (colonIdx === -1) break;
      const prefix = cur.slice(0, colonIdx).trim();
      const rest = cur.slice(colonIdx + 1).trim();
      if (
        rest.includes(':') &&
        (SECTION_HEADER_PREFIXES.has(normalizeReferenceTerm(prefix)) ||
          GENERIC_SINGLE_LINE_PREFIXES.has(normalizeReferenceTerm(prefix)))
      ) {
        cur = rest;
      } else {
        break;
      }
    }
    return cur;
  };

  const segments: string[] = [];
  for (const piece of primaryPieces) {
    // Split inline multi-parameter pairs on the same line (e.g. "Ureia: 21-60 mg/dL ALT (TGP): 21-102 U/L")
    const colonLabels = piece.match(/[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9./()\s-]{1,34}:(?=\s*[0-9<>≤≥A-Za-zÀ-ÿ])/g);
    if (colonLabels && colonLabels.length >= 2) {
      const splitInline = piece
        .replace(
          /(?<!\b[A-Za-zÀ-ÿ]{1,4}\d{1,2})(?<=[0-9%³²µLlgdm),])\s*,?\s+(?!(?:U\/L|UI\/L|mUI\/L|µUI\/mL|uUI\/mL|m?g\/d?L|g\/L|fL|pg|pg\/mL|mEq\/L|mmol\/L|pmol\/L|nmol\/L|ng\/mL|ng\/dL|µg\/dL|ug\/dL|µg\/mL|ug\/mL|milh[oõ]es(?:\/mm[³3]|\/µL)?)\b)(?=[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9./()\- ]{1,34}:\s*[0-9<>≤≥A-Za-zÀ-ÿ])/gi,
          '\n'
        )
        .split('\n')
        .map((s) => unwrapSectionPrefix(s.replace(/,\s*$/, '').trim()))
        .filter((s) => !isEmpty(s));
      segments.push(...splitInline);
    } else {
      const unwrapped = unwrapSectionPrefix(piece);
      if (!isEmpty(unwrapped)) {
        segments.push(unwrapped);
      }
    }
  }

  const merged: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    const cur = segments[i];
    const next = segments[i + 1];
    const isStandaloneLabel =
      !/\d/.test(cur) &&
      cur.length <= 48 &&
      (!cur.includes(':') || /:\s*$/.test(cur));
    const nextLooksLikeRange =
      typeof next === 'string' &&
      !next.includes(':') &&
      /^(?:[<>≤≥]\s*)?\d|^(?:ate|até|menor|maior|ausente|negativo)\b/i.test(next);

    if (isStandaloneLabel && nextLooksLikeRange) {
      merged.push(`${cur.replace(/:\s*$/, '').trim()}: ${next.trim()}`);
      i += 1;
      continue;
    }
    merged.push(cur);
  }

  return merged;
}

export function resolveSideBySideReference(
  fieldName: string,
  fieldLabel: string,
  referenceSnapshot?: string,
  matchedReferences?: ExamReference[] | null,
  isMultiParameterPanel = false
): string {
  if (isDescriptiveReferenceField(fieldName, fieldLabel)) {
    return '—';
  }

  const isEmptyValue = (val: string) => {
    const t = val.trim();
    return !t || /^[\s\-–—:._|·•]+$/.test(t);
  };

  const matchTerms = buildParameterMatchTerms(fieldName, fieldLabel);

  // 1. Direct match against structured matched_references[].parameter_name when available
  //    (ONLY for single-parameter references; multi-parameter blocks / HTML tables fall through to segment matching)
  if (Array.isArray(matchedReferences) && matchedReferences.length > 0) {
    for (const ref of matchedReferences) {
      const paramName = String(ref?.parameter_name || '').trim();
      const content = String(ref?.reference_text_content || '').trim();
      if (!paramName || !content) continue;
      if (/<table\b/i.test(content)) continue;

      const cleanContent = decodeHtmlEntities(
        stripFormControlsToText(content).replace(/<[^>]+>/g, ' ')
      )
        .replace(/\s+/g, ' ')
        .trim();
      if (isEmptyValue(cleanContent)) continue;

      const isMultiSegment =
        /[|\n;•]/.test(content) || splitReferenceIntoSegments(cleanContent).length > 1;
      if (isMultiSegment) continue;

      if (headerMatchesParameter(paramName, matchTerms)) {
        return cleanContent;
      }
    }
  }

  const combinedSnapshot =
    String(referenceSnapshot || '').trim() || buildReferenceSnapshotFromRefs(matchedReferences);

  const withoutControls = stripFormControlsToText(combinedSnapshot);
  const withLineBreaks = withoutControls
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:tr|p|div|li)>/gi, '\n')
    .replace(/<\/(?:td|th)>\s*<(?:td|th)\b[^>]*>/gi, ': ')
    .replace(/<\/(?:td|th)>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ');

  const raw = decodeHtmlEntities(withLineBreaks)
    .replace(/[ \t]+/g, ' ')
    .replace(/\r?\n\s*/g, '\n')
    .trim();

  if (isEmptyValue(raw)) return '—';

  // Never repeat generic fallback phrases on individual analyte rows
  if (/^(?:valores?\s+de\s+)?refer[eê]ncias?\s+padr[aã]o\b/i.test(raw)) {
    return '—';
  }

  const segments = splitReferenceIntoSegments(raw);

  if (segments.length === 0) {
    return '—';
  }

  if (segments.length === 1) {
    const single = segments[0];
    const colonIdx = single.indexOf(':');
    if (colonIdx !== -1) {
      const header = single.slice(0, colonIdx).trim();
      const value = single.slice(colonIdx + 1).trim();
      if (headerMatchesParameter(header, matchTerms)) {
        return isEmptyValue(value) ? '—' : value;
      }
      if (!isMultiParameterPanel && GENERIC_SINGLE_LINE_PREFIXES.has(normalizeReferenceTerm(header))) {
        return isEmptyValue(value) ? '—' : value;
      }
      // Single line explicitly labeled for a DIFFERENT parameter (or generic species label in a multi-analyte panel) -> do not leak it
      return '—';
    }
    // Guard single-segment fallback without colon so unrelated parameters never leak
    if (matchTerms.some((term) => term && hasQualifierConflict(single, term))) {
      return '—';
    }
    const numMatch = single.match(/^([^\d]+?)[\s–—=-]+(\d[\s\S]*)$/);
    if (numMatch) {
      const header = numMatch[1].trim();
      const value = numMatch[2].trim();
      if (headerMatchesParameter(header, matchTerms)) {
        return isEmptyValue(value) ? '—' : value;
      }
      if (!isMultiParameterPanel && GENERIC_SINGLE_LINE_PREFIXES.has(normalizeReferenceTerm(header))) {
        return isEmptyValue(value) ? '—' : value;
      }
      if (isMultiParameterPanel || textMentionsKnownOtherParameter(header, matchTerms)) {
        return '—';
      }
    }
    if (isMultiParameterPanel || textMentionsKnownOtherParameter(single, matchTerms)) {
      return '—';
    }
    return single;
  }

  // Prefer qualifier-matching segment for Hemograma % vs /mm³ when multiple segments match
  const normCombinedField = normalizeReferenceTerm(`${fieldName.replace(/_/g, ' ')} ${fieldLabel}`);
  const wantsAbs = /\b(abs|absolut|mm3|mm³|ul)\b/i.test(normCombinedField);
  const wantsPct = /\b(pct|rel|relativ)\b|%/.test(normCombinedField) && !wantsAbs;

  const matchedValues: Array<{ value: string; score: number }> = [];

  for (const seg of segments) {
    const colonIdx = seg.indexOf(':');
    let segHeader = '';
    let extracted = seg;

    if (colonIdx !== -1) {
      const firstHeader = seg.slice(0, colonIdx).trim();
      const rest = seg.slice(colonIdx + 1).trim();
      const secondColonIdx = rest.indexOf(':');
      if (
        secondColonIdx !== -1 &&
        (GENERIC_SINGLE_LINE_PREFIXES.has(normalizeReferenceTerm(firstHeader)) ||
          SECTION_HEADER_PREFIXES.has(normalizeReferenceTerm(firstHeader)))
      ) {
        segHeader = rest.slice(0, secondColonIdx).trim();
        extracted = rest.slice(secondColonIdx + 1).trim();
      } else {
        segHeader = firstHeader;
        extracted = rest;
      }
    } else {
      // No colon: take leading text before the first numeric range as header
      const numMatch = seg.match(/^([^\d]+?)[\s–—=-]+(\d[\s\S]*)$/);
      if (numMatch) {
        segHeader = numMatch[1].trim();
        extracted = numMatch[2].trim();
      } else {
        segHeader = seg;
        extracted = seg;
      }
    }

    if (headerMatchesParameter(segHeader, matchTerms)) {
      const cleanedExtracted = stripTrailingSectionHeader(extracted);
      if (isEmptyValue(cleanedExtracted)) continue;
      let score = 1;
      const lowerSeg = seg.toLowerCase();
      if (wantsAbs && (/\/mm|\/µl|\/ul|abs/i.test(lowerSeg))) score += 2;
      if (wantsPct && /%|rel|pct/i.test(lowerSeg)) score += 2;
      matchedValues.push({ value: cleanedExtracted, score });
    }
  }

  if (matchedValues.length > 0) {
    matchedValues.sort((a, b) => b.score - a.score);
    return matchedValues[0].value;
  }

  // Never leak a multi-line profile reference block when a specific parameter did not match
  return '—';
}

export function enrichReferenceSnapshotWithIndividualExams(
  baseSnapshot: string,
  inputFields: ExamInputField[],
  allExams: Exam[],
  allReferences: ExamReference[],
  species: string,
  gender: string,
  ageDays: number,
  currentExamId?: string,
  currentExamName?: string
): string {
  if (!allExams.length || !allReferences.length) {
    return baseSnapshot;
  }

  const normalizeLineForDedup = (line: string): string =>
    String(line || '')
      .replace(/^\[[^\]]+\]\s*/g, '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();

  let effective = String(baseSnapshot || '').trim();
  const seenLines = new Set(
    effective
      .split(/\r?\n/)
      .map((l) => normalizeLineForDedup(l))
      .filter(Boolean)
  );

  // 0. Variant code fallback (e.g. 000VP -> 000, 057VP -> 057) when variant exam has no direct refs yet
  if (!effective && currentExamId) {
    const currentExamObj = allExams.find((ex) => ex.id === currentExamId);
    const rawCode = String(currentExamObj?.code || '').trim().toUpperCase();
    const variantMatch = rawCode.match(/^(\d{1,3})[A-Z]{1,6}$/);
    if (variantMatch) {
      const baseCode = variantMatch[1].padStart(3, '0');
      const baseExam = allExams.find(
        (ex) => ex.id !== currentExamId && String(ex.code || '').trim().toUpperCase() === baseCode
      );
      if (baseExam) {
        const baseRefs = resolveReferencesForPatient(
          allReferences,
          baseExam.id,
          species,
          gender,
          ageDays
        );
        const baseText = buildReferenceSnapshotFromRefs(baseRefs);
        if (baseText) {
          effective = baseText;
          effective
            .split(/\r?\n/)
            .map((l) => normalizeLineForDedup(l))
            .filter(Boolean)
            .forEach((k) => seenLines.add(k));
        }
      }
    }
  }

  // 1. Automatic inheritance of [057] Hemograma Completo references for composite panels containing Hemograma
  const normCurrentName = String(currentExamName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const hasHemoFieldConfigured = Array.isArray(inputFields)
    ? inputFields.some((f) => HEMOGRAMA_CORE_KEYS.has(normalizeFieldKey(f.field_name)))
    : false;
  const panelIncludesHemograma =
    hasHemoFieldConfigured || normCurrentName.includes('hemograma');

  if (panelIncludesHemograma) {
    // Skip appending [057] if baseSnapshot already covers core Hemograma parameters
    const coreHemoChecks: Array<[string, string]> = [
      ['hemacias', 'Hemácias'],
      ['hemoglobina', 'Hemoglobina'],
      ['hematocrito', 'Hematócrito'],
      ['leucocitos_totais', 'Leucócitos Totais'],
    ];
    const coveredHemoCount = effective
      ? coreHemoChecks.filter(
          ([k, label]) => resolveSideBySideReference(k, label, effective, null, true) !== '—'
        ).length
      : 0;

    const hemoCatalogExam =
      allExams.find(
        (ex) =>
          ex.id !== currentExamId &&
          ['057', '200', 'HEMO-01'].includes(String(ex.code || '').trim().toUpperCase())
      ) ||
      allExams.find((ex) => {
        if (ex.id === currentExamId) return false;
        const n = String(ex.name || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
        return n.includes('hemograma') && !MIXED_PANEL_NAME_RX.test(n);
      });

    if (hemoCatalogExam) {
      const hemoRefs = resolveReferencesForPatient(
        allReferences,
        hemoCatalogExam.id,
        species,
        gender,
        ageDays
      );
      const hemoText = buildReferenceSnapshotFromRefs(hemoRefs);
      if (hemoText) {
        if (coveredHemoCount < 3) {
          const hemoLines = hemoText
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => {
              const dedupKey = normalizeLineForDedup(l);
              return Boolean(dedupKey) && !seenLines.has(dedupKey);
            });
          if (hemoLines.length > 0) {
            hemoLines.forEach((l) => seenLines.add(normalizeLineForDedup(l)));
            effective = effective ? `${effective}\n${hemoLines.join('\n')}` : hemoLines.join('\n');
          }
        } else {
          // Panel already covers core Hemograma, but may be missing specific items like Plaquetas
          const hemoFieldChecks = (inputFields || []).filter((f) => {
            const nk = normalizeFieldKey(f.field_name);
            return (
              HEMOGRAMA_CORE_KEYS.has(nk) ||
              nk === 'plaquetas' ||
              nk === 'plaqueta' ||
              nk === 'proteinas_plasmaticas' ||
              nk === 'proteina_plasmatica'
            );
          });
          const missingHemoLines: string[] = [];
          for (const fld of hemoFieldChecks) {
            const label = fld.field_label || fld.field_name;
            if (resolveSideBySideReference(fld.field_name, label, effective, null, true) !== '—') continue;
            const fromHemo = resolveSideBySideReference(fld.field_name, label, hemoText, hemoRefs, true);
            if (fromHemo && fromHemo !== '—') {
              const line = `${label}: ${fromHemo}`;
              const dedupKey = normalizeLineForDedup(line);
              if (dedupKey && !seenLines.has(dedupKey)) {
                seenLines.add(dedupKey);
                missingHemoLines.push(line);
              }
            }
          }
          if (missingHemoLines.length > 0) {
            effective = effective
              ? `${effective}\n${missingHemoLines.join('\n')}`
              : missingHemoLines.join('\n');
          }
        }
      }
    }
  }

  // Skip cross-exam individual analyte enrichment for Microbiology/Cultura/Citologia/Histopatologia exams
  if (NON_NUMERIC_DESCRIPTIVE_EXAM_RX.test(normCurrentName)) {
    return effective || baseSnapshot;
  }

  if (!inputFields || inputFields.length <= 1) {
    return effective || baseSnapshot;
  }

  const nonDescriptiveFieldCount = inputFields.filter((fld) => {
    const nk = normalizeFieldKey(fld.field_name);
    const nl = fld.field_label ? normalizeFieldKey(fld.field_label) : '';
    if (
      MATERIAL_ENTRY_KEYS.has(nk) ||
      MATERIAL_ENTRY_KEYS.has(nl) ||
      METHOD_ENTRY_KEYS.has(nk) ||
      METHOD_ENTRY_KEYS.has(nl)
    ) {
      return false;
    }
    return !isDescriptiveReferenceField(fld.field_name, fld.field_label || fld.field_name);
  }).length;
  const isMultiPanel = nonDescriptiveFieldCount > 1;

  const COMPOSITE_EXAM_NAME_RX =
    /\b(painel|check[\s-]?up|perfil|triagem|completo|rotina|bateria|combo)\b/i;

  const getIndividualExamNameCandidates = (rawName: string): string[] => {
    const candidates = new Set<string>();
    const add = (s: string) => {
      const n = normalizeReferenceTerm(s);
      if (n.length >= 2) candidates.add(n);
      const c = compactAbbreviation(s);
      if (c.length >= 2) candidates.add(c);
    };
    add(rawName);
    const withoutParens = String(rawName || '').replace(/\([^)]*\)/g, ' ').trim();
    if (withoutParens) {
      add(withoutParens);
      if (withoutParens.includes('/')) {
        for (const part of withoutParens.split('/')) {
          add(part);
        }
      }
    }
    if (rawName.includes('/')) {
      for (const part of rawName.split('/')) {
        add(part);
      }
    }
    return Array.from(candidates);
  };

  const appendedLines: string[] = [];

  for (const fld of inputFields) {
    const label = fld.field_label || fld.field_name;
    if (isDescriptiveReferenceField(fld.field_name, label)) continue;

    const alreadyResolved = resolveSideBySideReference(
      fld.field_name,
      label,
      effective,
      null,
      isMultiPanel
    );
    if (alreadyResolved !== '—') continue;

    const matchTerms = buildParameterMatchTerms(fld.field_name, label);
    const matchingExam = allExams.find((ex) => {
      if (ex.id === currentExamId) return false;
      const rawExName = String(ex.name || '').trim();
      if (!rawExName || COMPOSITE_EXAM_NAME_RX.test(rawExName)) return false;
      const normExamName = normalizeReferenceTerm(rawExName);
      if (matchTerms.some((t) => hasQualifierConflict(normExamName, t))) return false;
      const examCandidates = getIndividualExamNameCandidates(rawExName);
      return matchTerms.some((t) => t.length >= 3 && examCandidates.includes(t));
    });

    if (!matchingExam) continue;

    const indivRefs = resolveReferencesForPatient(
      allReferences,
      matchingExam.id,
      species,
      gender,
      ageDays
    );
    const indivText = buildReferenceSnapshotFromRefs(indivRefs);
    if (!indivText) continue;

    const cleanIndiv = resolveSideBySideReference(fld.field_name, label, indivText, indivRefs);
    if (cleanIndiv && cleanIndiv !== '—') {
      const line = `${label}: ${cleanIndiv}`;
      const dedupKey = normalizeLineForDedup(line);
      if (dedupKey && !seenLines.has(dedupKey)) {
        seenLines.add(dedupKey);
        appendedLines.push(line);
      }
    }
  }

  if (appendedLines.length === 0) return effective || baseSnapshot;
  return effective ? `${effective}\n${appendedLines.join('\n')}` : appendedLines.join('\n');
}

export function renderReportWithDynamicTags(
  template: ReportTemplate,
  order: Order
): string {
  const patient = order.patient;
  const vet = order.vet;
  const ageLabel = formatAgeLabel(patient?.age_days, patient?.birth_date);
  const releaseDate = order.released_at
    ? new Date(order.released_at).toLocaleString('pt-BR')
    : new Date().toLocaleString('pt-BR');

  const resultsLines = (order.results || [])
    .map((res) => {
      const entries = Object.entries(res.dynamic_content || {});
      const fields = res.input_fields || res.exam?.input_fields || [];
      const refText =
        res.reference_snapshot ||
        buildReferenceSnapshotFromRefs(res.matched_references) ||
        res.matched_reference?.reference_text_content ||
        'Referência padrão da espécie conforme literatura clínica.';
      const formattedParams =
        entries.length === 0
          ? '  - [Parâmetros aguardando lançamento técnico]'
          : entries
              .map(([k, v]) => {
                const fieldMeta = fields.find((f) => f.field_name === k);
                const label = fieldMeta?.field_label || k;
                const unit = fieldMeta?.unit ? ` ${fieldMeta.unit}` : '';
                const sideRef = resolveSideBySideReference(k, label, refText, res.matched_references);
                return `  • ${label}: ${v}${unit}   |   Ref.: ${sideRef}`;
              })
              .join('\n');
      return `[${res.exam_code || res.exam?.code || 'EXAME'}] ${
        res.exam_name || res.exam?.name || ''
      } (${res.section || res.exam?.section || 'Geral'})\n${formattedParams}`;
    })
    .join('\n\n');

  const referencesLines = (order.results || [])
    .map(
      (res) =>
        `• ${res.exam_name || res.exam?.name || 'Exame'}: ${
          res.reference_snapshot ||
          res.matched_reference?.reference_text_content ||
          'Referência padrão da espécie conforme literatura clínica.'
        }`
    )
    .join('\n');

  const replacements: Record<string, string> = {
    '{{logo}}': '[VETLIFE DIAGNÓSTICOS VETERINÁRIOS]',
    '{{paciente}}': patient?.name || 'N/D',
    '{{especie}}': `${patient?.species || 'N/D'} (${patient?.breed || 'SRD'}, ${patient?.gender || 'M'})`,
    '{{idade}}': ageLabel,
    '{{tutor}}': patient?.tutor_name || 'N/D',
    '{{veterinario}}': vet?.name || 'N/D',
    '{{crmv}}': vet?.crmv || 'N/D',
    '{{protocolo}}': order.protocol_code,
    '{{data_liberacao}}': releaseDate,
    '{{resultados}}': resultsLines,
    '{{referencias}}': referencesLines,
  };

  let content = `${template.header_html}\n${'='.repeat(72)}\n\n${template.body_template}\n\n${'-'.repeat(72)}\n${template.footer_html}`;
  Object.entries(replacements).forEach(([tag, value]) => {
    content = content.split(tag).join(value);
  });
  return content;
}

export const DEFAULT_MERGED_REPORT_TEMPLATE: Pick<
  ReportTemplate,
  'name' | 'header_html' | 'body_template' | 'footer_html'
> = {
  name: 'Modelo Oficial VetLife — Laudo Laboratorial Completo',
  header_html: `<div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <table style="width:100%;border-collapse:collapse;margin-bottom:10px;">
    <tr>
      <td style="vertical-align:middle;width:54%;padding:0 12px 0 0;">
        <div style="border-left:4px solid #0D4F44;padding-left:10px;">
          <div data-slot="lab-title" style="font-size:21px;font-weight:800;color:#0D4F44;letter-spacing:0.3px;line-height:1.1;">VETLIFE</div>
          <div data-slot="lab-subtitle" style="font-size:10px;font-weight:700;color:#1E293B;letter-spacing:0.7px;margin-top:2px;">DIAGNÓSTICOS VETERINÁRIOS</div>
          <div data-slot="lab-tagline" style="font-size:9.5px;color:#475569;margin-top:2px;">Laboratório Clínico Veterinário</div>
        </div>
      </td>
      <td style="vertical-align:middle;width:46%;padding-left:12px;text-align:right;font-size:9.5px;color:#334155;line-height:1.45;">
        <div data-slot="header-right-1" style="font-weight:600;color:#1E293B;">R. La Salles, 424 - Mocoquinha, São Sebastião do Paraíso - MG</div>
        <div data-slot="header-right-2">WhatsApp: <strong style="color:#0D4F44;">(35) 98458-1997</strong> | vetlifelab.com.br</div>
        <div data-slot="header-meta" style="color:#475569;">Protocolo: <strong style="color:#1E293B;">{{protocolo}}</strong> | Emissão: {{data}}</div>
      </td>
    </tr>
  </table>
  <div style="height:2.5px;background:#0D4F44;border-radius:2px;margin-bottom:8px;"></div>
</div>`,
  body_template: `<div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <table style="width:100%;border-collapse:collapse;font-size:10.5px;border:1px solid #cbd5e1;margin-bottom:12px;">
    <tr>
      <td style="width:18%;background:#1E293B;color:#ffffff;font-weight:700;padding:5px 8px;border:1px solid #cbd5e1;">PACIENTE</td>
      <td style="width:32%;background:#E8F4F2;color:#0f172a;font-weight:700;padding:5px 8px;border:1px solid #cbd5e1;">{{paciente}}</td>
      <td style="width:18%;background:#1E293B;color:#ffffff;font-weight:700;padding:5px 8px;border:1px solid #cbd5e1;">PROTOCOLO</td>
      <td style="width:32%;background:#F8FAFC;color:#0D4F44;font-weight:800;padding:5px 8px;border:1px solid #cbd5e1;">{{protocolo}}</td>
    </tr>
    <tr>
      <td style="background:#1E293B;color:#ffffff;font-weight:700;padding:5px 8px;border:1px solid #cbd5e1;">ESPÉCIE / RAÇA</td>
      <td style="background:#F8FAFC;color:#0f172a;padding:5px 8px;border:1px solid #cbd5e1;">{{especie}} / {{raca}}</td>
      <td style="background:#1E293B;color:#ffffff;font-weight:700;padding:5px 8px;border:1px solid #cbd5e1;">SEXO / IDADE</td>
      <td style="background:#E8F4F2;color:#0f172a;padding:5px 8px;border:1px solid #cbd5e1;">{{sexo}} / {{idade}}</td>
    </tr>
    <tr>
      <td style="background:#1E293B;color:#ffffff;font-weight:700;padding:5px 8px;border:1px solid #cbd5e1;">TUTOR(A)</td>
      <td style="background:#E8F4F2;color:#0f172a;padding:5px 8px;border:1px solid #cbd5e1;">{{tutor}}</td>
      <td style="background:#1E293B;color:#ffffff;font-weight:700;padding:5px 8px;border:1px solid #cbd5e1;">CONTATO</td>
      <td style="background:#F8FAFC;color:#0f172a;padding:5px 8px;border:1px solid #cbd5e1;">{{contato}}</td>
    </tr>
    <tr>
      <td style="background:#1E293B;color:#ffffff;font-weight:700;padding:5px 8px;border:1px solid #cbd5e1;">VETERINÁRIO</td>
      <td style="background:#F8FAFC;color:#0f172a;font-weight:600;padding:5px 8px;border:1px solid #cbd5e1;">{{veterinario}} ({{crmv}})</td>
      <td style="background:#1E293B;color:#ffffff;font-weight:700;padding:5px 8px;border:1px solid #cbd5e1;">CLÍNICA / DATA</td>
      <td style="background:#E8F4F2;color:#0f172a;padding:5px 8px;border:1px solid #cbd5e1;">{{clinica}} | {{data}}</td>
    </tr>
  </table>
  <div style="background:#1E293B;color:#ffffff;font-size:11px;font-weight:800;letter-spacing:0.6px;padding:6px 12px;border-radius:4px 4px 0 0;margin-bottom:8px;">RESULTADO(S) ANALÍTICO(S)</div>
  <div>{{resultados}}</div>
  <div data-pdf-keep-together="true" style="margin-top:12px;background:#F8FAFC;border:1px solid #cbd5e1;border-left:3px solid #0D4F44;border-radius:4px;padding:9px 12px;break-inside:avoid;page-break-inside:avoid;">
    <div style="font-size:10.5px;font-weight:800;color:#1E293B;letter-spacing:0.4px;margin-bottom:5px;text-transform:uppercase;">VALORES DE REFERÊNCIA / PARÂMETROS</div>
    <div style="font-size:10.5px;color:#334155;line-height:1.5;">{{referencias}}</div>
  </div>
</div>`,
  footer_html: `<div style="font-family:Arial,Helvetica,sans-serif;color:#334155;margin-top:14px;">
  {{assinaturas}}
  <div style="height:2px;background:#0D4F44;margin-top:10px;margin-bottom:8px;"></div>
  <table style="width:100%;border-collapse:collapse;background:#F8FAFC;border:1px solid #cbd5e1;font-size:9.5px;color:#334155;">
    <tr>
      <td data-slot="footer-col-1" style="width:36%;padding:7px 10px;border-right:1px solid #cbd5e1;vertical-align:top;">
        <div style="font-weight:800;color:#1E293B;margin-bottom:2px;">ENDEREÇO</div>
        <div>R. La Salles, 424 - Mocoquinha</div>
        <div>São Sebastião do Paraíso - MG, 37950-000</div>
      </td>
      <td data-slot="footer-col-2" style="width:34%;padding:7px 10px;border-right:1px solid #cbd5e1;vertical-align:top;">
        <div style="font-weight:800;color:#0D4F44;margin-bottom:2px;">CONTATO</div>
        <div>Recepção / Técnico: (35) 98458-1997</div>
        <div>Financeiro: (35) 98445-1372 | vetlifelab.com.br</div>
      </td>
      <td data-slot="footer-col-3" style="width:30%;padding:7px 10px;vertical-align:top;">
        <div style="font-weight:800;color:#1E293B;margin-bottom:2px;">HORÁRIOS</div>
        <div>Seg a Sex: 09:00 - 17:00 | Sáb: 09:00 - 11:00</div>
        <div>Plantões 24h | Consulta de laudos online 24h</div>
      </td>
    </tr>
  </table>
  <div data-slot="footer-disclaimer" style="margin-top:8px;text-align:center;font-size:8.5px;color:#64748b;line-height:1.4;">
    Este laudo possui caráter técnico-laboratorial e deve ser interpretado exclusivamente por Médico Veterinário. Documento validado eletronicamente.
  </div>
</div>`,
};

export function formatReferenceLinesHtml(raw: string): string {
  const withoutControls = stripFormControlsToText(String(raw || '')).trim();
  if (!withoutControls) return '—';

  const hasStructuredTable = /<table\b/i.test(withoutControls);
  if (hasStructuredTable) {
    const sanitized = sanitizeReportHtmlFragment(withoutControls)
      .replace(/\bbackground(?:-color)?\s*:[^;"']+;?/gi, '')
      .replace(/(?:<br\s*\/?>\s*){2,}/gi, '<br/>')
      .replace(/^(?:\s*<br\s*\/?>\s*)+|(?:\s*<br\s*\/?>\s*)+$/gi, '')
      .trim();
    const visibleText = decodeHtmlEntities(sanitized.replace(/<[^>]+>/g, ' '))
      .replace(/[\s\-–—]+/g, '')
      .trim();
    return visibleText ? sanitized : '—';
  }

  const cleanText = sanitizeReferenceText(withoutControls);
  const lines = cleanText
    .split(/\||\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length > 0 && !/^[\-–—]+$/.test(line));

  if (lines.length === 0) return '—';

  return lines.map(escapeHtmlText).join('<br/>');
}

export function parseBrNumber(val: unknown): number | null {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const raw = String(val ?? '').trim();
  if (!raw) return null;
  let cleaned = raw.replace(/\s+/g, '');
  if (cleaned.includes('.') && cleaned.includes(',')) {
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (cleaned.includes(',')) {
    cleaned = cleaned.replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '');
  }
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function formatBrInteger(val: number): string {
  return Math.round(val).toLocaleString('pt-BR');
}

const HEMOGRAMA_CORE_KEYS = new Set([
  'hemacias',
  'hemacia',
  'eritrocitos',
  'eritrocito',
  'eritrocitos_hemacias',
  'hemoglobina',
  'hb',
  'hematocrito',
  'hematocrito_vg',
  'ht',
  'vg',
  'vcm',
  'v_c_m',
  'hcm',
  'h_c_m',
  'chcm',
  'c_h_c_m',
  'leucocitos_totais',
  'leucocitos',
  'leucocitos_total',
  'bastonetes_pct',
  'bastonetes_rel',
  'segmentados_pct',
  'segmentados_rel',
]);

const MIXED_PANEL_NAME_RX =
  /\b(painel|check[\s-]?up|checkup|perfil|bioquimic\w*|alt|tgp|ast|tgo|creatinina|ureia|fosfatase|albumina|globulina|glicose|urina|colesterol|triglicerid\w*)\b/i;

export function isHemogramaExam(
  code?: string,
  name?: string,
  entries?: Array<[string, any]>
): boolean {
  const normCode = String(code || '').trim().toUpperCase();
  const baseCode = normCode.replace(/[A-Z]+$/, '');
  const normName = String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (
    normCode === '057' ||
    normCode === '200' ||
    normCode === 'HEMO-01' ||
    baseCode === '057' ||
    baseCode === '200'
  ) {
    return true;
  }

  if (!normName.includes('hemograma')) {
    return false;
  }

  // Pure hemograma exam name (not a mixed check-up/biochemical panel)
  if (!MIXED_PANEL_NAME_RX.test(normName)) {
    return true;
  }

  // Mixed panel whose name mentions "hemograma": only use hemograma layout if actual erythrogram/leukogram values exist
  if (Array.isArray(entries) && entries.length > 0) {
    return entries.some(([k, v]) => {
      if (v === undefined || v === null || String(v).trim() === '') return false;
      return HEMOGRAMA_CORE_KEYS.has(normalizeFieldKey(k));
    });
  }

  return false;
}

const MATERIAL_ENTRY_KEYS = new Set(['material', 'amostra']);
const METHOD_ENTRY_KEYS = new Set(['metodo', 'metodologia']);

export function resolveExamReportMetadata(res: ExamResultItem): {
  material: string;
  method: string;
} {
  const rawContent = res.dynamic_content || {};
  const fields = res.input_fields || res.exam?.input_fields || [];

  let overrideMaterial = '';
  let overrideMethod = '';

  for (const [k, v] of Object.entries(rawContent)) {
    if (k.startsWith('__') || v === undefined || v === null) continue;
    const strVal = String(v).trim();
    if (!strVal) continue;
    const nk = normalizeFieldKey(k);
    const fieldMeta = fields.find((f) => f.field_name === k);
    const nl = fieldMeta?.field_label ? normalizeFieldKey(fieldMeta.field_label) : '';
    if (!overrideMaterial && (MATERIAL_ENTRY_KEYS.has(nk) || MATERIAL_ENTRY_KEYS.has(nl))) {
      overrideMaterial = strVal;
    } else if (!overrideMethod && (METHOD_ENTRY_KEYS.has(nk) || METHOD_ENTRY_KEYS.has(nl))) {
      overrideMethod = strVal;
    }
  }

  const examMaterial = String(res.exam?.report_material || '').trim();
  const examMethod = String(res.exam?.report_method || '').trim();

  return {
    material: overrideMaterial || examMaterial,
    method: overrideMethod || examMethod,
  };
}

function renderMaterialMethodFooterHtml(material: string, method: string): string {
  const cleanMat = String(material || '').trim();
  const cleanMet = String(method || '').trim();
  if (!cleanMat && !cleanMet) return '';

  return `<div style="margin-top:8px;padding-top:6px;border-top:1px solid #e2e8f0;font-size:10.5px;color:#475569;line-height:1.45;">
    ${cleanMat ? `<div><strong>Material:</strong> ${escapeHtmlText(cleanMat)}</div>` : ''}
    ${cleanMet ? `<div><strong>Método:</strong> ${escapeHtmlText(cleanMet)}</div>` : ''}
  </div>`;
}

function normalizeFieldKey(k: string): string {
  return String(k || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function renderHemogramaResultHtml(
  res: ExamResultItem,
  entries: Array<[string, any]>
): string {
  const fields = res.input_fields || res.exam?.input_fields || [];
  const consumedKeys = new Set<string>();

  const findEntry = (
    aliases: string[]
  ): { key: string; label?: string; value: string; unit?: string } | null => {
    for (const [k, v] of entries) {
      if (consumedKeys.has(k)) continue;
      const nk = normalizeFieldKey(k);
      const fieldMeta = fields.find((f) => f.field_name === k);
      const nl = fieldMeta?.field_label ? normalizeFieldKey(fieldMeta.field_label) : '';
      if (aliases.some((alias) => nk === alias || nl === alias)) {
        consumedKeys.add(k);
        return { key: k, label: fieldMeta?.field_label, value: String(v), unit: fieldMeta?.unit };
      }
    }
    return null;
  };

  const formatValWithUnit = (val: string, unit?: string): string => {
    const cleanVal = String(val || '').trim();
    const cleanUnit = String(unit || '').trim();
    if (!cleanVal) return '';
    if (!cleanUnit) return cleanVal;
    if (cleanVal.toLowerCase().includes(cleanUnit.toLowerCase())) return cleanVal;
    return `${cleanVal} ${cleanUnit}`;
  };

  const examTitle = (res.exam_name || res.exam?.name || 'HEMOGRAMA COMPLETO').toUpperCase();
  const refText =
    res.reference_snapshot ||
    buildReferenceSnapshotFromRefs(res.matched_references) ||
    res.matched_reference?.reference_text_content ||
    '';

  const resolveHemoRefHtml = (fieldKey: string, fieldLabel: string): string => {
    const rawRef = resolveSideBySideReference(fieldKey, fieldLabel, refText, res.matched_references, true);
    return formatReferenceLinesHtml(rawRef) || '—';
  };

  const hemoBodyRows: string[] = [];
  let zebraIdx = 0;

  const pushSectionRow = (title: string) => {
    zebraIdx = 0;
    hemoBodyRows.push(`<tr style="background:#e6f4f4;">
      <td colspan="4" style="padding:5px 10px;border:1px solid #cbd5e1;font-weight:800;color:#0b2240;letter-spacing:0.4px;font-size:10.5px;text-transform:uppercase;">${escapeHtmlText(title)}</td>
    </tr>`);
  };

  const pushDataRow = (
    label: string,
    valueText: string,
    absoluteText: string,
    referenceHtml: string,
    isObservation = false
  ) => {
    const rowBg = zebraIdx++ % 2 === 1 ? '#f8fbfb' : '#ffffff';
    const formattedVal = escapeHtmlText(valueText).replace(/\r?\n/g, '<br/>');
    const valAlign = isObservation ? 'left' : 'right';
    const valWeight = isObservation ? '500' : '700';
    hemoBodyRows.push(`<tr style="background:${rowBg};">
      <td style="padding:5px 10px;font-weight:600;color:#0f172a;border:1px solid #cbd5e1;vertical-align:top;">${escapeHtmlText(label)}</td>
      <td style="padding:5px 10px;font-weight:${valWeight};color:#0b2240;text-align:${valAlign};line-height:1.45;border:1px solid #cbd5e1;vertical-align:top;">${formattedVal}</td>
      <td style="padding:5px 10px;font-weight:600;color:#0b2240;text-align:right;border:1px solid #cbd5e1;vertical-align:top;">${escapeHtmlText(absoluteText)}</td>
      <td style="padding:5px 10px;color:#334155;font-size:11px;line-height:1.45;border:1px solid #cbd5e1;vertical-align:top;">${referenceHtml}</td>
    </tr>`);
  };

  // 1. ERITROGRAMA
  const eritroItems: Array<{ label: string; aliases: string[]; defaultUnit: string }> = [
    { label: 'Hemácias', aliases: ['hemacias', 'eritrocitos', 'eritrocitos_hemacias', 'hemacia', 'eritrocito'], defaultUnit: '/mm³' },
    { label: 'Hemoglobina', aliases: ['hemoglobina', 'hb'], defaultUnit: 'g/dL' },
    { label: 'Hematócrito', aliases: ['hematocrito', 'hematocrito_vg', 'ht', 'vg'], defaultUnit: '%' },
    { label: 'V.C.M.', aliases: ['vcm', 'v_c_m'], defaultUnit: 'fL' },
    { label: 'H.C.M', aliases: ['hcm', 'h_c_m'], defaultUnit: 'Pg' },
    { label: 'C.H.C.M.', aliases: ['chcm', 'c_h_c_m'], defaultUnit: '%' },
  ];

  const foundEritro: Array<{ label: string; entry: { key: string; label?: string; value: string; unit?: string }; defaultUnit: string }> = [];
  for (const item of eritroItems) {
    const found = findEntry(item.aliases);
    if (found && found.value.trim() !== '') {
      foundEritro.push({ label: item.label, entry: found, defaultUnit: item.defaultUnit });
    }
  }

  const eritroNote = findEntry([
    'observacao_eritrograma',
    'obs_eritrograma',
    'nota_eritrograma',
    'eritrograma_obs',
    'morfologia_eritrocitaria',
    'morfologia_celular',
    'observacoes_morfologicas_da_lamina',
  ]);

  if (foundEritro.length > 0 || (eritroNote && eritroNote.value.trim() !== '')) {
    pushSectionRow('ERITROGRAMA');
    for (const item of foundEritro) {
      const unit = item.entry.unit || item.defaultUnit;
      pushDataRow(
        item.label,
        formatValWithUnit(item.entry.value, unit),
        '',
        resolveHemoRefHtml(item.entry.key, item.entry.label || item.label)
      );
    }
    if (eritroNote && eritroNote.value.trim() !== '') {
      pushDataRow(eritroNote.label || 'Observação Eritrograma', eritroNote.value.trim(), '', '—', true);
    }
  }

  // 2. PLAQUETAS
  const plaquetas = findEntry(['plaquetas', 'plaqueta', 'contagem_plaquetas', 'contagem_de_plaquetas']);
  const plaquetasNote = findEntry([
    'observacao_plaquetas',
    'observacoes_plaquetas',
    'obs_plaquetas',
    'nota_plaquetas',
    'plaquetas_obs',
    'observacoes_plaquetarias',
  ]);
  if (
    (plaquetas && plaquetas.value.trim() !== '') ||
    (plaquetasNote && plaquetasNote.value.trim() !== '')
  ) {
    pushSectionRow('PLAQUETAS');
    if (plaquetas && plaquetas.value.trim() !== '') {
      pushDataRow(
        'Plaquetas',
        formatValWithUnit(plaquetas.value, plaquetas.unit || '/mm³'),
        '',
        resolveHemoRefHtml(plaquetas.key, plaquetas.label || 'Plaquetas')
      );
    }
    if (plaquetasNote && plaquetasNote.value.trim() !== '') {
      pushDataRow(
        plaquetasNote.label || 'Observação Plaquetas',
        plaquetasNote.value.trim(),
        '',
        '—',
        true
      );
    }
  }

  // 3. LEUCOGRAMA
  const leucoTotal = findEntry(['leucocitos_totais', 'leucocitos', 'leucocitos_total']);
  const leucoTotalNum = leucoTotal ? parseBrNumber(leucoTotal.value) : null;

  const leucoDiffs: Array<{ label: string; pctAliases: string[]; absAliases: string[] }> = [
    { label: 'Bastonetes', pctAliases: ['bastonetes_pct', 'bastonetes_rel', 'bastonetes'], absAliases: ['bastonetes_abs', 'bastonetes_absoluto'] },
    { label: 'Segmentados', pctAliases: ['segmentados_pct', 'segmentados_rel', 'segmentados', 'neutrofilos_segmentados_pct', 'neutrofilos_segmentados'], absAliases: ['segmentados_abs', 'segmentados_absoluto', 'neutrofilos_segmentados_abs'] },
    { label: 'Linfócitos', pctAliases: ['linfocitos_pct', 'linfocitos_rel', 'linfocitos'], absAliases: ['linfocitos_abs', 'linfocitos_absoluto'] },
    { label: 'Monócitos', pctAliases: ['monocitos_pct', 'monocitos_rel', 'monocitos'], absAliases: ['monocitos_abs', 'monocitos_absoluto'] },
    { label: 'Eosinófilos', pctAliases: ['eosinofilos_pct', 'eosinofilos_rel', 'eosinofilos'], absAliases: ['eosinofilos_abs', 'eosinofilos_absoluto'] },
    { label: 'Basófilos', pctAliases: ['basofilos_pct', 'basofilos_rel', 'basofilos'], absAliases: ['basofilos_abs', 'basofilos_absoluto'] },
  ];

  const foundDiffs = leucoDiffs
    .map((diff) => ({
      diff,
      pctEntry: findEntry(diff.pctAliases),
      absEntry: findEntry(diff.absAliases),
    }))
    .filter((item) => item.pctEntry || item.absEntry);

  const leucoNote = findEntry([
    'observacao_leucograma',
    'obs_leucograma',
    'nota_leucograma',
    'leucograma_obs',
  ]);

  if (
    (leucoTotal && leucoTotal.value.trim() !== '') ||
    foundDiffs.length > 0 ||
    (leucoNote && leucoNote.value.trim() !== '')
  ) {
    pushSectionRow('LEUCOGRAMA');

    if (leucoTotal && leucoTotal.value.trim() !== '') {
      pushDataRow(
        'Leucócitos Totais',
        formatValWithUnit(leucoTotal.value, leucoTotal.unit || '/mm³'),
        '',
        resolveHemoRefHtml(leucoTotal.key, leucoTotal.label || 'Leucócitos Totais')
      );
    }

    for (const { diff, pctEntry, absEntry } of foundDiffs) {
      let absDisplay = absEntry?.value?.trim() || '';
      if (!absDisplay && pctEntry && leucoTotalNum !== null) {
        const pctNum = parseBrNumber(pctEntry.value);
        if (pctNum !== null) {
          absDisplay = formatBrInteger((leucoTotalNum * pctNum) / 100);
        }
      }

      const absWithUnit = absDisplay
        ? absDisplay.includes('/mm') || absDisplay.includes('/µL') || absDisplay.includes('/uL')
          ? absDisplay
          : `${absDisplay} /mm³`
        : '';

      const pctDisplay = pctEntry?.value?.trim()
        ? formatValWithUnit(pctEntry.value, '%')
        : '—';

      const relRef = resolveSideBySideReference(
        pctEntry?.key || diff.pctAliases[0],
        pctEntry?.label || `${diff.label} (%)`,
        refText,
        res.matched_references
      );
      const absRef = resolveSideBySideReference(
        absEntry?.key || diff.absAliases[0],
        absEntry?.label || `${diff.label} (/mm³)`,
        refText,
        res.matched_references
      );
      let combinedRef = relRef;
      if (relRef === '—' && absRef !== '—') {
        combinedRef = absRef;
      } else if (relRef !== '—' && absRef !== '—' && relRef !== absRef) {
        combinedRef = `${relRef} | ${absRef}`;
      }

      pushDataRow(diff.label, pctDisplay, absWithUnit, formatReferenceLinesHtml(combinedRef) || '—');
    }

    if (leucoNote && leucoNote.value.trim() !== '') {
      pushDataRow(leucoNote.label || 'Observação Leucograma', leucoNote.value.trim(), '', '—', true);
    }
  }

  // 4. PROTEÍNA PLASMÁTICA
  const proteinas = findEntry([
    'proteinas_plasmaticas',
    'proteina_plasmatica',
    'proteina_plasmaticas',
    'ppt',
  ]);
  if (proteinas && proteinas.value.trim() !== '') {
    pushSectionRow('PROTEÍNA PLASMÁTICA');
    pushDataRow(
      'Proteína Plasmática',
      formatValWithUnit(proteinas.value, proteinas.unit || 'g/dL'),
      '',
      resolveHemoRefHtml(proteinas.key, proteinas.label || 'Proteína Plasmática')
    );
  }

  const materialEntry = findEntry(['material', 'amostra']);
  const metodoEntry = findEntry(['metodo', 'metodologia']);

  const extraEntries = entries.filter(([k]) => !consumedKeys.has(k));

  const hemoTableHtml =
    hemoBodyRows.length > 0
      ? `<div style="border-radius:6px;border:1px solid #cbd5e1;overflow:hidden;">
          <table class="vetlife-hemograma-table" style="width:100%;border-collapse:collapse;font-size:11.5px;margin:0;table-layout:fixed;">
            <thead>
              <tr style="background:#118a8a;text-align:left;color:#ffffff;font-size:10.5px;text-transform:uppercase;">
                <th style="padding:6px 10px;width:30%;font-weight:700;border:1px solid #118a8a;">Parâmetro / Analito</th>
                <th style="padding:6px 10px;width:18%;font-weight:700;border:1px solid #118a8a;text-align:right;">Resultado</th>
                <th style="padding:6px 10px;width:16%;font-weight:700;border:1px solid #118a8a;text-align:right;">Absoluto</th>
                <th style="padding:6px 10px;width:36%;font-weight:700;border:1px solid #118a8a;">Valores de Referência</th>
              </tr>
            </thead>
            <tbody>${hemoBodyRows.join('')}</tbody>
          </table>
        </div>`
      : '';

  const extraTableHtml =
    extraEntries.length > 0
      ? `<div data-pdf-page-break="before" data-pdf-keep-together="true" style="margin-top:12px;border-radius:6px;border:1px solid #cbd5e1;overflow:hidden;break-before:page;page-break-before:always;break-inside:avoid;page-break-inside:avoid;">
          <div style="padding:6px 10px;background:#f0f8f8;border-bottom:1px solid #118a8a;font-size:11px;font-weight:700;color:#0b2240;text-transform:uppercase;letter-spacing:0.4px;">
            Outros Parâmetros / Bioquímica
          </div>
          <table style="width:100%;border-collapse:collapse;font-size:11.5px;margin:0;table-layout:fixed;">
            <thead>
              <tr style="background:#118a8a;text-align:left;color:#ffffff;font-size:10.5px;text-transform:uppercase;">
                <th style="padding:6px 10px;width:36%;font-weight:700;border:1px solid #118a8a;">Parâmetro / Analito</th>
                <th style="padding:6px 10px;width:26%;font-weight:700;border:1px solid #118a8a;">Resultado</th>
                <th style="padding:6px 10px;width:38%;font-weight:700;border:1px solid #118a8a;">Valores de Referência</th>
              </tr>
            </thead>
            <tbody>${extraEntries
              .map(([k, v], idx) => {
                const fieldMeta = fields.find((f) => f.field_name === k);
                const rawLabel = fieldMeta?.field_label || k;
                const label = escapeHtmlText(rawLabel);
                const unit = fieldMeta?.unit ? ` ${escapeHtmlText(fieldMeta.unit)}` : '';
                const sideRefHtml =
                  formatReferenceLinesHtml(
                    resolveSideBySideReference(k, rawLabel, refText, res.matched_references, true)
                  ) || '—';
                const rowBg = idx % 2 === 1 ? '#f8fbfb' : '#ffffff';
                const formattedVal = escapeHtmlText(String(v)).replace(/\r?\n/g, '<br/>');
                return `<tr style="background:${rowBg};">
                  <td style="padding:6px 10px;font-weight:600;color:#0f172a;border:1px solid #cbd5e1;vertical-align:top;">${label}</td>
                  <td style="padding:6px 10px;font-weight:800;color:#0b2240;border:1px solid #cbd5e1;vertical-align:top;">${formattedVal}${unit}</td>
                  <td style="padding:6px 10px;color:#334155;font-size:11px;line-height:1.45;border:1px solid #cbd5e1;vertical-align:top;">${sideRefHtml}</td>
                </tr>`;
              })
              .join('')}</tbody>
          </table>
        </div>`
      : '';

  const materialText = materialEntry?.value?.trim() || String(res.exam?.report_material || '').trim();
  const metodoText = metodoEntry?.value?.trim() || String(res.exam?.report_method || '').trim();
  const metadataFooterHtml = renderMaterialMethodFooterHtml(materialText, metodoText);

  return `<div style="margin-bottom:14px;padding:10px 14px;background:#ffffff;border:1px solid #e2e8f0;border-radius:6px;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
    <div style="font-size:13.5px;font-weight:800;color:#0b2240;letter-spacing:0.4px;margin-bottom:8px;border-bottom:1.5px solid #0b2240;padding-bottom:4px;">${escapeHtmlText(examTitle)}</div>
    ${hemoTableHtml}
    ${extraTableHtml}
    ${metadataFooterHtml}
  </div>`;
}

export function classifyAerobiosAnaerobiosField(
  fieldName: string,
  fieldLabel?: string
): 'aerobios' | 'anaerobios' | 'general' {
  const nk = normalizeFieldKey(fieldName);
  const nl = normalizeReferenceTerm(fieldLabel || '');
  if (/^anaerobi(?:os?|o)_/.test(nk) || /\banaerobi[oa]s?\b/.test(nl)) {
    return 'anaerobios';
  }
  if (/^aerobi(?:os?|o)_/.test(nk) || /\baerobi[oa]s?\b/.test(nl)) {
    return 'aerobios';
  }
  return 'general';
}

function isAerobiosAnaerobiosExam(
  examCode: string,
  examName: string,
  entries: Array<[string, any]>,
  fields?: ExamInputField[]
): boolean {
  const hasPrefixedEntry = entries.some(([k]) => {
    const fieldMeta = fields?.find((f) => f.field_name === k);
    const cls = classifyAerobiosAnaerobiosField(k, fieldMeta?.field_label);
    return cls === 'aerobios' || cls === 'anaerobios';
  });
  if (hasPrefixedEntry) return true;

  const code = String(examCode || '').trim().toUpperCase();
  const normName = normalizeReferenceTerm(examName);
  if (code === '140' || (normName.includes('aerobio') && normName.includes('anaerobio'))) {
    return (fields || []).some((f) => {
      const cls = classifyAerobiosAnaerobiosField(f.field_name, f.field_label);
      return cls === 'aerobios' || cls === 'anaerobios';
    });
  }
  return false;
}

function stripCultureSectionPrefix(label: string): string {
  const cleaned = String(label || '')
    .replace(/^\s*(?:cultura\s+de\s+)?(?:an)?aer[oó]bi[oa]s?\s*[-–—:]\s*/i, '')
    .trim();
  return cleaned || label;
}

function getCultureValueColor(rawVal: string): string {
  const norm = normalizeReferenceTerm(rawVal);
  if (/^sensivel\b/.test(norm)) return '#15803d';
  if (/^resistente\b/.test(norm)) return '#b91c1c';
  if (/^intermediari[oa]\b/.test(norm)) return '#b45309';
  return '#0b2240';
}

function renderAerobiosAnaerobiosResultHtml(
  res: ExamResultItem,
  entries: Array<[string, any]>
): string {
  const examCode = res.exam_code || res.exam?.code || '140';
  const examName = res.exam_name || res.exam?.name || 'Cultura de Aeróbios e Anaeróbios';
  const section = res.section || res.exam?.section || 'Microbiologia';
  const fields = res.input_fields || res.exam?.input_fields || [];
  const { material: materialText, method: metodoText } = resolveExamReportMetadata(res);
  const metadataFooterHtml = renderMaterialMethodFooterHtml(materialText, metodoText);

  const analyteEntries = entries.filter(([k]) => {
    const nk = normalizeFieldKey(k);
    const fieldMeta = fields.find((f) => f.field_name === k);
    const nl = fieldMeta?.field_label ? normalizeFieldKey(fieldMeta.field_label) : '';
    return (
      !MATERIAL_ENTRY_KEYS.has(nk) &&
      !MATERIAL_ENTRY_KEYS.has(nl) &&
      !METHOD_ENTRY_KEYS.has(nk) &&
      !METHOD_ENTRY_KEYS.has(nl)
    );
  });

  const aerobiosEntries: Array<[string, any]> = [];
  const anaerobiosEntries: Array<[string, any]> = [];
  const generalEntries: Array<[string, any]> = [];

  for (const entry of analyteEntries) {
    const [k] = entry;
    const fieldMeta = fields.find((f) => f.field_name === k);
    const cls = classifyAerobiosAnaerobiosField(k, fieldMeta?.field_label);
    if (cls === 'aerobios') aerobiosEntries.push(entry);
    else if (cls === 'anaerobios') anaerobiosEntries.push(entry);
    else generalEntries.push(entry);
  }

  const renderSectionBlock = (
    title: string,
    accentBg: string,
    sectionEntries: Array<[string, any]>
  ): string => {
    if (sectionEntries.length === 0) return '';
    const rowsHtml = sectionEntries
      .map(([k, v], idx) => {
        const fieldMeta = fields.find((f) => f.field_name === k);
        const rawLabel = stripCultureSectionPrefix(fieldMeta?.field_label || k);
        const label = escapeHtmlText(rawLabel);
        const unit = fieldMeta?.unit ? ` ${escapeHtmlText(fieldMeta.unit)}` : '';
        const strVal = String(v);
        const valColor = getCultureValueColor(strVal);
        const formattedVal = escapeHtmlText(strVal).replace(/\r?\n/g, '<br/>');
        const rowBg = idx % 2 === 1 ? '#f8fbfb' : '#ffffff';
        return `<tr style="background:${rowBg};">
          <td style="padding:7px 10px;width:52%;font-weight:600;color:#0f172a;border:1px solid #cbd5e1;vertical-align:top;">${label}</td>
          <td style="padding:7px 10px;width:48%;font-weight:800;color:${valColor};border:1px solid #cbd5e1;vertical-align:top;">${formattedVal}${unit}</td>
        </tr>`;
      })
      .join('');

    return `<div data-pdf-keep-together="true" style="break-inside:avoid;page-break-inside:avoid;">
      <div style="padding:6px 10px;background:${accentBg};color:#ffffff;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;">
        ${escapeHtmlText(title)}
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:11.5px;margin-top:0;margin-bottom:0;">
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>`;
  };

  const blocksHtml = [
    renderSectionBlock('CULTURA DE AERÓBIOS', '#118a8a', aerobiosEntries),
    renderSectionBlock('CULTURA DE ANAERÓBIOS', '#0b2240', anaerobiosEntries),
    renderSectionBlock('OBSERVAÇÕES GERAIS', '#475569', generalEntries),
  ]
    .filter(Boolean)
    .join('');

  return `<div style="margin-bottom:12px;background:#ffffff;border-radius:6px;border:1px solid #cbd5e1;overflow:hidden;">
    <div style="padding:7px 12px;background:#f0f8f8;border-bottom:1px solid #118a8a;font-weight:700;color:#0b2240;font-size:12px;display:flex;justify-content:space-between;align-items:center;">
      <span>[${escapeHtmlText(examCode)}] ${escapeHtmlText(examName)}</span>
      <span style="font-weight:600;color:#118a8a;font-size:10.5px;">${escapeHtmlText(section)}</span>
    </div>
    ${
      blocksHtml ||
      '<div style="padding:8px 10px;color:#64748b;font-style:italic;font-size:11.5px;">Parâmetros aguardando lançamento técnico</div>'
    }
    ${metadataFooterHtml ? `<div style="padding:0 12px 8px 12px;">${metadataFooterHtml}</div>` : ''}
  </div>`;
}

export function buildStructuredResultHtml(res: ExamResultItem): string {
  const entries = Object.entries(res.dynamic_content || {}).filter(
    ([k, v]) => !k.startsWith('__') && v !== undefined && v !== null && String(v).trim() !== ''
  );
  const examCode = res.exam_code || res.exam?.code || 'EXAME';
  const examName = res.exam_name || res.exam?.name || '';
  const section = res.section || res.exam?.section || 'Geral';

  if (entries.length > 0 && isHemogramaExam(examCode, examName, entries)) {
    return renderHemogramaResultHtml(res, entries);
  }

  const fields = res.input_fields || res.exam?.input_fields || [];

  if (entries.length > 0 && isAerobiosAnaerobiosExam(examCode, examName, entries, fields)) {
    return renderAerobiosAnaerobiosResultHtml(res, entries);
  }

  const { material: materialText, method: metodoText } = resolveExamReportMetadata(res);
  const metadataFooterHtml = renderMaterialMethodFooterHtml(materialText, metodoText);

  // Exclude material/metodo from analyte rows since they are rendered in the dedicated metadata footer
  const analyteEntries = entries.filter(([k]) => {
    const nk = normalizeFieldKey(k);
    const fieldMeta = fields.find((f) => f.field_name === k);
    const nl = fieldMeta?.field_label ? normalizeFieldKey(fieldMeta.field_label) : '';
    return (
      !MATERIAL_ENTRY_KEYS.has(nk) &&
      !MATERIAL_ENTRY_KEYS.has(nl) &&
      !METHOD_ENTRY_KEYS.has(nk) &&
      !METHOD_ENTRY_KEYS.has(nl)
    );
  });

  const nonDescriptiveFieldCount = (fields.length > 0
    ? fields.filter((f) => {
        const nk = normalizeFieldKey(f.field_name);
        const nl = f.field_label ? normalizeFieldKey(f.field_label) : '';
        if (
          MATERIAL_ENTRY_KEYS.has(nk) ||
          MATERIAL_ENTRY_KEYS.has(nl) ||
          METHOD_ENTRY_KEYS.has(nk) ||
          METHOD_ENTRY_KEYS.has(nl)
        ) {
          return false;
        }
        return !isDescriptiveReferenceField(f.field_name, f.field_label);
      }).length
    : analyteEntries.filter(([k]) => !isDescriptiveReferenceField(k, k)).length);
  const isMultiParameterPanel = nonDescriptiveFieldCount > 1;

  const refText =
    res.reference_snapshot ||
    buildReferenceSnapshotFromRefs(res.matched_references) ||
    res.matched_reference?.reference_text_content ||
    'Referência padrão da espécie.';

  const rows =
    analyteEntries.length === 0
      ? '<tr><td colspan="3" style="padding:8px 10px;color:#64748b;font-style:italic;border:1px solid #cbd5e1;">Parâmetros aguardando lançamento técnico</td></tr>'
      : analyteEntries
          .map(([k, v], idx) => {
            const fieldMeta = fields.find((f) => f.field_name === k);
            const rawLabel = fieldMeta?.field_label || k;
            const label = escapeHtmlText(rawLabel);
            const unit = fieldMeta?.unit ? ` ${escapeHtmlText(fieldMeta.unit)}` : '';
            const sideRefHtml =
              formatReferenceLinesHtml(
                resolveSideBySideReference(
                  k,
                  rawLabel,
                  refText,
                  res.matched_references,
                  isMultiParameterPanel
                )
              ) || '—';
            const rowBg = idx % 2 === 1 ? '#f8fbfb' : '#ffffff';
            const formattedVal = escapeHtmlText(String(v)).replace(/\r?\n/g, '<br/>');
            return `<tr style="background:${rowBg};">
              <td style="padding:7px 10px;font-weight:600;color:#0f172a;border:1px solid #cbd5e1;vertical-align:top;">${label}</td>
              <td style="padding:7px 10px;font-weight:800;color:#0b2240;border:1px solid #cbd5e1;vertical-align:top;">${formattedVal}${unit}</td>
              <td style="padding:7px 10px;color:#334155;font-size:11px;line-height:1.45;border:1px solid #cbd5e1;vertical-align:top;">${sideRefHtml}</td>
            </tr>`;
          })
          .join('');

  return `<div data-pdf-keep-together="true" style="margin-bottom:12px;background:#ffffff;border-radius:6px;border:1px solid #cbd5e1;overflow:hidden;break-inside:avoid;page-break-inside:avoid;">
    <div style="padding:7px 12px;background:#f0f8f8;border-bottom:1px solid #118a8a;font-weight:700;color:#0b2240;font-size:12px;display:flex;justify-content:space-between;align-items:center;">
      <span>[${escapeHtmlText(examCode)}] ${escapeHtmlText(examName)}</span>
      <span style="font-weight:600;color:#118a8a;font-size:10.5px;">${escapeHtmlText(section)}</span>
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:11.5px;margin-top:0;margin-bottom:0;">
      <thead>
        <tr style="background:#118a8a;text-align:left;color:#ffffff;font-size:10.5px;text-transform:uppercase;">
          <th style="padding:6px 10px;width:36%;font-weight:700;border:1px solid #118a8a;">Parâmetro / Analito</th>
          <th style="padding:6px 10px;width:26%;font-weight:700;border:1px solid #118a8a;">Resultado</th>
          <th style="padding:6px 10px;width:38%;font-weight:700;border:1px solid #118a8a;">Valores de Referência</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    ${metadataFooterHtml ? `<div style="padding:0 12px 8px 12px;">${metadataFooterHtml}</div>` : ''}
  </div>`;
}

function balanceUnclosedTableTags(html: string): string {
  if (!html) return '';
  const openCount = (tag: string) =>
    (html.match(new RegExp(`<${tag}\\b[^>]*>`, 'gi')) || []).length;
  const closeCount = (tag: string) =>
    (html.match(new RegExp(`<\\/${tag}\\s*>`, 'gi')) || []).length;

  let out = html;
  const order = ['td', 'th', 'tr', 'tbody', 'thead', 'tfoot', 'table'];
  for (const tag of order) {
    const missing = openCount(tag) - closeCount(tag);
    if (missing > 0) {
      out += `</${tag}>`.repeat(missing);
    }
  }
  return out;
}

/**
 * Repairs legacy/edited report templates where the "Identificação do Paciente" heading
 * appears empty at the top while the patient/vet identification blocks ("Paciente: ...",
 * "Médico(a) Veterinário(a) Solicitante: ...") were displaced below "Resultados" / "Valores de Referência".
 */
export function normalizePatientIdentificationOrder(templateHtml: string): string {
  if (!templateHtml) return '';

  const headingRx =
    /<(h[1-6]|div|p)\b[^>]*>(?:(?!<(?:h[1-6]|div|p)\b)[\s\S])*?Identifica(?:ç|c)(?:ã|a)o\s+do\s+Paciente[\s\S]*?<\/\1>/i;
  const headingMatch = headingRx.exec(templateHtml);
  if (!headingMatch || headingMatch.index === undefined) {
    return templateHtml;
  }

  const headingEnd = headingMatch.index + headingMatch[0].length;
  const afterHeading = templateHtml.slice(headingEnd);

  const resultsRx =
    /<(h[1-6]|div|p)\b[^>]*>(?:(?!<(?:h[1-6]|div|p)\b)[\s\S])*?Resultados?(?:\s+Anal[ií]ticos|\(S\))?[\s\S]*?<\/\1>|\{\{resultados\}\}/i;
  const resultsMatch = resultsRx.exec(afterHeading);
  if (!resultsMatch || resultsMatch.index === undefined) {
    return templateHtml;
  }

  const between = afterHeading.slice(0, resultsMatch.index);
  const hasPatientBetween =
    /\{\{paciente\}\}/i.test(between) ||
    /\bPaciente\s*:/i.test(between) ||
    /\bAnimal\s*:/i.test(between);
  if (hasPatientBetween) {
    return templateHtml;
  }

  const resultsStartInFull = headingEnd + resultsMatch.index;
  let tail = templateHtml.slice(resultsStartInFull);
  const extractedBlocks: string[] = [];

  const isDisplacedPatientOrVetBlock = (blockHtml: string): boolean => {
    if (
      /\{\{(?:resultados|referencias|observacoes|assinaturas)\}\}/i.test(blockHtml) ||
      /vetlife-(?:signatures|report-body|report-footer|report-header)/i.test(blockHtml)
    ) {
      return false;
    }
    const text = decodeHtmlEntities(blockHtml.replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    const hasPatientTagOrLabel =
      /\{\{paciente\}\}/i.test(blockHtml) ||
      /\bPaciente\s*:/i.test(text);
    const hasVetTagOrLabel =
      /\{\{veterinario\}\}/i.test(blockHtml) ||
      /M[eé]dico(?:\(a\))?\s+Veterin[aá]rio(?:\(a\))?\s+Solicitante\s*:/i.test(text) ||
      /\bM\.?\s*V\.?\s+Solicitante\s*:/i.test(text);
    return hasPatientTagOrLabel || hasVetTagOrLabel;
  };

  // Extract displaced <p> blocks first, then leaf <div> or <table> blocks if any remain
  const extractWithRegex = (rx: RegExp) => {
    tail = tail.replace(rx, (fullMatch) => {
      if (isDisplacedPatientOrVetBlock(fullMatch)) {
        extractedBlocks.push(fullMatch);
        return '';
      }
      return fullMatch;
    });
  };

  extractWithRegex(/<p\b[^>]*>[\s\S]*?<\/p>/gi);
  extractWithRegex(/<div\b[^>]*>(?:(?!<div\b)[\s\S])*?<\/div>/gi);
  extractWithRegex(/<table\b[^>]*>(?:(?!<table\b)[\s\S])*?<\/table>/gi);

  if (extractedBlocks.length === 0) {
    return templateHtml;
  }

  return (
    templateHtml.slice(0, headingEnd) +
    extractedBlocks.join('') +
    templateHtml.slice(headingEnd, resultsStartInFull) +
    tail
  );
}

export function renderReportHtmlWithDynamicTags(
  template: ReportTemplate,
  order: Order,
  signatures?: Signature[]
): string {
  const patient = order.patient;
  const vet = order.vet;
  const ageLabel = formatAgeLabel(patient?.age_days, patient?.birth_date);
  const orderDate = order.created_at
    ? new Date(order.created_at).toLocaleString('pt-BR')
    : new Date().toLocaleString('pt-BR');
  const releaseDate = order.released_at
    ? new Date(order.released_at).toLocaleString('pt-BR')
    : new Date().toLocaleString('pt-BR');

  const escapeHtml = (str: string) =>
    String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const resultsInnerHtml = (order.results || [])
    .map((res) => {
      const richHtmlRaw = String(
        res.rich_report_html || res.dynamic_content?.__rich_report_html__ || ''
      ).trim();
      const sanitizedRichHtml = richHtmlRaw ? sanitizeReportHtmlFragment(richHtmlRaw) : '';
      const entries = Object.entries(res.dynamic_content || {}).filter(
        ([k, v]) => !k.startsWith('__') && v !== undefined && v !== null && String(v).trim() !== ''
      );
      const examCode = res.exam_code || res.exam?.code || 'EXAME';
      const examName = res.exam_name || res.exam?.name || '';
      const section = res.section || res.exam?.section || 'Geral';
      const isHemograma = isHemogramaExam(examCode, examName, entries);

      if (sanitizedRichHtml) {
        const richReplacesStructured =
          entries.length === 0 ||
          res.exam?.report_mode === 'rich_text' ||
          (isHemograma && /hemograma/i.test(sanitizedRichHtml));

        if (richReplacesStructured) {
          const { material: richMat, method: richMet } = resolveExamReportMetadata(res);
          const richPlainText = decodeHtmlEntities(sanitizedRichHtml.replace(/<[^>]+>/g, ' '));
          const hasExplicitRichMat = /\bMaterial\s*:/i.test(richPlainText);
          const hasExplicitRichMet = /\bM[eé]todo(?:logia)?\s*:/i.test(richPlainText);
          const richMetadataFooterHtml = renderMaterialMethodFooterHtml(
            hasExplicitRichMat ? '' : richMat,
            hasExplicitRichMet ? '' : richMet
          );

          return `<div data-pdf-keep-together="true" style="margin-bottom:12px;background:#ffffff;border-radius:6px;border:1px solid #cbd5e1;overflow:hidden;break-inside:avoid;page-break-inside:avoid;">
            <div style="padding:7px 12px;background:#f0f8f8;border-bottom:1px solid #118a8a;font-weight:700;color:#0b2240;font-size:12px;display:flex;justify-content:space-between;align-items:center;">
              <span>[${escapeHtml(examCode)}] ${escapeHtml(examName)}</span>
              <span style="font-weight:600;color:#118a8a;font-size:10.5px;">${escapeHtml(section)}</span>
            </div>
            <div style="padding:12px 14px;font-size:12px;line-height:1.5;color:#0f172a;">
              ${sanitizedRichHtml}
              ${richMetadataFooterHtml}
            </div>
          </div>`;
        }

        // Hybrid / structured fields + rich-text observations/conclusion below
        const structuredHtml = buildStructuredResultHtml(res);
        return `<div style="margin-bottom:12px;">
          ${structuredHtml}
          <div style="margin-top:6px;padding:10px 14px;background:#ffffff;border-radius:6px;border:1px solid #cbd5e1;font-size:12px;line-height:1.5;color:#0f172a;">
            ${sanitizedRichHtml}
          </div>
        </div>`;
      }

      return buildStructuredResultHtml(res);
    })
    .join('');

  const resultsHtml = `<div style="margin-top:12px;margin-bottom:14px;clear:both;display:block;">${resultsInnerHtml}</div>`;

  const referencesInnerHtml = (order.results || [])
    .map((res) => {
      const rawRef =
        res.reference_snapshot ||
        buildReferenceSnapshotFromRefs(res.matched_references) ||
        res.matched_reference?.reference_text_content ||
        'Referência padrão da espécie conforme literatura clínica.';
      const formattedRef = formatReferenceLinesHtml(rawRef) || '—';
      return `<div style="margin-bottom:6px;"><div style="color:#0b2240;">• <strong>${escapeHtml(
        res.exam_name || res.exam?.name || 'Exame'
      )}:</strong></div><div style="margin-left:12px;color:#334155;">${formattedRef}</div></div>`;
    })
    .join('');
  const referencesHtml = `<div data-pdf-keep-together="true" style="break-inside:avoid;page-break-inside:avoid;">${referencesInnerHtml}</div>`;

  const collectedNotes: string[] = [];
  if (order.notes && order.notes.trim()) {
    collectedNotes.push(order.notes.trim());
  }
  (order.results || []).forEach((res) => {
    if (res.notes && res.notes.trim()) {
      const examTitle = res.exam_name || res.exam?.name || 'Exame';
      const noteLine = `${examTitle}: ${res.notes.trim()}`;
      if (!collectedNotes.includes(noteLine) && !collectedNotes.includes(res.notes.trim())) {
        collectedNotes.push(noteLine);
      }
    }
  });
  const observationsHtml =
    collectedNotes.length > 0
      ? collectedNotes.map((n) => formatReferenceLinesHtml(n)).join('<br/>')
      : 'Sem observações técnicas adicionais registradas para este laudo.';

  const firstExamName =
    order.results?.[0]?.exam_name || order.results?.[0]?.exam?.name || 'Exame Laboratorial';
  const firstExamSection =
    order.results?.[0]?.section || order.results?.[0]?.exam?.section || 'Geral';
  const logoHtml = `<img src="/images/vetlife-logo.jpg" alt="VetLife" style="height:46px;width:auto;object-fit:contain;border-radius:8px;vertical-align:middle;" />`;
  const stripDeprecatedLabHeaderPhrases = (fragment: string): string =>
    fragment
      .replace(
        /<div\b[^>]*>[^<]*(?:CRMV-SP\s*PJ\s*09842|Controle\s+de\s+Qualidade\s+PNCQ)[^<]*<\/div>/gi,
        ''
      )
      .replace(/\s*(?:•|\||-)?\s*Registro\s+CRMV-SP\s*PJ\s*09842/gi, '')
      .replace(/\s*(?:•|\||-)?\s*CRMV-SP\s*PJ\s*09842/gi, '')
      .replace(/\s*(?:•|\||-)?\s*Controle\s+de\s+Qualidade\s+PNCQ/gi, '');

  const sanitizedHeaderRaw = balanceUnclosedTableTags(
    stripDeprecatedLabHeaderPhrases(sanitizeReportHtmlFragment(template.header_html || ''))
  );
  const sanitizedBodyRaw = balanceUnclosedTableTags(
    sanitizeReportHtmlFragment(template.body_template || '')
  );
  let sanitizedFooterRaw = balanceUnclosedTableTags(
    stripDeprecatedLabHeaderPhrases(sanitizeReportHtmlFragment(template.footer_html || ''))
  );
  const hasLogoInHeader =
    sanitizedHeaderRaw.includes('{{logo}}') ||
    sanitizedHeaderRaw.includes('<img') ||
    sanitizedHeaderRaw.includes('data-slot="lab-title"');
  const cleanHeaderHtml = hasLogoInHeader
    ? sanitizedHeaderRaw
    : `<div style="display:flex;align-items:center;gap:12px;">${logoHtml}<div style="flex:1;">${sanitizedHeaderRaw}</div></div>`;

  const signaturesHtml = buildSignaturesHtml(signatures || []);
  const footerHasSignaturesTag = sanitizedFooterRaw.includes('{{assinaturas}}');
  if (!footerHasSignaturesTag && signaturesHtml) {
    // Strip legacy hardcoded Kerollyn/Maysa signature table if present in custom DB template
    sanitizedFooterRaw = sanitizedFooterRaw.replace(
      /<table\b[^>]*>[\s\S]*?(?:Kerollyn|Maysa)[\s\S]*?<\/table>/gi,
      ''
    );
    sanitizedFooterRaw = `${signaturesHtml}${sanitizedFooterRaw}`;
  }

  const firstResultMeta = order.results?.[0]
    ? resolveExamReportMetadata(order.results[0])
    : { material: '', method: '' };

  const contactText =
    patient?.tutor_phone?.trim() ||
    patient?.tutor_email?.trim() ||
    vet?.phone?.trim() ||
    '-';

  const replacements: Record<string, string> = {
    '{{logo}}': logoHtml,
    '{{paciente}}': escapeHtml(patient?.name || '-'),
    '{{especie}}': escapeHtml(patient?.species || '-'),
    '{{raca}}': escapeHtml(patient?.breed || 'SRD'),
    '{{sexo}}': escapeHtml(
      patient?.gender === 'F' ? 'Fêmea' : patient?.gender === 'M' ? 'Macho' : patient?.gender || '-'
    ),
    '{{idade}}': escapeHtml(ageLabel || '-'),
    '{{tutor}}': escapeHtml(patient?.tutor_name || '-'),
    '{{contato}}': escapeHtml(contactText),
    '{{veterinario}}': escapeHtml(vet?.name || '-'),
    '{{crmv}}': escapeHtml(vet?.crmv || '-'),
    '{{clinica}}': escapeHtml(vet?.clinic_name || 'Particular / Atendimento Direto'),
    '{{protocolo}}': escapeHtml(order.protocol_code || '-'),
    '{{data}}': escapeHtml(releaseDate),
    '{{data_pedido}}': escapeHtml(orderDate),
    '{{data_liberacao}}': escapeHtml(releaseDate),
    '{{exame}}': escapeHtml(firstExamName),
    '{{secao}}': escapeHtml(firstExamSection),
    '{{material}}': escapeHtml(firstResultMeta.material),
    '{{metodo}}': escapeHtml(firstResultMeta.method),
    '{{resultados}}': resultsHtml,
    '{{referencias}}': referencesHtml,
    '{{observacoes}}': observationsHtml,
    '{{assinaturas}}': signaturesHtml,
  };

  let html = `<div class="vetlife-report-root" style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;line-height:1.45;display:flex;flex-direction:column;">
    <div class="vetlife-report-header">${cleanHeaderHtml}</div>
    <div class="vetlife-report-body" style="margin:12px 0;flex:1 0 auto;">${sanitizedBodyRaw}</div>
    <div class="vetlife-report-footer" style="margin-top:auto;padding-top:12px;break-inside:avoid;page-break-inside:avoid;">${sanitizedFooterRaw}</div>
  </div>`;

  // Repair displaced patient/vet identification blocks before substituting {{resultados}}/{{referencias}}
  html = normalizePatientIdentificationOrder(html);

  Object.entries(replacements).forEach(([tag, value]) => {
    html = html.split(tag).join(value);
  });
  return html;
}

function clearAuthStorage(): void {
  try {
    localStorage.removeItem(STORAGE_KEYS.TOKEN);
    localStorage.removeItem(STORAGE_KEYS.USER);
    localStorage.removeItem(STORAGE_KEYS.VET);
  } catch {
    // ignore storage errors
  }
}

function decodeTokenPayload(token: string): { exp?: number; role?: string } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

function isTokenValidAndActive(token: string | null): boolean {
  if (!token || !token.trim()) return false;
  const payload = decodeTokenPayload(token.trim());
  if (!payload) return false;
  if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) {
    return false;
  }
  return true;
}

function extractErrorMessage(errBody: any, fallback: string, status?: number): string {
  const clean = (val: unknown): string | null => {
    if (typeof val !== 'string') return null;
    const trimmed = val.trim();
    if (!trimmed || trimmed === '[object Object]') return null;
    return trimmed;
  };

  if (errBody && typeof errBody === 'object') {
    const directMsg = clean(errBody.message);
    if (directMsg) return directMsg;

    const directErr = clean(errBody.error);
    if (directErr) return directErr;

    if (errBody.error && typeof errBody.error === 'object') {
      const nestedMsg = clean(errBody.error.message);
      const firstDetail = Array.isArray(errBody.error.details) ? errBody.error.details[0] : null;
      const detailText =
        firstDetail && typeof firstDetail === 'object' && clean(firstDetail.message)
          ? firstDetail.field
            ? `${firstDetail.field}: ${firstDetail.message}`
            : String(firstDetail.message)
          : null;

      if (nestedMsg && detailText && !nestedMsg.includes(detailText)) {
        return `${nestedMsg} (${detailText})`;
      }
      if (nestedMsg) return nestedMsg;
      if (detailText) return detailText;
    }
  }

  switch (status) {
    case 400:
      return 'Dados inválidos na solicitação. Verifique os campos preenchidos.';
    case 401:
      return 'Sessão expirada ou credenciais inválidas. Faça login novamente.';
    case 403:
      return 'Acesso negado. Você não tem permissão para realizar esta ação.';
    case 404:
      return 'Registro ou recurso não encontrado no servidor.';
    case 408:
      return 'Tempo limite excedido ao comunicar com o servidor (HTTP 408). Tente novamente.';
    case 409:
      return 'Conflito de dados: já existe um registro com estas informações.';
    case 413:
      return 'O conteúdo enviado excedeu o tamanho máximo permitido (HTTP 413).';
    case 500:
    case 502:
    case 503:
      return `Erro interno no servidor (HTTP ${status}). Tente novamente em instantes.`;
    case 504:
      return 'O servidor demorou para responder (HTTP 504). Tente novamente em instantes.';
    default:
      return status ? `${fallback} (HTTP ${status})` : fallback;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem(STORAGE_KEYS.TOKEN);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
    });
  } catch {
    throw new Error(
      'Não foi possível conectar ao servidor. Verifique sua conexão com a internet e tente novamente.'
    );
  }

  if (!response.ok) {
    if (response.status === 401 && token) {
      clearAuthStorage();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('vetlife:unauthorized'));
      }
    }
    const errBody = await response.json().catch(() => ({}));
    throw new Error(
      extractErrorMessage(
        errBody,
        'Não foi possível concluir sua solicitação. Tente novamente em instantes.',
        response.status
      )
    );
  }

  const json = await response.json();
  if (json && typeof json === 'object' && 'data' in json && json.data !== undefined) {
    return json.data as T;
  }
  return json as T;
}

export function parseTubeTypeToLabelTemplates(
  tubeTypeRaw?: string,
  totalQty?: number
): ExamLabelTemplate[] {
  const cleanRaw = (tubeTypeRaw || '').trim();
  if (!cleanRaw) {
    return [{ tube_type: 'Tubo EDTA (Tampa Roxa)', label_qty: Math.max(1, Number(totalQty) || 1), display_order: 1 }];
  }
  const parts = cleanRaw
    .split(/\s+\+\s+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length <= 1) {
    const single = parts[0] || 'Tubo EDTA (Tampa Roxa)';
    const capitalized = single.charAt(0).toUpperCase() + single.slice(1);
    return [{ tube_type: capitalized, label_qty: Math.max(1, Number(totalQty) || 1), display_order: 1 }];
  }

  return parts.map((part, idx) => {
    const capitalized = part.charAt(0).toUpperCase() + part.slice(1);
    return {
      tube_type: capitalized,
      label_qty: 1,
      display_order: idx + 1,
    };
  });
}

function normalizeExam(ex: any): Exam {
  const days = Number(ex.delivery_days) || 1;
  const resolvedPrice = Number(ex.price ?? ex.base_price ?? ex.active_price ?? 0);
  const rawTemplates: ExamLabelTemplate[] =
    Array.isArray(ex.label_templates) && ex.label_templates.length > 0
      ? ex.label_templates
          .filter((lt: any) => lt && typeof lt.tube_type === 'string' && lt.tube_type.trim().length > 0)
          .map((lt: any, idx: number) => ({
            id: lt.id,
            exam_id: lt.exam_id || ex.id,
            tube_type: lt.tube_type.trim(),
            label_qty: Math.max(1, Number(lt.label_qty) || 1),
            display_order: Number(lt.display_order) || idx + 1,
          }))
      : parseTubeTypeToLabelTemplates(
          ex.tube_type || ex.material || 'Tubo EDTA (Tampa Roxa)',
          ex.label_qty
        );

  const joinedTubeType = rawTemplates.map((lt) => lt.tube_type).join(' + ');
  const totalLabelQty = rawTemplates.reduce((acc, lt) => acc + (Number(lt.label_qty) || 1), 0);

  const resolvedReportMaterial =
    typeof ex.report_material === 'string' && ex.report_material.trim()
      ? ex.report_material.trim()
      : null;
  const resolvedReportMethod =
    typeof ex.report_method === 'string' && ex.report_method.trim()
      ? ex.report_method.trim()
      : null;

  return {
    ...ex,
    delivery_days: days,
    delivery_time_label:
      ex.delivery_time_label || (days === 1 ? '1 dia útil' : `${days} dias úteis`),
    tube_type: joinedTubeType || ex.tube_type || 'Tubo EDTA (Tampa Roxa)',
    report_material: resolvedReportMaterial,
    report_method: resolvedReportMethod,
    label_qty: totalLabelQty || Number(ex.label_qty) || 1,
    label_templates: rawTemplates,
    base_price: resolvedPrice,
    price: resolvedPrice,
    default_report_html: ex.default_report_html ?? null,
    report_mode: ex.report_mode ?? null,
  };
}

export interface PublishBillingReportPdfPayload {
  status?: 'todos' | 'nao_faturado' | 'aguardando_pagamento' | 'pago' | 'cancelado';
  start_date?: string;
  end_date?: string;
  vet_id?: string;
  patient_id?: string;
}

export interface PublishBillingReportPdfResponse {
  pdf_url: string;
  filename: string;
  storage: 'vercel-blob' | 'local-api';
}

export const api = {
  // ==========================================
  // 1. AUTENTICAÇÃO INTERNA (Admin / Biomédico)
  // ==========================================
  async loginInternal(email: string, password: string): Promise<{ token: string; user: User }> {
    let res: Response;
    try {
      res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
    } catch {
      throw new Error(
        'Não foi possível conectar ao servidor. Verifique sua conexão com a internet e tente novamente.'
      );
    }
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(
        extractErrorMessage(
          errBody,
          'E-mail ou senha inválidos. Verifique suas credenciais.',
          res.status
        )
      );
    }
    const json = await res.json();
    const payload = json.data || json;
    const token = payload.token || json.token;
    const user = payload.user || json.user;
    if (!token || !user) {
      throw new Error('Não foi possível iniciar sua sessão. Tente novamente em instantes.');
    }
    clearAuthStorage();
    localStorage.setItem(STORAGE_KEYS.TOKEN, token);
    localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
    return { token, user };
  },

  // ==========================================
  // 2. AUTENTICAÇÃO VETERINÁRIO (E-mail + Senha Obrigatória)
  // ==========================================
  async loginVet(email: string, password: string): Promise<{ token: string; vet: Vet }> {
    let res: Response;
    try {
      res = await fetch(`${API_BASE}/auth/vet-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
    } catch {
      throw new Error(
        'Não foi possível conectar ao servidor. Verifique sua conexão com a internet e tente novamente.'
      );
    }
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(
        extractErrorMessage(
          errBody,
          'Médico Veterinário não localizado ou senha incorreta.',
          res.status
        )
      );
    }
    const json = await res.json();
    const payload = json.data || json;
    const token = payload.token || json.token;
    const vet = payload.vet || json.vet || payload.user;
    if (!token || !vet) {
      throw new Error('Não foi possível iniciar sua sessão. Tente novamente em instantes.');
    }
    clearAuthStorage();
    localStorage.setItem(STORAGE_KEYS.TOKEN, token);
    localStorage.setItem(STORAGE_KEYS.VET, JSON.stringify(vet));
    return { token, vet };
  },

  logout(): void {
    clearAuthStorage();
  },

  getToken(): string | null {
    const token = localStorage.getItem(STORAGE_KEYS.TOKEN);
    if (!isTokenValidAndActive(token)) {
      if (token) clearAuthStorage();
      return null;
    }
    return token;
  },

  hasValidSession(scope: 'internal' | 'vet'): boolean {
    const token = this.getToken();
    if (!token) return false;
    const user = this.getCurrentUser();
    const vet = this.getCurrentVet();
    if (scope === 'internal') {
      return Boolean(user && (user.role === 'admin' || user.role === 'biomedical'));
    }
    return Boolean(vet);
  },

  async verifyRemoteSession(): Promise<{ authenticated: boolean; role?: string }> {
    const token = this.getToken();
    if (!token) return { authenticated: false };

    const res = await fetch(`${API_BASE}/auth/me`, {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) {
      clearAuthStorage();
      return { authenticated: false };
    }
    const json = await res.json();
    const authUser = json.user || json.data;
    return { authenticated: Boolean(authUser?.role), role: authUser?.role };
  },

  getCurrentUser(): User | null {
    try {
      const token = localStorage.getItem(STORAGE_KEYS.TOKEN);
      if (!isTokenValidAndActive(token)) return null;
      const raw = localStorage.getItem(STORAGE_KEYS.USER);
      return raw ? (JSON.parse(raw) as User) : null;
    } catch {
      return null;
    }
  },

  getCurrentVet(): Vet | null {
    try {
      const token = localStorage.getItem(STORAGE_KEYS.TOKEN);
      if (!isTokenValidAndActive(token)) return null;
      const raw = localStorage.getItem(STORAGE_KEYS.VET);
      return raw ? (JSON.parse(raw) as Vet) : null;
    } catch {
      return null;
    }
  },

  // ==========================================
  // 3. CONSULTA PÚBLICA POR PROTOCOLO (RN-02, HU-12)
  // ==========================================
  async getPublicProtocol(protocolCode: string): Promise<Order> {
    const cleanCode = protocolCode.trim().toUpperCase();
    const data = await request<any>(`/public/protocol/${encodeURIComponent(cleanCode)}`);
    const order: Order = data?.order ? { ...data.order, ...data } : data;
    if (!order || !order.protocol_code) {
      throw new Error(`Protocolo "${cleanCode}" não encontrado.`);
    }
    return order;
  },

  // ==========================================
  // 4. SOLICITAÇÃO DE COLETA / AGENDAMENTO (BANCO DE DADOS + FALLBACK RESILIENTE)
  // ==========================================
  async createCollectionRequest(payload: CollectionRequest): Promise<CollectionRequest> {
    try {
      const created = await request<CollectionRequest>('/public/collection-requests', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (created?.id) {
        const store = readLocalCollectionStore();
        store.overrides[created.id] = {
          ...store.overrides[created.id],
          ...(payload.crmv ? { crmv: payload.crmv.trim().toUpperCase() } : {}),
          ...(payload.scheduled_date ? { scheduled_date: payload.scheduled_date } : {}),
          ...(payload.scheduled_time ? { scheduled_time: payload.scheduled_time } : {}),
          ...(payload.status ? { status: payload.status } : {}),
        };
        writeLocalCollectionStore(store);
      }
      return {
        ...created,
        crmv: created?.crmv || payload.crmv?.trim().toUpperCase(),
        scheduled_date: created?.scheduled_date || payload.scheduled_date,
        scheduled_time: created?.scheduled_time || payload.scheduled_time,
        status: created?.status || payload.status || 'pendente',
      };
    } catch {
      const fallbackItem: CollectionRequest = {
        ...payload,
        id: payload.id || `col-${Date.now()}`,
        crmv: (payload.crmv || '').trim().toUpperCase(),
        status: payload.status || (payload.scheduled_date ? 'agendada' : 'pendente'),
        created_at: new Date().toISOString(),
      };
      const store = readLocalCollectionStore();
      store.created = [fallbackItem, ...store.created];
      writeLocalCollectionStore(store);
      return fallbackItem;
    }
  },

  async getCollectionRequests(): Promise<CollectionRequest[]> {
    try {
      const remote = await request<CollectionRequest[]>('/collection-requests');
      const list = Array.isArray(remote) ? remote : [];
      return mergeCollectionsWithLocalStore(list);
    } catch {
      return mergeCollectionsWithLocalStore([]);
    }
  },

  async updateCollectionRequestStatus(
    id: string,
    status: 'pendente' | 'agendada' | 'concluida' | 'cancelada',
    scheduledDate?: string,
    scheduledTime?: string
  ): Promise<CollectionRequest> {
    const patchPayload: Partial<CollectionRequest> = {
      status,
      ...(scheduledDate !== undefined ? { scheduled_date: scheduledDate } : {}),
      ...(scheduledTime !== undefined ? { scheduled_time: scheduledTime } : {}),
    };
    try {
      const updated = await request<CollectionRequest>(`/collection-requests/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify(patchPayload),
      });
      const store = readLocalCollectionStore();
      store.overrides[id] = { ...(store.overrides[id] || {}), ...patchPayload };
      writeLocalCollectionStore(store);
      return { ...updated, ...patchPayload };
    } catch {
      const store = readLocalCollectionStore();
      store.overrides[id] = { ...(store.overrides[id] || {}), ...patchPayload };
      writeLocalCollectionStore(store);
      const currentList = await this.getCollectionRequests();
      const matched = currentList.find((c) => c.id === id);
      return (
        matched || {
          id,
          clinic_or_tutor_name: 'Solicitação de Coleta',
          crmv: '',
          phone: '',
          email: '',
          address: '',
          notes: '',
          ...patchPayload,
        }
      );
    }
  },

  async updateCollectionRequest(
    id: string,
    payload: Partial<CollectionRequest>
  ): Promise<CollectionRequest> {
    try {
      const updated = await request<CollectionRequest>(`/collection-requests/${id}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      const store = readLocalCollectionStore();
      store.overrides[id] = { ...(store.overrides[id] || {}), ...payload };
      writeLocalCollectionStore(store);
      return { ...updated, ...payload };
    } catch {
      const store = readLocalCollectionStore();
      store.overrides[id] = { ...(store.overrides[id] || {}), ...payload };
      writeLocalCollectionStore(store);
      const currentList = await this.getCollectionRequests();
      const matched = currentList.find((c) => c.id === id);
      return (
        matched || {
          id,
          clinic_or_tutor_name: payload.clinic_or_tutor_name || 'Solicitação de Coleta',
          crmv: payload.crmv || '',
          phone: payload.phone || '',
          email: payload.email || '',
          address: payload.address || '',
          notes: payload.notes || '',
          ...payload,
        }
      );
    }
  },

  async deleteCollectionRequest(id: string): Promise<void> {
    const store = readLocalCollectionStore();
    if (!store.deletedIds.includes(id)) {
      store.deletedIds.push(id);
    }
    delete store.overrides[id];
    store.created = store.created.filter((c) => c.id !== id);
    writeLocalCollectionStore(store);
    try {
      await request(`/collection-requests/${id}`, { method: 'DELETE' });
    } catch {
      // handled locally if old server instance does not have DELETE route
    }
  },

  // ==========================================
  // 5. CATÁLOGO DE EXAMES E CAMPOS DINÂMICOS
  // ==========================================
  async getExams(forceRefresh = false): Promise<Exam[]> {
    return cachedCatalogFetch(
      'exams',
      async () => {
        const remote = await request<Exam[]>('/exams');
        return Array.isArray(remote) ? remote.map(normalizeExam) : [];
      },
      forceRefresh
    );
  },

  async getExamsPaginated(params: {
    page: number;
    limit: number;
    search?: string;
    section?: string;
  }): Promise<{
    items: Exam[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    const safePage = Number.isFinite(Number(params.page)) && Number(params.page) > 0 ? Math.floor(Number(params.page)) : 1;
    const safeLimit = Number.isFinite(Number(params.limit)) && Number(params.limit) > 0 ? Math.floor(Number(params.limit)) : 12;
    const qs = new URLSearchParams({
      page: String(safePage),
      limit: String(safeLimit),
    });
    if (params.search?.trim()) qs.set('search', params.search.trim());
    if (params.section && params.section !== 'todos') qs.set('section', params.section);

    const remote = await request<any>(`/exams?${qs.toString()}`);

    if (Array.isArray(remote)) {
      const normalized = remote.map(normalizeExam);
      const total = normalized.length;
      const totalPages = Math.max(1, Math.ceil(total / safeLimit));
      const currentPage = Math.min(safePage, totalPages);
      const items = normalized.slice((currentPage - 1) * safeLimit, currentPage * safeLimit);
      return {
        items,
        total,
        page: currentPage,
        limit: safeLimit,
        totalPages,
      };
    }

    const rawItems = Array.isArray(remote?.items)
      ? remote.items
      : Array.isArray(remote?.data)
        ? remote.data
        : [];
    const items = rawItems.map(normalizeExam);
    const total = Number.isFinite(Number(remote?.total)) ? Math.max(0, Number(remote.total)) : items.length;
    const totalPages = Number.isFinite(Number(remote?.totalPages))
      ? Math.max(1, Number(remote.totalPages))
      : Math.max(1, Math.ceil(total / safeLimit));
    const page = Number.isFinite(Number(remote?.page)) ? Math.max(1, Number(remote.page)) : safePage;

    return {
      items,
      total,
      page,
      limit: safeLimit,
      totalPages,
    };
  },

  async saveExam(exam: Partial<Exam>, tablePrices?: Record<string, number>): Promise<Exam> {
    const days = Number(exam.delivery_days) || 1;
    const label =
      exam.delivery_time_label?.trim() || (days === 1 ? '1 dia útil' : `${days} dias úteis`);
    const resolvedPrice = Number(exam.price ?? exam.base_price ?? 80);

    const normalizedTemplates: ExamLabelTemplate[] =
      Array.isArray(exam.label_templates) && exam.label_templates.length > 0
        ? exam.label_templates
            .filter((lt) => lt && typeof lt.tube_type === 'string' && lt.tube_type.trim().length > 0)
            .map((lt, idx) => ({
              tube_type: lt.tube_type.trim(),
              label_qty: Math.max(1, Number(lt.label_qty) || 1),
              display_order: idx + 1,
            }))
        : parseTubeTypeToLabelTemplates(
            exam.tube_type || exam.material || 'Tubo EDTA (Tampa Roxa)',
            exam.label_qty
          );

    const joinedTubeType =
      normalizedTemplates.map((lt) => lt.tube_type).join(' + ') || 'Tubo EDTA (Tampa Roxa)';
    const totalLabelQty =
      normalizedTemplates.reduce((acc, lt) => acc + (Number(lt.label_qty) || 1), 0) || 1;

    const normalizedReportMaterial =
      typeof exam.report_material === 'string' ? exam.report_material.trim() || null : null;
    const normalizedReportMethod =
      typeof exam.report_method === 'string' ? exam.report_method.trim() || null : null;

    const payload: Partial<Exam> = {
      ...exam,
      code: (exam.code || 'EXM-NEW').toUpperCase(),
      delivery_days: days,
      delivery_time_label: label,
      tube_type: joinedTubeType,
      report_material: normalizedReportMaterial,
      report_method: normalizedReportMethod,
      default_report_html: exam.default_report_html ?? null,
      report_mode: exam.report_mode ?? null,
      label_qty: totalLabelQty,
      label_templates: normalizedTemplates,
      base_price: resolvedPrice,
      price: resolvedPrice,
    };

    const saved = exam.id
      ? await request<Exam>(`/exams/${exam.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
      : await request<Exam>('/exams', {
          method: 'POST',
          body: JSON.stringify(payload),
        });

    if (tablePrices && Object.keys(tablePrices).length > 0) {
      const tables = await this.getPriceTables();
      await Promise.all(
        tables
          .filter((pt) => tablePrices[pt.id] !== undefined)
          .map((pt) => {
            const existingPrices = pt.prices || pt.items || [];
            const hasExam = existingPrices.some((p) => p.exam_id === saved.id);
            const nextPrices = hasExam
              ? existingPrices.map((p) =>
                  p.exam_id === saved.id
                    ? { exam_id: p.exam_id, price: Number(tablePrices[pt.id]) }
                    : { exam_id: p.exam_id, price: Number(p.price) }
                )
              : [
                  ...existingPrices.map((p) => ({ exam_id: p.exam_id, price: Number(p.price) })),
                  { exam_id: saved.id, price: Number(tablePrices[pt.id]) },
                ];
            return request<PriceTable>(`/price-tables/${pt.id}`, {
              method: 'PUT',
              body: JSON.stringify({ prices: nextPrices }),
            });
          })
      );
      invalidateCatalogCache(['priceTables']);
    }

    invalidateCatalogCache(['exams']);
    return normalizeExam(saved);
  },

  async deleteExam(examId: string): Promise<void> {
    await request(`/exams/${examId}`, { method: 'DELETE' });
    invalidateCatalogCache(['exams']);
  },

  async saveExamFields(examId: string, fields: ExamInputField[]): Promise<ExamInputField[]> {
    const res = await request<any>(`/exams/${examId}/fields`, {
      method: 'PUT',
      body: JSON.stringify({ fields }),
    });
    invalidateCatalogCache(['exams']);
    return Array.isArray(res) ? res : res.fields || [];
  },

  // ==========================================
  // 6. TABELAS DE PREÇOS COM VIGÊNCIA (HU-03, RN-04)
  // ==========================================
  async getPriceTables(forceRefresh = false): Promise<PriceTable[]> {
    return cachedCatalogFetch(
      'priceTables',
      async () => {
        const remote = await request<PriceTable[]>('/price-tables');
        if (!Array.isArray(remote)) return [];
        return remote.map((pt) => ({
          ...pt,
          prices: pt.prices || pt.items || [],
        }));
      },
      forceRefresh
    );
  },

  async savePriceTable(
    table: Partial<PriceTable>,
    adjustmentPercent?: number
  ): Promise<PriceTable> {
    const payload: Record<string, any> = {
      name: table.name,
      partner_clinic: table.partner_clinic,
      start_date: table.start_date,
      end_date: table.end_date,
      is_active: table.is_active ?? true,
      ...(typeof adjustmentPercent === 'number' ? { adjustment_percent: adjustmentPercent } : {}),
    };

    if (table.prices && table.prices.length > 0 && typeof adjustmentPercent !== 'number') {
      payload.prices = table.prices.map((p) => ({
        exam_id: p.exam_id,
        price: Number(p.price),
      }));
    }

    const res = table.id
      ? await request<PriceTable>(`/price-tables/${table.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
      : await request<PriceTable>('/price-tables', {
          method: 'POST',
          body: JSON.stringify(payload),
        });

    invalidateCatalogCache(['priceTables']);
    return {
      ...res,
      prices: res.prices || res.items || [],
    };
  },

  // ==========================================
  // 7. VALORES DE REFERÊNCIA E MODELOS DE LAUDOS (HU-04, HU-05)
  // ==========================================
  async getExamReferences(): Promise<ExamReference[]> {
    const remote = await request<ExamReference[]>('/exam-references');
    return Array.isArray(remote) ? remote : [];
  },

  async saveExamReference(ref: Partial<ExamReference>): Promise<ExamReference> {
    const cleanedPayload: Partial<ExamReference> = {
      ...ref,
      ...(typeof ref.reference_text_content === 'string'
        ? { reference_text_content: sanitizeReferenceText(ref.reference_text_content) }
        : {}),
    };
    if (cleanedPayload.id) {
      return request<ExamReference>(`/exam-references/${cleanedPayload.id}`, {
        method: 'PUT',
        body: JSON.stringify(cleanedPayload),
      });
    }
    return request<ExamReference>('/exam-references', {
      method: 'POST',
      body: JSON.stringify(cleanedPayload),
    });
  },

  async deleteExamReference(id: string): Promise<void> {
    await request(`/exam-references/${id}`, { method: 'DELETE' });
  },

  async getReportTemplates(forceRefresh = false): Promise<ReportTemplate[]> {
    return cachedCatalogFetch(
      'reportTemplates',
      async () => {
        const remote = await request<ReportTemplate[]>('/report-templates');
        return Array.isArray(remote) ? remote : [];
      },
      forceRefresh
    );
  },

  async saveReportTemplate(tpl: Partial<ReportTemplate>): Promise<ReportTemplate> {
    const saved = tpl.id
      ? await request<ReportTemplate>(`/report-templates/${tpl.id}`, {
          method: 'PUT',
          body: JSON.stringify(tpl),
        })
      : await request<ReportTemplate>('/report-templates', {
          method: 'POST',
          body: JSON.stringify(tpl),
        });
    invalidateCatalogCache(['reportTemplates']);
    return saved;
  },

  // ==========================================
  // 8. PACIENTES, VETERINÁRIOS, USUÁRIOS E ATENDIMENTOS
  // ==========================================
  async getPatients(): Promise<Patient[]> {
    const remote = await request<Patient[]>('/patients');
    return Array.isArray(remote) ? remote : [];
  },

  async savePatient(patient: Partial<Patient>): Promise<Patient> {
    const ageDays = calculatePatientAgeDays(patient.birth_date, patient.age_days);
    const payload: Partial<Patient> = {
      ...patient,
      name: patient.name?.trim() || 'Paciente',
      species: patient.species || 'Canino',
      breed: patient.breed?.trim() || 'SRD',
      gender: patient.gender === 'F' ? 'F' : 'M',
      age_days: ageDays,
      tutor_name: patient.tutor_name?.trim() || 'Tutor Responsável',
      tutor_phone: patient.tutor_phone?.trim() || '',
      tutor_email: patient.tutor_email?.trim() || '',
    };

    if (patient.id) {
      return request<Patient>(`/patients/${patient.id}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    }
    return request<Patient>('/patients', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deletePatient(patientId: string): Promise<void> {
    await request(`/patients/${patientId}`, { method: 'DELETE' });
  },

  async getVets(): Promise<Vet[]> {
    const remote = await request<Vet[]>('/vets');
    return Array.isArray(remote) ? remote : [];
  },

  async createVet(payload: Omit<Vet, 'id' | 'created_at'> & { password?: string }): Promise<Vet> {
    return request<Vet>('/vets', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateVet(id: string, payload: Partial<Vet> & { password?: string }): Promise<Vet> {
    return request<Vet>(`/vets/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async deleteVet(id: string): Promise<void> {
    await request(`/vets/${id}`, { method: 'DELETE' });
  },

  async getUsers(): Promise<User[]> {
    const remote = await request<User[]>('/users');
    return Array.isArray(remote) ? remote : [];
  },

  async createUser(payload: {
    name: string;
    email: string;
    role: 'admin' | 'biomedical';
    password: string;
  }): Promise<User> {
    return request<User>('/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateUser(
    id: string,
    payload: Partial<{
      name: string;
      email: string;
      role: 'admin' | 'biomedical';
      password: string;
    }>
  ): Promise<User> {
    return request<User>(`/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async deleteUser(id: string): Promise<void> {
    await request(`/users/${id}`, { method: 'DELETE' });
  },

  async getOrders(): Promise<Order[]> {
    const remote = await request<Order[]>('/orders');
    return Array.isArray(remote) ? remote : [];
  },

  async getOrderById(orderId: string): Promise<Order> {
    return request<Order>(`/orders/${encodeURIComponent(orderId)}`);
  },

  async getVetOrders(_vetId?: string): Promise<Order[]> {
    const remote = await request<Order[]>('/vet/orders');
    return Array.isArray(remote) ? remote : [];
  },

  async getVetCollections(): Promise<CollectionRequest[]> {
    const remote = await request<CollectionRequest[]>('/vet/collections');
    return Array.isArray(remote) ? remote : [];
  },

  async getVetCatalog(): Promise<{
    price_table_name: string;
    start_date: string | null;
    end_date: string | null;
    exams: Exam[];
  }> {
    const remote = await request<any>('/vet/catalog');
    const rawExams = Array.isArray(remote?.exams) ? remote.exams : Array.isArray(remote) ? remote : [];
    return {
      price_table_name: remote?.price_table_name || 'Tabela Vigente',
      start_date: remote?.start_date || null,
      end_date: remote?.end_date || null,
      exams: rawExams.map(normalizeExam),
    };
  },

  async getVetInvoices(): Promise<Invoice[]> {
    const remote = await request<Invoice[]>('/vet/invoices');
    return Array.isArray(remote) ? remote : [];
  },

  // ==========================================
  // 8.1 FATURAMENTO / LOTES DE BOLETOS (ADMIN)
  // ==========================================
  async getInvoices(params?: { vet_id?: string; status?: string }): Promise<Invoice[]> {
    const qs = new URLSearchParams();
    if (params?.vet_id) qs.set('vet_id', params.vet_id);
    if (params?.status) qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const remote = await request<Invoice[]>(`/invoices${suffix}`);
    return Array.isArray(remote) ? remote : [];
  },

  async createInvoice(payload: {
    vet_id: string;
    order_ids: string[];
    reference_month?: string;
    period_start?: string;
    period_end?: string;
    due_date?: string;
    boleto_filename?: string;
    boleto_pdf_base64?: string;
    notes?: string;
    discount_percent?: number;
    discount_reason?: string;
    mark_as_courtesy_paid?: boolean;
  }): Promise<Invoice> {
    return request<Invoice>('/invoices', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateInvoiceBoleto(
    invoiceId: string,
    payload: { boleto_filename: string; boleto_pdf_base64: string }
  ): Promise<Invoice> {
    return request<Invoice>(`/invoices/${invoiceId}/boleto`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async markInvoiceAsPaid(invoiceId: string, paidAt?: string): Promise<Invoice> {
    return request<Invoice>(`/invoices/${invoiceId}/pay`, {
      method: 'PATCH',
      body: JSON.stringify({ paid_at: paidAt }),
    });
  },

  async cancelInvoice(invoiceId: string): Promise<Invoice> {
    return request<Invoice>(`/invoices/${invoiceId}/cancel`, {
      method: 'PATCH',
      body: JSON.stringify({}),
    });
  },

  async publishBillingReportPdf(
    payload: PublishBillingReportPdfPayload
  ): Promise<PublishBillingReportPdfResponse> {
    return request<PublishBillingReportPdfResponse>('/billing/report/publish-pdf', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  // ==========================================
  // 8.2 ORÇAMENTOS (ADMIN ONLY)
  // ==========================================
  async getQuotes(): Promise<Quote[]> {
    const remote = await request<Quote[]>('/quotes');
    return Array.isArray(remote) ? remote : [];
  },

  async createQuote(payload: {
    vet_id?: string | null;
    price_table_id?: string | null;
    client_name?: string;
    clinic_name?: string;
    phone?: string;
    email?: string;
    patient_name?: string;
    species?: string;
    valid_until?: string;
    validity_days?: number;
    notes?: string;
    status?: QuoteStatus;
    items: Array<{ exam_id: string; quantity?: number }>;
  }): Promise<Quote> {
    return request<Quote>('/quotes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateQuote(
    quoteId: string,
    payload: Partial<{
      status: QuoteStatus;
      notes: string;
      valid_until: string;
      converted_order_id: string | null;
    }>
  ): Promise<Quote> {
    return request<Quote>(`/quotes/${quoteId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async deleteQuote(quoteId: string): Promise<void> {
    await request(`/quotes/${quoteId}`, { method: 'DELETE' });
  },

  async generateQuotePdf(
    quoteId: string
  ): Promise<{ pdf_url: string; quote?: Quote }> {
    return request<{ pdf_url: string; quote?: Quote }>(`/quotes/${quoteId}/pdf`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async createOrder(payload: {
    patient: Omit<Patient, 'id'> & { id?: string };
    vet_id: string;
    price_table_id: string;
    exam_ids: string[];
    order_date: string;
    notes?: string;
  }): Promise<Order> {
    return request<Order>('/orders', {
      method: 'POST',
      body: JSON.stringify({
        patient: payload.patient,
        ...(payload.patient.id ? { patient_id: payload.patient.id } : {}),
        vet_id: payload.vet_id,
        price_table_id: payload.price_table_id,
        exam_ids: payload.exam_ids,
        order_date: payload.order_date,
        notes: payload.notes,
      }),
    });
  },

  async updateOrder(
    orderId: string,
    payload: {
      patient_id?: string;
      patient?: Omit<Patient, 'id'> | Patient;
      vet_id: string;
      price_table_id: string;
      exam_ids: string[];
      order_date?: string;
      notes?: string;
    }
  ): Promise<Order> {
    return request<Order>(`/orders/${orderId}`, {
      method: 'PUT',
      body: JSON.stringify({
        patient_id: payload.patient_id,
        vet_id: payload.vet_id,
        price_table_id: payload.price_table_id,
        exam_ids: payload.exam_ids,
        order_date: payload.order_date,
        notes: payload.notes,
      }),
    });
  },

  async deleteOrder(orderId: string): Promise<void> {
    await request<{ deleted: boolean; id: string }>(`/orders/${orderId}`, {
      method: 'DELETE',
    });
  },

  async getOrderLabels(order: Order): Promise<CollectionLabel[]> {
    const remote = await request<any>(`/orders/${order.id}/labels`);
    const list = Array.isArray(remote) ? remote : remote?.labels || [];
    const resultsByCode = new Map(
      (order.results || []).map((r) => [
        String(r.exam_code || r.exam?.code || '').trim().toUpperCase(),
        r.exam,
      ])
    );
    return list.map((lbl: any) => {
      const matchedExam = resultsByCode.get(String(lbl.exam_code || '').trim().toUpperCase());
      const reportMaterial =
        (typeof lbl.report_material === 'string' && lbl.report_material.trim()) ||
        (typeof lbl.material === 'string' && lbl.material.trim()) ||
        (typeof matchedExam?.report_material === 'string' && matchedExam.report_material.trim()) ||
        null;
      return {
        ...lbl,
        barcode: lbl.barcode || lbl.barcode_value || '',
        report_material: reportMaterial,
      };
    });
  },

  async saveExamResult(
    orderId: string,
    resultId: string,
    payload: {
      dynamic_content: Record<string, any>;
      rich_report_html?: string | null;
      attachments?: ExamAttachment[];
      reference_snapshot?: string;
      notes?: string;
    }
  ): Promise<Order> {
    return request<Order>(`/orders/${orderId}/results/${resultId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async releaseOrderReport(
    orderId: string,
    templateId?: string,
    resultId?: string,
    pdfBase64?: string
  ): Promise<Order> {
    return request<Order>(`/orders/${orderId}/release`, {
      method: 'POST',
      body: JSON.stringify({
        template_id: templateId,
        result_id: resultId,
        ...(pdfBase64 ? { pdf_base64: pdfBase64 } : {}),
      }),
    });
  },

  async publishOrderPdf(
    order: Order,
    pdfBase64?: string
  ): Promise<{
    pdf_url: string;
    exam_pdfs: Array<{ result_id: string; pdf_url: string }>;
  }> {
    return request<{
      pdf_url: string;
      exam_pdfs: Array<{ result_id: string; pdf_url: string }>;
    }>(`/orders/${order.id}/publish-pdf`, {
      method: 'POST',
      body: JSON.stringify({
        order_snapshot: order,
        ...(pdfBase64 ? { pdf_base64: pdfBase64 } : {}),
      }),
    });
  },

  // ==========================================
  // 9. DASHBOARDS OPERACIONAL E FINANCEIRO (100% BANCO DE DADOS)
  // ==========================================
  async getOperationalDashboard(): Promise<OperationalStats> {
    const remote = await request<any>('/dashboard/operational');
    const summary = remote?.summary || {};
    return {
      today_orders: Number(summary.orders_today ?? summary.total_orders ?? 0),
      total_orders: Number(summary.total_orders ?? 0),
      pending_orders: Number(summary.pending_orders ?? 0),
      in_analysis_orders: Number(summary.in_analysis_orders ?? 0),
      completed_orders: Number(summary.completed_orders ?? 0),
      pending_collections: Number(summary.pending_collections ?? 0),
      section_breakdown: Array.isArray(remote?.exams_by_section) ? remote.exams_by_section : [],
      recent_orders: Array.isArray(remote?.recent_orders) ? remote.recent_orders : [],
    };
  },

  async getFinancialDashboard(): Promise<FinancialStats> {
    const remote = await request<any>('/dashboard/financial');
    const ind = remote?.indicators || {};
    const bs = remote?.balance_sheet || {};
    const gross = Number(ind.gross_revenue ?? remote?.gross_revenue ?? bs.total_credits ?? 0);
    const totalDiscounts = Number(
      ind.total_discounts ?? remote?.total_discounts ?? bs.total_discounts ?? 0
    );
    const netRevenue = Number(
      ind.net_revenue ?? remote?.net_revenue ?? Math.max(0, Number((gross - totalDiscounts).toFixed(2)))
    );
    const costs = Number(bs.total_debits ?? 0);
    const net = Number(bs.net_balance ?? netRevenue - costs);
    const margin = Number(bs.operating_margin_percent ?? 0);

    return {
      total_revenue: netRevenue,
      monthly_revenue: netRevenue,
      gross_revenue: gross,
      total_discounts: totalDiscounts,
      net_revenue: netRevenue,
      average_ticket: Number(ind.average_ticket ?? 0),
      operational_costs: costs,
      net_margin: net,
      margin_percent: margin,
      revenue_by_table: Array.isArray(remote?.revenue_by_price_table)
        ? remote.revenue_by_price_table.map((row: any) => ({
            table_name: row.table_name || 'Tabela Padrão',
            partner: row.partner || 'Atendimento Laboratorial',
            count: Number(row.orders_count ?? row.count ?? 0),
            total: Number(row.total_revenue ?? row.total ?? 0),
          }))
        : [],
      top_exams: Array.isArray(remote?.revenue_by_exam)
        ? remote.revenue_by_exam.map((row: any) => ({
            exam_code: row.exam_code || 'EXM',
            exam_name: row.exam_name || 'Exame',
            count: Number(row.quantity ?? row.count ?? 0),
            revenue: Number(row.revenue ?? 0),
          }))
        : [],
      ledger_entries: Array.isArray(bs.entries)
        ? bs.entries.map((entry: any, idx: number) => ({
            id: `ldg-${idx + 1}`,
            date: new Date().toISOString().slice(0, 10),
            description: entry.category || 'Lançamento',
            type: entry.type === 'credit' ? 'entrada' : 'saida',
            category: bs.period || 'Operacional',
            amount: Number(entry.amount ?? 0),
          }))
        : [],
    };
  },
};
