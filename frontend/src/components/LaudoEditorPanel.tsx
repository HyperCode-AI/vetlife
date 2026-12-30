import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Clock,
  FileDown,
  FileText,
  Loader2,
  Mail,
  MessageCircle,
  Paperclip,
  Plus,
  Printer,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  Exam,
  ExamAttachment,
  ExamInputField,
  ExamReference,
  Order,
  ReportTemplate,
} from '../types';
import {
  buildReferenceSnapshotFromRefs,
  buildStructuredResultHtml,
  classifyAerobiosAnaerobiosField,
  decodeHtmlEntities,
  formatAgeLabel,
  formatBrInteger,
  isDescriptiveReferenceField,
  isHemogramaExam,
  parseBrNumber,
  renderReportHtmlWithDynamicTags,
  resolvePublicFileUrl,
  resolveSideBySideReference,
} from '../services/api';
import { Signature } from '../services/signaturesApi';
import { SearchableSelectField } from './SearchablePickerModal';
import { RichHtmlEditor } from './RichHtmlEditor';

export interface LaudoEditorPanelProps {
  orders: Order[];
  currentOrder: Order;
  exams: Exam[];
  templates: ReportTemplate[];
  signatures: Signature[];
  selectedResultId: string;
  selectedTemplateId: string;
  dynamicValues: Record<string, any>;
  richReportHtml: string;
  attachments: ExamAttachment[];
  matchedRefForCurrentResult: ExamReference | null;
  onGoBack: () => void;
  onSelectOrder: (orderId: string) => void;
  onSelectResult: (resultId: string) => void;
  onSelectTemplate: (templateId: string) => void;
  onDynamicValuesChange: (values: Record<string, any>) => void;
  onRichReportHtmlChange: (html: string) => void;
  onAttachmentsChange: (attachments: ExamAttachment[]) => void;
  onFileUploadAttachment: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onSaveDraft: () => Promise<void> | void;
  onReleaseReport: (options?: { advanceToNext?: boolean }) => Promise<void> | void;
  isReleasing?: boolean;
  onDownloadPdf: () => void;
  onPrintReport: () => void;
  onSendWhatsApp: () => void;
  onSendEmail: () => void;
  hydrateOrderForReport: (
    ord: Order,
    liveEdit?: {
      resultId?: string;
      dynamicValues?: Record<string, any>;
      richReportHtml?: string;
      attachments?: ExamAttachment[];
    }
  ) => Order;
}

const HEMOGRAMA_DIFF_PAIRS: Array<{ pctKeys: string[]; absKeys: string[] }> = [
  { pctKeys: ['bastonetes_pct', 'bastonetes_rel', 'bastonetes'], absKeys: ['bastonetes_abs', 'bastonetes_absoluto'] },
  {
    pctKeys: ['segmentados_pct', 'segmentados_rel', 'segmentados', 'neutrofilos_segmentados_pct'],
    absKeys: ['segmentados_abs', 'segmentados_absoluto', 'neutrofilos_segmentados_abs'],
  },
  { pctKeys: ['linfocitos_pct', 'linfocitos_rel', 'linfocitos'], absKeys: ['linfocitos_abs', 'linfocitos_absoluto'] },
  { pctKeys: ['monocitos_pct', 'monocitos_rel', 'monocitos'], absKeys: ['monocitos_abs', 'monocitos_absoluto'] },
  { pctKeys: ['eosinofilos_pct', 'eosinofilos_rel', 'eosinofilos'], absKeys: ['eosinofilos_abs', 'eosinofilos_absoluto'] },
  { pctKeys: ['basofilos_pct', 'basofilos_rel', 'basofilos'], absKeys: ['basofilos_abs', 'basofilos_absoluto'] },
];

const LEUCO_TOTAL_KEYS = ['leucocitos_totais', 'leucocitos', 'leucocitos_total'];

const MATERIAL_SUGGESTIONS = [
  'Soro',
  'Sangue Total',
  'Sangue Total (EDTA)',
  'Plasma',
  'Plasma (Citrato)',
  'Urina',
  'Fezes',
  'Swab',
  'Raspado de Pele',
  'Fragmento em Formol 10%',
  'Líquido Cavitário',
];

const METHOD_SUGGESTIONS = [
  'Analisador Bioquímico Automático',
  'Analisador hematológico automático e microscopia óptica',
  'Coloração Panótico Rápido e microscopia óptica',
  'Exame direto em microscopia óptica',
  'Imunofluorescência',
  'Imunocromatografia',
  'Quimioluminescência',
  'ELISA',
  'PCR em Tempo Real',
  'Cultura Microbiológica e Antibiograma',
];

const METADATA_FIELD_KEYS = new Set(['material', 'amostra', 'metodo', 'metodologia']);

const HEMOGRAMA_OBS_FIELD_KEYS = new Set([
  'observacao_eritrograma',
  'observacoes_eritrograma',
  'obs_eritrograma',
  'observacao_plaquetas',
  'observacoes_plaquetas',
  'obs_plaquetas',
  'observacao_leucograma',
  'observacoes_leucograma',
  'obs_leucograma',
]);

