import { Quote, QuoteItem, QuoteStatus } from '../../domain/entities';
import { NotFoundError, ValidationError } from '../../domain/errors/AppError';
import { IVetLifeRepository } from '../../domain/repositories/IVetLifeRepository';
import { PricingService } from '../../domain/services/PricingService';
import { buildQuotePdfBuffer, uploadPdfToVercelBlob } from '../../utils/pdfStorage';

const ALLOWED_QUOTE_STATUSES: ReadonlySet<QuoteStatus> = new Set([
  'rascunho',
  'enviado',
  'aprovado',
  'convertido',
  'cancelado',
]);

function round2(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

export class QuoteUseCases {
  private readonly pricingService = new PricingService();

  constructor(private readonly repo: IVetLifeRepository) {}

  public async listQuotes(filters?: {
    status?: string;
    vet_id?: string;
    search?: string;
  }): Promise<Quote[]> {
    return this.repo.listQuotes(filters);
  }

  public async getQuoteById(id: string): Promise<Quote> {
    const quote = await this.repo.findQuoteById(id);
    if (!quote) {
      throw new NotFoundError(`Orçamento '${id}' não encontrado.`);
    }
    return quote;
  }

  public async createQuote(
    input: {
      vet_id?: string | null;
      price_table_id?: string | null;
      client_name?: string;
      clinic_name?: string;
      phone?: string;
      email?: string;
      patient_name?: string;
      species?: string;
      valid_until?: string | null;
      validity_days?: number;
      notes?: string;
      status?: QuoteStatus;
      items: Array<{ exam_id: string; quantity?: number }>;
    },
    createdByUserId?: string | null
  ): Promise<Quote> {
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new ValidationError('Adicione ao menos um exame para gerar o orçamento.');
    }

    const status: QuoteStatus = input.status || 'rascunho';
    if (!ALLOWED_QUOTE_STATUSES.has(status)) {
      throw new ValidationError(`Status de orçamento inválido: '${status}'.`);
    }

    const vet = input.vet_id ? await this.repo.findVetById(input.vet_id) : null;
    if (input.vet_id && !vet) {
      throw new NotFoundError(`Veterinário '${input.vet_id}' não encontrado.`);
    }

    const [priceTables, exams, quoteNumber] = await Promise.all([
      this.repo.listPriceTables(),
      this.repo.listExams(),
      this.repo.getNextQuoteNumber(),
    ]);

    const pricing = this.pricingService.resolveActivePriceTable(
      priceTables,
      exams,
      undefined,
      vet?.clinic_name || input.clinic_name || null,
      input.price_table_id || null
    );

    const itemsPayload: Array<Omit<QuoteItem, 'id' | 'quote_id' | 'created_at'>> = [];
    let totalAmount = 0;

    for (const rawItem of input.items) {
      const examKey = String(rawItem.exam_id || '').trim();
      if (!examKey) {
        throw new ValidationError('Informe o exam_id de todos os itens do orçamento.');
      }

      const exam = exams.find((e) => e.id === examKey || e.code === examKey);
      if (!exam) {
        throw new NotFoundError(`Exame '${examKey}' não encontrado no catálogo.`);
      }

      const rawQty = rawItem.quantity !== undefined ? Number(rawItem.quantity) : 1;
      if (!Number.isFinite(rawQty) || rawQty < 1 || !Number.isInteger(rawQty)) {
        throw new ValidationError(
          `Quantidade inválida para o exame '${exam.name}'. Informe um número inteiro maior ou igual a 1.`
        );
      }

      const unitPrice = round2(Number(pricing.priceByExamId[exam.id] ?? exam.base_price ?? 65));
      const subtotal = round2(unitPrice * rawQty);
      totalAmount = round2(totalAmount + subtotal);

      const deliveryDays = Math.max(0, Number(exam.delivery_days ?? 1));
      const deliveryTimeLabel =
        exam.delivery_time_label && exam.delivery_time_label.trim().length > 0
          ? exam.delivery_time_label.trim()
          : deliveryDays === 0
          ? 'Mesmo dia'
          : deliveryDays === 1
          ? '1 dia útil'
          : `${deliveryDays} dias úteis`;

      itemsPayload.push({
        exam_id: exam.id,
        exam_code: exam.code,
        exam_name: exam.name,
        tube_type: exam.tube_type || exam.material || 'Tubo Padrão',
        delivery_days: deliveryDays,
        delivery_time_label: deliveryTimeLabel,
        quantity: rawQty,
        unit_price: unitPrice,
        subtotal,
      });
    }

    let resolvedValidUntil: string | null = null;
    if (input.valid_until && String(input.valid_until).trim()) {
      const cleanDate = String(input.valid_until).trim().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        throw new ValidationError('Data de validade inválida. Use o formato YYYY-MM-DD.');
      }
      resolvedValidUntil = cleanDate;
    } else {
      const days =
        input.validity_days !== undefined &&
        Number.isFinite(Number(input.validity_days)) &&
        Number(input.validity_days) > 0
          ? Math.floor(Number(input.validity_days))
          : 15;
      const d = new Date();
      d.setDate(d.getDate() + days);
      resolvedValidUntil = d.toISOString().slice(0, 10);
    }

    return this.repo.createQuote(
      {
        quote_number: quoteNumber,
        vet_id: vet?.id || null,
        price_table_id: pricing.activeTable?.id || null,
        client_name: (input.client_name ?? vet?.name ?? '').trim(),
        clinic_name: (input.clinic_name ?? vet?.clinic_name ?? '').trim(),
        phone: (input.phone ?? vet?.phone ?? '').trim(),
        email: (input.email ?? vet?.email ?? '').trim(),
        patient_name: (input.patient_name ?? '').trim(),
        species: (input.species ?? '').trim(),
        total_amount: totalAmount,
        valid_until: resolvedValidUntil,
        status,
        notes: (input.notes ?? '').trim(),
        pdf_url: null,
        converted_order_id: null,
        created_by: createdByUserId || null,
      },
      itemsPayload
    );
  }

  public async updateQuote(
    id: string,
    input: {
      status?: QuoteStatus;
      notes?: string;
      valid_until?: string | null;
      converted_order_id?: string | null;
    }
  ): Promise<Quote> {
    await this.getQuoteById(id);

    if (input.status !== undefined && !ALLOWED_QUOTE_STATUSES.has(input.status)) {
      throw new ValidationError(`Status de orçamento inválido: '${input.status}'.`);
    }

    if (input.valid_until !== undefined && input.valid_until !== null && input.valid_until !== '') {
      const cleanDate = String(input.valid_until).trim().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        throw new ValidationError('Data de validade inválida. Use o formato YYYY-MM-DD.');
      }
      input.valid_until = cleanDate;
    }

    return this.repo.updateQuote(id, {
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.notes !== undefined ? { notes: String(input.notes) } : {}),
      ...(input.valid_until !== undefined ? { valid_until: input.valid_until || null } : {}),
      ...(input.converted_order_id !== undefined
        ? { converted_order_id: input.converted_order_id || null }
        : {}),
    });
  }

  public async deleteQuote(id: string): Promise<void> {
    const existing = await this.getQuoteById(id);
    if (existing.status !== 'rascunho' && existing.status !== 'cancelado') {
      throw new ValidationError(
        `Apenas orçamentos com status 'rascunho' ou 'cancelado' podem ser excluídos (status atual: '${existing.status}').`
      );
    }
    await this.repo.deleteQuote(id);
  }

  public async generateQuotePdf(
    id: string,
    fallbackOrigin: string
  ): Promise<{ pdf_url: string; quote: Quote }> {
    const quote = await this.getQuoteById(id);
    const pdfBuffer = buildQuotePdfBuffer(quote);
    const safeNumber = String(quote.quote_number || quote.id).replace(/[^a-zA-Z0-9_-]/g, '_');
    const uploaded = await uploadPdfToVercelBlob(
      `orcamentos/orcamento-${safeNumber}.pdf`,
      pdfBuffer,
      fallbackOrigin
    );

    const updated = await this.repo.updateQuote(id, { pdf_url: uploaded.url });
    return {
      pdf_url: uploaded.url,
      quote: updated,
    };
  }
}
