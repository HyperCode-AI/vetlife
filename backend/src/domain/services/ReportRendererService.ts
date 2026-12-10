import { Exam, ExamReference, ExamResult, Order, Patient, ReportTemplate, Signature, Vet } from '../entities';

/**
 * Decodifica entidades HTML comuns, incluindo &nbsp; e &nbsp malformado sem ponto e vírgula.
 */
export function decodeHtmlEntities(str: string): string {
  return String(str || '')
    .replace(/&amp;nbsp;?/gi, ' ')
    .replace(/&nbsp;?/gi, ' ')
    .replace(/&#160;?/gi, ' ')
    .replace(/&#x0*a0;?/gi, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&#x27;/gi, "'")
    .replace(/&amp;/gi, '&');
}

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Converte controles de formulário HTML (<input>, <textarea>, <select>) em texto puro
 * (ou remove se vazios) e remove botões/scripts/estilos.
 */
export function stripFormControlsToText(html: string): string {
  let out = String(html || '');

  // Remove <script>, <style> e <button> completamente
  out = out
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<button\b[^>]*>[\s\S]*?<\/button>/gi, '');

  // <textarea>...</textarea> -> conteúdo interno como texto puro
  out = out.replace(/<textarea\b[^>]*>([\s\S]*?)<\/textarea>/gi, (_match, inner: string) => {
    const text = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    return text ? escapeHtml(text) : '';
  });

  // <select>...</select> -> texto da <option selected> (ou vazio se nenhuma selecionada)
  out = out.replace(/<select\b[^>]*>([\s\S]*?)<\/select>/gi, (_match, inner: string) => {
    const selectedMatch = inner.match(
      /<option\b[^>]*\bselected\b[^>]*>([\s\S]*?)<\/option>/i
    );
    if (!selectedMatch) return '';
    const text = decodeHtmlEntities(selectedMatch[1].replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    return text ? escapeHtml(text) : '';
  });

  // <input ...> -> atributo value como texto puro (exceto hidden/button/submit/reset/checkbox/radio)
  out = out.replace(/<input\b([^>]*)\/?>/gi, (_match, attrs: string) => {
    const typeMatch = attrs.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const inputType = (typeMatch?.[1] || typeMatch?.[2] || typeMatch?.[3] || 'text').toLowerCase();
    if (['hidden', 'submit', 'button', 'reset', 'checkbox', 'radio', 'image', 'file'].includes(inputType)) {
      return '';
    }
    const valMatch = attrs.match(/\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawVal = valMatch?.[1] ?? valMatch?.[2] ?? valMatch?.[3] ?? '';
    const text = decodeHtmlEntities(rawVal).replace(/\s+/g, ' ').trim();
    return text ? escapeHtml(text) : '';
  });

  return out;
}

/**
 * Sanitiza fragmentos HTML de laudos/referências removendo controles de formulário,
 * linhas <tr> vazias, blocos <p>/<div> vazios, múltiplos <br> e decodificando &nbsp;?.
 */
export function sanitizeReportHtmlFragment(html: string): string {
  let out = stripFormControlsToText(String(html || ''));

  // Decodifica &nbsp; / &nbsp malformado / &#160; para espaço simples
  out = out
    .replace(/&amp;nbsp;?/gi, ' ')
    .replace(/&nbsp;?/gi, ' ')
    .replace(/&#160;?/gi, ' ')
    .replace(/&#x0*a0;?/gi, ' ')
    .replace(/\u00a0/g, ' ');

  // Remove linhas <tr> cujas células não possuem conteúdo visível
  out = out.replace(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi, (match, inner: string) => {
    if (/<img\b/i.test(inner)) return match;
    const visibleText = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, '')
      .trim();
    return visibleText ? match : '';
  });

  // Remove blocos <p> e <div> vazios (várias passadas para elementos aninhados)
  for (let pass = 0; pass < 3; pass++) {
    const next = out.replace(/<(p|div)\b[^>]*>([\s\S]*?)<\/\1>/gi, (match, _tag: string, inner: string) => {
      if (/<(img|hr|table|svg)\b/i.test(inner)) return match;
      const visibleText = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, '')
        .trim();
      return visibleText ? match : '';
    });
    if (next === out) break;
    out = next;
  }

  // Colapsa múltiplos <br> consecutivos em um único <br/>
  out = out.replace(/(?:<br\s*\/?>\s*){2,}/gi, '<br/>');

  // Remove <br/> soltos logo no início ou fim de células/blocos
  out = out
    .replace(/(<(?:td|th|p|div)\b[^>]*>)\s*(?:<br\s*\/?>\s*)+/gi, '$1')
    .replace(/(?:\s*<br\s*\/?>)+\s*(<\/(?:td|th|p|div)>)/gi, '$1');

  return out.trim();
}

const DESCRIPTIVE_FIELD_PATTERNS: RegExp[] = [
  /^obs(?:ervac(?:ao|oes))?\b/,
  /\bobservac(?:ao|oes)\b/,
  /^nota(?:s)?\b/,
  /\bnota\s+tecnica\b/,
  /^comentario(?:s)?\b/,
  /^conclusao\b/,
  /^interpretacao\b/,
  /^morfologia\b/,
  /^descricao\b/,
  /^laudo\b/,
  /^material\b/,
  /^metodo(?:logia)?\b/,
  /^protocolo\b/,
];

const PARAMETER_STOP_WORDS = new Set([
  'de',
  'da',
  'do',
  'dos',
  'das',
  'em',
  'para',
  'com',
  'por',
  'no',
  'na',
  'total',
  'totais',
  'serica',
  'serico',
  'relativo',
  'relativos',
  'absoluto',
  'absolutos',
  'contagem',
  'pesquisa',
  'teste',
  'rapido',
  'exame',
  'perfil',
  'valor',
  'valores',
  'referencia',
]);

export const PARAMETER_ALIAS_GROUPS: string[][] = [
  ['eritrocitos', 'eritrocito', 'hemacias', 'hemacia', 'rbc', 'globulos vermelhos', 'serie vermelha'],
  ['hemoglobina', 'hb', 'hgb'],
  ['hematocrito', 'ht', 'hct', 'vg', 'volume globular'],
  ['vcm', 'volume corpuscular medio'],
  ['hcm', 'hemoglobina corpuscular media'],
  ['chcm', 'concentracao de hemoglobina corpuscular media'],
  ['rdw', 'amplitude de distribuicao eritrocitaria'],
  ['plaquetas', 'plaqueta', 'plt', 'trombocitos', 'contagem de plaquetas'],
  ['leucocitos totais', 'leucocitos', 'leucocito', 'wbc', 'globulos brancos'],
  ['bastonetes', 'bastonete', 'neutrofilos bastonetes', 'neutrofilos em bastao'],
  ['segmentados', 'segmentado', 'neutrofilos segmentados', 'neutrofilos'],
  ['linfocitos', 'linfocito'],
  ['monocitos', 'monocito'],
  ['eosinofilos', 'eosinofilo'],
  ['basofilos', 'basofilo'],
  ['proteinas plasmaticas', 'proteina plasmatica', 'proteinas plasmaticas totais', 'ppt', 'pt plasmatica'],
  ['proteinas totais', 'proteina total', 'proteinas sericas', 'pt'],
  ['alt', 'tgp', 'alt tgp', 'alanina aminotransferase'],
  ['ast', 'tgo', 'ast tgo', 'aspartato aminotransferase'],
  ['fosfatase alcalina', 'fa', 'fal', 'alp'],
  ['ggt', 'gama gt', 'gama glutamil transferase'],
  ['creatinina', 'creatinina serica', 'creat'],
  ['ureia', 'ureia serica', 'bun'],
  ['albumina', 'alb'],
  ['globulina', 'globulinas', 'glob'],
  ['glicose', 'glicemia', 'glu'],
  ['colesterol', 'colesterol total'],
  ['triglicerides', 'triglicerideos'],
  ['bilirrubina total', 'bt'],
  ['bilirrubina direta', 'bd'],
  ['bilirrubina indireta', 'bi'],
  ['amilase', 'amy'],
  ['lipase', 'lip'],
  ['fosforo', 'p'],
  ['calcio', 'calcio total', 'ca'],
  ['calcio ionico', 'ca ionico'],
  ['sodio', 'na'],
  ['potassio', 'k'],
  ['cloro', 'cloretos', 'cl'],
  ['magnesio', 'mg'],
  ['sdma'],
  ['frutosamina'],
  ['reticulocitos', 'reticulocito'],
  ['fibrinogenio', 'fibrinogenio plasmatico'],
  ['t4 total', 'tiroxina total'],
  ['t4 livre', 'tiroxina livre'],
  ['tsh', 'tsh canino', 'tsh felino'],
  ['cortisol basal', 'cortisol'],
  ['relacao up c', 'upc', 'relacao proteina creatinina urinaria'],
];

/**
 * Normaliza rótulos/chaves de parâmetros removendo acentos, pontos de siglas (V.C.M. -> vcm)
 * e pontuação/barras com ou sem espaços (ALT/ TGP -> alt tgp, ALT/TGP -> alt tgp).
 */
export function normalizeParameterKey(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/[\/\\()[\]_\-–—,:;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Identifica campos descritivos ou de observação (ex.: Observação Eritrograma,
 * Observação Leucograma, Material, Método, Conclusão) que nunca devem receber
 * faixas numéricas de referência nem vazar o bloco do perfil.
 */
export function isDescriptiveOrObservationField(fieldName: string, fieldLabel: string): boolean {
  const normKey = normalizeParameterKey(fieldName);
  const normLabel = normalizeParameterKey(fieldLabel);
  return DESCRIPTIVE_FIELD_PATTERNS.some((rx) => rx.test(normKey) || rx.test(normLabel));
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholePhrase(haystack: string, phrase: string): boolean {
  if (!haystack || !phrase) return false;
  if (haystack === phrase) return true;
  const rx = new RegExp(`(?:^|\\s)${escapeRegExp(phrase)}(?:$|\\s)`);
  return rx.test(haystack);
}

function expandAliasesForTerm(normTerm: string): string[] {
  if (!normTerm) return [];
  const expanded = new Set<string>([normTerm]);
  for (const group of PARAMETER_ALIAS_GROUPS) {
    const matched = group.some(
      (alias) =>
        normTerm === alias ||
        (alias.length >= 3 && containsWholePhrase(normTerm, alias))
    );
    if (matched) {
      for (const alias of group) {
        expanded.add(alias);
      }
    }
  }
  return Array.from(expanded);
}

function scoreHeaderMatch(
  fieldName: string,
  fieldLabel: string,
  candidateHeader: string
): number {
  const normHeader = normalizeParameterKey(candidateHeader);
  if (!normHeader) return 0;

  const normLabel = normalizeParameterKey(fieldLabel);
  const normKey = normalizeParameterKey(fieldName);

  // Evita cruzar Proteína Plasmática com Proteína Total por token genérico "proteina"
  const fieldWantsPlasmatica =
    normLabel.includes('plasmatica') || normKey.includes('plasmatica') || containsWholePhrase(normLabel, 'ppt');
  const headerIsTotalNonPlasmatica =
    (normHeader.includes('proteina') && (normHeader.includes('total') || normHeader.includes('seric'))) &&
    !normHeader.includes('plasmatica');
  if (fieldWantsPlasmatica && headerIsTotalNonPlasmatica) {
    return 0;
  }

  const fieldWantsRel = /\b(rel|%)\b/.test(fieldName.toLowerCase()) || fieldLabel.includes('%');
  const fieldWantsAbs = /\b(abs|mm3|mm³|ul|µl)\b/.test(`${fieldName} ${fieldLabel}`.toLowerCase());
  const headerHasPct = candidateHeader.includes('%') || /\brel\b/i.test(candidateHeader);
  const headerHasAbs = /mm[3³]|\/ul|\/µl|\babs\b/i.test(candidateHeader);

  let unitBonus = 0;
  if (fieldWantsRel && headerHasPct) unitBonus = 15;
  else if (fieldWantsAbs && headerHasAbs) unitBonus = 15;
  else if (fieldWantsRel && headerHasAbs && !headerHasPct) unitBonus = -12;
  else if (fieldWantsAbs && headerHasPct && !headerHasAbs) unitBonus = -12;

  if (normHeader === normLabel || normHeader === normKey) {
    return 100 + unitBonus;
  }

  const fieldAliases = new Set<string>([
    ...expandAliasesForTerm(normLabel),
    ...expandAliasesForTerm(normKey),
  ]);

  for (const alias of fieldAliases) {
    if (normHeader === alias) {
      return 92 + unitBonus;
    }
  }

  for (const alias of fieldAliases) {
    if (alias.length >= 2 && containsWholePhrase(normHeader, alias)) {
      // Evita match espúrio de sigla de 1 letra como "p" ou "k" dentro de frase genérica
      if (alias.length === 1 && normHeader !== alias) continue;
      return (alias.length >= 4 ? 82 : 76) + unitBonus;
    }
  }

  // Fallback por tokens significativos (mínimo 4 caracteres, sem stop words)
  const labelTokens = normLabel
    .split(' ')
    .filter((t) => t.length >= 4 && !PARAMETER_STOP_WORDS.has(t));
  const keyTokens = normKey
    .split(' ')
    .filter((t) => t.length >= 4 && !PARAMETER_STOP_WORDS.has(t));
  const headerTokens = new Set(
    normHeader.split(' ').filter((t) => t.length >= 4 && !PARAMETER_STOP_WORDS.has(t))
  );

  const significantTokens = Array.from(new Set([...labelTokens, ...keyTokens]));
  if (significantTokens.length > 0 && headerTokens.size > 0) {
    const overlap = significantTokens.filter(
      (tok) => headerTokens.has(tok) || Array.from(headerTokens).some((ht) => ht.startsWith(tok) || tok.startsWith(ht))
    );
    if (overlap.length > 0) {
      return 55 + Math.min(15, overlap.length * 5) + unitBonus;
    }
  }

  return 0;
}

/**
 * Verifica se um rótulo/nome de parâmetro de referência casa com um campo de exame.
 */
export function matchesParameterName(
  fieldName: string,
  fieldLabel: string,
  candidateName: string
): boolean {
  if (isDescriptiveOrObservationField(fieldName, fieldLabel)) return false;
  return scoreHeaderMatch(fieldName, fieldLabel, candidateName) >= 55;
}

function splitSegmentHeaderAndValue(seg: string): { header: string; value: string; hasExplicitSeparator: boolean } {
  const colonIdx = seg.indexOf(':');
  if (colonIdx !== -1) {
    return {
      header: seg.slice(0, colonIdx).trim(),
      value: seg.slice(colonIdx + 1).trim(),
      hasExplicitSeparator: true,
    };
  }

  // Suporta formatos sem dois-pontos como "ALT/TGP - 21 - 102 U/L" ou "CREATININA 0,5 - 1,5 mg/dL"
  const dashNumMatch = seg.match(/^([A-Za-zÀ-ÿ0-9./()\s%µ³]+?)\s+[-–—]\s+((?:[<>≤≥]?\s*\d|ate|até|menor|maior|nao|não|negativo|ausente).*)$/i);
  if (dashNumMatch) {
    return {
      header: dashNumMatch[1].trim(),
      value: dashNumMatch[2].trim(),
      hasExplicitSeparator: true,
    };
  }

  const spaceNumMatch = seg.match(/^([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ./()\s%µ³]*?)\s+((?:[<>≤≥]\s*)?\d[\d.,]*\s*(?:a|ate|até|-|–|—|\s).*)$/i);
  if (spaceNumMatch) {
    return {
      header: spaceNumMatch[1].trim(),
      value: spaceNumMatch[2].trim(),
      hasExplicitSeparator: true,
    };
  }

  return {
    header: seg.trim(),
    value: seg.trim(),
    hasExplicitSeparator: false,
  };
}

/**
 * Extrai referência específica por parâmetro a partir do reference_snapshot
 * (e opcionalmente matched_references individuais) para exibição Lado a Lado
 * com o resultado obtido, sem jamais vazar o bloco inteiro em campos não casados
 * ou campos descritivos/observação.
 */
export function resolveSideBySideReference(
  fieldName: string,
  fieldLabel: string,
  referenceSnapshot?: string,
  matchedReferences?: ExamReference[]
): string {
  if (isDescriptiveOrObservationField(fieldName, fieldLabel)) {
    return '—';
  }

  // 1. Prioriza referências individuais casadas pelo parameter_name (ex.: ALT/TGP, CREATININA)
  if (Array.isArray(matchedReferences) && matchedReferences.length > 0) {
    let bestIndividualScore = 0;
    let bestIndividualValue = '';

    for (const ref of matchedReferences) {
      const paramName = String(ref?.parameter_name || '').trim();
      const content = String(ref?.reference_text_content || '').trim();
      if (!paramName || !content) continue;
      // Só trata como referência individual direta quando o conteúdo não é um bloco multi-parâmetro
      const isMultiSegment = /[|\n;]/.test(content);
      if (isMultiSegment) continue;

      const score = scoreHeaderMatch(fieldName, fieldLabel, paramName);
      if (score >= 55 && score > bestIndividualScore) {
        bestIndividualScore = score;
        const { header, value, hasExplicitSeparator } = splitSegmentHeaderAndValue(content);
        bestIndividualValue =
          hasExplicitSeparator && scoreHeaderMatch(fieldName, fieldLabel, header) >= 55
            ? value || content
            : content;
      }
    }

    if (bestIndividualValue) {
      return bestIndividualValue;
    }
  }

  const withoutControls = stripFormControlsToText(String(referenceSnapshot || ''));
  const raw = decodeHtmlEntities(
    withoutControls
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(td|th)>\s*<(td|th)\b[^>]*>/gi, ': ')
      .replace(/<\/(p|div|li|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\[[^\]]*\]/g, '\n')
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\r?\n\s*/g, '\n')
    .trim();

  if (!raw) return '—';

  const segments = raw
    .split(/\||;|\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) {
    return '—';
  }

  if (segments.length === 1) {
    const parsed = splitSegmentHeaderAndValue(segments[0]);
    if (parsed.hasExplicitSeparator) {
      if (scoreHeaderMatch(fieldName, fieldLabel, parsed.header) >= 55) {
        return parsed.value || '—';
      }
      // Se o segmento único tem um cabeçalho explícito de OUTRO parâmetro conhecido, não vazar
      const headerMatchesOtherKnownParam = PARAMETER_ALIAS_GROUPS.some((group) =>
        group.some((alias) => alias.length >= 3 && containsWholePhrase(normalizeParameterKey(parsed.header), alias))
      );
      if (headerMatchesOtherKnownParam) {
        return '—';
      }
    }
    return segments[0];
  }

  let bestScore = 0;
  let bestValue = '';

  for (const seg of segments) {
    const { header, value, hasExplicitSeparator } = splitSegmentHeaderAndValue(seg);
    const score = scoreHeaderMatch(fieldName, fieldLabel, header);
    if (score >= 55 && score > bestScore) {
      bestScore = score;
      bestValue = hasExplicitSeparator ? value || '—' : seg;
    }
  }

  if (bestValue) {
    return bestValue;
  }

  // NUNCA vazar o bloco inteiro multi-linha quando o parâmetro não tem correspondência
  return '—';
}

/**
 * Converte valores de referência separados por "|" ou quebras de linha em linhas HTML (<br/>),
 * preservando cabeçalhos entre colchetes [...] em linha própria.
 */
export function formatReferenceLinesHtml(raw: string): string {
  const withoutControls = stripFormControlsToText(String(raw || ''));
  const stripped = decodeHtmlEntities(
    withoutControls
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  ).trim();

  if (!stripped) return '—';

  const normalized = stripped.replace(/\[([^\]]+)\]/g, (_match, inner: string) => {
    const cleanedInner = inner
      .split('|')
      .map((part) => part.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join(' • ');
    return cleanedInner ? `[${cleanedInner}]\n` : '';
  });

  const lines = normalized
    .split(/\||\r?\n/)
    .map((segment) => segment.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  if (lines.length === 0) return '—';

  return lines.map((line) => escapeHtml(line)).join('<br/>');
}

/**
 * Renders active signatures (max 6) in max 2 centered rows of max 3 equal columns.
 * Image-only (no duplicate text name or border-top line) since uploaded PNGs already
 * include the handwritten signature, full name, and CRBM/CRMV.
 */
export function buildSignaturesBlockHtml(signatures?: Signature[]): string {
  if (!Array.isArray(signatures) || signatures.length === 0) {
    return '';
  }

  const active = [...signatures]
    .filter((s) => s && s.is_active && typeof s.image_data_url === 'string' && s.image_data_url.trim().length > 0)
    .sort((a, b) => {
      const orderDiff = Number(a.display_order ?? 0) - Number(b.display_order ?? 0);
      if (orderDiff !== 0) return orderDiff;
      return String(a.created_at || '').localeCompare(String(b.created_at || ''));
    })
    .slice(0, 6);

  if (active.length === 0) {
    return '';
  }

  const rows: Signature[][] = [];
  rows.push(active.slice(0, 3));
  if (active.length > 3) {
    rows.push(active.slice(3, 6));
  }

  const renderRow = (row: Signature[]): string => {
    const colWidth = (100 / row.length).toFixed(4).replace(/\.?0+$/, '');
    const cells = row
      .map((sig) => {
        const src = escapeHtml(sig.image_data_url.trim());
        const alt = escapeHtml(sig.name || 'Assinatura');
        return `<td style="width:${colWidth}%;text-align:center;vertical-align:middle;padding:6px 10px;"><img src="${src}" alt="${alt}" style="max-height:76px;max-width:220px;width:auto;height:auto;object-fit:contain;display:inline-block;margin:0 auto;" /></td>`;
      })
      .join('');
    return `<table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-top:12px;"><tr>${cells}</tr></table>`;
  };

  return `<div class="vetlife-signatures-block" style="margin-top:18px;margin-bottom:8px;">${rows
    .map(renderRow)
    .join('')}</div>`;
}

export interface HemogramaAlignedRow {
  kind: 'section' | 'data' | 'observation';
  label: string;
  valueText?: string;
  absoluteText?: string;
  referenceText?: string;
}

const HEMOGRAMA_DIFF_PAIRS: Array<{ relKey: string; absKey: string; label: string }> = [
  { relKey: 'bastonetes_rel', absKey: 'bastonetes_abs', label: 'Bastonetes' },
  { relKey: 'segmentados_rel', absKey: 'segmentados_abs', label: 'Segmentados' },
  { relKey: 'linfocitos_rel', absKey: 'linfocitos_abs', label: 'Linfócitos' },
  { relKey: 'monocitos_rel', absKey: 'monocitos_abs', label: 'Monócitos' },
  { relKey: 'eosinofilos_rel', absKey: 'eosinofilos_abs', label: 'Eosinófilos' },
  { relKey: 'basofilos_rel', absKey: 'basofilos_abs', label: 'Basófilos' },
];

const MATERIAL_DYNAMIC_KEYS = new Set(['material', 'amostra', 'material_analisado']);
const METHOD_DYNAMIC_KEYS = new Set(['metodo', 'metodologia']);

export function isMaterialOrMethodKey(key: string): boolean {
  const norm = normalizeParameterKey(key).replace(/\s+/g, '_');
  return MATERIAL_DYNAMIC_KEYS.has(norm) || METHOD_DYNAMIC_KEYS.has(norm);
}

/**
 * Precedência única para Material e Método do laudo (ZERO hardcoded):
 * 1. Override pontual no resultado (`dynamic_content.material`/`amostra` e `metodo`/`metodologia`),
 * 2. Cadastro do exame (`exam.report_material` e `exam.report_method`),
 * 3. Vazio (não renderiza linha quando ausente).
 */
export function resolveExamReportMaterialAndMethod(
  exam: Pick<Exam, 'report_material' | 'report_method'> | undefined,
  dynamicContent: Record<string, unknown> | undefined
): { material: string; method: string } {
  let overrideMaterial = '';
  let overrideMethod = '';

  for (const [k, rawVal] of Object.entries(dynamicContent || {})) {
    if (rawVal === undefined || rawVal === null) continue;
    const strVal = String(rawVal).trim();
    if (!strVal) continue;
    const norm = normalizeParameterKey(k).replace(/\s+/g, '_');
    if (!overrideMaterial && MATERIAL_DYNAMIC_KEYS.has(norm)) {
      overrideMaterial = strVal;
    } else if (!overrideMethod && METHOD_DYNAMIC_KEYS.has(norm)) {
      overrideMethod = strVal;
    }
  }

  const examMaterial =
    typeof exam?.report_material === 'string' ? exam.report_material.trim() : '';
  const examMethod =
    typeof exam?.report_method === 'string' ? exam.report_method.trim() : '';

  return {
    material: overrideMaterial || examMaterial,
    method: overrideMethod || examMethod,
  };
}

export function isHemogramaStructuredExam(
  exam: Pick<Exam, 'name' | 'code' | 'input_fields'> | undefined,
  dynamicContent: Record<string, unknown>
): boolean {
  const filledKeys = new Set<string>(
    Object.entries(dynamicContent || {})
      .filter(([k, v]) => k !== '__rich_report_html__' && v !== undefined && v !== null && String(v).trim() !== '')
      .map(([k]) => k)
  );
  const hasFilledEritro =
    filledKeys.has('eritrocitos') ||
    filledKeys.has('hemoglobina') ||
    filledKeys.has('hematocrito');
  const hasFilledLeuco =
    filledKeys.has('bastonetes_rel') ||
    filledKeys.has('segmentados_rel') ||
    filledKeys.has('linfocitos_rel') ||
    filledKeys.has('leucocitos_totais');
  const hasBiochemKeys =
    filledKeys.has('alt_tgp') ||
    filledKeys.has('fosfatase_alcalina') ||
    filledKeys.has('creatinina') ||
    filledKeys.has('ureia') ||
    filledKeys.has('ast_tgo') ||
    filledKeys.has('ggt') ||
    filledKeys.has('glicose') ||
    filledKeys.has('colesterol');

  // Nunca classificar painel bioquímico/check-up como Hemograma puro apenas pelo nome
  if (hasBiochemKeys && !hasFilledEritro) {
    return false;
  }

  if (hasFilledEritro && hasFilledLeuco) {
    return true;
  }

  const normCode = String(exam?.code || '').trim().toUpperCase();
  const isPureHemoCode = normCode === '057' || normCode === '200' || normCode === 'HEMO-01';
  return isPureHemoCode && hasFilledEritro;
}

/**
 * Monta as linhas alinhadas do Hemograma Completo agrupadas por Eritrograma,
 * Plaquetas, Leucograma (% + /mm³ em coluna própria) e Proteína Plasmática,
 * mantendo todos os resultados principais alinhados na mesma coluna vertical.
 */
export function buildHemogramaAlignedRows(params: {
  fields: Array<{ field_name: string; field_label?: string; unit?: string }>;
  dynamicContent: Record<string, string | number | boolean>;
  referenceSnapshot?: string;
  matchedReferences?: ExamReference[];
}): HemogramaAlignedRow[] {
  const { fields, dynamicContent, referenceSnapshot, matchedReferences } = params;
  const fieldByName = new Map(fields.map((f) => [f.field_name, f]));
  const isNonEmpty = (v: unknown): boolean =>
    v !== undefined && v !== null && String(v).trim() !== '';

  const consumed = new Set<string>(['__rich_report_html__']);
  for (const k of Object.keys(dynamicContent || {})) {
    if (isMaterialOrMethodKey(k)) {
      consumed.add(k);
    }
  }
  const rows: HemogramaAlignedRow[] = [];

  const getFieldValue = (key: string): string | null => {
    if (!Object.prototype.hasOwnProperty.call(dynamicContent, key)) return null;
    const raw = dynamicContent[key];
    if (!isNonEmpty(raw)) return null;
    consumed.add(key);
    const meta = fieldByName.get(key);
    const unit = meta?.unit ? ` ${meta.unit}` : '';
    return `${String(raw).trim()}${unit}`;
  };

  const getFieldLabel = (key: string, fallback: string): string =>
    fieldByName.get(key)?.field_label || fallback;

  const pushSingleDataRow = (key: string, fallbackLabel: string, defaultUnit = '') => {
    if (!Object.prototype.hasOwnProperty.call(dynamicContent, key)) return;
    const raw = dynamicContent[key];
    if (!isNonEmpty(raw)) return;
    consumed.add(key);
    const meta = fieldByName.get(key);
    const label = meta?.field_label || fallbackLabel;
    const unitStr = meta?.unit ?? defaultUnit;
    const rawStr = String(raw).trim();
    const valueText = unitStr && !rawStr.includes(unitStr) ? `${rawStr} ${unitStr}` : rawStr;
    const refText = resolveSideBySideReference(key, label, referenceSnapshot, matchedReferences);
    rows.push({
      kind: isDescriptiveOrObservationField(key, label) ? 'observation' : 'data',
      label,
      valueText,
      absoluteText: '',
      referenceText: refText,
    });
  };

  // 1. Eritrograma
  const eritroKeys: Array<[string, string, string]> = [
    ['eritrocitos', 'Hemácias', '/mm³'],
    ['hemoglobina', 'Hemoglobina', 'g/dL'],
    ['hematocrito', 'Hematócrito', '%'],
    ['vcm', 'V.C.M.', 'fL'],
    ['hcm', 'H.C.M', 'Pg'],
    ['chcm', 'C.H.C.M.', '%'],
    ['rdw', 'R.D.W.', '%'],
  ];
  const hasAnyEritro =
    eritroKeys.some(([k]) => isNonEmpty(dynamicContent[k])) ||
    isNonEmpty(dynamicContent.observacao_eritrograma);
  if (hasAnyEritro) {
    rows.push({ kind: 'section', label: 'ERITROGRAMA' });
    for (const [k, lbl, unit] of eritroKeys) {
      pushSingleDataRow(k, lbl, unit);
    }
    pushSingleDataRow('observacao_eritrograma', 'Observação Eritrograma', '');
  }

  // 2. Plaquetas
  if (isNonEmpty(dynamicContent.plaquetas)) {
    rows.push({ kind: 'section', label: 'PLAQUETAS' });
    pushSingleDataRow('plaquetas', 'Plaquetas', '/mm³');
  }

  // 3. Leucograma
  const hasAnyLeuco =
    isNonEmpty(dynamicContent.leucocitos_totais) ||
    HEMOGRAMA_DIFF_PAIRS.some(
      (p) => isNonEmpty(dynamicContent[p.relKey]) || isNonEmpty(dynamicContent[p.absKey])
    ) ||
    isNonEmpty(dynamicContent.observacao_leucograma);

  if (hasAnyLeuco) {
    rows.push({ kind: 'section', label: 'LEUCOGRAMA' });
    pushSingleDataRow('leucocitos_totais', 'Leucócitos Totais', '/mm³');

    for (const pair of HEMOGRAMA_DIFF_PAIRS) {
      const hasRel = isNonEmpty(dynamicContent[pair.relKey]);
      const hasAbs = isNonEmpty(dynamicContent[pair.absKey]);
      if (!hasRel && !hasAbs) continue;

      const relVal = hasRel ? getFieldValue(pair.relKey) || '' : '';
      const absVal = hasAbs ? getFieldValue(pair.absKey) || '' : '';
      const relRef = resolveSideBySideReference(
        pair.relKey,
        getFieldLabel(pair.relKey, `${pair.label} (%)`),
        referenceSnapshot,
        matchedReferences
      );
      const absRef = resolveSideBySideReference(
        pair.absKey,
        getFieldLabel(pair.absKey, `${pair.label} (/mm³)`),
        referenceSnapshot,
        matchedReferences
      );
      let combinedRef = relRef;
      if (relRef === '—' && absRef !== '—') {
        combinedRef = absRef;
      } else if (relRef !== '—' && absRef !== '—' && relRef !== absRef) {
        combinedRef = `${relRef} | ${absRef}`;
      }

      rows.push({
        kind: 'data',
        label: pair.label,
        valueText: relVal || '—',
        absoluteText: absVal,
        referenceText: combinedRef,
      });
    }

    pushSingleDataRow('observacao_leucograma', 'Observação Leucograma', '');
  }

  // 4. Proteína Plasmática
  if (isNonEmpty(dynamicContent.proteinas_plasmaticas)) {
    rows.push({ kind: 'section', label: 'PROTEÍNA PLASMÁTICA' });
    pushSingleDataRow('proteinas_plasmaticas', 'Proteínas Plasmáticas', 'g/dL');
  }

  // 5. Demais campos (ex.: Material, Método ou campos extras)
  for (const f of fields) {
    if (consumed.has(f.field_name)) continue;
    if (isNonEmpty(dynamicContent[f.field_name])) {
      pushSingleDataRow(f.field_name, f.field_label || f.field_name, f.unit || '');
    }
  }
  for (const [k, v] of Object.entries(dynamicContent || {})) {
    if (consumed.has(k)) continue;
    if (isNonEmpty(v)) {
      pushSingleDataRow(k, k, '');
    }
  }

  return rows;
}

/**
 * Repara templates legados/persistidos onde o título "Identificação do Paciente"
 * ficou vazio no topo (logo antes de "Resultados Analíticos") enquanto os parágrafos
 * com Paciente/Tutor e Médico(a) Veterinário(a) Solicitante foram deslocados para baixo
 * (ex.: após "Valores de Referência").
 */
export function normalizePatientIdentificationOrder(html: string): string {
  const input = String(html || '');
  if (!input) return input;

  const headingMatch = input.match(
    /(<h[1-6]\b[^>]*>[\s\S]*?Identifica[cç][aã]o\s+do\s+Paciente[\s\S]*?<\/h[1-6]>|<(div|p)\b[^>]*>\s*(?:<strong\b[^>]*>)?\s*Identifica[cç][aã]o\s+do\s+Paciente\s*(?:<\/strong>)?\s*<\/\2>)/i
  );
  if (!headingMatch || headingMatch.index === undefined) {
    return input;
  }

  const headingEnd = headingMatch.index + headingMatch[0].length;
  const afterHeading = input.slice(headingEnd);

  // Localiza onde começa a seção de Resultados
  const resultsMatch = afterHeading.match(
    /(<h[1-6]\b[^>]*>[\s\S]*?Resultado(?:s|\(s\))?[\s\S]*?<\/h[1-6]>|<div\b[^>]*>[\s\S]{0,120}?RESULTADO\(S\)[\s\S]{0,40}?<\/div>|\{\{resultados\}\})/i
  );
  if (!resultsMatch || resultsMatch.index === undefined) {
    return input;
  }

  const betweenHeadingAndResults = afterHeading.slice(0, resultsMatch.index);
  const betweenPlain = decodeHtmlEntities(betweenHeadingAndResults.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

  // Se já existem dados de paciente/tutor/solicitante logo abaixo do título, não mexer
  if (
    /\{\{paciente\}\}|paciente\s*:|animal\s*:|tutor\s*:/i.test(betweenHeadingAndResults) ||
    /paciente\s*:|animal\s*:/i.test(betweenPlain)
  ) {
    return input;
  }

  // Procura blocos <p> ou <div> folha deslocados após a seção de Resultados
  const tailStartOffset = headingEnd + resultsMatch.index;
  const tail = input.slice(tailStartOffset);
  const extractedBlocks: string[] = [];

  const isMisplacedPatientOrVetBlock = (blockHtml: string): boolean => {
    if (/<table\b|\{\{resultados\}\}|\{\{referencias\}\}|\{\{assinaturas\}\}/i.test(blockHtml)) {
      return false;
    }
    const plain = decodeHtmlEntities(blockHtml.replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    if (!plain || plain.length > 420) return false;

    const hasPatientTagOrLabel =
      /\{\{paciente\}\}/i.test(blockHtml) ||
      /(?:^|\b)paciente\s*:/i.test(plain);
    const hasVetTagOrLabel =
      /\{\{veterinario\}\}/i.test(blockHtml) ||
      /m[eé]dico\(a\)\s+veterin[aá]rio\(a\)\s+solicitante\s*:|veterin[aá]rio\(a\)\s+solicitante\s*:|m\.?\s*v\.?\s+solicitante\s*:/i.test(
        plain
      );

    return hasPatientTagOrLabel || hasVetTagOrLabel;
  };

  // Remove apenas blocos <p>...</p> ou <div>...</div> sem outros blocos aninhados que contenham dados do paciente/solicitante
  const cleanedTail = tail.replace(
    /<(p|div)\b[^>]*>(?:(?!<(?:p|div|table|section)\b)[\s\S])*?<\/\1>/gi,
    (match) => {
      if (isMisplacedPatientOrVetBlock(match)) {
        extractedBlocks.push(match);
        return '';
      }
      return match;
    }
  );

  if (extractedBlocks.length === 0) {
    return input;
  }

  return (
    input.slice(0, headingEnd) +
    '\n' +
    extractedBlocks.join('\n') +
    betweenHeadingAndResults +
    cleanedTail
  );
}

/**
 * SRP & OCP: Domain service responsible for HU-05
 * Renders dynamic report templates replacing tags like {{logo}}, {{paciente}}, {{protocolo}}, {{resultados}}, {{referencias}}, {{assinaturas}}.
 */
export class ReportRendererService {
  public renderExamResultHtml(params: {
    template: ReportTemplate;
    order: Order;
    patient: Patient;
    vet: Vet;
    exam: Exam;
    result: ExamResult;
    signatures?: Signature[];
  }): string {
    const { template, order, patient, vet, exam, result, signatures } = params;

    const rawRichHtml =
      typeof result.rich_report_html === 'string' && result.rich_report_html.trim().length > 0
        ? result.rich_report_html.trim()
        : typeof result.dynamic_content?.__rich_report_html__ === 'string' &&
            String(result.dynamic_content.__rich_report_html__).trim().length > 0
          ? String(result.dynamic_content.__rich_report_html__).trim()
          : '';

    const visibleEntries = Object.entries(result.dynamic_content || {}).filter(
      ([key]) => key !== '__rich_report_html__'
    );

    const isHemograma =
      !rawRichHtml &&
      visibleEntries.length > 0 &&
      isHemogramaStructuredExam(exam, result.dynamic_content || {});

    let resultadosContent: string;

    const { material: resolvedMaterial, method: resolvedMethod } =
      resolveExamReportMaterialAndMethod(exam, result.dynamic_content);

    const materialMethodFooterHtml =
      resolvedMaterial || resolvedMethod
        ? `<div class="vetlife-exam-meta-footer" style="margin-top:8px;font-size:11px;color:#334155;line-height:1.45;">${
            resolvedMaterial
              ? `<div><strong style="color:#0b2240;">Material:</strong> ${escapeHtml(
                  decodeHtmlEntities(resolvedMaterial)
                )}</div>`
              : ''
          }${
            resolvedMethod
              ? `<div><strong style="color:#0b2240;">Método:</strong> ${escapeHtml(
                  decodeHtmlEntities(resolvedMethod)
                )}</div>`
              : ''
          }</div>`
        : '';

    if (rawRichHtml) {
      resultadosContent = `<div class="vetlife-rich-report" style="margin-top:12px;margin-bottom:14px;font-size:12px;line-height:1.55;color:#0b2240;">${sanitizeReportHtmlFragment(
        rawRichHtml
      )}</div>`;
    } else if (isHemograma) {
      const alignedRows = buildHemogramaAlignedRows({
        fields: exam.input_fields || [],
        dynamicContent: result.dynamic_content || {},
        referenceSnapshot: result.reference_snapshot,
        matchedReferences: result.matched_references,
      });

      let zebraIdx = 0;
      const hemoRowsHtml = alignedRows
        .map((row) => {
          if (row.kind === 'section') {
            zebraIdx = 0;
            return `<tr style="background:#e6f4f4;"><td colspan="4" style="padding:6px 10px;border:1px solid #cbd5e1;font-weight:800;color:#0b2240;letter-spacing:0.5px;font-size:11px;text-transform:uppercase;">${escapeHtml(
              row.label
            )}</td></tr>`;
          }
          const rowBg = zebraIdx++ % 2 === 1 ? '#f8fbfb' : '#ffffff';
          const labelHtml = escapeHtml(decodeHtmlEntities(row.label));
          const valHtml = escapeHtml(decodeHtmlEntities(row.valueText || ''));
          const absHtml = escapeHtml(decodeHtmlEntities(row.absoluteText || ''));
          const refHtml =
            row.kind === 'observation'
              ? '—'
              : formatReferenceLinesHtml(row.referenceText || '—');
          return `<tr style="background:${rowBg};">
            <td style="padding:7px 10px;border:1px solid #cbd5e1;font-weight:600;color:#334155;vertical-align:top;">${labelHtml}</td>
            <td style="padding:7px 10px;border:1px solid #cbd5e1;color:#0b2240;font-weight:700;text-align:right;vertical-align:top;">${valHtml}</td>
            <td style="padding:7px 10px;border:1px solid #cbd5e1;color:#0b2240;font-weight:600;text-align:right;vertical-align:top;">${absHtml}</td>
            <td style="padding:7px 10px;border:1px solid #cbd5e1;color:#334155;font-size:11.5px;line-height:1.45;white-space:pre-line;vertical-align:top;">${refHtml}</td>
          </tr>`;
        })
        .join('');

      resultadosContent = `<div style="margin-top:12px;margin-bottom:14px;clear:both;display:block;"><table class="vetlife-hemograma-table" style="width:100%;border-collapse:collapse;table-layout:fixed;margin:0;font-size:12px;">
      <thead>
        <tr style="background:#118a8a;color:#ffffff;text-align:left;">
          <th style="padding:8px 10px;border:1px solid #118a8a;width:30%;font-weight:700;">Parâmetro Analisado</th>
          <th style="padding:8px 10px;border:1px solid #118a8a;width:18%;font-weight:700;text-align:right;">Resultado</th>
          <th style="padding:8px 10px;border:1px solid #118a8a;width:16%;font-weight:700;text-align:right;">Absoluto</th>
          <th style="padding:8px 10px;border:1px solid #118a8a;width:36%;font-weight:700;">Valores de Referência (${escapeHtml(patient.species)})</th>
        </tr>
      </thead>
      <tbody>${hemoRowsHtml}</tbody>
    </table>${materialMethodFooterHtml}</div>`;
    } else {
      const analyteEntries = visibleEntries.filter(([key]) => !isMaterialOrMethodKey(key));
      const resultsRows = analyteEntries
        .map(([key, value], idx) => {
          const fieldDef = exam.input_fields?.find((f) => f.field_name === key);
          const label = escapeHtml(decodeHtmlEntities(fieldDef?.field_label || key));
          const unit = fieldDef?.unit ? ` ${escapeHtml(decodeHtmlEntities(fieldDef.unit))}` : '';
          const cleanVal = escapeHtml(decodeHtmlEntities(String(value ?? '')));
          const paramRef = formatReferenceLinesHtml(
            resolveSideBySideReference(
              key,
              fieldDef?.field_label || key,
              result.reference_snapshot,
              result.matched_references
            )
          );
          const rowBg = idx % 2 === 1 ? '#f8fbfb' : '#ffffff';
          return `<tr style="background:${rowBg};">
          <td style="padding:7px 10px;border:1px solid #cbd5e1;font-weight:600;color:#334155;vertical-align:top;">${label}</td>
          <td style="padding:7px 10px;border:1px solid #cbd5e1;color:#0b2240;font-weight:700;vertical-align:top;">${cleanVal}${unit}</td>
          <td style="padding:7px 10px;border:1px solid #cbd5e1;color:#334155;font-size:11.5px;line-height:1.45;white-space:pre-line;vertical-align:top;">${paramRef}</td>
        </tr>`;
        })
        .join('');

      resultadosContent = `<div style="margin-top:12px;margin-bottom:14px;clear:both;display:block;"><table style="width:100%;border-collapse:collapse;margin:0;font-size:12px;">
      <thead>
        <tr style="background:#118a8a;color:#ffffff;text-align:left;">
          <th style="padding:8px 10px;border:1px solid #118a8a;width:36%;font-weight:700;">Parâmetro Analisado</th>
          <th style="padding:8px 10px;border:1px solid #118a8a;width:26%;font-weight:700;">Resultado Obtido</th>
          <th style="padding:8px 10px;border:1px solid #118a8a;width:38%;font-weight:700;">Valores de Referência (${escapeHtml(patient.species)})</th>
        </tr>
      </thead>
      <tbody>${resultsRows || '<tr><td colspan="3" style="padding:8px 10px;border:1px solid #cbd5e1;color:#334155;">Em processamento laboratorial</td></tr>'}</tbody>
    </table>${materialMethodFooterHtml}</div>`;
    }

    const releaseDateFormatted = result.released_at
      ? new Date(result.released_at).toLocaleString('pt-BR')
      : new Date().toLocaleString('pt-BR');

    const logoHtml = `<img src="/images/vetlife-logo.jpg" alt="VetLife" style="height:44px;width:auto;object-fit:contain;border-radius:8px;" />`;
    const signaturesHtml = buildSignaturesBlockHtml(signatures);

    const replacements: Record<string, string> = {
      '{{logo}}': logoHtml,
      '{{paciente}}': escapeHtml(patient.name),
      '{{especie}}': escapeHtml(patient.species),
      '{{raca}}': escapeHtml(patient.breed),
      '{{sexo}}': patient.gender === 'M' ? 'Macho' : 'Fêmea',
      '{{idade}}': escapeHtml(patient.age_label || `${patient.age_days || 365} dias`),
      '{{tutor}}': escapeHtml(patient.tutor_name),
      '{{veterinario}}': escapeHtml(vet.name),
      '{{crmv}}': escapeHtml(vet.crmv),
      '{{clinica}}': escapeHtml(vet.clinic_name),
      '{{protocolo}}': escapeHtml(order.protocol_code),
      '{{data_pedido}}': new Date(order.created_at).toLocaleDateString('pt-BR'),
      '{{data_liberacao}}': releaseDateFormatted,
      '{{exame}}': escapeHtml(`${exam.code} - ${exam.name}`),
      '{{secao}}': escapeHtml(exam.section),
      '{{resultados}}': resultadosContent,
      '{{referencias}}': formatReferenceLinesHtml(result.reference_snapshot || ''),
      '{{observacoes}}': escapeHtml(
        decodeHtmlEntities(order.notes || 'Sem observações clínicas adicionais.')
      ),
      '{{material}}': escapeHtml(decodeHtmlEntities(resolvedMaterial)),
      '{{metodo}}': escapeHtml(decodeHtmlEntities(resolvedMethod)),
      '{{assinaturas}}': signaturesHtml,
    };

    const footerTemplate =
      signaturesHtml && !template.footer_html.includes('{{assinaturas}}')
        ? `${signaturesHtml}\n${template.footer_html}`
        : template.footer_html;

    const normalizedHeaderAndBody = normalizePatientIdentificationOrder(
      `${template.header_html}\n${template.body_template}`
    );

    let headerBodyRendered = normalizedHeaderAndBody;
    let footerRendered = footerTemplate;
    for (const [tag, val] of Object.entries(replacements)) {
      headerBodyRendered = headerBodyRendered.split(tag).join(val);
      footerRendered = footerRendered.split(tag).join(val);
    }

    const cleanBody = sanitizeReportHtmlFragment(headerBodyRendered);
    const cleanFooter = sanitizeReportHtmlFragment(footerRendered);

    return `<div class="vetlife-report-page" style="display:flex;flex-direction:column;min-height:265mm;box-sizing:border-box;"><div class="vetlife-report-body" style="flex:1 0 auto;">${cleanBody}</div><div class="vetlife-report-footer" style="margin-top:auto;padding-top:16px;page-break-inside:avoid;break-inside:avoid;">${cleanFooter}</div></div>`;
  }
}
