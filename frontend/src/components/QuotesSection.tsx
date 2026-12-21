import React, { useEffect, useMemo, useState } from 'react';
import {
  FileText,
  Printer,
  MessageCircle,
  Copy,
  Trash2,
  Plus,
  Minus,
  Search,
  RefreshCw,
  ArrowRightCircle,
  Clock,
  CheckCircle2,
  FileDown,
  Loader2,
  Stethoscope,
  User as UserIcon,
  Calendar,
  Files,
} from 'lucide-react';
import { Exam, PriceTable, Quote, QuoteItem, QuoteStatus, Vet } from '../types';
import { api } from '../services/api';
import { ExamMultiPicker } from './ExamMultiPicker';
import { PaginationBar } from './PaginationBar';
import {
  buildQuoteWhatsAppMessage,
  downloadQuoteFallbackPdf,
  formatQuoteDateBR,
  formatQuoteDeliveryLabel,
  getQuoteMaxDeliveryDays,
  isQuoteExpired,
  openQuotePrintView,
  openQuoteWhatsApp,
} from '../utils/quotePdf';

interface QuotesSectionProps {
  exams: Exam[];
  vets: Vet[];
  priceTables: PriceTable[];
  onConvertToOrder: (quote: Quote) => void;
  onToast: (msg: string) => void;
}

const formatCurrency = (value: number): string =>
  Number(value || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const addDaysIso = (days: number): string => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
};

const normalizeStr = (s?: string | null): string =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();

const STATUS_LABELS: Record<QuoteStatus, string> = {
  rascunho: 'Rascunho',
  enviado: 'Enviado',
  aprovado: 'Aprovado',
  convertido: 'Convertido',
  cancelado: 'Cancelado',
};

const STATUS_BADGE_CLASSES: Record<QuoteStatus, string> = {
  rascunho: 'bg-slate-100 text-slate-700',
  enviado: 'bg-sky-100 text-sky-800',
  aprovado: 'bg-emerald-100 text-emerald-800',
  convertido: 'bg-indigo-100 text-indigo-800',
  cancelado: 'bg-rose-100 text-rose-700',
};

