export interface Signature {
  id: string;
  name: string;
  image_data_url: string;
  is_active: boolean;
  display_order: number;
  created_at: string;
}

export interface CreateSignaturePayload {
  name: string;
  image_data_url: string;
  is_active?: boolean;
  display_order?: number;
}

export type UpdateSignaturePayload = Partial<
  Pick<Signature, 'name' | 'image_data_url' | 'is_active' | 'display_order'>
>;

const API_BASE = (import.meta as any).env?.VITE_API_URL || '/api/v1';
const TOKEN_STORAGE_KEY = 'vetlife_token';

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
      return 'Assinatura não encontrada no servidor.';
    case 500:
    case 502:
    case 503:
      return 'Erro interno no servidor. Tente novamente em instantes.';
    default:
      return fallback;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem(TOKEN_STORAGE_KEY) : null;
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
    if (response.status === 401 && token && typeof window !== 'undefined') {
      try {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
      } catch {
        // ignore storage errors
      }
      window.dispatchEvent(new CustomEvent('vetlife:unauthorized'));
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

  if (response.status === 204) {
    return undefined as T;
  }

  const json = await response.json().catch(() => ({}));
  if (json && typeof json === 'object' && 'data' in json && json.data !== undefined) {
    return json.data as T;
  }
  return json as T;
}

function normalizeSignature(raw: any): Signature {
  return {
    id: String(raw?.id ?? ''),
    name: String(raw?.name ?? ''),
    image_data_url: String(raw?.image_data_url ?? ''),
    is_active: Boolean(raw?.is_active),
    display_order: Number.isFinite(Number(raw?.display_order)) ? Number(raw.display_order) : 0,
    created_at: String(raw?.created_at ?? ''),
  };
}

function sortSignatures(list: Signature[]): Signature[] {
  return [...list].sort((a, b) => {
    const orderDiff = (a.display_order ?? 0) - (b.display_order ?? 0);
    if (orderDiff !== 0) return orderDiff;
    return (a.created_at || '').localeCompare(b.created_at || '');
  });
}

export const signaturesApi = {
  async list(activeOnly?: boolean): Promise<Signature[]> {
    const query = activeOnly ? '?activeOnly=true' : '';
    const res = await request<any>(`/signatures${query}`, { method: 'GET' });
    const rawList = Array.isArray(res)
      ? res
      : Array.isArray(res?.signatures)
        ? res.signatures
        : [];
    return sortSignatures(rawList.map(normalizeSignature));
  },

  async create(payload: CreateSignaturePayload): Promise<Signature> {
    const res = await request<any>('/signatures', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return normalizeSignature(res?.signature ?? res);
  },

  async update(id: string, payload: UpdateSignaturePayload): Promise<Signature> {
    const res = await request<any>(`/signatures/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    return normalizeSignature(res?.signature ?? res);
  },

  async remove(id: string): Promise<void> {
    await request<any>(`/signatures/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
};