function normalizeKey(k: string): string {
  return String(k || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export const LaudoEditorPanel: React.FC<LaudoEditorPanelProps> = ({
  orders,
  currentOrder,
  exams,
  templates,
  signatures,
  selectedResultId,
  selectedTemplateId,
  dynamicValues,
  richReportHtml,
  attachments,
  matchedRefForCurrentResult,
  onGoBack,
  onSelectOrder,
  onSelectResult,
  onSelectTemplate,
  onDynamicValuesChange,
  onRichReportHtmlChange,
  onAttachmentsChange,
  onFileUploadAttachment,
  onSaveDraft,
  onReleaseReport,
  isReleasing = false,
  onDownloadPdf,
  onPrintReport,
  onSendWhatsApp,
  onSendEmail,
  hydrateOrderForReport,
}) => {
  const [customParamName, setCustomParamName] = useState('');
  const [customParamValue, setCustomParamValue] = useState('');
  const [newAttachmentName, setNewAttachmentName] = useState('');
  const [newAttachmentUrl, setNewAttachmentUrl] = useState('');
  const [manualRichEditorOpen, setManualRichEditorOpen] = useState(false);

  const allResults = currentOrder.results || [];
  const currentResultItem = allResults.find((r) => r.id === selectedResultId) || allResults[0];
  const currentExamMeta =
    exams.find((e) => e.id === currentResultItem?.exam_id) || currentResultItem?.exam;

  const dynamicFieldsToRender: ExamInputField[] = useMemo(() => {
    let raw =
      (currentExamMeta?.input_fields && currentExamMeta.input_fields.length > 0
        ? currentExamMeta.input_fields
        : currentResultItem?.input_fields && currentResultItem.input_fields.length > 0
          ? currentResultItem.input_fields
          : currentResultItem?.exam?.input_fields) || [];

    // Variant code fallback (e.g. 000VP -> 000): inherit base exam input_fields if variant has none or only a generic placeholder field
    const isGenericSinglePlaceholder =
      raw.length === 1 &&
      ['resultado', 'resultado_principal', 'observacoes', 'valor'].includes(
        normalizeKey(raw[0].field_name)
      );
    if (raw.length === 0 || isGenericSinglePlaceholder) {
      const codeStr = String(
        currentResultItem?.exam_code || currentExamMeta?.code || ''
      )
        .trim()
        .toUpperCase();
      const variantMatch = codeStr.match(/^(\d{1,3})[A-Z]{1,6}$/);
      if (variantMatch) {
        const baseCode = variantMatch[1].padStart(3, '0');
        const baseExam = exams.find(
          (e) =>
            e.id !== currentExamMeta?.id &&
            String(e.code || '').trim().toUpperCase() === baseCode &&
            Array.isArray(e.input_fields) &&
            e.input_fields.length > 0
        );
        if (baseExam?.input_fields) {
          raw = baseExam.input_fields;
        }
      }
    }

    const sorted = [...raw].sort((a, b) => (a.display_order ?? 999) - (b.display_order ?? 999));

    // Ensure 2-line observation fields exist under Eritrograma, Plaquetas, and Leucograma
    // even for exams already persisted in DB before the template update.
    const existingNormKeys = new Set(sorted.map((f) => normalizeKey(f.field_name)));
    const hasEritroField = sorted.some((f) =>
      ['eritrocitos', 'hemacias', 'hemoglobina', 'hematocrito', 'chcm'].includes(
        normalizeKey(f.field_name)
      )
    );
    const hasPlaquetasField = sorted.some((f) =>
      ['plaquetas', 'plaqueta', 'contagem_de_plaquetas'].includes(normalizeKey(f.field_name))
    );
    const hasLeucoField = sorted.some((f) =>
      ['leucocitos_totais', 'leucocitos', 'segmentados_rel', 'segmentados_pct', 'basofilos_abs'].includes(
        normalizeKey(f.field_name)
      )
    );

    const insertAfterLastMatching = (
      list: ExamInputField[],
      matchKeys: string[],
      obsField: ExamInputField
    ) => {
      let lastIdx = -1;
      for (let i = 0; i < list.length; i++) {
        if (matchKeys.includes(normalizeKey(list[i].field_name))) {
          lastIdx = i;
        }
      }
      if (lastIdx !== -1) {
        list.splice(lastIdx + 1, 0, obsField);
      }
    };

    const targetExamId = currentExamMeta?.id || currentResultItem?.exam_id || '';

    if (
      hasEritroField &&
      !existingNormKeys.has('observacao_eritrograma') &&
      !existingNormKeys.has('observacoes_eritrograma') &&
      !existingNormKeys.has('obs_eritrograma')
    ) {
      insertAfterLastMatching(
        sorted,
        ['eritrocitos', 'hemacias', 'hemoglobina', 'hematocrito', 'vcm', 'hcm', 'chcm', 'rdw'],
        {
          id: `virtual-obs-eritro-${targetExamId}`,
          exam_id: targetExamId,
          field_name: 'observacao_eritrograma',
          field_label: 'Observação Eritrograma',
          field_type: 'textarea',
          unit: '',
          options: [],
          is_required: false,
          display_order: 990,
        }
      );
    }

    if (
      hasPlaquetasField &&
      !existingNormKeys.has('observacao_plaquetas') &&
      !existingNormKeys.has('observacoes_plaquetas') &&
      !existingNormKeys.has('obs_plaquetas')
    ) {
      insertAfterLastMatching(
        sorted,
        ['plaquetas', 'plaqueta', 'contagem_de_plaquetas'],
        {
          id: `virtual-obs-plaq-${targetExamId}`,
          exam_id: targetExamId,
          field_name: 'observacao_plaquetas',
          field_label: 'Observação Plaquetas',
          field_type: 'textarea',
          unit: '',
          options: [],
          is_required: false,
          display_order: 991,
        }
      );
    }

    if (
      hasLeucoField &&
      !existingNormKeys.has('observacao_leucograma') &&
      !existingNormKeys.has('observacoes_leucograma') &&
      !existingNormKeys.has('obs_leucograma')
    ) {
      insertAfterLastMatching(
        sorted,
        [
          'leucocitos_totais',
          'leucocitos',
          'bastonetes_rel',
          'bastonetes_pct',
          'bastonetes_abs',
          'segmentados_rel',
          'segmentados_pct',
          'segmentados_abs',
          'linfocitos_rel',
          'linfocitos_pct',
          'linfocitos_abs',
          'monocitos_rel',
          'monocitos_pct',
          'monocitos_abs',
          'eosinofilos_rel',
          'eosinofilos_pct',
          'eosinofilos_abs',
          'basofilos_rel',
          'basofilos_pct',
          'basofilos_abs',
        ],
        {
          id: `virtual-obs-leuco-${targetExamId}`,
          exam_id: targetExamId,
          field_name: 'observacao_leucograma',
          field_label: 'Observação Leucograma',
          field_type: 'textarea',
          unit: '',
          options: [],
          is_required: false,
          display_order: 992,
        }
      );
    }

    return sorted;
  }, [currentExamMeta, currentResultItem, exams]);

  const examCode = currentResultItem?.exam_code || currentExamMeta?.code || 'EXAME';
  const examName = currentResultItem?.exam_name || currentExamMeta?.name || 'Exame';
  const hasHemogramaFields = useMemo(() => {
    if (isHemogramaExam(examCode, examName, Object.entries(dynamicValues || {}))) {
      return true;
    }
    const allKeys = [
      ...dynamicFieldsToRender.map((f) => normalizeKey(f.field_name)),
      ...Object.keys(dynamicValues || {}).map((k) => normalizeKey(k)),
    ];
    return allKeys.some(
      (nk) =>
        LEUCO_TOTAL_KEYS.includes(nk) ||
        HEMOGRAMA_DIFF_PAIRS.some((p) => p.pctKeys.includes(nk) || p.absKeys.includes(nk))
    );
  }, [examCode, examName, dynamicFieldsToRender, dynamicValues]);
  const isHemograma = hasHemogramaFields;
  const reportMode = currentExamMeta?.report_mode;
  const defaultReportHtml = (currentExamMeta?.default_report_html || '').trim();

  // Reset manual toggle when switching exams
  useEffect(() => {
    setManualRichEditorOpen(false);
    setCustomParamName('');
    setCustomParamValue('');
  }, [currentResultItem?.id]);

  const hasRichContent = Boolean(richReportHtml && richReportHtml.replace(/<[^>]+>/g, '').trim());
  const shouldShowRichEditor =
    manualRichEditorOpen ||
    reportMode === 'rich_text' ||
    reportMode === 'hybrid' ||
    Boolean(defaultReportHtml) ||
    hasRichContent;

  // Hemograma auto-calculation of absolute leukocyte counts (/mm³) from % × Leucócitos Totais
  const handleFieldChange = (fieldName: string, nextValue: string) => {
    const updated: Record<string, any> = {
      ...dynamicValues,
      [fieldName]: nextValue,
    };

    if (isHemograma) {
      const configuredNames = dynamicFieldsToRender.map((f) => f.field_name);
      const findFieldKey = (candidates: string[]): string | null => {
        for (const cand of candidates) {
          const exact = configuredNames.find((n) => normalizeKey(n) === cand);
          if (exact) return exact;
        }
        for (const cand of candidates) {
          const existing = Object.keys(updated).find((n) => normalizeKey(n) === cand);
          if (existing) return existing;
        }
        return null;
      };

      const normChanged = normalizeKey(fieldName);
      const totalKey = findFieldKey(LEUCO_TOTAL_KEYS);
      const totalNum = totalKey ? parseBrNumber(updated[totalKey]) : null;

      const recalcPair = (pair: { pctKeys: string[]; absKeys: string[] }) => {
        const pctKey = findFieldKey(pair.pctKeys);
        const absKey = findFieldKey(pair.absKeys);
        if (!pctKey || !absKey || totalNum === null) return;
        const pctNum = parseBrNumber(updated[pctKey]);
        if (pctNum !== null) {
          updated[absKey] = formatBrInteger((totalNum * pctNum) / 100);
        }
      };

      if (LEUCO_TOTAL_KEYS.includes(normChanged)) {
        // Recalculate all differential absolutes when total leukocytes changes
        HEMOGRAMA_DIFF_PAIRS.forEach(recalcPair);
      } else {
        // Recalculate matching differential absolute when its % changes
        const matchedPair = HEMOGRAMA_DIFF_PAIRS.find((p) => p.pctKeys.includes(normChanged));
        if (matchedPair) {
          recalcPair(matchedPair);
        }
      }
    }

    onDynamicValuesChange(updated);
  };

  const configuredFieldNames = new Set(dynamicFieldsToRender.map((f) => f.field_name));
  const extraDynamicKeys = Object.keys(dynamicValues).filter(
    (k) =>
      !k.startsWith('__') &&
      !configuredFieldNames.has(k) &&
      !METADATA_FIELD_KEYS.has(normalizeKey(k))
  );

  // Material & Method metadata for this exam (override in dynamicValues -> default in exam -> empty)
  const configuredMaterialField = dynamicFieldsToRender.find((f) =>
    ['material', 'amostra'].includes(normalizeKey(f.field_name))
  );
  const configuredMethodField = dynamicFieldsToRender.find((f) =>
    ['metodo', 'metodologia'].includes(normalizeKey(f.field_name))
  );
  const materialFieldKey = configuredMaterialField?.field_name || 'material';
  const methodFieldKey = configuredMethodField?.field_name || 'metodo';

  const hasMaterialOverride =
    Object.prototype.hasOwnProperty.call(dynamicValues, materialFieldKey) &&
    String(dynamicValues[materialFieldKey] ?? '').trim() !== '';
  const hasMethodOverride =
    Object.prototype.hasOwnProperty.call(dynamicValues, methodFieldKey) &&
    String(dynamicValues[methodFieldKey] ?? '').trim() !== '';

  const defaultExamMaterial = String(currentExamMeta?.report_material || '').trim();
  const defaultExamMethod = String(currentExamMeta?.report_method || '').trim();

  const displayedMaterial = hasMaterialOverride
    ? String(dynamicValues[materialFieldKey] ?? '')
    : defaultExamMaterial;
  const displayedMethod = hasMethodOverride
    ? String(dynamicValues[methodFieldKey] ?? '')
    : defaultExamMethod;

  const handleMetadataChange = (key: string, nextValue: string) => {
    const next = { ...dynamicValues };
    if (nextValue.trim() === '') {
      delete next[key];
    } else {
      next[key] = nextValue;
    }
    onDynamicValuesChange(next);
  };

  const handleAddCustomParam = () => {
    const name = customParamName.trim();
    if (!name) return;
    onDynamicValuesChange({
      ...dynamicValues,
      [name]: customParamValue,
    });
    setCustomParamName('');
    setCustomParamValue('');
  };

  const handleRemoveExtraParam = (keyToRemove: string) => {
    const next = { ...dynamicValues };
    delete next[keyToRemove];
    onDynamicValuesChange(next);
  };

  const handleFillRichEditorFromFields = () => {
    if (!currentResultItem) return;
    const liveRes = {
      ...currentResultItem,
      exam: currentExamMeta || currentResultItem.exam,
      exam_code: examCode,
      exam_name: examName,
      input_fields: dynamicFieldsToRender,
      matched_reference: matchedRefForCurrentResult || currentResultItem.matched_reference || null,
      reference_snapshot:
        matchedRefForCurrentResult?.reference_text_content || currentResultItem.reference_snapshot,
      dynamic_content: dynamicValues,
    };
    const generatedHtml = buildStructuredResultHtml(liveRes);
    onRichReportHtmlChange(generatedHtml);
    setManualRichEditorOpen(true);
  };

  const effectiveRefRaw =
    matchedRefForCurrentResult?.reference_text_content ||
    buildReferenceSnapshotFromRefs(currentResultItem?.matched_references) ||
    currentResultItem?.reference_snapshot ||
    '';
  const isRichHtmlRef = /<[a-z][\s\S]*>/i.test(effectiveRefRaw);
  const plainRefSummary = !isRichHtmlRef
    ? decodeHtmlEntities(effectiveRefRaw).replace(/\s+/g, ' ').trim()
    : '';

  const completedCount = allResults.filter((r) => Boolean(r.released_at)).length;
  const pendingOthersCount = allResults.filter(
    (r) => r.id !== currentResultItem?.id && !r.released_at
  ).length;
  const nextPendingExam = allResults.find((r) => r.id !== currentResultItem?.id && !r.released_at);
  const hasMoreExamsToLaunch = Boolean(nextPendingExam);

  const activeTemplate =
    templates.find((t) => t.id === selectedTemplateId) || templates[0];

  const deferredDynamicValues = useDeferredValue(dynamicValues);
  const deferredRichReportHtml = useDeferredValue(richReportHtml);

  const visibleDynamicFields = useMemo(
    () =>
      dynamicFieldsToRender.filter(
        (fld) =>
          !METADATA_FIELD_KEYS.has(normalizeKey(fld.field_name)) &&
          !METADATA_FIELD_KEYS.has(normalizeKey(fld.field_label || ''))
      ),
    [dynamicFieldsToRender]
  );

  // Memoize per-field reference hints outside the render loop so typing never re-runs regex matching for 25+ fields
  const fieldRefHintMap = useMemo(() => {
    const map = new Map<string, string>();
    if (!effectiveRefRaw && !currentResultItem?.matched_references?.length) {
      return map;
    }
    const nonDescriptiveCount = visibleDynamicFields.filter(
      (fld) => !isDescriptiveReferenceField(fld.field_name, fld.field_label || fld.field_name)
    ).length;
    const isMultiPanel = nonDescriptiveCount > 1;
    for (const fld of visibleDynamicFields) {
      const rawSideRef = resolveSideBySideReference(
        fld.field_name,
        fld.field_label || fld.field_name,
        effectiveRefRaw,
        currentResultItem?.matched_references,
        isMultiPanel
      );
      if (
        rawSideRef &&
        rawSideRef !== '—' &&
        !rawSideRef.includes('|') &&
        rawSideRef.length <= 72
      ) {
        map.set(fld.field_name, rawSideRef);
      }
    }
    return map;
  }, [
    effectiveRefRaw,
    currentResultItem?.id,
    currentResultItem?.matched_references,
    visibleDynamicFields,
  ]);

  const livePreviewHtml = useMemo(() => {
    if (!activeTemplate) return '';
    const hydrated = hydrateOrderForReport(currentOrder, {
      resultId: currentResultItem?.id,
      dynamicValues: deferredDynamicValues,
      richReportHtml: deferredRichReportHtml,
      attachments,
    });
    return renderReportHtmlWithDynamicTags(activeTemplate, hydrated, signatures);
  }, [
    activeTemplate,
    currentOrder,
    currentResultItem?.id,
    deferredDynamicValues,
    deferredRichReportHtml,
    attachments,
    signatures,
    hydrateOrderForReport,
  ]);

  const filledStructuredCount = Object.entries(dynamicValues).filter(
    ([k, v]) => !k.startsWith('__') && v !== undefined && v !== null && String(v).trim() !== ''
  ).length;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
      {/* COLUNA ESQUERDA: DIGITAÇÃO / EDITOR DO LAUDO */}
      <div className="lg:col-span-6 min-w-0 overflow-hidden bg-white rounded-[24px] p-4 sm:p-5 space-y-4">
        {/* Cabeçalho + Seletor de Atendimento */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <button
              type="button"
              onClick={onGoBack}
              className="mb-2 px-3 py-1 rounded-full bg-[#f5f5f7] hover:bg-[#e5e5ea] text-[#1d1d1f] text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer"
            >
              ← Voltar para Tela Anterior
            </button>
            <span className="block text-[12px] uppercase text-[#86868b]">Bancada Biomédica</span>
            <h2 className="font-display text-[20px] sm:text-[24px] font-semibold text-[#1d1d1f]">
              Lançamento Dinâmico de Resultados
            </h2>
          </div>
          <div className="w-full sm:w-[340px]">
            <SearchableSelectField
              modalTitle="Selecionar Atendimento / Protocolo"
              modalSubtitle="Pesquise por código do protocolo, nome do animal, tutor ou veterinário"
              searchPlaceholder="Ex: VET-2026-0001, Thor, Marcelo..."
              items={orders}
              value={currentOrder.id}
              getId={(o) => o.id}
              getPrimaryLabel={(o) =>
                `${o.protocol_code} — ${o.patient?.name || 'Paciente'} (${o.patient?.species || ''})`
              }
              getSecondaryLabel={(o) =>
                `Tutor: ${o.patient?.tutor_name || 'N/D'} • Vet: ${o.vet?.name || 'N/D'}`
              }
              getBadge={(o) => o.status}
              getSearchText={(o) =>
                `${o.protocol_code} ${o.patient?.name || ''} ${o.patient?.species || ''} ${
                  o.patient?.tutor_name || ''
                } ${o.vet?.name || ''} ${o.status}`
              }
              filterChips={[
                { id: 'pending', label: 'Pendentes', predicate: (o) => o.status === 'pendente' },
                { id: 'analyzing', label: 'Em Análise', predicate: (o) => o.status === 'em_analise' },
                { id: 'done', label: 'Concluídos', predicate: (o) => o.status === 'concluido' },
              ]}
              onChange={onSelectOrder}
              compact
            />
          </div>
        </div>

        {/* Barra de progresso e abas dos exames do atendimento */}
        <div className="space-y-2">
          {allResults.length > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-[#f5f8fc] border border-[#0071e3]/15 text-[11px]">
              <span className="font-semibold text-[#0b2240]">
                Progresso do atendimento {currentOrder.protocol_code}:{' '}
                <span className="text-[#0071e3]">
                  {completedCount}/{allResults.length} concluído{completedCount === 1 ? '' : 's'}
                </span>
              </span>
              <span className="text-[#5b6675]">
                {pendingOthersCount > 0
                  ? `${pendingOthersCount} outro${pendingOthersCount > 1 ? 's' : ''} exame${pendingOthersCount > 1 ? 's' : ''} aguardando lançamento`
                  : currentResultItem?.released_at
                    ? 'Todos os exames deste atendimento já foram lançados'
                    : 'Último exame pendente — ao concluir, o atendimento será finalizado'}
              </span>
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            {allResults.map((r) => {
              const fallbackExam = exams.find((e) => e.id === r.exam_id);
              const rCode = r.exam_code || fallbackExam?.code || 'EXAME';
              const rName = r.exam_name || fallbackExam?.name || '';
              const isReleased = Boolean(r.released_at);
              const isActive = currentResultItem?.id === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onSelectResult(r.id)}
                  title={`[${rCode}] ${rName}`}
                  className={`px-3 py-1.5 rounded-full text-[11.5px] font-semibold transition text-left inline-flex items-center gap-1.5 max-w-full cursor-pointer ${
                    isActive
                      ? 'bg-[#0071e3] text-white'
                      : isReleased
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                        : 'bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed]'
                  }`}
                >
                  {isReleased && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                  <span className="truncate max-w-[260px]">
                    [{rCode}] {rName}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Cartão de Referência Automática */}
        <div className="p-3.5 rounded-2xl bg-[#f5f5f7] border border-[#e8e8ed] space-y-1.5 text-[11px] overflow-hidden">
          <div className="font-semibold text-[#1d1d1f] flex items-start sm:items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#0071e3] shrink-0 mt-0.5 sm:mt-0" />
            <span className="min-w-0 break-words">
              Valor de Referência Cruzado Automaticamente ({currentOrder.patient?.species}, Sexo{' '}
              {currentOrder.patient?.gender}, Idade:{' '}
              {formatAgeLabel(currentOrder.patient?.age_days, currentOrder.patient?.birth_date)})
            </span>
          </div>
          {isRichHtmlRef ? (
            <p className="text-[#5b6675] leading-snug break-words">
              Tabela/layout de referência formatado vinculado automaticamente para este perfil —
              exibido integralmente no <strong>Preview ao Vivo</strong> e no <strong>PDF</strong>.
            </p>
          ) : plainRefSummary ? (
            <p className="text-[#5b6675] leading-snug break-words line-clamp-3">
              {plainRefSummary}
            </p>
          ) : (
            <p className="text-[#707070] leading-snug">
              Referência clínica padrão para a espécie e faixa etária (aplicada no Preview ao Vivo e no PDF).
            </p>
          )}
        </div>

        {/* METADADOS DO EXAME NO LAUDO: MATERIAL E MÉTODO (EDITÁVEL POR LAUDO) */}
        <div className="p-3 rounded-2xl bg-[#f8fafc] border border-slate-200/80 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5b6675]">
              Material e Método deste Exame (Laudo)
            </span>
            {(hasMaterialOverride || hasMethodOverride) &&
              (defaultExamMaterial || defaultExamMethod) && (
                <button
                  type="button"
                  onClick={() => {
                    const next = { ...dynamicValues };
                    delete next[materialFieldKey];
                    delete next[methodFieldKey];
                    onDynamicValuesChange(next);
                  }}
                  className="text-[10.5px] font-semibold text-[#0071e3] hover:underline cursor-pointer"
                >
                  Restaurar padrão do exame
                </button>
              )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-1 mb-1">
                <label className="block text-[11px] font-semibold text-[#5b6675]">Material</label>
                {hasMaterialOverride ? (
                  <span className="text-[9.5px] font-semibold text-[#0071e3]">Alterado neste laudo</span>
                ) : defaultExamMaterial ? (
                  <span className="text-[9.5px] text-[#707070]">Padrão do exame</span>
                ) : null}
              </div>
              <input
                type="text"
                list="vetlife-laudo-material-options"
                value={displayedMaterial}
                onChange={(e) => handleMetadataChange(materialFieldKey, e.target.value)}
                placeholder="Ex: Soro, Sangue Total, Urina..."
                className="w-full h-9 px-3 rounded-xl bg-white border border-slate-200 focus:border-[#0071e3]/50 outline-none text-[12px] text-[#1d1d1f] transition"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-1 mb-1">
                <label className="block text-[11px] font-semibold text-[#5b6675]">
                  Método / Metodologia
                </label>
                {hasMethodOverride ? (
                  <span className="text-[9.5px] font-semibold text-[#0071e3]">Alterado neste laudo</span>
                ) : defaultExamMethod ? (
                  <span className="text-[9.5px] text-[#707070]">Padrão do exame</span>
                ) : null}
              </div>
              <input
                type="text"
                list="vetlife-laudo-method-options"
                value={displayedMethod}
                onChange={(e) => handleMetadataChange(methodFieldKey, e.target.value)}
                placeholder="Ex: Analisador Bioquímico Automático..."
                className="w-full h-9 px-3 rounded-xl bg-white border border-slate-200 focus:border-[#0071e3]/50 outline-none text-[12px] text-[#1d1d1f] transition"
              />
            </div>
          </div>
          <datalist id="vetlife-laudo-material-options">
            {MATERIAL_SUGGESTIONS.map((opt) => (
              <option key={opt} value={opt} />
            ))}
          </datalist>
          <datalist id="vetlife-laudo-method-options">
            {METHOD_SUGGESTIONS.map((opt) => (
              <option key={opt} value={opt} />
            ))}
          </datalist>
        </div>

        {/* SEÇÃO 1: CAMPOS ESTRUTURADOS E DINÂMICOS (SUPORTADO EM TODOS OS EXAMES) */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#86868b]">
              Parâmetros de Entrada de [{examCode}] {examName}:
            </h3>
            <div className="flex items-center gap-2">
              {isHemograma && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-teal-50 text-[#118a8a] border border-teal-200">
                  Auto-cálculo /mm³ ativo
                </span>
              )}
              <span className="text-[11px] text-[#86868b] shrink-0">
                {dynamicFieldsToRender.length > 0
                  ? `${dynamicFieldsToRender.length} configurado(s)`
                  : `${extraDynamicKeys.length} livre(s)`}
              </span>
            </div>
          </div>

          {dynamicFieldsToRender.length > 0 && (() => {
            const visibleFields = visibleDynamicFields;

            const renderFieldCard = (fld: (typeof visibleFields)[number]) => {
              const val = dynamicValues[fld.field_name] ?? '';
              const isHemoObsField = HEMOGRAMA_OBS_FIELD_KEYS.has(normalizeKey(fld.field_name));
              const effectiveFieldType = isHemoObsField ? 'textarea' : fld.field_type;
              const isWideField =
                effectiveFieldType === 'text' || effectiveFieldType === 'textarea';
              const conciseRefHint = fieldRefHintMap.get(fld.field_name) || '';

              return (
                <div
                  key={fld.id || fld.field_name}
                  className={`min-w-0 ${
                    isWideField ? 'col-span-1 xs:col-span-2 sm:col-span-3' : ''
                  }`}
                >
                  <label
                    className="block text-[11px] font-semibold text-[#5b6675] mb-1 truncate"
                    title={fld.field_label || fld.field_name}
                  >
                    {fld.field_label || fld.field_name}{' '}
                    {fld.unit && (
                      <span className="text-[#1d1d1f] font-mono font-normal">({fld.unit})</span>
                    )}
                    {fld.is_required && <span className="text-[#0071e3] ml-0.5">*</span>}
                  </label>

                  {effectiveFieldType === 'select' ? (
                    <select
                      value={val}
                      onChange={(e) => handleFieldChange(fld.field_name, e.target.value)}
                      className="w-full h-9 px-2.5 rounded-xl bg-[#f5f5f7] border border-transparent focus:border-[#0071e3]/40 focus:bg-white outline-none text-[12px] text-[#1d1d1f] transition"
                    >
                      <option value="">Selecione...</option>
                      {(fld.options || []).map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : effectiveFieldType === 'number' ? (
                    <input
                      type="text"
                      inputMode="decimal"
                      value={val}
                      onChange={(e) => handleFieldChange(fld.field_name, e.target.value)}
                      placeholder={fld.unit ? `Ex: ${fld.unit}` : 'Valor'}
                      className="w-full h-9 px-2.5 rounded-xl bg-[#f5f5f7] border border-transparent focus:border-[#0071e3]/40 focus:bg-white outline-none font-mono text-[13px] font-semibold text-[#1d1d1f] transition"
                    />
                  ) : effectiveFieldType === 'textarea' ? (
                    <textarea
                      rows={isHemoObsField ? 2 : 3}
                      value={val}
                      onChange={(e) => handleFieldChange(fld.field_name, e.target.value)}
                      placeholder={
                        isHemoObsField
                          ? 'Observações (até 2 linhas — Enter para nova linha)...'
                          : 'Descreva os achados laboratoriais...'
                      }
                      className="w-full px-3 py-2 rounded-xl bg-[#f5f5f7] border border-transparent focus:border-[#0071e3]/40 focus:bg-white outline-none text-[13px] text-[#1d1d1f] resize-y transition"
                    />
                  ) : (
                    <input
                      type="text"
                      value={val}
                      onChange={(e) => handleFieldChange(fld.field_name, e.target.value)}
                      placeholder="Descreva o achado laboratorial..."
                      className="w-full h-9 px-3 rounded-xl bg-[#f5f5f7] border border-transparent focus:border-[#0071e3]/40 focus:bg-white outline-none text-[13px] text-[#1d1d1f] transition"
                    />
                  )}
                  {(() => {
                    if (!isHemograma) return null;
                    const nk = normalizeKey(fld.field_name);
                    const isDiffPct = HEMOGRAMA_DIFF_PAIRS.some((p) => p.pctKeys.includes(nk));
                    if (!isDiffPct) return null;
                    const totalKey = Object.keys(dynamicValues || {}).find((k) =>
                      LEUCO_TOTAL_KEYS.includes(normalizeKey(k))
                    );
                    const totalNum = totalKey ? parseBrNumber(dynamicValues[totalKey]) : null;
                    const pctNum = parseBrNumber(val);
                    if (totalNum === null || pctNum === null) return null;
                    return (
                      <p className="mt-0.5 text-[10px] font-mono font-semibold text-[#118a8a]">
                        Absoluto: {formatBrInteger((totalNum * pctNum) / 100)} /mm³
                      </p>
                    );
                  })()}
                  {conciseRefHint && (
                    <p
                      className="mt-1 text-[10px] text-[#707070] truncate"
                      title={`Referência: ${conciseRefHint}`}
                    >
                      Ref: {conciseRefHint}
                    </p>
                  )}
                </div>
              );
            };

            const aerobiosFields = visibleFields.filter(
              (f) => classifyAerobiosAnaerobiosField(f.field_name, f.field_label) === 'aerobios'
            );
            const anaerobiosFields = visibleFields.filter(
              (f) => classifyAerobiosAnaerobiosField(f.field_name, f.field_label) === 'anaerobios'
            );
            const generalFields = visibleFields.filter(
              (f) => classifyAerobiosAnaerobiosField(f.field_name, f.field_label) === 'general'
            );
            const hasSplitCultureSections =
              aerobiosFields.length > 0 || anaerobiosFields.length > 0;

            if (hasSplitCultureSections) {
              return (
                <div className="space-y-3">
                  {aerobiosFields.length > 0 && (
                    <div className="rounded-xl border border-[#118a8a]/25 bg-[#f4fbfb] p-3 space-y-2.5">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#118a8a]">
                        Cultura de Aeróbios
                      </div>
                      <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-3 gap-2.5">
                        {aerobiosFields.map(renderFieldCard)}
                      </div>
                    </div>
                  )}
                  {anaerobiosFields.length > 0 && (
                    <div className="rounded-xl border border-[#0b2240]/20 bg-[#f6f8fc] p-3 space-y-2.5">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#0b2240]">
                        Cultura de Anaeróbios
                      </div>
                      <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-3 gap-2.5">
                        {anaerobiosFields.map(renderFieldCard)}
                      </div>
                    </div>
                  )}
                  {generalFields.length > 0 && (
                    <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-3 gap-2.5">
                      {generalFields.map(renderFieldCard)}
                    </div>
                  )}
                </div>
              );
            }

            return (
              <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-3 gap-2.5">
                {visibleFields.map(renderFieldCard)}
              </div>
            );
          })()}

          {/* Campos dinâmicos adicionais já adicionados */}
          {extraDynamicKeys.length > 0 && (
            <div className="space-y-2 pt-1">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#86868b]">
                Campos Adicionais de Resultado
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {extraDynamicKeys.map((extraKey) => (
                  <div key={extraKey} className="min-w-0">
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <label
                        className="block text-[11px] font-semibold text-[#5b6675] truncate"
                        title={extraKey}
                      >
                        {extraKey}
                      </label>
                      <button
                        type="button"
                        onClick={() => handleRemoveExtraParam(extraKey)}
                        className="text-[10px] text-[#86868b] hover:text-rose-600 cursor-pointer shrink-0 inline-flex items-center gap-0.5"
                        title="Remover campo"
                      >
                        <Trash2 className="w-3 h-3" />
                        Remover
                      </button>
                    </div>
                    <input
                      type="text"
                      value={dynamicValues[extraKey] ?? ''}
                      onChange={(e) => handleFieldChange(extraKey, e.target.value)}
                      placeholder="Digite o valor..."
                      className="w-full h-9 px-3 rounded-xl bg-[#f5f5f7] border border-transparent focus:border-[#0071e3]/40 focus:bg-white outline-none text-[13px] text-[#1d1d1f] transition"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Sempre permitir adicionar campo dinâmico de resultado em QUALQUER exame */}
          <div className="p-3 rounded-2xl bg-[#f8fafc] border border-slate-200/80 space-y-2">
            <div className="text-[11px] font-semibold text-[#0b2240] flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5 text-[#1d9496]" />
              <span>Adicionar campo de resultado personalizado</span>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={customParamName}
                onChange={(e) => setCustomParamName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomParam();
                  }
                }}
                placeholder="Nome do campo (ex: Creatinina, Observação)"
                className="flex-1 h-9 px-3 rounded-xl bg-white border border-slate-200 text-[12px] text-[#1d1d1f] focus:border-[#1d9496] outline-none"
              />
              <input
                type="text"
                value={customParamValue}
                onChange={(e) => setCustomParamValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomParam();
                  }
                }}
                placeholder="Valor (ex: 1,2 mg/dL)"
                className="flex-1 h-9 px-3 rounded-xl bg-white border border-slate-200 text-[12px] text-[#1d1d1f] focus:border-[#1d9496] outline-none"
              />
              <button
                type="button"
                onClick={handleAddCustomParam}
                className="h-9 px-3.5 rounded-xl bg-[#0b2240] hover:bg-[#13325b] text-white text-[12px] font-semibold cursor-pointer shrink-0 transition"
              >
                + Adicionar campo
              </button>
            </div>
          </div>
        </div>

        {/* SEÇÃO 2: EDITOR DE TEXTO RICO DO LAUDO (COM PRÉ-TEXTO PADRÃO EDITÁVEL) */}
        <div className="pt-2 space-y-2.5 border-t border-slate-100">
          {!shouldShowRichEditor ? (
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-2xl bg-[#f5f8fc] border border-[#0071e3]/15">
              <div className="text-[11.5px] text-[#0b2240]">
                <strong>Editor de Texto Rico (Laudo Descritivo):</strong> opcional para exames
                numéricos. Os campos acima já são formatados automaticamente no laudo.
              </div>
              <button
                type="button"
                onClick={() => setManualRichEditorOpen(true)}
                className="px-3.5 py-1.5 rounded-full bg-white hover:bg-[#0b2240] hover:text-white border border-slate-300 text-[#0b2240] text-[11.5px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer shrink-0"
              >
                <FileText className="w-3.5 h-3.5" />
                Abrir Editor de Texto Rico
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <RichHtmlEditor
                label={
                  reportMode === 'hybrid'
                    ? 'Editor de Laudo (Texto Complementar / Conclusão Editável)'
                    : 'Editor de Laudo (Texto Rico Formatado)'
                }
                value={richReportHtml}
                onChange={onRichReportHtmlChange}
                minHeightClass="min-h-[210px]"
                placeholder="Digite ou edite o laudo formatado aqui (títulos, negrito, listas, conclusões)..."
                showActiveTagBadge={false}
                headerActions={
                  <div className="flex flex-wrap items-center gap-1.5">
                    {defaultReportHtml && (
                      <button
                        type="button"
                        onClick={() => onRichReportHtmlChange(defaultReportHtml)}
                        title="Restaurar pré-texto padrão cadastrado para este exame"
                        className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-[#0b2240] text-[10.5px] font-semibold inline-flex items-center gap-1 transition cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Restaurar pré-texto padrão
                      </button>
                    )}
                    {filledStructuredCount > 0 && (
                      <button
                        type="button"
                        onClick={handleFillRichEditorFromFields}
                        title="Converter os campos preenchidos acima em texto formatado neste editor"
                        className="px-2.5 py-1 rounded-lg bg-[#1d9496]/10 hover:bg-[#1d9496]/20 border border-[#1d9496]/30 text-[#0b2240] text-[10.5px] font-semibold inline-flex items-center gap-1 transition cursor-pointer"
                      >
                        <Wand2 className="w-3 h-3 text-[#1d9496]" />
                        Preencher com campos
                      </button>
                    )}
                    {hasRichContent && dynamicFieldsToRender.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onRichReportHtmlChange('')}
                        title="Limpar editor de texto rico para renderizar apenas os campos estruturados"
                        className="px-2.5 py-1 rounded-lg bg-white hover:bg-rose-50 border border-slate-200 text-slate-600 hover:text-rose-600 text-[10.5px] font-semibold transition cursor-pointer"
                      >
                        Limpar texto
                      </button>
                    )}
                  </div>
                }
              />
              <p className="text-[10.5px] text-[#5b6675] px-1">
                {hasRichContent
                  ? filledStructuredCount > 0 && reportMode !== 'rich_text'
                    ? 'O texto rico acima será exibido no laudo final em conjunto com os campos estruturados (sincronizado 1:1 no Preview, Impressão e PDF).'
                    : 'O conteúdo formatado no editor acima será exibido integralmente no laudo final (Preview, Impressão e PDF).'
                  : 'Editor vazio — o laudo exibirá os campos estruturados preenchidos acima.'}
              </p>
            </div>
          )}
        </div>

        {/* SEÇÃO 3: ANEXOS COMPLEMENTARES */}
        <div className="pt-3 border-t border-slate-100 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[12px] uppercase tracking-wider text-[#86868b] flex items-center gap-1.5">
              <Paperclip className="w-4 h-4 text-[#1d1d1f]" />
              Anexos Complementares (Ultrassom, Lâminas ou PDFs)
            </h3>
            <label className="px-4 py-1.5 rounded-[980px] bg-[#f5f5f7] hover:bg-[#e8e8ed] text-[#1d1d1f] text-[12px] cursor-pointer">
              + Upload de Arquivo Local
              <input
                type="file"
                accept="image/*,.pdf"
                onChange={onFileUploadAttachment}
                className="hidden"
              />
            </label>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={newAttachmentName}
              onChange={(e) => setNewAttachmentName(e.target.value)}
              placeholder="Nome do anexo (ex: Ultrassom_Abdominal.pdf)"
              className="flex-1 px-4 py-2 rounded-[18px] bg-[#f5f5f7] text-[12px]"
            />
            <input
              type="text"
              value={newAttachmentUrl}
              onChange={(e) => setNewAttachmentUrl(e.target.value)}
              placeholder="URL ou caminho do documento"
              className="flex-1 px-4 py-2 rounded-[18px] bg-[#f5f5f7] text-[12px]"
            />
            <button
              type="button"
              onClick={() => {
                if (!newAttachmentName.trim()) return;
                onAttachmentsChange([
                  ...attachments,
                  {
                    id: `att-${Date.now()}`,
                    name: newAttachmentName.trim(),
                    type: newAttachmentName.toLowerCase().endsWith('.pdf') ? 'pdf' : 'image',
                    url:
                      newAttachmentUrl.trim() ||
                      'https://vetlifelab.com.br/anexos/documento-complementar.pdf',
                    uploaded_at: new Date().toISOString(),
                  },
                ]);
                setNewAttachmentName('');
                setNewAttachmentUrl('');
              }}
              className="px-4 py-2 rounded-[980px] bg-[#1d1d1f] text-white text-[12px] cursor-pointer"
            >
              Adicionar
            </button>
          </div>

          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {attachments.map((att) => {
                const resolvedHref = resolvePublicFileUrl(att.url);
                const isDataUrl = resolvedHref.startsWith('data:');
                return (
                  <span
                    key={att.id}
                    className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-[999px] bg-[#f5f5f7] text-[12px] text-[#1d1d1f]"
                  >
                    <Paperclip className="w-3.5 h-3.5 shrink-0" />
                    {resolvedHref ? (
                      <a
                        href={resolvedHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        download={isDataUrl ? att.name : undefined}
                        className="hover:underline text-[#0066cc] truncate max-w-[220px]"
                        title={`Abrir anexo: ${att.name}`}
                      >
                        {att.name}
                      </a>
                    ) : (
                      <span className="truncate max-w-[220px]">{att.name}</span>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        onAttachmentsChange(attachments.filter((item) => item.id !== att.id))
                      }
                      className="text-[#707070] hover:text-[#1d1d1f] font-bold cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                );
              })}
            </div>
          )}
        </div>

        {/* AÇÕES DE SALVAMENTO E LIBERAÇÃO */}
        <div className="pt-2 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onSaveDraft}
            className="w-full sm:w-auto justify-center px-4 py-2.5 sm:py-2 rounded-[980px] border border-[#1d1d1f] text-[#1d1d1f] text-[12px] font-semibold hover:bg-[#1d1d1f] hover:text-white transition inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5 shrink-0" />
            <span>Salvar Rascunho</span>
          </button>

          {hasMoreExamsToLaunch ? (
            <>
              <button
                type="button"
                disabled={isReleasing}
                onClick={() => onReleaseReport({ advanceToNext: true })}
                className="w-full sm:w-auto justify-center px-4 py-2.5 sm:py-2 rounded-[980px] bg-[#0071e3] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 hover:opacity-95 disabled:opacity-60 disabled:cursor-wait transition cursor-pointer"
              >
                {isReleasing ? (
                  <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{isReleasing ? 'Finalizando...' : 'Concluir e Lançar Próximo Exame'}</span>
                {!isReleasing && <ChevronRight className="w-3.5 h-3.5 shrink-0" />}
              </button>
              <button
                type="button"
                disabled={isReleasing}
                onClick={() => onReleaseReport({ advanceToNext: false })}
                className="w-full sm:w-auto justify-center px-4 py-2.5 sm:py-2 rounded-[980px] bg-[#f5f5f7] hover:bg-[#e8e8ed] disabled:opacity-60 disabled:cursor-wait text-[#1d1d1f] text-[12px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>Concluir Exame e Voltar</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={isReleasing}
              onClick={() => onReleaseReport({ advanceToNext: false })}
              className="w-full sm:w-auto justify-center px-4 py-2.5 sm:py-2 rounded-[980px] bg-[#0071e3] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 hover:opacity-95 disabled:opacity-60 disabled:cursor-wait transition cursor-pointer"
            >
              {isReleasing ? (
                <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>
                {isReleasing
                  ? 'Finalizando atendimento...'
                  : allResults.length > 1
                    ? 'Finalizar Último Exame e Concluir Atendimento'
                    : 'Finalizar e Concluir Atendimento'}
              </span>
            </button>
          )}

          {currentOrder.status === 'concluido' && (
            <>
              <button
                type="button"
                onClick={onDownloadPdf}
                className="flex-1 sm:flex-initial justify-center px-4 py-2.5 sm:py-2 rounded-[980px] bg-[#f5f5f7] hover:bg-[#e8e8ed] text-[#1d1d1f] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5 shrink-0" />
                <span>Baixar PDF</span>
              </button>
              <button
                type="button"
                onClick={onSendWhatsApp}
                title="Enviar laudo por WhatsApp para o veterinário"
                className="flex-1 sm:flex-initial justify-center px-4 py-2.5 sm:py-2 rounded-[980px] bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Enviar por Whats</span>
              </button>
              <button
                type="button"
                onClick={onSendEmail}
                title="Enviar laudo por e-mail para o veterinário"
                className="flex-1 sm:flex-initial justify-center px-4 py-2.5 sm:py-2 rounded-[980px] bg-[#0071e3] hover:bg-[#0062c4] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Mail className="w-3.5 h-3.5 shrink-0" />
                <span>Enviar por E-mail</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* COLUNA DIREITA: PREVIEW AO VIVO 1:1 (COM ASSINATURAS ATIVAS) */}
      <div className="lg:col-span-6 min-w-0 bg-white rounded-[24px] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-[19px] sm:text-[21px] font-semibold text-[#1d1d1f]">
              Preview ao Vivo do Laudo
            </h3>
            <p className="text-[12px] text-[#707070]">
              Sincronizado 1:1 com impressão e PDF ({signatures.filter((s) => s.is_active).length}{' '}
              assinatura{signatures.filter((s) => s.is_active).length === 1 ? '' : 's'} ativa
              {signatures.filter((s) => s.is_active).length === 1 ? '' : 's'})
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-full sm:w-52">
              <SearchableSelectField
                modalTitle="Selecionar Modelo de Laudo"
                searchPlaceholder="Buscar modelo por nome..."
                items={templates}
                value={selectedTemplateId}
                getId={(t) => t.id}
                getPrimaryLabel={(t) => t.name}
                getSearchText={(t) => t.name}
                onChange={onSelectTemplate}
                compact
              />
            </div>
            <button
              type="button"
              onClick={onPrintReport}
              title="Imprimir pré-visualização"
              className="h-9 px-3 rounded-xl bg-[#f5f5f7] hover:bg-[#e8e8ed] text-[#1d1d1f] text-[12px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Imprimir</span>
            </button>
            <button
              type="button"
              onClick={onDownloadPdf}
              title="Baixar PDF com o estado atual"
              className="h-9 px-3 rounded-xl bg-[#0b2240] hover:bg-[#13325b] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
          </div>
        </div>

        <div className="bg-[#f8fafc] border border-slate-200 p-3 sm:p-4 rounded-[20px] sm:rounded-[22px] max-h-[720px] overflow-y-auto overflow-x-hidden">
          <div
            className="vetlife-live-preview w-full max-w-full min-h-[660px] flex flex-col overflow-hidden box-border bg-white rounded-2xl p-3.5 sm:p-5 shadow-sm border border-slate-100 text-[12px] sm:text-[13px] [&>.vetlife-report-root]:flex-1 [&>.vetlife-report-root]:min-h-[620px]"
            dangerouslySetInnerHTML={{
              __html: livePreviewHtml,
            }}
          />
        </div>
      </div>
    </div>
  );
};