export const QuotesSection: React.FC<QuotesSectionProps> = ({
  exams,
  vets,
  priceTables,
  onConvertToOrder,
  onToast,
}) => {
  // Listagem de orçamentos
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [loadingQuotes, setLoadingQuotes] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'todos' | QuoteStatus>('todos');
  const [quotesPage, setQuotesPage] = useState(1);
  const [busyQuoteId, setBusyQuoteId] = useState<string | null>(null);

  // Formulário de Novo Orçamento
  const [clientMode, setClientMode] = useState<'vet' | 'avulso'>('vet');
  const [selectedVetId, setSelectedVetId] = useState<string>('');
  const [clientName, setClientName] = useState('');
  const [clinicName, setClinicName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [patientName, setPatientName] = useState('');
  const [species, setSpecies] = useState('Canino');
  const [selectedTableId, setSelectedTableId] = useState<string>('');
  const [selectedExamIds, setSelectedExamIds] = useState<string[]>([]);
  const [examQuantities, setExamQuantities] = useState<Record<string, number>>({});
  const [validityDays, setValidityDays] = useState<7 | 15 | 30>(15);
  const [notes, setNotes] = useState('');
  const [savingAction, setSavingAction] = useState<
    null | 'save' | 'pdf' | 'print' | 'whatsapp'
  >(null);

  const activePriceTables = useMemo(() => {
    const active = priceTables.filter((pt) => pt.is_active !== false);
    return active.length > 0 ? active : priceTables;
  }, [priceTables]);

  const defaultPriceTableId = useMemo(
    () => activePriceTables[0]?.id || priceTables[0]?.id || '',
    [activePriceTables, priceTables]
  );

  useEffect(() => {
    if (!selectedTableId && defaultPriceTableId) {
      setSelectedTableId(defaultPriceTableId);
    }
  }, [selectedTableId, defaultPriceTableId]);

  const loadQuotes = async () => {
    setLoadingQuotes(true);
    try {
      const list = await api.getQuotes();
      setQuotes(list);
    } catch (err: any) {
      onToast(err?.message || 'Erro ao carregar histórico de orçamentos.');
    } finally {
      setLoadingQuotes(false);
    }
  };

  useEffect(() => {
    void loadQuotes();
  }, []);

  const activePriceTable = useMemo(
    () =>
      priceTables.find((pt) => pt.id === selectedTableId) ||
      activePriceTables[0] ||
      null,
    [priceTables, activePriceTables, selectedTableId]
  );

  const getExamUnitPrice = (ex: Exam): number => {
    const entry = (activePriceTable?.prices || activePriceTable?.items || []).find(
      (p) => p.exam_id === ex.id
    );
    return Number(entry?.price ?? ex.price ?? ex.base_price ?? 0);
  };

  const handleSelectVet = (vetId: string) => {
    setSelectedVetId(vetId);
    const vet = vets.find((v) => v.id === vetId);
    if (!vet) return;

    setClientName(vet.name || '');
    setClinicName(vet.clinic_name || '');
    setPhone(vet.phone || '');
    setEmail(vet.email || '');

    // Auto-select partner price table matching clinic or vet name if available
    const normClinic = normalizeStr(vet.clinic_name);
    const normVet = normalizeStr(vet.name);
    const matchedTable = activePriceTables.find((pt) => {
      const ptPartner = normalizeStr(pt.partner_clinic);
      const ptName = normalizeStr(pt.name);
      if (normClinic && (ptPartner.includes(normClinic) || normClinic.includes(ptPartner) && ptPartner.length >= 3 || ptName.includes(normClinic))) {
        return true;
      }
      if (normVet && ptPartner && (ptPartner.includes(normVet) || normVet.includes(ptPartner))) {
        return true;
      }
      return false;
    });
    if (matchedTable) {
      setSelectedTableId(matchedTable.id);
    } else if (defaultPriceTableId) {
      setSelectedTableId(defaultPriceTableId);
    }
  };

  const handleExamIdsChange = (nextIds: string[]) => {
    setSelectedExamIds(nextIds);
    setExamQuantities((prev) => {
      const next: Record<string, number> = {};
      for (const id of nextIds) {
        next[id] = Math.max(1, prev[id] || 1);
      }
      return next;
    });
  };

  const updateExamQty = (examId: string, nextQty: number) => {
    const clamped = Math.max(1, Math.min(99, Math.floor(Number(nextQty) || 1)));
    setExamQuantities((prev) => ({ ...prev, [examId]: clamped }));
  };

  const removeExam = (examId: string) => {
    setSelectedExamIds((prev) => prev.filter((id) => id !== examId));
    setExamQuantities((prev) => {
      const copy = { ...prev };
      delete copy[examId];
      return copy;
    });
  };

  const previewItems: QuoteItem[] = useMemo(() => {
    return selectedExamIds
      .map((id) => exams.find((e) => e.id === id))
      .filter((e): e is Exam => Boolean(e))
      .map((ex) => {
        const qty = Math.max(1, examQuantities[ex.id] || 1);
        const unitPrice = getExamUnitPrice(ex);
        const subtotal = Math.round(unitPrice * qty * 100) / 100;
        return {
          exam_id: ex.id,
          exam_code: ex.code,
          exam_name: ex.name,
          tube_type: ex.tube_type || 'Conforme protocolo',
          delivery_days: Number(ex.delivery_days || 0),
          delivery_time_label: ex.delivery_time_label || '',
          quantity: qty,
          unit_price: unitPrice,
          subtotal,
        };
      });
  }, [selectedExamIds, exams, examQuantities, activePriceTable]);

  const previewTotalAmount = useMemo(
    () =>
      Math.round(
        previewItems.reduce((sum, item) => sum + Number(item.subtotal || 0), 0) * 100
      ) / 100,
    [previewItems]
  );

  const previewMaxDeliveryDays = useMemo(
    () => getQuoteMaxDeliveryDays(previewItems),
    [previewItems]
  );

  const computedValidUntil = useMemo(() => addDaysIso(validityDays), [validityDays]);

  const resetCreatorForm = () => {
    setSelectedVetId('');
    setClientName('');
    setClinicName('');
    setPhone('');
    setEmail('');
    setPatientName('');
    setSpecies('Canino');
    setSelectedTableId(defaultPriceTableId);
    setSelectedExamIds([]);
    setExamQuantities({});
    setValidityDays(15);
    setNotes('');
  };

  const createQuoteOnServer = async (initialStatus: QuoteStatus = 'rascunho'): Promise<Quote | null> => {
    if (previewItems.length === 0) {
      onToast('Selecione ao menos 1 exame para gerar o orçamento.');
      return null;
    }

    const created = await api.createQuote({
      vet_id: clientMode === 'vet' && selectedVetId ? selectedVetId : null,
      price_table_id: selectedTableId || null,
      client_name: clientName.trim() || undefined,
      clinic_name: clinicName.trim() || undefined,
      phone: phone.trim() || undefined,
      email: email.trim() || undefined,
      patient_name: patientName.trim() || undefined,
      species: species.trim() || undefined,
      valid_until: computedValidUntil,
      validity_days: validityDays,
      notes: notes.trim() || undefined,
      status: initialStatus,
      items: previewItems.map((it) => ({
        exam_id: it.exam_id,
        quantity: it.quantity,
      })),
    });

    setQuotes((prev) => [created, ...prev.filter((q) => q.id !== created.id)]);
    return created;
  };

  const handleCreateAndAction = async (action: 'save' | 'pdf' | 'print' | 'whatsapp') => {
    if (previewItems.length === 0) {
      onToast('Selecione ao menos 1 exame para gerar o orçamento.');
      return;
    }
    setSavingAction(action);
    try {
      const created = await createQuoteOnServer(action === 'whatsapp' ? 'enviado' : 'rascunho');
      if (!created) return;

      if (action === 'save') {
        onToast(`Orçamento ${created.quote_number} salvo com sucesso!`);
        resetCreatorForm();
        return;
      }

      if (action === 'print') {
        openQuotePrintView(created);
        onToast(`Orçamento ${created.quote_number} salvo e enviado para impressão!`);
        resetCreatorForm();
        return;
      }

      if (action === 'pdf') {
        try {
          const res = await api.generateQuotePdf(created.id);
          if (res?.quote) {
            setQuotes((prev) => prev.map((q) => (q.id === created.id ? res.quote! : q)));
          } else if (res?.pdf_url) {
            setQuotes((prev) =>
              prev.map((q) => (q.id === created.id ? { ...q, pdf_url: res.pdf_url } : q))
            );
          }
          if (res?.pdf_url) {
            window.open(res.pdf_url, '_blank', 'noopener,noreferrer');
            onToast(`Orçamento ${created.quote_number} salvo e PDF timbrado gerado!`);
          } else {
            downloadQuoteFallbackPdf(created);
            onToast(`Orçamento ${created.quote_number} salvo e PDF baixado!`);
          }
        } catch {
          downloadQuoteFallbackPdf(created);
          onToast(`Orçamento ${created.quote_number} salvo e PDF gerado localmente!`);
        }
        resetCreatorForm();
        return;
      }

      if (action === 'whatsapp') {
        let pdfUrl: string | null = created.pdf_url || null;
        try {
          const res = await api.generateQuotePdf(created.id);
          pdfUrl = res?.pdf_url || null;
          if (res?.quote) {
            setQuotes((prev) => prev.map((q) => (q.id === created.id ? res.quote! : q)));
          } else if (pdfUrl) {
            setQuotes((prev) =>
              prev.map((q) => (q.id === created.id ? { ...q, pdf_url: pdfUrl } : q))
            );
          }
        } catch {
          pdfUrl = null;
        }
        openQuoteWhatsApp({ quote: created, phone: created.phone, pdfUrl });
        onToast(
          pdfUrl
            ? `Orçamento ${created.quote_number} publicado e WhatsApp aberto com link do PDF!`
            : `Orçamento ${created.quote_number} salvo e WhatsApp aberto!`
        );
        resetCreatorForm();
      }
    } catch (err: any) {
      onToast(err?.message || 'Erro ao salvar orçamento.');
    } finally {
      setSavingAction(null);
    }
  };

  // Ações no Histórico
  const handleGeneratePdfForExisting = async (quote: Quote) => {
    setBusyQuoteId(quote.id);
    try {
      const res = await api.generateQuotePdf(quote.id);
      if (res?.quote) {
        setQuotes((prev) => prev.map((q) => (q.id === quote.id ? res.quote! : q)));
      } else if (res?.pdf_url) {
        setQuotes((prev) =>
          prev.map((q) => (q.id === quote.id ? { ...q, pdf_url: res.pdf_url } : q))
        );
      }
      if (res?.pdf_url) {
        window.open(res.pdf_url, '_blank', 'noopener,noreferrer');
        onToast(`PDF timbrado do orçamento ${quote.quote_number} gerado!`);
      } else {
        downloadQuoteFallbackPdf(quote);
        onToast(`PDF do orçamento ${quote.quote_number} baixado!`);
      }
    } catch {
      downloadQuoteFallbackPdf(quote);
      onToast(`PDF do orçamento ${quote.quote_number} gerado localmente!`);
    } finally {
      setBusyQuoteId(null);
    }
  };

  const handleWhatsAppForExisting = async (quote: Quote) => {
    setBusyQuoteId(quote.id);
    let pdfUrl: string | null = quote.pdf_url || null;
    try {
      if (!pdfUrl) {
        const res = await api.generateQuotePdf(quote.id);
        pdfUrl = res?.pdf_url || null;
        if (res?.quote) {
          setQuotes((prev) => prev.map((q) => (q.id === quote.id ? res.quote! : q)));
        } else if (pdfUrl) {
          setQuotes((prev) =>
            prev.map((q) => (q.id === quote.id ? { ...q, pdf_url: pdfUrl } : q))
          );
        }
      }
      if (quote.status === 'rascunho') {
        const updated = await api.updateQuote(quote.id, { status: 'enviado' });
        setQuotes((prev) => prev.map((q) => (q.id === quote.id ? updated : q)));
      }
    } catch {
      // proceed with WhatsApp even if PDF publish fails
    } finally {
      setBusyQuoteId(null);
    }
    openQuoteWhatsApp({ quote, phone: quote.phone, pdfUrl });
    onToast(`WhatsApp aberto para o orçamento ${quote.quote_number}!`);
  };

  const handleCopyWhatsAppMessage = async (quote: Quote) => {
    const msg = buildQuoteWhatsAppMessage(quote, quote.pdf_url);
    try {
      await navigator.clipboard.writeText(msg);
      onToast(`Mensagem do orçamento ${quote.quote_number} copiada para a área de transferência!`);
    } catch {
      onToast('Não foi possível copiar automaticamente.');
    }
  };

  const handleDuplicateQuote = (quote: Quote) => {
    if (quote.vet_id && vets.some((v) => v.id === quote.vet_id)) {
      setClientMode('vet');
      setSelectedVetId(quote.vet_id);
    } else {
      setClientMode('avulso');
      setSelectedVetId('');
    }
    setClientName(quote.client_name || '');
    setClinicName(quote.clinic_name || '');
    setPhone(quote.phone || '');
    setEmail(quote.email || '');
    setPatientName(quote.patient_name || '');
    setSpecies(quote.species || 'Canino');
    if (quote.price_table_id && priceTables.some((pt) => pt.id === quote.price_table_id)) {
      setSelectedTableId(quote.price_table_id);
    }
    const validIds: string[] = [];
    const qtyMap: Record<string, number> = {};
    for (const item of quote.items || []) {
      if (exams.some((e) => e.id === item.exam_id)) {
        if (!validIds.includes(item.exam_id)) {
          validIds.push(item.exam_id);
          qtyMap[item.exam_id] = Math.max(1, Number(item.quantity || 1));
        } else {
          qtyMap[item.exam_id] = (qtyMap[item.exam_id] || 1) + Math.max(1, Number(item.quantity || 1));
        }
      }
    }
    setSelectedExamIds(validIds);
    setExamQuantities(qtyMap);
    setNotes(quote.notes || '');
    setValidityDays(15);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    onToast(`Dados do orçamento ${quote.quote_number} carregados no formulário para duplicação.`);
  };

  const handleChangeQuoteStatus = async (quote: Quote, nextStatus: QuoteStatus) => {
    if (quote.status === nextStatus) return;
    setBusyQuoteId(quote.id);
    try {
      const updated = await api.updateQuote(quote.id, { status: nextStatus });
      setQuotes((prev) => prev.map((q) => (q.id === quote.id ? updated : q)));
      onToast(`Status do orçamento ${quote.quote_number} atualizado para ${STATUS_LABELS[nextStatus]}.`);
    } catch (err: any) {
      onToast(err?.message || 'Erro ao atualizar status do orçamento.');
    } finally {
      setBusyQuoteId(null);
    }
  };

  const handleDeleteQuote = async (quote: Quote) => {
    if (quote.status !== 'rascunho' && quote.status !== 'cancelado') {
      onToast('Somente orçamentos em Rascunho ou Cancelados podem ser excluídos.');
      return;
    }
    setBusyQuoteId(quote.id);
    try {
      await api.deleteQuote(quote.id);
      setQuotes((prev) => prev.filter((q) => q.id !== quote.id));
      onToast(`Orçamento ${quote.quote_number} excluído.`);
    } catch (err: any) {
      onToast(err?.message || 'Erro ao excluir orçamento.');
    } finally {
      setBusyQuoteId(null);
    }
  };

  const filteredQuotes = useMemo(() => {
    const q = normalizeStr(searchQuery);
    return quotes.filter((item) => {
      if (statusFilter !== 'todos' && item.status !== statusFilter) return false;
      if (!q) return true;
      const hay = normalizeStr(
        `${item.quote_number} ${item.client_name} ${item.clinic_name} ${item.patient_name} ${item.phone}`
      );
      return hay.includes(q);
    });
  }, [quotes, searchQuery, statusFilter]);

  return (
    <div className="space-y-6">
      {/* BLOCO 1: CRIAR ORÇAMENTO RÁPIDO E PRÁTICO */}
      <div className="bg-white rounded-[24px] sm:rounded-[28px] p-4 sm:p-6 border border-black/5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#0b2240] text-white flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5 text-[#7fdbea]" />
            </div>
            <div>
              <h2 className="font-display text-[20px] sm:text-[22px] font-semibold text-[#1d1d1f]">
                Novo Orçamento de Exames
              </h2>
              <p className="text-[12px] text-[#707070]">
                Monte orçamentos em segundos com código, tubo, prazo, valores da tabela e envio direto por PDF, impressão ou WhatsApp.
              </p>
            </div>
          </div>

          {/* Toggle Veterinário Parceiro vs Avulso / Tutor */}
          <div className="inline-flex rounded-full bg-[#f5f5f7] p-1 border border-black/5 self-start sm:self-center">
            <button
              type="button"
              onClick={() => setClientMode('vet')}
              className={`px-3.5 py-1.5 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
                clientMode === 'vet'
                  ? 'bg-[#0b2240] text-white shadow-xs'
                  : 'text-[#5b6675] hover:text-[#1d1d1f]'
              }`}
            >
              <Stethoscope className="w-3.5 h-3.5" />
              Veterinário / Clínica
            </button>
            <button
              type="button"
              onClick={() => {
                setClientMode('avulso');
                setSelectedVetId('');
              }}
              className={`px-3.5 py-1.5 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
                clientMode === 'avulso'
                  ? 'bg-[#0b2240] text-white shadow-xs'
                  : 'text-[#5b6675] hover:text-[#1d1d1f]'
              }`}
            >
              <UserIcon className="w-3.5 h-3.5" />
              Avulso / Tutor
            </button>
          </div>
        </div>

        {/* Dados do Destinatário + Tabela de Preços */}
        <div className="bg-[#f8fafc] rounded-2xl p-4 border border-slate-200/70 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
            {clientMode === 'vet' && (
              <div className="lg:col-span-6">
                <label className="block text-[11px] font-semibold text-[#5b6675] mb-1">
                  Veterinário / Clínica Parceira
                </label>
                <select
                  value={selectedVetId}
                  onChange={(e) => handleSelectVet(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-[12.5px] font-semibold text-[#1d1d1f]"
                >
                  <option value="">Selecione um veterinário parceiro...</option>
                  {vets.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} {v.crmv ? `(${v.crmv})` : ''} — {v.clinic_name || 'Sem clínica'}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className={clientMode === 'vet' ? 'lg:col-span-6' : 'lg:col-span-4'}>
              <label className="block text-[11px] font-semibold text-[#5b6675] mb-1">
                Tabela de Preços
              </label>
              <select
                value={selectedTableId}
                onChange={(e) => setSelectedTableId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-[12.5px] font-semibold text-[#1d1d1f]"
              >
                {priceTables.map((pt) => (
                  <option key={pt.id} value={pt.id}>
                    {pt.name}
                    {pt.partner_clinic ? ` — ${pt.partner_clinic}` : ''}
                    {!pt.is_active ? ' (Inativa)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className={clientMode === 'vet' ? 'lg:col-span-4' : 'lg:col-span-4'}>
              <label className="block text-[11px] font-semibold text-[#5b6675] mb-1">
                Cliente / Tutor (Opcional)
              </label>
              <input
                type="text"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Nome do solicitante ou tutor"
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-[12.5px] text-[#1d1d1f]"
              />
            </div>

            <div className={clientMode === 'vet' ? 'lg:col-span-4' : 'lg:col-span-4'}>
              <label className="block text-[11px] font-semibold text-[#5b6675] mb-1">
                Clínica (Opcional)
              </label>
              <input
                type="text"
                value={clinicName}
                onChange={(e) => setClinicName(e.target.value)}
                placeholder="Nome da clínica / hospital"
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-[12.5px] text-[#1d1d1f]"
              />
            </div>

            <div className="lg:col-span-4">
              <label className="block text-[11px] font-semibold text-[#5b6675] mb-1">
                WhatsApp / Telefone (Opcional)
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="(16) 99999-9999"
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-[12.5px] text-[#1d1d1f]"
              />
            </div>

            <div className="lg:col-span-4">
              <label className="block text-[11px] font-semibold text-[#5b6675] mb-1">
                E-mail (Opcional)
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="contato@clinica.com.br"
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-[12.5px] text-[#1d1d1f]"
              />
            </div>

            <div className="lg:col-span-4">
              <label className="block text-[11px] font-semibold text-[#5b6675] mb-1">
                Paciente (Opcional)
              </label>
              <input
                type="text"
                value={patientName}
                onChange={(e) => setPatientName(e.target.value)}
                placeholder="Nome do animal"
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-[12.5px] text-[#1d1d1f]"
              />
            </div>

            <div className="lg:col-span-4">
              <label className="block text-[11px] font-semibold text-[#5b6675] mb-1">
                Espécie (Opcional)
              </label>
              <select
                value={species}
                onChange={(e) => setSpecies(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-[12.5px] text-[#1d1d1f]"
              >
                <option value="Canino">Canino</option>
                <option value="Felino">Felino</option>
                <option value="Equino">Equino</option>
                <option value="Silvestre">Silvestre</option>
                <option value="Outro">Outro</option>
              </select>
            </div>
          </div>
        </div>

        {/* Seletor de Exames */}
        <div>
          <ExamMultiPicker
            exams={exams}
            selectedExamIds={selectedExamIds}
            onChange={handleExamIdsChange}
            activePriceTable={activePriceTable}
            title="Adicionar Exames ao Orçamento"
            compact
          />
        </div>

        {/* Tabela de Prévia ao Vivo dos Exames Selecionados */}
        {previewItems.length > 0 && (
          <div className="rounded-2xl border border-slate-200/80 overflow-hidden bg-white">
            <div className="bg-[#0b2240] text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] font-semibold uppercase tracking-wide text-[#7fdbea]">
                Prévia do Orçamento ({previewItems.length} item(ns))
              </span>
              <div className="flex items-center gap-4 text-[12px]">
                <span className="inline-flex items-center gap-1 text-white/85">
                  <Clock className="w-3.5 h-3.5 text-[#7fdbea]" />
                  Maior Prazo:{' '}
                  <strong className="text-white">
                    {previewMaxDeliveryDays === 0
                      ? 'Mesmo dia'
                      : `${previewMaxDeliveryDays} dia(s) útil(eis)`}
                  </strong>
                </span>
                <span className="font-mono text-[15px] font-bold text-white">
                  Total Geral: R$ {formatCurrency(previewTotalAmount)}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12px]">
                <thead>
                  <tr className="bg-[#f8fafc] text-[#5b6675] uppercase text-[10.5px] border-b border-slate-200">
                    <th className="py-2.5 px-3 font-semibold">Código</th>
                    <th className="py-2.5 px-3 font-semibold">Nome do Exame</th>
                    <th className="py-2.5 px-3 font-semibold">Tubo / Amostra</th>
                    <th className="py-2.5 px-3 font-semibold">Prazo</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Qtd</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Valor Unit.</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Subtotal</th>
                    <th className="py-2.5 px-2 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f0f0f5]">
                  {previewItems.map((item) => (
                    <tr key={item.exam_id} className="hover:bg-[#f5f5f7]/60">
                      <td className="py-2.5 px-3 font-mono font-bold text-[#0071e3] whitespace-nowrap">
                        {item.exam_code}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-[#1d1d1f]">
                        {item.exam_name}
                      </td>
                      <td className="py-2.5 px-3 text-[#5b6675]">
                        {item.tube_type}
                      </td>
                      <td className="py-2.5 px-3 text-[#5b6675] whitespace-nowrap">
                        {formatQuoteDeliveryLabel(item)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1 justify-center">
                          <button
                            type="button"
                            onClick={() => updateExamQty(item.exam_id, item.quantity - 1)}
                            disabled={item.quantity <= 1}
                            className="w-6 h-6 rounded-full bg-[#f5f5f7] hover:bg-[#e5e5ea] disabled:opacity-40 flex items-center justify-center text-[#1d1d1f] cursor-pointer"
                            title="Diminuir quantidade"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <input
                            type="number"
                            min={1}
                            max={99}
                            value={item.quantity}
                            onChange={(e) => updateExamQty(item.exam_id, Number(e.target.value))}
                            className="w-11 text-center py-0.5 rounded-lg bg-[#f5f5f7] font-mono text-[12px] font-bold text-[#1d1d1f]"
                          />
                          <button
                            type="button"
                            onClick={() => updateExamQty(item.exam_id, item.quantity + 1)}
                            className="w-6 h-6 rounded-full bg-[#f5f5f7] hover:bg-[#e5e5ea] flex items-center justify-center text-[#1d1d1f] cursor-pointer"
                            title="Aumentar quantidade"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[#5b6675] text-right whitespace-nowrap">
                        R$ {formatCurrency(item.unit_price)}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-[#0b2240] text-right whitespace-nowrap">
                        R$ {formatCurrency(item.subtotal)}
                      </td>
                      <td className="py-2.5 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => removeExam(item.exam_id)}
                          className="p-1 rounded-full text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                          title="Remover exame"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Validade + Observações / Preparo */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-4 space-y-1.5">
            <label className="block text-[11px] font-semibold text-[#5b6675]">
              Validade do Orçamento
            </label>
            <div className="flex items-center gap-1.5">
              {([7, 15, 30] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => setValidityDays(days)}
                  className={`flex-1 py-2 rounded-xl text-[12px] font-semibold transition cursor-pointer ${
                    validityDays === days
                      ? 'bg-[#0b2240] text-white'
                      : 'bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e5e5ea]'
                  }`}
                >
                  {days} dias
                </button>
              ))}
            </div>
            <div className="text-[11px] text-[#707070] inline-flex items-center gap-1">
              <Calendar className="w-3 h-3 text-[#0071e3]" />
              Válido até <strong>{formatQuoteDateBR(computedValidUntil)}</strong>
            </div>
          </div>

          <div className="lg:col-span-8">
            <label className="block text-[11px] font-semibold text-[#5b6675] mb-1">
              Observações / Orientações de Preparo (Opcional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ex: Jejum alimentar de 8 horas para exames bioquímicos. Amostras recebidas até 16h..."
              className="w-full px-3.5 py-2 rounded-xl bg-[#f5f5f7] text-[12.5px] text-[#1d1d1f]"
            />
          </div>
        </div>

        {/* Barra de Ações de Saída */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#f0f0f5]">
          <div className="text-[12px] text-[#5b6675]">
            {previewItems.length > 0 ? (
              <span>
                <strong>{previewItems.length}</strong> exame(s) • Total:{' '}
                <strong className="font-mono text-[#0b2240]">
                  R$ {formatCurrency(previewTotalAmount)}
                </strong>
              </span>
            ) : (
              <span>Selecione os exames acima para habilitar as ações do orçamento.</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={previewItems.length === 0 || savingAction !== null}
              onClick={() => void handleCreateAndAction('save')}
              className="px-4 py-2 rounded-full bg-[#f5f5f7] hover:bg-[#e5e5ea] disabled:opacity-40 text-[#1d1d1f] text-[12px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              {savingAction === 'save' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-[#0071e3]" />
              )}
              Salvar Rascunho
            </button>

            <button
              type="button"
              disabled={previewItems.length === 0 || savingAction !== null}
              onClick={() => void handleCreateAndAction('pdf')}
              className="px-4 py-2 rounded-full bg-[#0071e3] hover:bg-[#0062c4] disabled:opacity-40 text-white text-[12px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              {savingAction === 'pdf' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileDown className="w-3.5 h-3.5" />
              )}
              Gerar PDF Timbrado
            </button>

            <button
              type="button"
              disabled={previewItems.length === 0 || savingAction !== null}
              onClick={() => void handleCreateAndAction('print')}
              className="px-4 py-2 rounded-full bg-[#0b2240] hover:opacity-95 disabled:opacity-40 text-white text-[12px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              {savingAction === 'print' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Printer className="w-3.5 h-3.5" />
              )}
              Imprimir
            </button>

            <button
              type="button"
              disabled={previewItems.length === 0 || savingAction !== null}
              onClick={() => void handleCreateAndAction('whatsapp')}
              className="px-4 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-[12px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              {savingAction === 'whatsapp' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <MessageCircle className="w-3.5 h-3.5" />
              )}
              Enviar WhatsApp
            </button>
          </div>
        </div>
      </div>

      {/* BLOCO 2: HISTÓRICO DE ORÇAMENTOS */}
      <div className="bg-white rounded-[24px] sm:rounded-[28px] p-4 sm:p-6 border border-black/5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-[19px] sm:text-[21px] font-semibold text-[#1d1d1f]">
              Histórico de Orçamentos ({filteredQuotes.length})
            </h3>
            <p className="text-[12px] text-[#707070]">
              Pesquise, reenvie por PDF/WhatsApp, duplique ou converta em atendimento com 1 clique.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadQuotes()}
            disabled={loadingQuotes}
            className="px-3.5 py-1.5 rounded-full bg-[#f5f5f7] hover:bg-[#e5e5ea] text-[#1d1d1f] text-[12px] font-semibold inline-flex items-center gap-1.5 self-start sm:self-center cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingQuotes ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
        </div>

        {/* Busca + Filtros de Status */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[#86868b] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setQuotesPage(1);
              }}
              placeholder="Buscar por nº ORC-YYYY-XXXX, cliente, clínica ou paciente..."
              className="w-full pl-9 pr-3 py-2 rounded-full bg-[#f5f5f7] text-[12.5px] text-[#1d1d1f]"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'todos', label: 'Todos' },
                { id: 'rascunho', label: 'Rascunho' },
                { id: 'enviado', label: 'Enviado' },
                { id: 'aprovado', label: 'Aprovado' },
                { id: 'convertido', label: 'Convertido' },
                { id: 'cancelado', label: 'Cancelado' },
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  setStatusFilter(st.id);
                  setQuotesPage(1);
                }}
                className={`px-3 py-1.5 rounded-full text-[11.5px] font-semibold transition cursor-pointer ${
                  statusFilter === st.id
                    ? 'bg-[#0b2240] text-white'
                    : 'bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e5e5ea]'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        </div>

        {/* Tabela do Histórico */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[12px]">
            <thead>
              <tr className="text-[#86868b] uppercase border-b border-[#e8e8ed] text-[10.5px]">
                <th className="py-2.5 px-3 font-semibold">Nº / Data</th>
                <th className="py-2.5 px-3 font-semibold">Cliente / Clínica</th>
                <th className="py-2.5 px-3 font-semibold">Exames</th>
                <th className="py-2.5 px-3 font-semibold">Validade</th>
                <th className="py-2.5 px-3 font-semibold text-right">Total</th>
                <th className="py-2.5 px-3 font-semibold">Status</th>
                <th className="py-2.5 px-3 font-semibold text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f0f0f5]">
              {loadingQuotes && quotes.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#707070]">
                    Carregando orçamentos...
                  </td>
                </tr>
              ) : filteredQuotes.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#707070]">
                    Nenhum orçamento encontrado para os filtros selecionados.
                  </td>
                </tr>
              ) : (
                filteredQuotes
                  .slice((quotesPage - 1) * 10, quotesPage * 10)
                  .map((q) => {
                    const expired = isQuoteExpired(q);
                    const isBusy = busyQuoteId === q.id;
                    const canDelete = q.status === 'rascunho' || q.status === 'cancelado';
                    const canConvert = q.status !== 'convertido' && q.status !== 'cancelado';

                    return (
                      <tr key={q.id} className="hover:bg-[#f5f5f7]/60">
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="font-mono font-bold text-[#0b2240]">
                            {q.quote_number}
                          </div>
                          <div className="text-[10.5px] text-[#86868b]">
                            {formatQuoteDateBR(q.created_at)}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-[#1d1d1f]">
                            {q.client_name || 'Avulso'}
                          </div>
                          <div className="text-[11px] text-[#707070]">
                            {[q.clinic_name, q.patient_name ? `Pet: ${q.patient_name}` : '']
                              .filter(Boolean)
                              .join(' • ') || '—'}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 max-w-xs">
                          <div className="text-[11.5px] text-[#1d1d1f] font-medium">
                            {(q.items || []).length} exame(s)
                          </div>
                          <div className="text-[10.5px] text-[#707070] truncate">
                            {(q.items || [])
                              .map((it) => `[${it.exam_code}] ${it.exam_name}`)
                              .join(', ')}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="text-[#5b6675]">{formatQuoteDateBR(q.valid_until)}</div>
                          {expired && (
                            <span className="inline-block mt-0.5 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                              Expirado
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-bold text-[#0b2240] text-right whitespace-nowrap">
                          R$ {formatCurrency(Number(q.total_amount || 0))}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <select
                            value={q.status}
                            disabled={isBusy}
                            onChange={(e) =>
                              void handleChangeQuoteStatus(q, e.target.value as QuoteStatus)
                            }
                            className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border-0 cursor-pointer ${
                              STATUS_BADGE_CLASSES[q.status] || 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            <option value="rascunho">Rascunho</option>
                            <option value="enviado">Enviado</option>
                            <option value="aprovado">Aprovado</option>
                            <option value="convertido">Convertido</option>
                            <option value="cancelado">Cancelado</option>
                          </select>
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1 flex-wrap">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleGeneratePdfForExisting(q)}
                              title="Gerar / Abrir PDF Timbrado"
                              className="px-2.5 py-1 rounded-full bg-[#e8f2fd] hover:bg-[#0071e3] text-[#0071e3] hover:text-white text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer"
                            >
                              <FileDown className="w-3 h-3" />
                              PDF
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => openQuotePrintView(q)}
                              title="Imprimir orçamento"
                              className="p-1.5 rounded-full bg-[#f5f5f7] hover:bg-[#e5e5ea] text-[#1d1d1f] transition cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleWhatsAppForExisting(q)}
                              title="Enviar por WhatsApp"
                              className="p-1.5 rounded-full bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white transition cursor-pointer"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleCopyWhatsAppMessage(q)}
                              title="Copiar texto para WhatsApp"
                              className="p-1.5 rounded-full bg-[#f5f5f7] hover:bg-[#e5e5ea] text-[#5b6675] transition cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => handleDuplicateQuote(q)}
                              title="Duplicar orçamento"
                              className="p-1.5 rounded-full bg-[#f5f5f7] hover:bg-[#e5e5ea] text-[#5b6675] transition cursor-pointer"
                            >
                              <Files className="w-3.5 h-3.5" />
                            </button>

                            {canConvert && (
                              <button
                                type="button"
                                onClick={() => onConvertToOrder(q)}
                                title="Converter orçamento em atendimento com 1 clique"
                                className="px-2.5 py-1 rounded-full bg-[#0b2240] hover:bg-[#0071e3] text-white text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer"
                              >
                                <ArrowRightCircle className="w-3 h-3" />
                                Converter
                              </button>
                            )}

                            {canDelete && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeleteQuote(q)}
                                title="Excluir orçamento"
                                className="p-1.5 rounded-full text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
              )}
            </tbody>
          </table>
        </div>

        <PaginationBar
          page={quotesPage}
          pageSize={10}
          totalItems={filteredQuotes.length}
          onPageChange={setQuotesPage}
        />
      </div>
    </div>
  );
};
