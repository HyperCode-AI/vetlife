import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Eye,
  Image as ImageIcon,
  Loader2,
  Pencil,
  PenTool,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Signature, signaturesApi } from '../services/signaturesApi';
import { getSignatureRows, MAX_SIGNATURES } from '../utils/signatureBlock';

export interface SignaturesManagerProps {
  onSignaturesChange?: (signatures: Signature[]) => void;
}

const ALLOWED_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_IMAGE_WIDTH_PX = 1000;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo de imagem selecionado.'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Arquivo de imagem inválido ou corrompido.'));
    img.src = src;
  });
}

async function processSignatureImageFile(file: File): Promise<string> {
  if (!ALLOWED_MIME_TYPES.includes(file.type)) {
    throw new Error('Formato não suportado. Envie uma imagem PNG, JPG ou WebP.');
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new Error('A imagem excede o limite de 5 MB. Selecione um arquivo menor.');
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await loadImage(rawDataUrl);

  // Convert WebP to PNG even when within width bounds so server-side PDF embedding supports it natively
  if (img.naturalWidth <= MAX_IMAGE_WIDTH_PX && file.type !== 'image/webp') {
    return rawDataUrl;
  }

  const scale = img.naturalWidth > MAX_IMAGE_WIDTH_PX ? MAX_IMAGE_WIDTH_PX / img.naturalWidth : 1;
  const targetWidth = Math.max(1, Math.round(img.naturalWidth * scale));
  const targetHeight = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return rawDataUrl;
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  const outputMime = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  return outputMime === 'image/jpeg'
    ? canvas.toDataURL('image/jpeg', 0.92)
    : canvas.toDataURL('image/png');
}

export const SignaturesManager: React.FC<SignaturesManagerProps> = ({ onSignaturesChange }) => {
  const [signatures, setSignatures] = useState<Signature[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState('');
  const [isActiveInput, setIsActiveInput] = useState(true);
  const [processingImage, setProcessingImage] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const showSuccess = useCallback((message: string) => {
    setFeedback(message);
    window.setTimeout(() => {
      setFeedback((prev) => (prev === message ? null : prev));
    }, 3500);
  }, []);

  const syncSignatures = useCallback(
    (next: Signature[]) => {
      setSignatures(next);
      onSignaturesChange?.(next);
    },
    [onSignaturesChange]
  );

  const fetchSignatures = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await signaturesApi.list();
      syncSignatures(list);
    } catch (err: any) {
      setError(err?.message || 'Não foi possível carregar as assinaturas.');
    } finally {
      setLoading(false);
    }
  }, [syncSignatures]);

  useEffect(() => {
    fetchSignatures();
  }, [fetchSignatures]);

  const limitReached = signatures.length >= MAX_SIGNATURES;
  const activeCount = signatures.filter((s) => s.is_active).length;
  const previewRows = getSignatureRows(signatures);

  const resetForm = () => {
    setEditingId(null);
    setNameInput('');
    setImageDataUrl('');
    setIsActiveInput(true);
    setFormError(null);
    setFormOpen(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const openCreateForm = () => {
    if (limitReached) return;
    setEditingId(null);
    setNameInput('');
    setImageDataUrl('');
    setIsActiveInput(true);
    setFormError(null);
    setFormOpen(true);
  };

  const openEditForm = (sig: Signature) => {
    setEditingId(sig.id);
    setNameInput(sig.name);
    setImageDataUrl(sig.image_data_url);
    setIsActiveInput(sig.is_active);
    setFormError(null);
    setFormOpen(true);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setFormError(null);
    setProcessingImage(true);
    try {
      const dataUrl = await processSignatureImageFile(file);
      setImageDataUrl(dataUrl);
    } catch (err: any) {
      setFormError(err?.message || 'Erro ao processar a imagem selecionada.');
    } finally {
      setProcessingImage(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const trimmedName = nameInput.trim();
    if (!trimmedName) {
      setFormError('Informe o nome da pessoa para identificação da assinatura.');
      return;
    }
    if (!imageDataUrl) {
      setFormError('Faça upload da imagem da assinatura (PNG, JPG ou WebP).');
      return;
    }
    if (!editingId && limitReached) {
      setFormError(`Limite máximo de ${MAX_SIGNATURES} assinaturas atingido.`);
      return;
    }

    setSaving(true);
    try {
      if (editingId) {
        await signaturesApi.update(editingId, {
          name: trimmedName,
          image_data_url: imageDataUrl,
          is_active: isActiveInput,
        });
        showSuccess('Assinatura atualizada com sucesso!');
      } else {
        const nextOrder =
          signatures.length > 0
            ? Math.max(...signatures.map((s) => s.display_order ?? 0)) + 1
            : 1;
        await signaturesApi.create({
          name: trimmedName,
          image_data_url: imageDataUrl,
          is_active: isActiveInput,
          display_order: nextOrder,
        });
        showSuccess('Assinatura cadastrada com sucesso!');
      }

      const updated = await signaturesApi.list();
      syncSignatures(updated);
      resetForm();
    } catch (err: any) {
      setFormError(err?.message || 'Não foi possível salvar a assinatura.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (sig: Signature) => {
    setBusyId(sig.id);
    setError(null);
    try {
      await signaturesApi.update(sig.id, { is_active: !sig.is_active });
      const updated = await signaturesApi.list();
      syncSignatures(updated);
      showSuccess(
        !sig.is_active
          ? `Assinatura de "${sig.name}" ativada nos laudos.`
          : `Assinatura de "${sig.name}" desativada nos laudos.`
      );
    } catch (err: any) {
      setError(err?.message || 'Erro ao alterar status da assinatura.');
    } finally {
      setBusyId(null);
    }
  };

  const handleMove = async (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= signatures.length) return;

    const current = signatures[index];
    const neighbor = signatures[targetIndex];
    setBusyId(current.id);
    setError(null);

    try {
      // Assign explicit distinct orders based on swapped positions to handle equal initial orders safely
      const currentNewOrder = targetIndex + 1;
      const neighborNewOrder = index + 1;

      await Promise.all([
        signaturesApi.update(current.id, { display_order: currentNewOrder }),
        signaturesApi.update(neighbor.id, { display_order: neighborNewOrder }),
      ]);

      const updated = await signaturesApi.list();
      syncSignatures(updated);
    } catch (err: any) {
      setError(err?.message || 'Erro ao reordenar assinaturas.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (sig: Signature) => {
    setBusyId(sig.id);
    setError(null);
    try {
      await signaturesApi.remove(sig.id);
      const updated = await signaturesApi.list();
      syncSignatures(updated);
      setConfirmDeleteId(null);
      if (editingId === sig.id) {
        resetForm();
      }
      showSuccess(`Assinatura de "${sig.name}" removida.`);
    } catch (err: any) {
      setError(err?.message || 'Erro ao excluir assinatura.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Main Card */}
      <div className="bg-white rounded-[24px] sm:rounded-[28px] p-4 sm:p-[28px] space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#e8f5f5] text-[#118a8a] text-[11px] font-semibold">
                <PenTool className="w-3 h-3" />
                {signatures.length} / {MAX_SIGNATURES} assinaturas cadastradas
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#e8f2fd] text-[#0071e3] text-[11px] font-semibold">
                <CheckCircle2 className="w-3 h-3" />
                {activeCount} {activeCount === 1 ? 'ativa nos laudos' : 'ativas nos laudos'}
              </span>
            </div>
            <h3 className="font-display text-[19px] sm:text-[21px] font-semibold text-[#1d1d1f]">
              Cadastro de Assinaturas
            </h3>
            <p className="text-[12px] text-[#707070] max-w-2xl">
              Gerencie as imagens de assinatura exibidas automaticamente no rodapé dos laudos (até 3 por linha, máximo de 2 linhas). Envie imagens com fundo transparente ou branco contendo a assinatura, nome e registro profissional.
            </p>
          </div>

          <div className="flex flex-col items-end gap-1.5 w-full sm:w-auto">
            <button
              type="button"
              onClick={openCreateForm}
              disabled={limitReached}
              className={`w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full text-[12px] font-semibold transition shrink-0 ${
                limitReached
                  ? 'bg-[#e5e5ea] text-[#8e8e93] cursor-not-allowed'
                  : 'bg-[#0071e3] text-white hover:opacity-95 cursor-pointer'
              }`}
            >
              <Plus className="w-4 h-4" />
              Nova Assinatura
            </button>
            {limitReached && (
              <span className="text-[11px] text-amber-700 font-medium">
                Limite máximo de {MAX_SIGNATURES} assinaturas atingido
              </span>
            )}
          </div>
        </div>

        {/* Alerts */}
        {error && (
          <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-[12px]">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => setError(null)}
              className="p-1 rounded-full hover:bg-red-100 transition cursor-pointer"
              aria-label="Fechar alerta"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {feedback && (
          <div className="flex items-center gap-2 px-4 py-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-[12px] font-medium">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}

        {/* Create / Edit Form Card */}
        {formOpen && (
          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border border-[#d2d2d7] bg-[#fafafa] p-4 sm:p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#e5e5ea]">
              <h4 className="font-display text-[15px] sm:text-[16px] font-semibold text-[#1d1d1f]">
                {editingId ? 'Editar Assinatura' : 'Cadastrar Nova Assinatura'}
              </h4>
              <button
                type="button"
                onClick={resetForm}
                className="p-1.5 rounded-full bg-white hover:bg-[#e5e5ea] text-[#707070] hover:text-[#1d1d1f] transition cursor-pointer"
                aria-label="Fechar formulário"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-[12px]">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-4">
                <div>
                  <label className="block text-[11px] font-semibold text-[#5b6675] mb-1.5">
                    Nome da pessoa *
                  </label>
                  <input
                    type="text"
                    required
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="Ex: Dra. Kerollyn Isabela M. P. Silva"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#d2d2d7] text-[13px] text-[#1d1d1f] focus:outline-none focus:ring-2 focus:ring-[#118a8a]/30 focus:border-[#118a8a]"
                  />
                  <p className="mt-1 text-[11px] text-[#707070]">
                    Usado para identificação interna nesta lista (no laudo será exibida apenas a imagem enviada).
                  </p>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#5b6675] mb-1.5">
                    Imagem da assinatura (PNG, JPG ou WebP) *
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={processingImage}
                    className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl border-2 border-dashed border-[#cbd5e1] bg-white hover:border-[#118a8a] hover:bg-[#f0f8f8]/40 text-[12px] font-semibold text-[#0b2240] transition cursor-pointer"
                  >
                    {processingImage ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin text-[#118a8a]" />
                        Processando imagem...
                      </>
                    ) : (
                      <>
                        <Upload className="w-4 h-4 text-[#118a8a]" />
                        {imageDataUrl ? 'Trocar imagem da assinatura' : 'Selecionar imagem da assinatura'}
                      </>
                    )}
                  </button>
                  <p className="mt-1 text-[11px] text-[#707070]">
                    Imagens maiores que 1000px de largura são otimizadas automaticamente mantendo a nitidez.
                  </p>
                </div>

                <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-white border border-[#e5e5ea] cursor-pointer">
                  <div>
                    <div className="text-[12px] font-semibold text-[#1d1d1f]">Ativa nos laudos</div>
                    <div className="text-[11px] text-[#707070]">
                      Quando ativa, esta assinatura aparece automaticamente no rodapé dos laudos emitidos.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isActiveInput}
                    onClick={() => setIsActiveInput((prev) => !prev)}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                      isActiveInput ? 'bg-[#118a8a]' : 'bg-[#d2d2d7]'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                        isActiveInput ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </label>
              </div>

              {/* Immediate Image Preview */}
              <div className="flex flex-col">
                <span className="block text-[11px] font-semibold text-[#5b6675] mb-1.5">
                  Pré-visualização da imagem
                </span>
                <div className="flex-1 min-h-[160px] rounded-xl border border-[#e5e5ea] bg-white flex flex-col items-center justify-center p-4 text-center">
                  {imageDataUrl ? (
                    <div className="space-y-3 w-full flex flex-col items-center">
                      <img
                        src={imageDataUrl}
                        alt={nameInput || 'Pré-visualização da assinatura'}
                        className="max-h-[104px] max-w-[260px] w-auto h-auto object-contain"
                      />
                      <button
                        type="button"
                        onClick={() => setImageDataUrl('')}
                        className="text-[11px] font-medium text-red-600 hover:underline cursor-pointer"
                      >
                        Remover imagem
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-2 text-[#8e8e93]">
                      <ImageIcon className="w-8 h-8 opacity-60" />
                      <span className="text-[12px]">Nenhuma imagem selecionada</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#e5e5ea]">
              <button
                type="button"
                onClick={resetForm}
                disabled={saving}
                className="px-4 py-2 rounded-full bg-white border border-[#d2d2d7] text-[#1d1d1f] text-[12px] font-semibold hover:bg-[#f5f5f7] transition cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving || processingImage}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-[#0071e3] text-white text-[12px] font-semibold hover:opacity-95 disabled:opacity-60 transition cursor-pointer"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {editingId ? 'Salvar Alterações' : 'Cadastrar Assinatura'}
              </button>
            </div>
          </form>
        )}

        {/* Signatures List */}
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-[13px] text-[#707070]">
            <Loader2 className="w-4 h-4 animate-spin text-[#118a8a]" />
            Carregando assinaturas...
          </div>
        ) : signatures.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#d2d2d7] bg-[#f9fafb] py-10 px-4 text-center space-y-2">
            <PenTool className="w-8 h-8 text-[#8e8e93] mx-auto" />
            <p className="text-[14px] font-semibold text-[#1d1d1f]">
              Nenhuma assinatura cadastrada ainda
            </p>
            <p className="text-[12px] text-[#707070] max-w-md mx-auto">
              Cadastre até {MAX_SIGNATURES} assinaturas com imagem para que apareçam automaticamente no rodapé dos laudos.
            </p>
            {!formOpen && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={openCreateForm}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0071e3] text-white text-[12px] font-semibold hover:opacity-95 transition cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Cadastrar Primeira Assinatura
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {signatures.map((sig, idx) => {
              const isBusy = busyId === sig.id;
              const isConfirmingDelete = confirmDeleteId === sig.id;

              return (
                <div
                  key={sig.id}
                  className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition ${
                    sig.is_active
                      ? 'border-[#cbd5e1] bg-white shadow-sm'
                      : 'border-[#e5e5ea] bg-[#f8f9fa] opacity-85'
                  }`}
                >
                  {/* Top row: order badge + name + active switch */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 mb-0.5">
                        <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-md bg-[#f0f8f8] text-[#0b2240] font-mono text-[10px] font-bold">
                          #{idx + 1}
                        </span>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            sig.is_active
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-200/80 text-slate-600'
                          }`}
                        >
                          {sig.is_active ? 'Ativa' : 'Inativa'}
                        </span>
                      </div>
                      <h4
                        className="text-[13px] font-semibold text-[#1d1d1f] truncate"
                        title={sig.name}
                      >
                        {sig.name}
                      </h4>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={sig.is_active}
                      aria-label={sig.is_active ? 'Desativar assinatura' : 'Ativar assinatura'}
                      title={sig.is_active ? 'Desativar nos laudos' : 'Ativar nos laudos'}
                      disabled={isBusy}
                      onClick={() => handleToggleActive(sig)}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                        sig.is_active ? 'bg-[#118a8a]' : 'bg-[#d2d2d7]'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                          sig.is_active ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  {/* Thumbnail Preview */}
                  <div className="h-[92px] rounded-xl border border-[#e5e5ea] bg-white flex items-center justify-center p-2.5 overflow-hidden">
                    <img
                      src={sig.image_data_url}
                      alt={sig.name}
                      className="max-h-[76px] max-w-full w-auto h-auto object-contain"
                    />
                  </div>

                  {/* Actions */}
                  {isConfirmingDelete ? (
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-red-100 bg-red-50/70 -mx-4 -mb-4 px-4 py-2.5 rounded-b-2xl">
                      <span className="text-[11px] font-semibold text-red-700">
                        Excluir assinatura?
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2.5 py-1 rounded-full bg-white border border-[#d2d2d7] text-[11px] font-semibold text-[#1d1d1f] hover:bg-[#f5f5f7] cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDelete(sig)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-red-600 text-white text-[11px] font-semibold hover:bg-red-700 cursor-pointer disabled:opacity-60"
                        >
                          {isBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                          Excluir
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#f0f0f5]">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0 || isBusy}
                          onClick={() => handleMove(idx, 'up')}
                          title="Mover para cima"
                          aria-label="Mover para cima"
                          className="p-1.5 rounded-lg bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e5e5ea] disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === signatures.length - 1 || isBusy}
                          onClick={() => handleMove(idx, 'down')}
                          title="Mover para baixo"
                          aria-label="Mover para baixo"
                          className="p-1.5 rounded-lg bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e5e5ea] disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openEditForm(sig)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#f5f5f7] hover:bg-[#e5e5ea] text-[#1d1d1f] text-[11px] font-semibold transition cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          Editar
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteId(sig.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-red-50 hover:bg-red-100 text-red-600 text-[11px] font-semibold transition cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Excluir
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Preview Card: Pré-visualização no rodapé do laudo */}
      <div className="bg-white rounded-[24px] sm:rounded-[28px] p-4 sm:p-[28px] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-[#f0f8f8] text-[#118a8a] flex items-center justify-center">
              <Eye className="w-4 h-4" />
            </div>
            <div>
              <h4 className="font-display text-[16px] sm:text-[17px] font-semibold text-[#1d1d1f]">
                Pré-visualização no rodapé do laudo
              </h4>
              <p className="text-[11px] text-[#707070]">
                Diagramação automática das assinaturas ativas (até 3 colunas centralizadas por linha, máximo de 2 linhas).
              </p>
            </div>
          </div>
          <span className="text-[11px] font-semibold text-[#5b6675] bg-[#f5f5f7] px-3 py-1 rounded-full">
            {previewRows.length === 0
              ? 'Nenhuma assinatura ativa'
              : previewRows.length === 1
                ? `1 linha (${previewRows[0].length} ${previewRows[0].length === 1 ? 'coluna' : 'colunas'})`
                : `2 linhas (${previewRows[0].length} + ${previewRows[1].length} colunas)`}
          </span>
        </div>

        <div className="rounded-2xl border border-[#cbd5e1] bg-[#f8fafc] p-4 sm:p-6">
          <div className="max-w-3xl mx-auto bg-white rounded-xl border border-[#e2e8f0] shadow-sm px-5 py-6">
            {previewRows.length === 0 ? (
              <div className="py-6 text-center text-[12px] text-[#8e8e93]">
                Ative pelo menos uma assinatura acima para visualizar como ela será exibida no rodapé dos laudos.
              </div>
            ) : (
              <div className="space-y-3">
                {previewRows.map((row, rowIdx) => {
                  const colWidthPct = `${100 / row.length}%`;
                  return (
                    <table
                      key={rowIdx}
                      style={{
                        width: '100%',
                        borderCollapse: 'collapse',
                        tableLayout: 'fixed',
                      }}
                    >
                      <tbody>
                        <tr>
                          {row.map((sig) => (
                            <td
                              key={sig.id}
                              style={{
                                width: colWidthPct,
                                textAlign: 'center',
                                verticalAlign: 'middle',
                                padding: '6px 10px',
                              }}
                            >
                              <img
                                src={sig.image_data_url}
                                alt={sig.name}
                                style={{
                                  maxHeight: '76px',
                                  maxWidth: '220px',
                                  width: 'auto',
                                  height: 'auto',
                                  objectFit: 'contain',
                                  display: 'inline-block',
                                  margin: '0 auto',
                                }}
                              />
                            </td>
                          ))}
                        </tr>
                      </tbody>
                    </table>
                  );
                })}
              </div>
            )}

            <div className="mt-4 h-[2px] bg-[#118a8a] rounded-full opacity-80" />
            <div className="mt-2.5 text-center text-[10px] text-[#64748b]">
              VetLife — Laboratório de Análises Clínicas Veterinárias • Rodapé institucional do laudo
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
