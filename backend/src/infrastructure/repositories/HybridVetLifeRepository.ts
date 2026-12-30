import { createHash, randomUUID } from 'crypto';
import {
  CollectionRequest,
  Exam,
  ExamInputField,
  ExamLabelTemplate,
  ExamPrice,
  ExamReference,
  ExamResult,
  Invoice,
  Order,
  Patient,
  PriceTable,
  Quote,
  QuoteItem,
  ReportTemplate,
  Signature,
  User,
  Vet,
  parseTubeTypeToLabelTemplates,
} from '../../domain/entities';
import { ConflictError, NotFoundError, ValidationError } from '../../domain/errors/AppError';
import { IVetLifeRepository } from '../../domain/repositories/IVetLifeRepository';
import { ReferenceResolverService } from '../../domain/services/ReferenceResolverService';
import {
  ReportRendererService,
  normalizePatientIdentificationOrder,
} from '../../domain/services/ReportRendererService';
import { createInitialSeedState, SeedDatabaseState } from '../database/seedData';
import { getSupabaseClient } from '../database/supabaseClient';

/**
 * LSP & DIP: Hybrid Repository that seamlessly operates with Supabase when configured,
 * and falls back automatically to the pre-populated In-Memory Seeded Store for local dev,
 * demo environments, and integration tests.
 */
export class HybridVetLifeRepository implements IVetLifeRepository {
  private static readonly CATALOG_CACHE_TTL_MS = 45_000;
  private _state: SeedDatabaseState | null = null;
  private referenceResolver = new ReferenceResolverService();
  private reportRenderer = new ReportRendererService();
  private catalogCache: {
    exams?: { data: Exam[]; expiresAt: number };
    priceTables?: { data: PriceTable[]; expiresAt: number };
    reportTemplates?: { data: ReportTemplate[]; expiresAt: number };
    signatures?: { data: Signature[]; expiresAt: number };
  } = {};

  private get state(): SeedDatabaseState {
    if (!this._state) {
      this._state = createInitialSeedState();
    }
    return this._state;
  }

  public invalidateCatalogCache(
    key?: 'exams' | 'priceTables' | 'reportTemplates' | 'signatures'
  ): void {
    if (!key) {
      this.catalogCache = {};
      return;
    }
    delete this.catalogCache[key];
  }

  public getStorageMode(): 'supabase' | 'in-memory-seeded' {
    return getSupabaseClient() ? 'supabase' : 'in-memory-seeded';
  }

  // ===========================================================================
  // USERS
  // ===========================================================================
  public async findUserByEmail(email: string): Promise<User | null> {
    const normalized = email.trim().toLowerCase();
    const sb = getSupabaseClient();
    if (sb) {
      const { data, error } = await sb
        .from('users')
        .select('*')
        .ilike('email', normalized)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as User) || null;
    }

    if (normalized === 'biomed@vetlifelab.com.br') {
      return (
        this.state.users.find((u) => u.email.toLowerCase() === 'biomedico@vetlifelab.com.br') ||
        null
      );
    }

    return this.state.users.find((u) => u.email.toLowerCase() === normalized) || null;
  }

  public async findUserById(id: string): Promise<User | null> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data, error } = await sb.from('users').select('*').eq('id', id).maybeSingle();
      if (error) throw new Error(error.message);
      return (data as User) || null;
    }
    return this.state.users.find((u) => u.id === id) || null;
  }

  public async listUsers(): Promise<User[]> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data, error } = await sb
        .from('users')
        .select('id, name, email, role, is_active, created_at')
        .order('created_at', { ascending: true });
      if (error) throw new Error(error.message);
      return (data || []) as unknown as User[];
    }
    return [...this.state.users];
  }

  public async createUser(data: Omit<User, 'id' | 'created_at'>): Promise<User> {
    const email = data.email.trim().toLowerCase();
    const existing = await this.findUserByEmail(email);
    if (existing) {
      throw new ConflictError(`Já existe um usuário cadastrado com o e-mail '${email}'.`);
    }
    const created: User = {
      id: randomUUID(),
      name: data.name.trim(),
      email,
      role: data.role,
      password_hash: data.password_hash,
      created_at: new Date().toISOString(),
    };
    this.state.users.push(created);
    const sb = getSupabaseClient();
    if (sb) {
      await sb.from('users').insert(created);
    }
    return created;
  }

  public async updateUser(id: string, data: Partial<User>): Promise<User> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data: existing } = await sb.from('users').select('*').eq('id', id).maybeSingle();
      if (existing) {
        const nextEmail = data.email ? data.email.trim().toLowerCase() : existing.email;
        const { data: dup } = await sb
          .from('users')
          .select('id')
          .ilike('email', nextEmail)
          .neq('id', id)
          .maybeSingle();
        if (dup) {
          throw new ConflictError(`Já existe outro usuário com o e-mail '${nextEmail}'.`);
        }
        const patch: Record<string, any> = {
          ...(data.name !== undefined ? { name: data.name.trim() } : {}),
          ...(data.email !== undefined ? { email: nextEmail } : {}),
          ...(data.role !== undefined ? { role: data.role } : {}),
          ...(data.password_hash !== undefined ? { password_hash: data.password_hash } : {}),
        };
        const { data: updated, error } = await sb
          .from('users')
          .update(patch)
          .eq('id', id)
          .select('*')
          .single();
        if (error) throw new Error(error.message);
        const idx = this.state.users.findIndex((u) => u.id === id);
        if (idx !== -1) this.state.users[idx] = updated as User;
        return updated as User;
      }
      throw new NotFoundError(`Usuário '${id}' não encontrado.`);
    }

    const idx = this.state.users.findIndex((u) => u.id === id);
    if (idx === -1) {
      throw new NotFoundError(`Usuário '${id}' não encontrado.`);
    }
    const nextEmail = data.email ? data.email.trim().toLowerCase() : this.state.users[idx].email;
    const duplicate = this.state.users.find(
      (u) => u.id !== id && u.email.toLowerCase() === nextEmail
    );
    if (duplicate) {
      throw new ConflictError(`Já existe outro usuário com o e-mail '${nextEmail}'.`);
    }
    const updated: User = {
      ...this.state.users[idx],
      ...data,
      email: nextEmail,
      id,
    };
    this.state.users[idx] = updated;
    return updated;
  }

  public async deleteUser(id: string): Promise<void> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data: existing } = await sb.from('users').select('id').eq('id', id).maybeSingle();
      if (!existing) {
        throw new NotFoundError(`Usuário '${id}' não encontrado.`);
      }
      const { error } = await sb.from('users').delete().eq('id', id);
      if (error) throw new Error(error.message);
      this.state.users = this.state.users.filter((u) => u.id !== id);
      return;
    }

    const idx = this.state.users.findIndex((u) => u.id === id);
    if (idx === -1) {
      throw new NotFoundError(`Usuário '${id}' não encontrado.`);
    }
    this.state.users.splice(idx, 1);
  }

  // ===========================================================================
  // EXAMS & INPUT FIELDS
  // ===========================================================================
  private enrichExam(exam: Exam): Exam {
    const seededByCode = this.state.exams.find(
      (e) => e.id === exam.id || e.code.toUpperCase() === String(exam.code || '').toUpperCase()
    );

    let fields =
      Array.isArray(exam.input_fields) && exam.input_fields.length > 0
        ? [...exam.input_fields].sort((a, b) => a.display_order - b.display_order)
        : this.state.examInputFields
            .filter((f) => f.exam_id === exam.id)
            .sort((a, b) => a.display_order - b.display_order);

    if (fields.length === 0 && seededByCode && seededByCode.id !== exam.id) {
      fields = this.state.examInputFields
        .filter((f) => f.exam_id === seededByCode.id)
        .sort((a, b) => a.display_order - b.display_order)
        .map((f) => ({ ...f, exam_id: exam.id }));
    }

    if (fields.length === 0) {
      fields = [
        {
          id: `fld-${exam.id}-res`,
          exam_id: exam.id,
          field_name: 'resultado_analitico',
          field_label: `Resultado — ${exam.name}`,
          field_type: 'text',
          unit: '',
          options: [],
          is_required: true,
          display_order: 1,
        },
        {
          id: `fld-${exam.id}-obs`,
          exam_id: exam.id,
          field_name: 'conclusao_laboratorial',
          field_label: 'Conclusão / Interpretação Laboratorial',
          field_type: 'textarea',
          unit: '',
          options: [],
          is_required: false,
          display_order: 2,
        },
      ];
    }

    const activePt =
      this.state.priceTables.find((pt) => pt.is_active && !pt.partner_clinic) ||
      this.state.priceTables.find((pt) => pt.is_active) ||
      this.state.priceTables[0];

    const tablePriceItem = activePt
      ? this.state.examPrices.find(
        (ep) => ep.price_table_id === activePt.id && ep.exam_id === exam.id
      )
      : undefined;

    const resolvedPrice = Number(
      tablePriceItem?.price ?? exam.base_price ?? exam.price ?? 50
    );

    const deliveryDays = Number(exam.delivery_days ?? 1);
    const deliveryLabel =
      exam.delivery_time_label ||
      `${deliveryDays} ${deliveryDays === 1 ? 'dia útil' : 'dias úteis'}`;

    const stateTemplates = (this.state.examLabelTemplates || [])
      .filter((lt) => lt.exam_id === exam.id)
      .sort((a, b) => Number(a.display_order || 1) - Number(b.display_order || 1));

    const rawTemplates: ExamLabelTemplate[] =
      exam.label_templates && exam.label_templates.length > 0
        ? exam.label_templates
        : stateTemplates.length > 0
          ? stateTemplates
          : parseTubeTypeToLabelTemplates(
              exam.tube_type || exam.material || 'Tubo Padrão',
              exam.label_qty,
              exam.id
            );

    const normalizedTemplates: ExamLabelTemplate[] = rawTemplates.map((lt, idx) => ({
      id: lt.id || `lt-${exam.id}-${idx + 1}`,
      exam_id: exam.id,
      tube_type: (lt.tube_type || exam.tube_type || 'Tubo Padrão').trim(),
      label_qty: Math.max(1, Number(lt.label_qty) || 1),
      display_order: Number(lt.display_order ?? idx + 1),
    }));

    const joinedTubes =
      normalizedTemplates.length > 0
        ? normalizedTemplates.map((lt) => lt.tube_type).join(' + ')
        : exam.tube_type || exam.material || 'Tubo Padrão';
    const totalLabelQty =
      normalizedTemplates.length > 0
        ? normalizedTemplates.reduce((acc, lt) => acc + lt.label_qty, 0)
        : Math.max(1, Number(exam.label_qty) || 1);

    const resolvedDefaultHtml =
      exam.default_report_html !== undefined
        ? exam.default_report_html
        : (seededByCode?.default_report_html ?? null);
    const resolvedReportMode =
      exam.report_mode || seededByCode?.report_mode || 'structured';
    const resolvedReportMaterial =
      exam.report_material !== undefined
        ? (exam.report_material ? String(exam.report_material).trim() : null)
        : (seededByCode?.report_material ?? null);
    const resolvedReportMethod =
      exam.report_method !== undefined
        ? (exam.report_method ? String(exam.report_method).trim() : null)
        : (seededByCode?.report_method ?? null);

    return {
      ...exam,
      delivery_days: deliveryDays,
      delivery_time_label: deliveryLabel,
      tube_type: joinedTubes,
      material: exam.material || joinedTubes,
      label_qty: totalLabelQty,
      label_templates: normalizedTemplates,
      default_report_html: resolvedDefaultHtml,
      report_mode: resolvedReportMode,
      report_material: resolvedReportMaterial,
      report_method: resolvedReportMethod,
      base_price: resolvedPrice,
      price: resolvedPrice,
      active_price: resolvedPrice,
      input_fields: fields,
    };
  }

  public async listExams(): Promise<Exam[]> {
    const now = Date.now();
    if (this.catalogCache.exams && this.catalogCache.exams.expiresAt > now) {
      return this.catalogCache.exams.data;
    }

    const sb = getSupabaseClient();
    let result: Exam[];
    if (sb) {
      const [
        { data: examsData, error },
        { data: priceTables },
        { data: examPrices },
        { data: labelTemplatesData },
      ] = await Promise.all([
        sb.from('exams').select('*, exam_input_fields(*)').order('code', { ascending: true }),
        sb.from('price_tables').select('*').eq('is_active', true),
        sb.from('exam_prices').select('*'),
        sb.from('exam_label_templates').select('*').order('display_order', { ascending: true }),
      ]);
      if (error) throw new Error(error.message);

      const activePt =
        (priceTables || []).find((pt: any) => !pt.partner_clinic) || (priceTables || [])[0];
      const priceMap = new Map<string, number>();
      if (activePt && Array.isArray(examPrices)) {
        for (const ep of examPrices as any[]) {
          if (ep.price_table_id === activePt.id) {
            priceMap.set(ep.exam_id, Number(ep.price));
          }
        }
      }

      const templatesByExamId = new Map<string, ExamLabelTemplate[]>();
      if (Array.isArray(labelTemplatesData)) {
        for (const lt of labelTemplatesData as any[]) {
          const list = templatesByExamId.get(lt.exam_id) || [];
          list.push({
            id: lt.id,
            exam_id: lt.exam_id,
            tube_type: String(lt.tube_type || '').trim(),
            label_qty: Math.max(1, Number(lt.label_qty) || 1),
            display_order: Number(lt.display_order || list.length + 1),
          });
          templatesByExamId.set(lt.exam_id, list);
        }
      }

      result = (examsData || []).map((row: Record<string, unknown>) => {
        const base = row as unknown as Exam;
        const dbPrice = priceMap.get(base.id);
        const fields = Array.isArray(row.exam_input_fields)
          ? (row.exam_input_fields as ExamInputField[]).sort(
            (a, b) => a.display_order - b.display_order
          )
          : [];
        const dbTemplates = templatesByExamId.get(base.id);
        return this.enrichExam({
          ...base,
          ...(dbPrice !== undefined ? { base_price: dbPrice, price: dbPrice, active_price: dbPrice } : {}),
          ...(dbTemplates && dbTemplates.length > 0 ? { label_templates: dbTemplates } : {}),
          input_fields: fields,
        });
      });
    } else {
      result = this.state.exams.map((e) => this.enrichExam(e));
    }
    this.catalogCache.exams = {
      data: result,
      expiresAt: Date.now() + HybridVetLifeRepository.CATALOG_CACHE_TTL_MS,
    };
    return result;
  }

  private async saveExamLabelTemplates(
    examId: string,
    templates: ExamLabelTemplate[]
  ): Promise<ExamLabelTemplate[]> {
    const normalized: ExamLabelTemplate[] = templates
      .filter((t) => t && String(t.tube_type || '').trim().length > 0)
      .map((t, index) => ({
        id: t.id && /^[0-9a-f-]{36}$/i.test(t.id) ? t.id : randomUUID(),
        exam_id: examId,
        tube_type: String(t.tube_type).trim(),
        label_qty: Math.max(1, Number(t.label_qty) || 1),
        display_order: index + 1,
      }));

    const sb = getSupabaseClient();
    if (sb) {
      await sb.from('exam_label_templates').delete().eq('exam_id', examId);
      if (normalized.length > 0) {
        const payload = normalized.map((n) => ({
          id: n.id,
          exam_id: examId,
          tube_type: n.tube_type,
          label_qty: n.label_qty,
          display_order: n.display_order,
        }));
        await sb.from('exam_label_templates').insert(payload);
      }
    }

    this.state.examLabelTemplates = (this.state.examLabelTemplates || []).filter(
      (lt) => lt.exam_id !== examId
    );
    this.state.examLabelTemplates.push(...normalized);
    return normalized;
  }

  public async findExamById(id: string): Promise<Exam | null> {
    const exams = await this.listExams();
    return exams.find((e) => e.id === id || e.code === id) || null;
  }

  public async findExamByCode(code: string): Promise<Exam | null> {
    const normalized = code.trim().toUpperCase();
    const exams = await this.listExams();
    return exams.find((e) => e.code.toUpperCase() === normalized) || null;
  }

  public async createExam(data: Omit<Exam, 'id' | 'created_at'>): Promise<Exam> {
    this.invalidateCatalogCache('exams');
    const deliveryDays = Number(data.delivery_days ?? 1);
    const resolvedPrice = Number(data.price ?? data.base_price ?? 70);
    const initialTemplates =
      data.label_templates && data.label_templates.length > 0
        ? data.label_templates
        : parseTubeTypeToLabelTemplates(
            data.tube_type || data.material || 'Tubo EDTA',
            data.label_qty
          );
    const tubeOrMaterial =
      initialTemplates.length > 0
        ? initialTemplates.map((t) => String(t.tube_type).trim()).join(' + ')
        : (data.tube_type || data.material || 'Tubo EDTA').trim();
    const totalLabelQty =
      initialTemplates.length > 0
        ? initialTemplates.reduce((acc, t) => acc + Math.max(1, Number(t.label_qty) || 1), 0)
        : Number(data.label_qty ?? 1);

    const defaultTemplate = await this.getDefaultReportTemplate();
    const normalizedReportMaterial =
      data.report_material !== undefined
        ? (data.report_material ? String(data.report_material).trim() : null)
        : null;
    const normalizedReportMethod =
      data.report_method !== undefined
        ? (data.report_method ? String(data.report_method).trim() : null)
        : null;
    const newExam: Exam = {
      id: randomUUID(),
      code: data.code.trim().toUpperCase(),
      name: data.name.trim(),
      section: data.section.trim(),
      delivery_days: deliveryDays,
      delivery_time_label:
        data.delivery_time_label?.trim() ||
        `${deliveryDays} ${deliveryDays === 1 ? 'dia útil' : 'dias úteis'}`,
      tube_type: tubeOrMaterial,
      material: data.material?.trim() || tubeOrMaterial,
      preparation: data.preparation || 'Jejum de 6 a 8 horas.',
      label_qty: totalLabelQty,
      reference_template_id: data.reference_template_id || defaultTemplate.id,
      default_report_html: data.default_report_html ?? null,
      report_mode: data.report_mode || 'structured',
      report_material: normalizedReportMaterial,
      report_method: normalizedReportMethod,
      base_price: resolvedPrice,
      price: resolvedPrice,
      active_price: resolvedPrice,
      created_at: new Date().toISOString(),
    };

    const sb = getSupabaseClient();
    if (sb) {
      const baseInsertPayload = {
        code: newExam.code,
        name: newExam.name,
        section: newExam.section,
        delivery_days: newExam.delivery_days,
        delivery_time_label: newExam.delivery_time_label,
        tube_type: newExam.tube_type,
        label_qty: newExam.label_qty,
        reference_template_id: newExam.reference_template_id,
      };
      const extendedInsertPayload = {
        ...baseInsertPayload,
        default_report_html: newExam.default_report_html ?? null,
        report_mode: newExam.report_mode || 'structured',
        report_material: newExam.report_material ?? null,
        report_method: newExam.report_method ?? null,
      };
      let { data: inserted, error: insertError } = await sb
        .from('exams')
        .insert(extendedInsertPayload)
        .select('*')
        .maybeSingle();
      if (
        insertError &&
        (insertError.code === '42703' ||
          insertError.code === 'PGRST204' ||
          /column .* does not exist|could not find the .* column/i.test(insertError.message || ''))
      ) {
        const retry = await sb
          .from('exams')
          .insert(baseInsertPayload)
          .select('*')
          .maybeSingle();
        inserted = retry.data;
      }
      if (inserted) {
        newExam.id = inserted.id;
      }
    }

    const savedTemplates = await this.saveExamLabelTemplates(newExam.id, initialTemplates);
    newExam.label_templates = savedTemplates;

    this.state.exams.push(newExam);

    if (data.input_fields && data.input_fields.length > 0) {
      await this.saveExamInputFields(newExam.id, data.input_fields);
    }

    // Add price to all price tables
    for (const pt of this.state.priceTables) {
      this.state.examPrices.push({
        id: randomUUID(),
        price_table_id: pt.id,
        exam_id: newExam.id,
        price: resolvedPrice,
      });
    }

    return this.enrichExam(newExam);
  }

  public async updateExam(id: string, data: Partial<Exam>): Promise<Exam> {
    this.invalidateCatalogCache('exams');
    const incomingTemplates =
      data.label_templates && data.label_templates.length > 0
        ? data.label_templates
            .filter((t) => t && String(t.tube_type || '').trim().length > 0)
            .map((t, idx) => ({
              tube_type: String(t.tube_type).trim(),
              label_qty: Math.max(1, Number(t.label_qty) || 1),
              display_order: idx + 1,
            }))
        : data.tube_type !== undefined || data.material !== undefined
          ? parseTubeTypeToLabelTemplates(
              String(data.tube_type ?? data.material ?? 'Tubo Padrão'),
              data.label_qty
            )
          : undefined;

    const derivedTubeType =
      incomingTemplates && incomingTemplates.length > 0
        ? incomingTemplates.map((t) => t.tube_type).join(' + ')
        : data.tube_type !== undefined
          ? data.tube_type.trim()
          : data.material !== undefined
            ? data.material.trim()
            : undefined;

    const derivedLabelQty =
      incomingTemplates && incomingTemplates.length > 0
        ? incomingTemplates.reduce((acc, t) => acc + t.label_qty, 0)
        : data.label_qty !== undefined
          ? Number(data.label_qty)
          : undefined;

    const sb = getSupabaseClient();
    if (sb) {
      const { data: existing } = await sb
        .from('exams')
        .select('*')
        .or(`id.eq.${id},code.eq.${id}`)
        .maybeSingle();
      if (!existing) {
        throw new NotFoundError(`Exame com ID '${id}' não encontrado.`);
      }
      const nextDeliveryDays =
        data.delivery_days !== undefined ? Number(data.delivery_days) : existing.delivery_days;
      const patch: Record<string, any> = {
        ...(data.code !== undefined ? { code: data.code.trim().toUpperCase() } : {}),
        ...(data.name !== undefined ? { name: data.name.trim() } : {}),
        ...(data.section !== undefined ? { section: data.section.trim() } : {}),
        delivery_days: nextDeliveryDays,
        delivery_time_label:
          data.delivery_time_label !== undefined
            ? data.delivery_time_label.trim()
            : data.delivery_days !== undefined
              ? `${nextDeliveryDays} ${nextDeliveryDays === 1 ? 'dia útil' : 'dias úteis'}`
              : existing.delivery_time_label,
        ...(derivedTubeType !== undefined ? { tube_type: derivedTubeType } : {}),
        ...(derivedLabelQty !== undefined ? { label_qty: derivedLabelQty } : {}),
        ...(data.reference_template_id !== undefined
          ? { reference_template_id: data.reference_template_id || null }
          : {}),
        ...(data.default_report_html !== undefined
          ? { default_report_html: data.default_report_html || null }
          : {}),
        ...(data.report_mode !== undefined ? { report_mode: data.report_mode || 'structured' } : {}),
        ...(data.report_material !== undefined
          ? { report_material: data.report_material ? String(data.report_material).trim() : null }
          : {}),
        ...(data.report_method !== undefined
          ? { report_method: data.report_method ? String(data.report_method).trim() : null }
          : {}),
      };
      let { data: updatedRow, error } = await sb
        .from('exams')
        .update(patch)
        .eq('id', existing.id)
        .select('*')
        .single();
      if (
        error &&
        (error.code === '42703' ||
          error.code === 'PGRST204' ||
          /column .* does not exist|could not find the .* column/i.test(error.message || ''))
      ) {
        const fallbackPatch = { ...patch };
        delete fallbackPatch.report_material;
        delete fallbackPatch.report_method;
        delete fallbackPatch.default_report_html;
        delete fallbackPatch.report_mode;
        const retry = await sb
          .from('exams')
          .update(fallbackPatch)
          .eq('id', existing.id)
          .select('*')
          .single();
        updatedRow = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(error.message);

      let savedTemplates: ExamLabelTemplate[] | undefined;
      if (incomingTemplates && incomingTemplates.length > 0) {
        savedTemplates = await this.saveExamLabelTemplates(existing.id, incomingTemplates);
      }

      if (data.price !== undefined || data.base_price !== undefined) {
        const nextPrice = Number(data.price ?? data.base_price);
        await sb.from('exam_prices').update({ price: nextPrice }).eq('exam_id', existing.id);
      }
      if (data.input_fields) {
        await this.saveExamInputFields(existing.id, data.input_fields);
      }
      return this.enrichExam({
        ...(updatedRow as Exam),
        ...(savedTemplates ? { label_templates: savedTemplates } : {}),
        ...(data.price !== undefined || data.base_price !== undefined
          ? {
            price: Number(data.price ?? data.base_price),
            base_price: Number(data.price ?? data.base_price),
          }
          : {}),
      });
    }

    const idx = this.state.exams.findIndex((e) => e.id === id || e.code === id);
    if (idx === -1) {
      throw new NotFoundError(`Exame com ID '${id}' não encontrado.`);
    }

    const current = this.state.exams[idx];
    const nextDeliveryDays =
      data.delivery_days !== undefined ? Number(data.delivery_days) : current.delivery_days;
    const nextPrice =
      data.price !== undefined
        ? Number(data.price)
        : data.base_price !== undefined
          ? Number(data.base_price)
          : current.base_price ?? current.price ?? 50;

    let savedTemplates = current.label_templates;
    if (incomingTemplates && incomingTemplates.length > 0) {
      savedTemplates = await this.saveExamLabelTemplates(current.id, incomingTemplates);
    }

    const updated: Exam = {
      ...current,
      code: data.code !== undefined ? data.code.trim().toUpperCase() : current.code,
      name: data.name !== undefined ? data.name.trim() : current.name,
      section: data.section !== undefined ? data.section.trim() : current.section,
      delivery_days: nextDeliveryDays,
      delivery_time_label:
        data.delivery_time_label !== undefined
          ? data.delivery_time_label.trim()
          : data.delivery_days !== undefined
            ? `${nextDeliveryDays} ${nextDeliveryDays === 1 ? 'dia útil' : 'dias úteis'}`
            : current.delivery_time_label,
      tube_type: derivedTubeType !== undefined ? derivedTubeType : current.tube_type,
      material:
        derivedTubeType !== undefined ? derivedTubeType : current.material || current.tube_type,
      label_qty: derivedLabelQty !== undefined ? derivedLabelQty : current.label_qty,
      label_templates: savedTemplates,
      reference_template_id:
        data.reference_template_id !== undefined
          ? data.reference_template_id
          : current.reference_template_id,
      default_report_html:
        data.default_report_html !== undefined
          ? (data.default_report_html || null)
          : current.default_report_html,
      report_mode:
        data.report_mode !== undefined ? (data.report_mode || 'structured') : current.report_mode,
      report_material:
        data.report_material !== undefined
          ? (data.report_material ? String(data.report_material).trim() : null)
          : current.report_material,
      report_method:
        data.report_method !== undefined
          ? (data.report_method ? String(data.report_method).trim() : null)
          : current.report_method,
      base_price: nextPrice,
      price: nextPrice,
      active_price: nextPrice,
    };

    this.state.exams[idx] = updated;

    // Sync price in active price tables when updated on exam
    if (data.price !== undefined || data.base_price !== undefined) {
      for (const ep of this.state.examPrices) {
        if (ep.exam_id === current.id) {
          ep.price = nextPrice;
        }
      }
    }

    if (data.input_fields) {
      await this.saveExamInputFields(current.id, data.input_fields);
    }

    return this.enrichExam(updated);
  }

  public async deleteExam(id: string): Promise<void> {
    this.invalidateCatalogCache('exams');
    const sb = getSupabaseClient();
    if (sb) {
      const { data: existing } = await sb.from('exams').select('id').eq('id', id).maybeSingle();
      if (!existing) {
        throw new NotFoundError(`Exame com ID '${id}' não encontrado.`);
      }
      const { error } = await sb.from('exams').delete().eq('id', id);
      if (error) throw new Error(error.message);
      this.state.exams = this.state.exams.filter((e) => e.id !== id);
      this.state.examInputFields = this.state.examInputFields.filter((f) => f.exam_id !== id);
      this.state.examLabelTemplates = (this.state.examLabelTemplates || []).filter(
        (lt) => lt.exam_id !== id
      );
      this.state.examPrices = this.state.examPrices.filter((p) => p.exam_id !== id);
      return;
    }

    const idx = this.state.exams.findIndex((e) => e.id === id);
    if (idx === -1) {
      throw new NotFoundError(`Exame com ID '${id}' não encontrado.`);
    }
    this.state.exams.splice(idx, 1);
    this.state.examInputFields = this.state.examInputFields.filter((f) => f.exam_id !== id);
    this.state.examLabelTemplates = (this.state.examLabelTemplates || []).filter(
      (lt) => lt.exam_id !== id
    );
    this.state.examPrices = this.state.examPrices.filter((p) => p.exam_id !== id);
  }

  public async listExamInputFields(examId: string): Promise<ExamInputField[]> {
    const exam = await this.findExamById(examId);
    if (!exam) {
      throw new NotFoundError(`Exame '${examId}' não encontrado.`);
    }
    const sb = getSupabaseClient();
    if (sb) {
      const { data } = await sb
        .from('exam_input_fields')
        .select('*')
        .eq('exam_id', exam.id)
        .order('display_order', { ascending: true });
      if (data && data.length > 0) return data as ExamInputField[];
    }
    return exam.input_fields || [];
  }

  public async saveExamInputFields(
    examId: string,
    fields: Array<Omit<ExamInputField, 'id' | 'exam_id'> & { id?: string }>
  ): Promise<ExamInputField[]> {
    const exam = await this.findExamById(examId);
    if (!exam) {
      throw new NotFoundError(`Exame '${examId}' não encontrado.`);
    }

    const createdFields: ExamInputField[] = fields.map((f, index) => ({
      id: f.id && /^[0-9a-f-]{36}$/i.test(f.id) ? f.id : randomUUID(),
      exam_id: exam.id,
      field_name: f.field_name.trim(),
      field_label: (f.field_label || f.field_name).trim(),
      field_type: f.field_type || 'text',
      unit: f.unit || '',
      options: Array.isArray(f.options) ? f.options : [],
      is_required: f.is_required ?? true,
      display_order: f.display_order ?? index + 1,
    }));

    const sb = getSupabaseClient();
    if (sb) {
      await sb.from('exam_input_fields').delete().eq('exam_id', exam.id);
      if (createdFields.length > 0) {
        const { data: inserted, error } = await sb
          .from('exam_input_fields')
          .insert(createdFields)
          .select('*');
        if (error) throw new Error(error.message);
        if (inserted) return inserted as ExamInputField[];
      }
      return createdFields;
    }

    this.state.examInputFields = this.state.examInputFields.filter((f) => f.exam_id !== exam.id);
    this.state.examInputFields.push(...createdFields);
    return createdFields;
  }

  public async addExamInputField(
    examId: string,
    field: Omit<ExamInputField, 'id' | 'exam_id'>
  ): Promise<ExamInputField> {
    this.invalidateCatalogCache('exams');
    const exam = await this.findExamById(examId);
    if (!exam) {
      throw new NotFoundError(`Exame '${examId}' não encontrado.`);
    }

    const existingForExam = this.state.examInputFields.filter((f) => f.exam_id === exam.id);
    const newField: ExamInputField = {
      id: randomUUID(),
      exam_id: exam.id,
      field_name: field.field_name.trim(),
      field_label: (field.field_label || field.field_name).trim(),
      field_type: field.field_type || 'text',
      unit: field.unit || '',
      options: Array.isArray(field.options) ? field.options : [],
      is_required: field.is_required ?? true,
      display_order: field.display_order ?? existingForExam.length + 1,
    };

    const sb = getSupabaseClient();
    if (sb) {
      const { data: inserted, error } = await sb
        .from('exam_input_fields')
        .insert(newField)
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      this.invalidateCatalogCache('exams');
      return inserted as ExamInputField;
    }

    this.state.examInputFields.push(newField);
    this.invalidateCatalogCache('exams');
    return newField;
  }

  public async deleteExamInputField(examId: string, fieldId: string): Promise<void> {
    this.invalidateCatalogCache('exams');
    const sb = getSupabaseClient();
    if (sb) {
      const { error } = await sb
        .from('exam_input_fields')
        .delete()
        .eq('exam_id', examId)
        .eq('id', fieldId);
      if (error) throw new Error(error.message);
      this.state.examInputFields = this.state.examInputFields.filter(
        (f) => !(f.exam_id === examId && f.id === fieldId)
      );
      return;
    }
    this.state.examInputFields = this.state.examInputFields.filter(
      (f) => !(f.exam_id === examId && f.id === fieldId)
    );
  }

  // ===========================================================================
  // PRICE TABLES (HU-03, RN-04)
  // ===========================================================================
  private enrichPriceTable(pt: PriceTable): PriceTable {
    const prices = this.state.examPrices
      .filter((p) => p.price_table_id === pt.id)
      .map((p) => {
        const exam = this.state.exams.find((e) => e.id === p.exam_id);
        return {
          ...p,
          exam_code: exam?.code,
          exam_name: exam?.name,
        };
      });
    return {
      ...pt,
      prices,
    };
  }

  public async listPriceTables(): Promise<PriceTable[]> {
    const now = Date.now();
    if (this.catalogCache.priceTables && this.catalogCache.priceTables.expiresAt > now) {
      return this.catalogCache.priceTables.data;
    }

    const sb = getSupabaseClient();
    let result: PriceTable[];
    if (sb) {
      const [{ data: tables }, { data: prices }, { data: exams }] = await Promise.all([
        sb.from('price_tables').select('*').order('created_at', { ascending: false }),
        sb.from('exam_prices').select('*'),
        sb.from('exams').select('id, code, name'),
      ]);
      if (tables) {
        const examMap = new Map((exams || []).map((e: any) => [e.id, e]));
        result = (tables as PriceTable[]).map((pt) => ({
          ...pt,
          prices: ((prices || []) as ExamPrice[])
            .filter((p) => p.price_table_id === pt.id)
            .map((p) => ({
              ...p,
              price: Number(p.price),
              exam_code: examMap.get(p.exam_id)?.code,
              exam_name: examMap.get(p.exam_id)?.name,
            })),
        }));
      } else {
        result = this.state.priceTables.map((pt) => this.enrichPriceTable(pt));
      }
    } else {
      result = this.state.priceTables.map((pt) => this.enrichPriceTable(pt));
    }
    this.catalogCache.priceTables = {
      data: result,
      expiresAt: Date.now() + HybridVetLifeRepository.CATALOG_CACHE_TTL_MS,
    };
    return result;
  }

  public async findPriceTableById(id: string): Promise<PriceTable | null> {
    const sb = getSupabaseClient();
    if (sb) {
      const list = await this.listPriceTables();
      return list.find((t) => t.id === id) || null;
    }
    const pt = this.state.priceTables.find((t) => t.id === id);
    return pt ? this.enrichPriceTable(pt) : null;
  }

  public async createPriceTable(
    data: Omit<PriceTable, 'id' | 'created_at' | 'prices'>,
    prices: Array<{ exam_id: string; price: number }>
  ): Promise<PriceTable> {
    this.invalidateCatalogCache('priceTables');
    this.invalidateCatalogCache('exams');
    const newTable: PriceTable = {
      id: randomUUID(),
      name: data.name.trim(),
      partner_clinic: data.partner_clinic || null,
      start_date: data.start_date,
      end_date: data.end_date,
      is_active: data.is_active ?? true,
      created_at: new Date().toISOString(),
    };

    const sb = getSupabaseClient();
    if (sb) {
      const { data: inserted, error } = await sb
        .from('price_tables')
        .insert({
          id: newTable.id,
          name: newTable.name,
          partner_clinic: newTable.partner_clinic,
          start_date: newTable.start_date,
          end_date: newTable.end_date,
          is_active: newTable.is_active,
        })
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      const tableId = inserted.id as string;
      const entries = (prices || []).map((item) => ({
        price_table_id: tableId,
        exam_id: item.exam_id,
        price: Number(item.price),
      }));
      if (entries.length > 0) {
        await sb.from('exam_prices').insert(entries);
      }
      return (await this.findPriceTableById(tableId)) || { ...(inserted as PriceTable), prices: [] };
    }

    this.state.priceTables.unshift(newTable);

    const priceEntries =
      prices && prices.length > 0
        ? prices
        : this.state.exams.map((exam) => ({
          exam_id: exam.id,
          price: Number(exam.base_price ?? 68),
        }));

    for (const item of priceEntries) {
      this.state.examPrices.push({
        id: randomUUID(),
        price_table_id: newTable.id,
        exam_id: item.exam_id,
        price: Number(item.price),
      });
    }

    return this.enrichPriceTable(newTable);
  }

  public async updatePriceTable(
    id: string,
    data: Partial<Omit<PriceTable, 'id' | 'created_at' | 'prices'>>,
    prices?: Array<{ exam_id: string; price: number }>
  ): Promise<PriceTable> {
    this.invalidateCatalogCache('priceTables');
    this.invalidateCatalogCache('exams');
    const sb = getSupabaseClient();
    if (sb) {
      const { data: existing } = await sb.from('price_tables').select('*').eq('id', id).maybeSingle();
      if (!existing) {
        throw new NotFoundError(`Tabela de preços '${id}' não encontrada.`);
      }
      const patch: Record<string, any> = {
        ...(data.name !== undefined ? { name: data.name.trim() } : {}),
        ...(data.partner_clinic !== undefined ? { partner_clinic: data.partner_clinic } : {}),
        ...(data.start_date !== undefined ? { start_date: data.start_date } : {}),
        ...(data.end_date !== undefined ? { end_date: data.end_date } : {}),
        ...(data.is_active !== undefined ? { is_active: Boolean(data.is_active) } : {}),
      };
      if (Object.keys(patch).length > 0) {
        const { error } = await sb.from('price_tables').update(patch).eq('id', id);
        if (error) throw new Error(error.message);
      }
      if (prices && prices.length > 0) {
        await sb.from('exam_prices').delete().eq('price_table_id', id);
        await sb.from('exam_prices').insert(
          prices.map((item) => ({
            price_table_id: id,
            exam_id: item.exam_id,
            price: Number(item.price),
          }))
        );
      }
      const refreshed = await this.findPriceTableById(id);
      if (!refreshed) throw new NotFoundError(`Tabela de preços '${id}' não encontrada.`);
      return refreshed;
    }

    const idx = this.state.priceTables.findIndex((t) => t.id === id);
    if (idx === -1) {
      throw new NotFoundError(`Tabela de preços '${id}' não encontrada.`);
    }

    const current = this.state.priceTables[idx];
    const updated: PriceTable = {
      ...current,
      name: data.name !== undefined ? data.name.trim() : current.name,
      partner_clinic:
        data.partner_clinic !== undefined ? data.partner_clinic : current.partner_clinic,
      start_date: data.start_date !== undefined ? data.start_date : current.start_date,
      end_date: data.end_date !== undefined ? data.end_date : current.end_date,
      is_active: data.is_active !== undefined ? Boolean(data.is_active) : current.is_active,
    };

    this.state.priceTables[idx] = updated;

    if (prices && prices.length > 0) {
      this.state.examPrices = this.state.examPrices.filter((p) => p.price_table_id !== id);
      for (const item of prices) {
        this.state.examPrices.push({
          id: randomUUID(),
          price_table_id: id,
          exam_id: item.exam_id,
          price: Number(item.price),
        });
      }
    }

    return this.enrichPriceTable(updated);
  }

  public async deletePriceTable(id: string): Promise<void> {
    this.invalidateCatalogCache('priceTables');
    this.invalidateCatalogCache('exams');
    const sb = getSupabaseClient();
    if (sb) {
      const { data: existing } = await sb.from('price_tables').select('id').eq('id', id).maybeSingle();
      if (!existing) {
        throw new NotFoundError(`Tabela de preços '${id}' não encontrada.`);
      }
      const { error } = await sb.from('price_tables').delete().eq('id', id);
      if (error) throw new Error(error.message);
      this.state.priceTables = this.state.priceTables.filter((t) => t.id !== id);
      this.state.examPrices = this.state.examPrices.filter((p) => p.price_table_id !== id);
      return;
    }

    const idx = this.state.priceTables.findIndex((t) => t.id === id);
    if (idx === -1) {
      throw new NotFoundError(`Tabela de preços '${id}' não encontrada.`);
    }
    this.state.priceTables.splice(idx, 1);
    this.state.examPrices = this.state.examPrices.filter((p) => p.price_table_id !== id);
  }

  public async listExamPrices(priceTableId: string): Promise<ExamPrice[]> {
    const pt = await this.findPriceTableById(priceTableId);
    return pt?.prices || [];
  }

  // ===========================================================================
  // EXAM REFERENCES & REPORT TEMPLATES (HU-04, HU-05)
  // ===========================================================================
  public async listExamReferences(filters?: {
    exam_id?: string;
    species?: string;
  }): Promise<ExamReference[]> {
    const sb = getSupabaseClient();
    if (sb) {
      let query = sb.from('exam_references').select('*, exams(name)');
      if (filters?.exam_id) query = query.eq('exam_id', filters.exam_id);
      if (filters?.species) query = query.ilike('species', filters.species.trim());
      const { data, error } = await query;
      if (!error && data) {
        return data.map((row: any) => ({
          id: row.id,
          exam_id: row.exam_id,
          exam_name: row.exams?.name,
          parameter_name: row.parameter_name || row.exams?.name || '',
          species: row.species,
          gender: row.gender,
          min_age_days: Number(row.min_age_days ?? 0),
          max_age_days: Number(row.max_age_days ?? 36500),
          reference_text_content: row.reference_text_content,
          min_value: row.min_value !== null ? Number(row.min_value) : null,
          max_value: row.max_value !== null ? Number(row.max_value) : null,
          unit: row.unit || '',
        }));
      }
    }

    let list = this.state.examReferences.map((ref) => {
      const exam = this.state.exams.find((e) => e.id === ref.exam_id);
      return {
        ...ref,
        exam_name: exam?.name,
      };
    });

    if (filters?.exam_id) {
      list = list.filter((r) => r.exam_id === filters.exam_id);
    }
    if (filters?.species) {
      const s = filters.species.trim().toLowerCase();
      list = list.filter((r) => r.species.toLowerCase() === s);
    }
    return list;
  }

  public async createExamReference(data: Omit<ExamReference, 'id'>): Promise<ExamReference> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data: inserted, error } = await sb
        .from('exam_references')
        .insert({
          exam_id: data.exam_id,
          parameter_name: data.parameter_name || '',
          species: data.species,
          gender: data.gender || 'Ambos',
          min_age_days: Number(data.min_age_days ?? 0),
          max_age_days: Number(data.max_age_days ?? 9125),
          reference_text_content: data.reference_text_content,
          min_value: data.min_value ?? null,
          max_value: data.max_value ?? null,
          unit: data.unit || '',
        })
        .select('*, exams(name)')
        .single();
      if (error) throw new Error(error.message);
      return {
        ...(inserted as any),
        exam_name: (inserted as any).exams?.name,
      } as ExamReference;
    }

    const exam = this.state.exams.find((e) => e.id === data.exam_id);
    const created: ExamReference = {
      id: randomUUID(),
      exam_id: data.exam_id,
      exam_name: exam?.name,
      parameter_name: data.parameter_name || exam?.name || 'Parâmetro Geral',
      species: data.species,
      gender: data.gender || 'Ambos',
      min_age_days: Number(data.min_age_days ?? 0),
      max_age_days: Number(data.max_age_days ?? 9125),
      reference_text_content: data.reference_text_content,
      min_value: data.min_value ?? null,
      max_value: data.max_value ?? null,
      unit: data.unit || '',
    };
    this.state.examReferences.push(created);
    return created;
  }

  public async updateExamReference(
    id: string,
    data: Partial<ExamReference>
  ): Promise<ExamReference> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data: existing } = await sb.from('exam_references').select('id').eq('id', id).maybeSingle();
      if (!existing) {
        throw new NotFoundError(`Referência '${id}' não encontrada.`);
      }
      const patch: Record<string, any> = {};
      if (data.exam_id !== undefined) patch.exam_id = data.exam_id;
      if (data.parameter_name !== undefined) patch.parameter_name = data.parameter_name;
      if (data.species !== undefined) patch.species = data.species;
      if (data.gender !== undefined) patch.gender = data.gender;
      if (data.min_age_days !== undefined) patch.min_age_days = Number(data.min_age_days);
      if (data.max_age_days !== undefined) patch.max_age_days = Number(data.max_age_days);
      if (data.reference_text_content !== undefined) patch.reference_text_content = data.reference_text_content;
      if (data.min_value !== undefined) patch.min_value = data.min_value;
      if (data.max_value !== undefined) patch.max_value = data.max_value;
      if (data.unit !== undefined) patch.unit = data.unit;

      const { data: updated, error } = await sb
        .from('exam_references')
        .update(patch)
        .eq('id', id)
        .select('*, exams(name)')
        .single();
      if (error) throw new Error(error.message);
      return {
        ...(updated as any),
        exam_name: (updated as any).exams?.name,
      } as ExamReference;
    }

    const idx = this.state.examReferences.findIndex((r) => r.id === id);
    if (idx === -1) {
      throw new NotFoundError(`Referência '${id}' não encontrada.`);
    }
    const current = this.state.examReferences[idx];
    const updated: ExamReference = {
      ...current,
      ...data,
      id: current.id,
    };
    this.state.examReferences[idx] = updated;
    return updated;
  }

  public async deleteExamReference(id: string): Promise<void> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data: existing } = await sb.from('exam_references').select('id').eq('id', id).maybeSingle();
      if (!existing) {
        throw new NotFoundError(`Referência '${id}' não encontrada.`);
      }
      const { error } = await sb.from('exam_references').delete().eq('id', id);
      if (error) throw new Error(error.message);
      this.state.examReferences = this.state.examReferences.filter((r) => r.id !== id);
      return;
    }

    const idx = this.state.examReferences.findIndex((r) => r.id === id);
    if (idx === -1) {
      throw new NotFoundError(`Referência '${id}' não encontrada.`);
    }
    this.state.examReferences.splice(idx, 1);
  }

  private normalizeLoadedTemplate(tpl: ReportTemplate): ReportTemplate {
    if (!tpl || typeof tpl.body_template !== 'string') return tpl;
    const normalizedBody = normalizePatientIdentificationOrder(tpl.body_template);
    if (normalizedBody === tpl.body_template) return tpl;
    return {
      ...tpl,
      body_template: normalizedBody,
    };
  }

  public async listReportTemplates(): Promise<ReportTemplate[]> {
    const now = Date.now();
    if (this.catalogCache.reportTemplates && this.catalogCache.reportTemplates.expiresAt > now) {
      return this.catalogCache.reportTemplates.data;
    }

    const sb = getSupabaseClient();
    let result: ReportTemplate[];
    if (sb) {
      const { data } = await sb
        .from('report_templates')
        .select('*')
        .order('created_at', { ascending: true });
      if (data && data.length > 0) {
        result = (data as ReportTemplate[]).map((t) => this.normalizeLoadedTemplate(t));
      } else {
        result = this.state.reportTemplates.map((t) => this.normalizeLoadedTemplate(t));
      }
    } else {
      result = this.state.reportTemplates.map((t) => this.normalizeLoadedTemplate(t));
    }
    this.catalogCache.reportTemplates = {
      data: result,
      expiresAt: Date.now() + HybridVetLifeRepository.CATALOG_CACHE_TTL_MS,
    };
    return result;
  }

  public async findReportTemplateById(id: string): Promise<ReportTemplate | null> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data } = await sb.from('report_templates').select('*').eq('id', id).maybeSingle();
      if (data) return this.normalizeLoadedTemplate(data as ReportTemplate);
    }
    const found = this.state.reportTemplates.find((t) => t.id === id) || null;
    return found ? this.normalizeLoadedTemplate(found) : null;
  }

  public async getDefaultReportTemplate(): Promise<ReportTemplate> {
    const templates = await this.listReportTemplates();
    return templates.find((t) => t.is_default) || templates[0];
  }

  public async createReportTemplate(
    data: Omit<ReportTemplate, 'id' | 'created_at'>
  ): Promise<ReportTemplate> {
    this.invalidateCatalogCache('reportTemplates');
    const dynamicTags =
      data.dynamic_tags && data.dynamic_tags.length > 0
        ? data.dynamic_tags
        : [
          '{{paciente}}',
          '{{especie}}',
          '{{raca}}',
          '{{sexo}}',
          '{{idade}}',
          '{{tutor}}',
          '{{veterinario}}',
          '{{crmv}}',
          '{{protocolo}}',
          '{{data_liberacao}}',
          '{{resultados}}',
          '{{referencias}}',
        ];

    const sb = getSupabaseClient();
    if (sb) {
      if (data.is_default) {
        await sb.from('report_templates').update({ is_default: false }).eq('is_default', true);
      }
      const { data: inserted, error } = await sb
        .from('report_templates')
        .insert({
          name: data.name,
          header_html: data.header_html,
          footer_html: data.footer_html,
          body_template: data.body_template,
          dynamic_tags: dynamicTags,
          is_default: Boolean(data.is_default),
        })
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return inserted as ReportTemplate;
    }

    if (data.is_default) {
      this.state.reportTemplates.forEach((t) => {
        t.is_default = false;
      });
    }

    const created: ReportTemplate = {
      id: randomUUID(),
      name: data.name,
      header_html: data.header_html,
      footer_html: data.footer_html,
      body_template: data.body_template,
      dynamic_tags: dynamicTags,
      is_default: Boolean(data.is_default),
      created_at: new Date().toISOString(),
    };
    this.state.reportTemplates.push(created);
    return created;
  }

  public async updateReportTemplate(
    id: string,
    data: Partial<Omit<ReportTemplate, 'id' | 'created_at'>>
  ): Promise<ReportTemplate> {
    this.invalidateCatalogCache('reportTemplates');
    const sb = getSupabaseClient();
    if (sb) {
      const { data: existing } = await sb.from('report_templates').select('id').eq('id', id).maybeSingle();
      if (!existing) {
        throw new NotFoundError(`Modelo de laudo '${id}' não encontrado.`);
      }
      if (data.is_default) {
        await sb.from('report_templates').update({ is_default: false }).neq('id', id);
      }
      const patch: Record<string, any> = {};
      if (data.name !== undefined) patch.name = data.name;
      if (data.header_html !== undefined) patch.header_html = data.header_html;
      if (data.footer_html !== undefined) patch.footer_html = data.footer_html;
      if (data.body_template !== undefined) patch.body_template = data.body_template;
      if (data.dynamic_tags !== undefined) patch.dynamic_tags = data.dynamic_tags;
      if (data.is_default !== undefined) patch.is_default = Boolean(data.is_default);

      const { data: updated, error } = await sb
        .from('report_templates')
        .update(patch)
        .eq('id', id)
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return updated as ReportTemplate;
    }

    const idx = this.state.reportTemplates.findIndex((t) => t.id === id);
    if (idx === -1) {
      throw new NotFoundError(`Modelo de laudo '${id}' não encontrado.`);
    }
    if (data.is_default) {
      this.state.reportTemplates.forEach((t) => {
        t.is_default = false;
      });
    }
    const current = this.state.reportTemplates[idx];
    const updated: ReportTemplate = {
      ...current,
      ...data,
      id: current.id,
    };
    this.state.reportTemplates[idx] = updated;
    return updated;
  }

  public async deleteReportTemplate(id: string): Promise<void> {
    this.invalidateCatalogCache('reportTemplates');
    const sb = getSupabaseClient();
    if (sb) {
      const { data: existing } = await sb.from('report_templates').select('id').eq('id', id).maybeSingle();
      if (!existing) {
        throw new NotFoundError(`Modelo de laudo '${id}' não encontrado.`);
      }
      const { error } = await sb.from('report_templates').delete().eq('id', id);
      if (error) throw new Error(error.message);
      this.state.reportTemplates = this.state.reportTemplates.filter((t) => t.id !== id);
      return;
    }

    const idx = this.state.reportTemplates.findIndex((t) => t.id === id);
    if (idx === -1) {
      throw new NotFoundError(`Modelo de laudo '${id}' não encontrado.`);
    }
    this.state.reportTemplates.splice(idx, 1);
  }

  // ===========================================================================
  // PATIENTS & VETS (HU-06, HU-10)
  // ===========================================================================
  public async listPatients(): Promise<Patient[]> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data, error } = await sb
        .from('patients')
        .select('*')
        .order('created_at', { ascending: false });
      if (!error && data) {
        return (data as Patient[]).map((p) => this.referenceResolver.enrichPatientWithAge(p));
      }
    }
    return this.state.patients.map((p) => this.referenceResolver.enrichPatientWithAge(p));
  }

  public async findPatientById(id: string): Promise<Patient | null> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data } = await sb.from('patients').select('*').eq('id', id).maybeSingle();
      if (data) return this.referenceResolver.enrichPatientWithAge(data as Patient);
      return null;
    }
    const p = this.state.patients.find((pat) => pat.id === id);
    return p ? this.referenceResolver.enrichPatientWithAge(p) : null;
  }

  public async createPatient(data: Omit<Patient, 'id' | 'created_at'>): Promise<Patient> {
    const created: Patient = {
      id: randomUUID(),
      name: data.name.trim(),
      species: data.species.trim(),
      breed: data.breed.trim(),
      gender: data.gender || 'M',
      birth_date: data.birth_date || '2023-01-01',
      tutor_name: data.tutor_name.trim(),
      tutor_phone: data.tutor_phone.trim(),
      tutor_email: (data.tutor_email || '').trim(),
      created_at: new Date().toISOString(),
    };
    const sb = getSupabaseClient();
    if (sb) {
      const { data: inserted, error } = await sb
        .from('patients')
        .insert({
          id: created.id,
          name: created.name,
          species: created.species,
          breed: created.breed,
          gender: created.gender,
          birth_date: created.birth_date,
          tutor_name: created.tutor_name,
          tutor_phone: created.tutor_phone,
          tutor_email: created.tutor_email,
        })
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return this.referenceResolver.enrichPatientWithAge(inserted as Patient);
    }
    this.state.patients.unshift(created);
    return this.referenceResolver.enrichPatientWithAge(created);
  }

  public async updatePatient(id: string, data: Partial<Patient>): Promise<Patient> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data: existing } = await sb.from('patients').select('id').eq('id', id).maybeSingle();
      if (!existing) {
        throw new NotFoundError(`Paciente '${id}' não encontrado.`);
      }
      const patch: Record<string, any> = {};
      if (data.name !== undefined) patch.name = data.name.trim();
      if (data.species !== undefined) patch.species = data.species.trim();
      if (data.breed !== undefined) patch.breed = data.breed.trim();
      if (data.gender !== undefined) patch.gender = data.gender === 'F' ? 'F' : 'M';
      if (data.birth_date !== undefined) patch.birth_date = data.birth_date;
      if (data.tutor_name !== undefined) patch.tutor_name = data.tutor_name.trim();
      if (data.tutor_phone !== undefined) patch.tutor_phone = data.tutor_phone.trim();
      if (data.tutor_email !== undefined) patch.tutor_email = data.tutor_email.trim();

      const { data: updated, error } = await sb
        .from('patients')
        .update(patch)
        .eq('id', id)
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return this.referenceResolver.enrichPatientWithAge(updated as Patient);
    }

    const idx = this.state.patients.findIndex((p) => p.id === id);
    if (idx === -1) {
      throw new NotFoundError(`Paciente '${id}' não encontrado.`);
    }
    const updated: Patient = {
      ...this.state.patients[idx],
      ...data,
      id,
    };
    this.state.patients[idx] = updated;
    return this.referenceResolver.enrichPatientWithAge(updated);
  }

  public async deletePatient(id: string): Promise<void> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data: existing } = await sb.from('patients').select('id').eq('id', id).maybeSingle();
      if (!existing) {
        throw new NotFoundError(`Paciente '${id}' não encontrado.`);
      }
      const { error } = await sb.from('patients').delete().eq('id', id);
      if (error) throw new Error(error.message);
      this.state.patients = this.state.patients.filter((p) => p.id !== id);
      return;
    }

    const idx = this.state.patients.findIndex((p) => p.id === id);
    if (idx === -1) {
      throw new NotFoundError(`Paciente '${id}' não encontrado.`);
    }
    this.state.patients.splice(idx, 1);
  }

  public async listVets(): Promise<Vet[]> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data, error } = await sb
        .from('vets')
        .select('id, name, crmv, email, phone, clinic_name, address, created_at')
        .order('created_at', { ascending: false });
      if (!error && data) return data as Vet[];
    }
    return [...this.state.vets];
  }

  public async findVetById(id: string): Promise<Vet | null> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data } = await sb.from('vets').select('*').eq('id', id).maybeSingle();
      if (data) return data as Vet;
      return null;
    }
    return this.state.vets.find((v) => v.id === id) || null;
  }

  public async findVetByEmail(email: string): Promise<Vet | null> {
    const cleanEmail = email.trim().toLowerCase();
    const sb = getSupabaseClient();
    if (sb) {
      const { data, error } = await sb
        .from('vets')
        .select('*')
        .ilike('email', cleanEmail)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as Vet) || null;
    }
    const direct = this.state.vets.find((v) => v.email.toLowerCase() === cleanEmail);
    if (direct) return direct;
    return null;
  }

  public async findVetByEmailAndCrmv(email: string, crmv: string): Promise<Vet | null> {
    const normEmail = email.trim().toLowerCase();
    const normCrmv = crmv.trim().toUpperCase().replace(/\s+/g, ' ');
    const digitsOnly = normCrmv.replace(/\D/g, '');

    const vets = await this.listVets();
    const direct = vets.find((v) => {
      const vEmail = v.email.toLowerCase();
      const vCrmv = (v.crmv || '').toUpperCase().replace(/\s+/g, ' ');
      const vDigits = vCrmv.replace(/\D/g, '');
      return (
        vEmail === normEmail &&
        (vCrmv === normCrmv || (digitsOnly.length >= 4 && vDigits === digitsOnly))
      );
    });
    return direct || null;
  }

  public async createVet(data: Omit<Vet, 'id' | 'created_at'>): Promise<Vet> {
    const email = data.email.trim().toLowerCase();
    const crmv = (data.crmv || '').trim().toUpperCase();
    const sb = getSupabaseClient();
    if (sb) {
      const { data: dup } = await sb.from('vets').select('id').ilike('email', email).maybeSingle();
      if (dup) {
        throw new ConflictError(`Já existe um veterinário cadastrado com o e-mail '${email}'.`);
      }
      const { data: inserted, error } = await sb
        .from('vets')
        .insert({
          id: randomUUID(),
          name: data.name.trim(),
          crmv,
          clinic_name: (data.clinic_name || '').trim(),
          email,
          phone: data.phone.trim(),
          password_hash: data.password_hash || '',
        })
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return inserted as Vet;
    }

    const duplicate = this.state.vets.find((v) => v.email.toLowerCase() === email);
    if (duplicate) {
      throw new ConflictError(`Já existe um veterinário cadastrado com o e-mail '${email}'.`);
    }
    const created: Vet = {
      id: randomUUID(),
      name: data.name.trim(),
      crmv,
      clinic_name: (data.clinic_name || '').trim(),
      email,
      phone: data.phone.trim(),
      ...(data.password_hash ? { password_hash: data.password_hash } : {}),
      created_at: new Date().toISOString(),
    };
    this.state.vets.unshift(created);
    return created;
  }

  public async updateVet(id: string, data: Partial<Vet>): Promise<Vet> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data: existing } = await sb.from('vets').select('id').eq('id', id).maybeSingle();
      if (!existing) {
        throw new NotFoundError(`Veterinário '${id}' não encontrado.`);
      }
      const patch: Record<string, any> = {};
      if (data.name !== undefined) patch.name = data.name.trim();
      if (data.crmv !== undefined) patch.crmv = data.crmv.trim().toUpperCase();
      if (data.clinic_name !== undefined) patch.clinic_name = data.clinic_name.trim();
      if (data.email !== undefined) patch.email = data.email.trim().toLowerCase();
      if (data.phone !== undefined) patch.phone = data.phone.trim();
      if (data.password_hash !== undefined) patch.password_hash = data.password_hash;

      const { data: updated, error } = await sb
        .from('vets')
        .update(patch)
        .eq('id', id)
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return updated as Vet;
    }

    const idx = this.state.vets.findIndex((v) => v.id === id);
    if (idx === -1) {
      throw new NotFoundError(`Veterinário '${id}' não encontrado.`);
    }
    const updated: Vet = {
      ...this.state.vets[idx],
      ...data,
      id,
    };
    this.state.vets[idx] = updated;
    return updated;
  }

  public async deleteVet(id: string): Promise<void> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data: existing } = await sb.from('vets').select('id').eq('id', id).maybeSingle();
      if (!existing) {
        throw new NotFoundError(`Veterinário '${id}' não encontrado.`);
      }
      const { error } = await sb.from('vets').delete().eq('id', id);
      if (error) throw new Error(error.message);
      this.state.vets = this.state.vets.filter((v) => v.id !== id);
      return;
    }

    const idx = this.state.vets.findIndex((v) => v.id === id);
    if (idx === -1) {
      throw new NotFoundError(`Veterinário '${id}' não encontrado.`);
    }
    this.state.vets.splice(idx, 1);
  }

  // ===========================================================================
  // ORDERS & EXAM RESULTS (HU-06 to HU-12, RN-02, RN-03, RN-04)
  // ===========================================================================
  private enrichOrder(order: Order): Order {
    const rawPatient =
      this.state.patients.find((p) => p.id === order.patient_id) || this.state.patients[0];
    const patient = this.referenceResolver.enrichPatientWithAge(rawPatient);
    const vet = this.state.vets.find((v) => v.id === order.vet_id) || this.state.vets[0];
    const pt = this.state.priceTables.find((t) => t.id === order.price_table_id);

    const defaultTemplate =
      this.state.reportTemplates.find((t) => t.is_default) || this.state.reportTemplates[0];
    let resolvedOrderTemplate: ReportTemplate | undefined;

    const results = this.state.examResults
      .filter((r) => r.order_id === order.id)
      .map((r) => {
        const baseExam = this.state.exams.find((e) => e.id === r.exam_id) || this.state.exams[0];
        const exam = this.enrichExam(baseExam);
        const matchedRefs = this.referenceResolver.resolveReferencesForPatient(
          this.state.examReferences,
          exam.id,
          patient.species,
          patient.gender,
          patient.age_days || 365,
          { inputFields: exam.input_fields, allExams: this.state.exams }
        );
        const refSnapshot =
          matchedRefs.length > 0
            ? this.referenceResolver.buildReferenceSnapshotText(matchedRefs)
            : r.reference_snapshot ||
              this.referenceResolver.buildReferenceSnapshotText(matchedRefs);

        const template =
          this.state.reportTemplates.find((t) => t.id === exam.reference_template_id) ||
          defaultTemplate;
        if (!resolvedOrderTemplate && template) {
          resolvedOrderTemplate = template;
        }

        const resolvedRichHtml =
          r.rich_report_html ??
          (typeof r.dynamic_content?.__rich_report_html__ === 'string'
            ? r.dynamic_content.__rich_report_html__
            : null);

        const enrichedResult: ExamResult = {
          ...r,
          rich_report_html: resolvedRichHtml,
          reference_snapshot: refSnapshot,
          exam,
          matched_references: matchedRefs,
        };

        const activeSignatures = this.getSortedSignatures(this.state.signatures || [], true);

        enrichedResult.rendered_html = this.reportRenderer.renderExamResultHtml({
          template,
          order,
          patient,
          vet,
          exam,
          result: enrichedResult,
          signatures: activeSignatures,
        });

        return enrichedResult;
      });

    return {
      ...order,
      price_table_name: order.price_table_name || pt?.name || 'Tabela Geral VetLife 2026',
      patient,
      vet,
      results,
      template: resolvedOrderTemplate || defaultTemplate,
    };
  }

  public async listOrders(filters?: {
    status?: string;
    vet_id?: string;
    patient_id?: string;
    search?: string;
    limit?: number;
    offset?: number;
  }): Promise<Order[]> {
    const sb = getSupabaseClient();
    const hasSearch = Boolean(filters?.search && filters.search.trim());
    const limit =
      typeof filters?.limit === 'number' && Number.isFinite(filters.limit) && filters.limit > 0
        ? Math.floor(filters.limit)
        : undefined;
    const offset =
      typeof filters?.offset === 'number' && Number.isFinite(filters.offset) && filters.offset >= 0
        ? Math.floor(filters.offset)
        : 0;

    let orders: Order[];
    let paginatedInSql = false;
    if (sb) {
      // Listagem leve: NUNCA selecionar `attachments` nem `rich_report_html` em lote,
      // empurra filtros `status`/`vet_id`/`patient_id` e paginação opcional ao Postgres,
      // e embute apenas resumo leve de `exam` + `matched_references: []`.
      const lightweightResultCols =
        'id, order_id, exam_id, applied_price, dynamic_content, reference_snapshot, pdf_url, released_at, released_by';

      let ordersQuery = sb
        .from('orders')
        .select('*')
        .is('deleted_at', null)
        .order('created_at', { ascending: false });
      if (filters?.status) ordersQuery = ordersQuery.eq('status', filters.status);
      if (filters?.vet_id) ordersQuery = ordersQuery.eq('vet_id', filters.vet_id);
      if (filters?.patient_id) ordersQuery = ordersQuery.eq('patient_id', filters.patient_id);
      if (limit !== undefined && !hasSearch) {
        ordersQuery = ordersQuery.range(offset, offset + limit - 1);
        paginatedInSql = true;
      }

      const [
        { data: rawOrders, error: ordersErr },
        exams,
        { data: rawPriceTables },
      ] = await Promise.all([
        ordersQuery,
        this.listExams(),
        sb.from('price_tables').select('id, name'),
      ]);

      if (ordersErr) throw new Error(ordersErr.message);

      const orderRows = (rawOrders || []) as Order[];
      const orderIds = orderRows.map((o) => o.id);
      const patientIds = Array.from(new Set(orderRows.map((o) => o.patient_id).filter(Boolean)));
      const vetIds = Array.from(new Set(orderRows.map((o) => o.vet_id).filter(Boolean)));

      const fetchChunked = async <T>(
        table: string,
        cols: string,
        colName: string,
        ids: string[]
      ): Promise<T[]> => {
        if (ids.length === 0) return [];
        const chunks: string[][] = [];
        for (let i = 0; i < ids.length; i += 150) {
          chunks.push(ids.slice(i, i + 150));
        }
        const pages = await Promise.all(
          chunks.map(async (chunk) => {
            const { data, error } = await sb.from(table).select(cols).in(colName, chunk);
            if (error) throw new Error(error.message);
            return (data || []) as T[];
          })
        );
        return pages.flat();
      };

      const [rawResults, rawPatients, rawVets] = await Promise.all([
        fetchChunked<ExamResult>('exam_results', lightweightResultCols, 'order_id', orderIds),
        fetchChunked<Patient>('patients', '*', 'id', patientIds),
        fetchChunked<Vet>(
          'vets',
          'id, name, crmv, email, phone, clinic_name, address, created_at',
          'id',
          vetIds
        ),
      ]);

      const patMap = new Map(
        rawPatients.map((p: any) => [p.id, this.referenceResolver.enrichPatientWithAge(p as Patient)])
      );
      const vetMap = new Map(rawVets.map((v: any) => [v.id, v as Vet]));
      const slimExamMap = new Map<string, Exam>(
        exams.map((e) => [
          e.id,
          {
            id: e.id,
            code: e.code,
            name: e.name,
            section: e.section,
            delivery_days: e.delivery_days,
            delivery_time_label: e.delivery_time_label,
            tube_type: e.tube_type,
            label_qty: e.label_qty,
            reference_template_id: e.reference_template_id,
            report_material: e.report_material ?? null,
            report_method: e.report_method ?? null,
            report_mode: e.report_mode,
            base_price: e.base_price,
            material: e.material,
          } as Exam,
        ])
      );
      const ptMap = new Map((rawPriceTables || []).map((pt: any) => [pt.id, pt]));

      const resultsByOrderId = new Map<string, ExamResult[]>();
      for (const r of rawResults) {
        const list = resultsByOrderId.get(r.order_id);
        if (list) list.push(r);
        else resultsByOrderId.set(r.order_id, [r]);
      }

      orders = orderRows.map((ord) => {
        const patient = patMap.get(ord.patient_id);
        const vet = vetMap.get(ord.vet_id);
        const pt = ord.price_table_id ? ptMap.get(ord.price_table_id) : undefined;
        const results = (resultsByOrderId.get(ord.id) || []).map((r) => {
          const slimExam = slimExamMap.get(r.exam_id);
          const resolvedRichHtml =
            typeof r.dynamic_content?.__rich_report_html__ === 'string'
              ? r.dynamic_content.__rich_report_html__
              : null;
          return {
            ...r,
            attachments: [],
            rich_report_html: resolvedRichHtml,
            applied_price: Number(r.applied_price),
            reference_snapshot: r.reference_snapshot || '',
            exam: slimExam,
            matched_references: [],
            rendered_html: '',
          } as ExamResult;
        });

        return {
          ...ord,
          total_amount: Number(ord.total_amount),
          price_table_name: ord.price_table_name || pt?.name || 'Tabela Geral VetLife 2026',
          patient,
          vet,
          results,
        };
      });
    } else {
      orders = this.state.orders
        .filter((o) => !o.deleted_at)
        .map((o) => this.enrichOrder(o));
    }

    if (filters?.status) {
      orders = orders.filter((o) => o.status === filters.status);
    }
    if (filters?.vet_id) {
      orders = orders.filter((o) => o.vet_id === filters.vet_id);
    }
    if (filters?.patient_id) {
      orders = orders.filter((o) => o.patient_id === filters.patient_id);
    }
    if (hasSearch) {
      const q = filters!.search!.trim().toLowerCase();
      orders = orders.filter(
        (o) =>
          o.protocol_code.toLowerCase().includes(q) ||
          (o.patient?.name || '').toLowerCase().includes(q) ||
          (o.patient?.tutor_name || '').toLowerCase().includes(q) ||
          (o.vet?.name || '').toLowerCase().includes(q)
      );
    }
    if (limit !== undefined && !paginatedInSql) {
      orders = orders.slice(offset, offset + limit);
    }

    return orders;
  }

  private async hydrateSingleSupabaseOrder(
    sb: NonNullable<ReturnType<typeof getSupabaseClient>>,
    ord: Order
  ): Promise<Order> {
    const [
      { data: rawResults },
      { data: rawPatient },
      { data: rawVet },
      priceTableRes,
      exams,
      allRefs,
      templates,
      activeSignatures,
    ] = await Promise.all([
      sb.from('exam_results').select('*').eq('order_id', ord.id),
      sb.from('patients').select('*').eq('id', ord.patient_id).maybeSingle(),
      sb.from('vets').select('*').eq('id', ord.vet_id).maybeSingle(),
      ord.price_table_id
        ? sb.from('price_tables').select('id, name').eq('id', ord.price_table_id).maybeSingle()
        : Promise.resolve({ data: null }),
      this.listExams(),
      this.listExamReferences(),
      this.listReportTemplates(),
      this.listSignatures(true).catch(() => [] as Signature[]),
    ]);

    const patient = rawPatient
      ? this.referenceResolver.enrichPatientWithAge(rawPatient as Patient)
      : undefined;
    const vet = (rawVet as Vet) || undefined;
    const examMap = new Map(exams.map((e) => [e.id, e]));
    const tplMap = new Map(templates.map((t) => [t.id, t]));
    const defaultTpl = templates.find((t) => t.is_default) || templates[0];
    let resolvedOrderTemplate: ReportTemplate | undefined;

    const results = ((rawResults || []) as ExamResult[]).map((r) => {
      const exam = examMap.get(r.exam_id);
      const matchedRefs =
        exam && patient
          ? this.referenceResolver.resolveReferencesForPatient(
              allRefs,
              exam.id,
              patient.species,
              patient.gender,
              patient.age_days || 365,
              { inputFields: exam.input_fields, allExams: exams }
            )
          : [];
      const refSnapshot =
        matchedRefs.length > 0
          ? this.referenceResolver.buildReferenceSnapshotText(matchedRefs)
          : r.reference_snapshot || this.referenceResolver.buildReferenceSnapshotText(matchedRefs);
      const tpl = (exam?.reference_template_id && tplMap.get(exam.reference_template_id)) || defaultTpl;
      if (!resolvedOrderTemplate && tpl) {
        resolvedOrderTemplate = tpl;
      }
      const resolvedRichHtml =
        r.rich_report_html ??
        (typeof r.dynamic_content?.__rich_report_html__ === 'string'
          ? r.dynamic_content.__rich_report_html__
          : null);
      const enrichedResult: ExamResult = {
        ...r,
        rich_report_html: resolvedRichHtml,
        applied_price: Number(r.applied_price),
        reference_snapshot: refSnapshot,
        exam,
        matched_references: matchedRefs,
      };
      if (tpl && patient && vet && exam) {
        enrichedResult.rendered_html = this.reportRenderer.renderExamResultHtml({
          template: tpl,
          order: ord,
          patient,
          vet,
          exam,
          result: enrichedResult,
          signatures: activeSignatures,
        });
      }
      return enrichedResult;
    });

    return {
      ...ord,
      total_amount: Number(ord.total_amount),
      price_table_name:
        ord.price_table_name || (priceTableRes?.data as any)?.name || 'Tabela Geral VetLife 2026',
      patient,
      vet,
      results,
      template: resolvedOrderTemplate || defaultTpl,
    };
  }

  public async findOrderById(id: string): Promise<Order | null> {
    const sb = getSupabaseClient();
    if (sb) {
      const trimmed = String(id || '').trim();
      if (!trimmed) return null;
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed);
      let rawOrder: Order | null = null;
      if (isUuid) {
        const { data } = await sb
          .from('orders')
          .select('*')
          .eq('id', trimmed)
          .is('deleted_at', null)
          .maybeSingle();
        rawOrder = (data as Order) || null;
      }
      if (!rawOrder) {
        const { data } = await sb
          .from('orders')
          .select('*')
          .ilike('protocol_code', trimmed)
          .is('deleted_at', null)
          .maybeSingle();
        rawOrder = (data as Order) || null;
      }
      if (!rawOrder) return null;
      return this.hydrateSingleSupabaseOrder(sb, rawOrder);
    }
    const order = this.state.orders.find(
      (o) => !o.deleted_at && (o.id === id || o.protocol_code === id)
    );
    return order ? this.enrichOrder(order) : null;
  }

  public async findOrderByProtocolCode(protocolCode: string): Promise<Order | null> {
    const normalized = protocolCode.trim().toUpperCase();
    const sb = getSupabaseClient();
    if (sb) {
      if (!normalized) return null;
      const { data } = await sb
        .from('orders')
        .select('*')
        .ilike('protocol_code', normalized)
        .is('deleted_at', null)
        .maybeSingle();
      if (!data) return null;
      return this.hydrateSingleSupabaseOrder(sb, data as Order);
    }
    const order = this.state.orders.find(
      (o) => !o.deleted_at && o.protocol_code.trim().toUpperCase() === normalized
    );
    return order ? this.enrichOrder(order) : null;
  }

  public async getNextProtocolCode(): Promise<string> {
    const sb = getSupabaseClient();
    let codes: string[] = [];
    if (sb) {
      const { data, error } = await sb
        .from('orders')
        .select('protocol_code')
        .order('protocol_code', { ascending: false })
        .limit(50);
      if (error) throw new Error(error.message);
      codes = (data || []).map((row: any) => String(row?.protocol_code || ''));
    } else {
      codes = this.state.orders.map((o) => String(o.protocol_code || ''));
    }

    const maxSeq = codes.reduce((max, code) => {
      const m = code.match(/(\d+)$/);
      const num = m ? Number(m[1]) : 0;
      return num > max ? num : max;
    }, 0);

    return `VET-2026-${String(maxSeq + 1).padStart(4, '0')}`;
  }

  public async createOrder(
    orderData: Omit<Order, 'id' | 'created_at' | 'results' | 'patient' | 'vet'>,
    resultsData: Array<Omit<ExamResult, 'id' | 'order_id'>>
  ): Promise<Order> {
    const newOrder: Order = {
      id: randomUUID(),
      protocol_code: orderData.protocol_code,
      patient_id: orderData.patient_id,
      vet_id: orderData.vet_id,
      price_table_id: orderData.price_table_id,
      price_table_name: orderData.price_table_name,
      total_amount: Number(orderData.total_amount),
      status: orderData.status || 'pendente',
      notes: orderData.notes || '',
      created_at: new Date().toISOString(),
    };

    const sb = getSupabaseClient();
    if (sb) {
      const { data: insertedOrder, error: orderErr } = await sb
        .from('orders')
        .insert({
          id: newOrder.id,
          protocol_code: newOrder.protocol_code,
          patient_id: newOrder.patient_id,
          vet_id: newOrder.vet_id,
          price_table_id: newOrder.price_table_id,
          total_amount: newOrder.total_amount,
          status: newOrder.status,
          notes: newOrder.notes,
        })
        .select('*')
        .single();
      if (orderErr) throw new Error(orderErr.message);

      if (resultsData.length > 0) {
        const { error: resErr } = await sb.from('exam_results').insert(
          resultsData.map((res) => ({
            id: randomUUID(),
            order_id: insertedOrder.id,
            exam_id: res.exam_id,
            applied_price: Number(res.applied_price),
            dynamic_content: res.dynamic_content || {},
            reference_snapshot: res.reference_snapshot || '',
            attachments: res.attachments || [],
            pdf_url: res.pdf_url || null,
            released_at: res.released_at || null,
            released_by: res.released_by || null,
          }))
        );
        if (resErr) throw new Error(resErr.message);
      }

      const full = await this.findOrderById(insertedOrder.id);
      if (full) return full;
    }

    this.state.orders.unshift(newOrder);

    for (const res of resultsData) {
      this.state.examResults.push({
        id: randomUUID(),
        order_id: newOrder.id,
        exam_id: res.exam_id,
        applied_price: Number(res.applied_price),
        dynamic_content: res.dynamic_content || {},
        reference_snapshot: res.reference_snapshot || '',
        attachments: res.attachments || [],
        pdf_url: res.pdf_url || null,
        released_at: res.released_at || null,
        released_by: res.released_by || null,
      });
    }

    return this.enrichOrder(newOrder);
  }

  public async updateOrder(
    orderId: string,
    orderData: Partial<Omit<Order, 'id' | 'created_at' | 'results' | 'patient' | 'vet'>>,
    resultsData?: Array<Omit<ExamResult, 'id' | 'order_id'>>
  ): Promise<Order> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data: existing } = await sb
        .from('orders')
        .select('id')
        .eq('id', orderId)
        .is('deleted_at', null)
        .maybeSingle();
      if (!existing) {
        throw new NotFoundError(`Pedido '${orderId}' não encontrado.`);
      }
      const patch: Record<string, any> = {};
      if (orderData.patient_id !== undefined) patch.patient_id = orderData.patient_id;
      if (orderData.vet_id !== undefined) patch.vet_id = orderData.vet_id;
      if (orderData.price_table_id !== undefined) patch.price_table_id = orderData.price_table_id;
      if (orderData.total_amount !== undefined) patch.total_amount = Number(orderData.total_amount);
      if (orderData.status !== undefined) patch.status = orderData.status;
      if (orderData.notes !== undefined) patch.notes = orderData.notes;
      if (orderData.pdf_url !== undefined) patch.pdf_url = orderData.pdf_url;

      if (Object.keys(patch).length > 0) {
        const { error } = await sb.from('orders').update(patch).eq('id', orderId);
        if (error) throw new Error(error.message);
      }

      if (resultsData && resultsData.length > 0) {
        await sb.from('exam_results').delete().eq('order_id', orderId);
        const { error: resErr } = await sb.from('exam_results').insert(
          resultsData.map((res) => ({
            id: randomUUID(),
            order_id: orderId,
            exam_id: res.exam_id,
            applied_price: Number(res.applied_price),
            dynamic_content: res.dynamic_content || {},
            reference_snapshot: res.reference_snapshot || '',
            attachments: res.attachments || [],
            pdf_url: res.pdf_url || null,
            released_at: res.released_at || null,
            released_by: res.released_by || null,
          }))
        );
        if (resErr) throw new Error(resErr.message);
      }

      const full = await this.findOrderById(orderId);
      if (!full) throw new NotFoundError(`Pedido '${orderId}' não encontrado.`);
      return full;
    }

    const idx = this.state.orders.findIndex((o) => o.id === orderId && !o.deleted_at);
    if (idx === -1) {
      throw new NotFoundError(`Pedido '${orderId}' não encontrado.`);
    }
    this.state.orders[idx] = {
      ...this.state.orders[idx],
      ...orderData,
      id: orderId,
    };

    if (resultsData && resultsData.length > 0) {
      this.state.examResults = this.state.examResults.filter((r) => r.order_id !== orderId);
      for (const res of resultsData) {
        this.state.examResults.push({
          id: randomUUID(),
          order_id: orderId,
          exam_id: res.exam_id,
          applied_price: Number(res.applied_price),
          dynamic_content: res.dynamic_content || {},
          reference_snapshot: res.reference_snapshot || '',
          attachments: res.attachments || [],
          pdf_url: res.pdf_url || null,
          released_at: res.released_at || null,
          released_by: res.released_by || null,
        });
      }
    }

    return this.enrichOrder(this.state.orders[idx]);
  }

  public async deleteOrder(orderId: string): Promise<void> {
    const deletedAt = new Date().toISOString();
    const sb = getSupabaseClient();
    if (sb) {
      const { data: existing } = await sb
        .from('orders')
        .select('id')
        .eq('id', orderId)
        .is('deleted_at', null)
        .maybeSingle();
      if (!existing) {
        throw new NotFoundError(`Pedido '${orderId}' não encontrado.`);
      }
      const { error } = await sb
        .from('orders')
        .update({ deleted_at: deletedAt })
        .eq('id', orderId);
      if (error) throw new Error(error.message);
      this.state.orders = this.state.orders.map((o) =>
        o.id === orderId ? { ...o, deleted_at: deletedAt } : o
      );
      return;
    }

    const idx = this.state.orders.findIndex((o) => o.id === orderId && !o.deleted_at);
    if (idx === -1) {
      throw new NotFoundError(`Pedido '${orderId}' não encontrado.`);
    }
    this.state.orders[idx] = {
      ...this.state.orders[idx],
      deleted_at: deletedAt,
    };
  }

  public async updateOrderStatus(
    orderId: string,
    status: Order['status'],
    notes?: string,
    pdfUrl?: string | null
  ): Promise<Order> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data: existing } = await sb
        .from('orders')
        .select('id')
        .eq('id', orderId)
        .is('deleted_at', null)
        .maybeSingle();
      if (!existing) {
        throw new NotFoundError(`Pedido '${orderId}' não encontrado.`);
      }
      const patch: Record<string, any> = { status };
      if (notes !== undefined) patch.notes = notes;
      if (pdfUrl !== undefined) patch.pdf_url = pdfUrl;
      const { error } = await sb.from('orders').update(patch).eq('id', orderId);
      if (error) throw new Error(error.message);
      const refreshed = await this.findOrderById(orderId);
      if (!refreshed) throw new NotFoundError(`Pedido '${orderId}' não encontrado.`);
      return refreshed;
    }

    const idx = this.state.orders.findIndex((o) => o.id === orderId && !o.deleted_at);
    if (idx === -1) {
      throw new NotFoundError(`Pedido '${orderId}' não encontrado.`);
    }
    this.state.orders[idx] = {
      ...this.state.orders[idx],
      status,
      notes: notes !== undefined ? notes : this.state.orders[idx].notes,
      pdf_url: pdfUrl !== undefined ? pdfUrl : this.state.orders[idx].pdf_url,
    };
    return this.enrichOrder(this.state.orders[idx]);
  }

  public async updateExamResult(
    orderId: string,
    resultId: string,
    data: Partial<ExamResult>
  ): Promise<ExamResult> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data: current } = await sb
        .from('exam_results')
        .select('*')
        .eq('order_id', orderId)
        .or(`id.eq.${resultId},exam_id.eq.${resultId}`)
        .maybeSingle();
      if (!current) {
        throw new NotFoundError(
          `Resultado '${resultId}' não encontrado para o pedido '${orderId}'.`
        );
      }
      const patch: Record<string, any> = {};
      if (data.dynamic_content !== undefined) {
        patch.dynamic_content = { ...(current.dynamic_content || {}), ...data.dynamic_content };
      }
      if (data.rich_report_html !== undefined) {
        patch.rich_report_html = data.rich_report_html;
      }
      if (data.reference_snapshot !== undefined) patch.reference_snapshot = data.reference_snapshot;
      if (data.attachments !== undefined) patch.attachments = data.attachments;
      if (data.pdf_url !== undefined) patch.pdf_url = data.pdf_url;
      if (data.released_at !== undefined) patch.released_at = data.released_at;
      if (data.released_by !== undefined) {
        patch.released_by = /^[0-9a-f-]{36}$/i.test(String(data.released_by))
          ? data.released_by
          : null;
      }

      const { data: updated, error } = await sb
        .from('exam_results')
        .update(patch)
        .eq('id', current.id)
        .select('*')
        .single();

      if (error && data.rich_report_html !== undefined && /rich_report_html/i.test(error.message)) {
        // Graceful fallback if the rich_report_html column has not been migrated in Supabase yet
        const fallbackPatch = { ...patch };
        delete fallbackPatch.rich_report_html;
        const baseDynamic = { ...(current.dynamic_content || {}), ...(data.dynamic_content || {}) };
        if (data.rich_report_html) {
          baseDynamic.__rich_report_html__ = data.rich_report_html;
        } else {
          delete baseDynamic.__rich_report_html__;
        }
        fallbackPatch.dynamic_content = baseDynamic;

        const { data: fallbackUpdated, error: fallbackError } = await sb
          .from('exam_results')
          .update(fallbackPatch)
          .eq('id', current.id)
          .select('*')
          .single();
        if (fallbackError) throw new Error(fallbackError.message);
        return {
          ...(fallbackUpdated as ExamResult),
          rich_report_html: data.rich_report_html ?? null,
        };
      }
      if (error) throw new Error(error.message);
      return {
        ...(updated as ExamResult),
        rich_report_html:
          (updated as ExamResult).rich_report_html ??
          (typeof (updated as ExamResult).dynamic_content?.__rich_report_html__ === 'string'
            ? String((updated as ExamResult).dynamic_content.__rich_report_html__)
            : null),
      };
    }

    const idx = this.state.examResults.findIndex(
      (r) =>
        r.order_id === orderId && (r.id === resultId || r.exam_id === resultId)
    );
    if (idx === -1) {
      throw new NotFoundError(
        `Resultado '${resultId}' não encontrado para o pedido '${orderId}'.`
      );
    }

    const current = this.state.examResults[idx];
    const nextDynamic =
      data.dynamic_content !== undefined
        ? { ...current.dynamic_content, ...data.dynamic_content }
        : { ...current.dynamic_content };
    const nextRichHtml =
      data.rich_report_html !== undefined
        ? data.rich_report_html
        : typeof nextDynamic.__rich_report_html__ === 'string'
          ? String(nextDynamic.__rich_report_html__)
          : (current.rich_report_html ?? null);

    const updated: ExamResult = {
      ...current,
      dynamic_content: nextDynamic,
      rich_report_html: nextRichHtml,
      reference_snapshot:
        data.reference_snapshot !== undefined
          ? data.reference_snapshot
          : current.reference_snapshot,
      attachments:
        data.attachments !== undefined ? data.attachments : current.attachments,
      pdf_url: data.pdf_url !== undefined ? data.pdf_url : current.pdf_url,
      released_at:
        data.released_at !== undefined ? data.released_at : current.released_at,
      released_by:
        data.released_by !== undefined ? data.released_by : current.released_by,
    };

    this.state.examResults[idx] = updated;
    const enrichedOrder = this.enrichOrder(
      this.state.orders.find((o) => o.id === orderId)!
    );
    return (
      enrichedOrder.results?.find((r) => r.id === updated.id) || updated
    );
  }

  // ===========================================================================
  // COLLECTION REQUESTS (Agendamento de Coleta — Landing Page & Painel Interno)
  // ===========================================================================
  public async listCollectionRequests(): Promise<CollectionRequest[]> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data, error } = await sb
        .from('collection_requests')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      return (data || []) as CollectionRequest[];
    }
    return [...this.state.collectionRequests];
  }

  private resolveCollectionSeedId(id: string): string {
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (UUID_RE.test(id)) return id;
    const hex = createHash('sha256').update(`vetlife-seed:${id}`).digest('hex');
    const variant = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80)
      .toString(16)
      .padStart(2, '0');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
  }

  public async findCollectionRequestById(id: string): Promise<CollectionRequest | null> {
    const resolvedId = this.resolveCollectionSeedId(id);
    const sb = getSupabaseClient();
    if (sb) {
      const { data, error } = await sb
        .from('collection_requests')
        .select('*')
        .eq('id', resolvedId)
        .maybeSingle();
      if (error) return null;
      return (data as CollectionRequest) || null;
    }
    return (
      this.state.collectionRequests.find((c) => c.id === id || c.id === resolvedId) || null
    );
  }

  public async createCollectionRequest(
    data: Omit<CollectionRequest, 'id' | 'created_at' | 'status'> & {
      status?: CollectionRequest['status'];
    }
  ): Promise<CollectionRequest> {
    const created: CollectionRequest = {
      id: randomUUID(),
      clinic_or_tutor_name: data.clinic_or_tutor_name.trim(),
      crmv: (data.crmv || '').trim().toUpperCase(),
      phone: data.phone.trim(),
      email: (data.email || '').trim(),
      address: data.address.trim(),
      preferred_date: data.preferred_date || new Date().toISOString().slice(0, 10),
      ...(data.scheduled_date ? { scheduled_date: data.scheduled_date } : {}),
      ...(data.scheduled_time ? { scheduled_time: data.scheduled_time } : {}),
      notes: (data.notes || '').trim(),
      status: data.status || 'pendente',
      created_at: new Date().toISOString(),
    };
    const sb = getSupabaseClient();
    if (sb) {
      const { data: inserted, error } = await sb
        .from('collection_requests')
        .insert(created)
        .select('*')
        .single();
      if (error) {
        const { crmv: _crmv, ...sbPayload } = created;
        const retry = await sb
          .from('collection_requests')
          .insert(sbPayload)
          .select('*')
          .single();
        if (retry.error) throw new Error(retry.error.message);
        return { ...(retry.data as CollectionRequest), crmv: created.crmv };
      }
      return { ...(inserted as CollectionRequest), crmv: (inserted as any)?.crmv || created.crmv };
    }
    this.state.collectionRequests.unshift(created);
    return created;
  }

  public async updateCollectionRequestStatus(
    id: string,
    status: CollectionRequest['status'],
    scheduledDate?: string,
    scheduledTime?: string
  ): Promise<CollectionRequest> {
    return this.updateCollectionRequest(id, {
      status,
      ...(scheduledDate !== undefined ? { scheduled_date: scheduledDate } : {}),
      ...(scheduledTime !== undefined ? { scheduled_time: scheduledTime } : {}),
    });
  }

  public async updateCollectionRequest(
    id: string,
    data: Partial<Omit<CollectionRequest, 'id' | 'created_at'>>
  ): Promise<CollectionRequest> {
    const resolvedId = this.resolveCollectionSeedId(id);
    const sb = getSupabaseClient();
    if (sb) {
      const patch: Record<string, any> = {};
      if (data.clinic_or_tutor_name !== undefined)
        patch.clinic_or_tutor_name = data.clinic_or_tutor_name.trim();
      if (data.crmv !== undefined) patch.crmv = data.crmv.trim().toUpperCase();
      if (data.phone !== undefined) patch.phone = data.phone.trim();
      if (data.email !== undefined) patch.email = data.email.trim();
      if (data.address !== undefined) patch.address = data.address.trim();
      if (data.preferred_date !== undefined) patch.preferred_date = data.preferred_date;
      if (data.scheduled_date !== undefined) patch.scheduled_date = data.scheduled_date;
      if (data.scheduled_time !== undefined) patch.scheduled_time = data.scheduled_time;
      if (data.notes !== undefined) patch.notes = data.notes.trim();
      if (data.status !== undefined) patch.status = data.status;

      const { data: updated, error } = await sb
        .from('collection_requests')
        .update(patch)
        .eq('id', resolvedId)
        .select('*')
        .maybeSingle();
      if (error) {
        if (error.code === '22P02') {
          throw new NotFoundError(`Solicitação de coleta '${id}' não encontrada.`);
        }
        throw new Error(error.message);
      }
      if (!updated) {
        throw new NotFoundError(`Solicitação de coleta '${id}' não encontrada.`);
      }
      return updated as CollectionRequest;
    }

    const idx = this.state.collectionRequests.findIndex(
      (c) => c.id === id || c.id === resolvedId
    );
    if (idx === -1) {
      throw new NotFoundError(`Solicitação de coleta '${id}' não encontrada.`);
    }
    const updated: CollectionRequest = {
      ...this.state.collectionRequests[idx],
      ...data,
      id: this.state.collectionRequests[idx].id,
    };
    this.state.collectionRequests[idx] = updated;
    return updated;
  }

  public async deleteCollectionRequest(id: string): Promise<void> {
    const resolvedId = this.resolveCollectionSeedId(id);
    const sb = getSupabaseClient();
    if (sb) {
      const { data: existing } = await sb
        .from('collection_requests')
        .select('id')
        .eq('id', resolvedId)
        .maybeSingle();
      if (!existing) {
        throw new NotFoundError(`Solicitação de coleta '${id}' não encontrada.`);
      }
      const { error } = await sb.from('collection_requests').delete().eq('id', resolvedId);
      if (error) throw new Error(error.message);
      this.state.collectionRequests = this.state.collectionRequests.filter(
        (c) => c.id !== id && c.id !== resolvedId
      );
      return;
    }

    const idx = this.state.collectionRequests.findIndex(
      (c) => c.id === id || c.id === resolvedId
    );
    if (idx === -1) {
      throw new NotFoundError(`Solicitação de coleta '${id}' não encontrada.`);
    }
    this.state.collectionRequests.splice(idx, 1);
  }

  // ===========================================================================
  // INVOICES / FATURAMENTO (LOTES DE ATENDIMENTOS POR VETERINÁRIO)
  // ===========================================================================
  private round2(value: number): number {
    return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
  }

  private isValidUuid(value?: string | null): boolean {
    if (!value) return false;
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value).trim());
  }

  private normalizeInvoiceRow(
    inv: Invoice,
    linkedOrders: Order[],
    vetMap: Map<string, Vet>
  ): Invoice {
    const totalAmount = this.round2(Number(inv.total_amount || 0));
    const discountPercent = this.round2(Number(inv.discount_percent || 0));
    const discountAmount = this.round2(Number(inv.discount_amount || 0));
    const rawSubtotal =
      inv.subtotal_amount !== undefined && inv.subtotal_amount !== null
        ? Number(inv.subtotal_amount)
        : totalAmount;
    const subtotalAmount =
      rawSubtotal === 0 && totalAmount > 0 && discountPercent === 0
        ? totalAmount
        : this.round2(rawSubtotal);

    return {
      ...inv,
      subtotal_amount: subtotalAmount,
      discount_percent: discountPercent,
      discount_amount: discountAmount,
      discount_reason: String(inv.discount_reason || ''),
      total_amount: totalAmount,
      created_by: inv.created_by ?? null,
      vet: vetMap.get(inv.vet_id),
      orders: linkedOrders,
      order_ids: linkedOrders.map((o) => o.id),
      orders_count: linkedOrders.length,
    };
  }

  public async listInvoices(filters?: { vet_id?: string; status?: string }): Promise<Invoice[]> {
    const sb = getSupabaseClient();

    if (sb) {
      let invQuery = sb.from('invoices').select('*').order('created_at', { ascending: false });
      if (filters?.vet_id) invQuery = invQuery.eq('vet_id', filters.vet_id);
      if (filters?.status && filters.status !== 'todos') invQuery = invQuery.eq('status', filters.status);

      let ordQuery = sb
        .from('orders')
        .select('id, protocol_code, patient_id, vet_id, total_amount, status, invoice_id, payment_status, created_at')
        .not('invoice_id', 'is', null)
        .is('deleted_at', null);
      if (filters?.vet_id) ordQuery = ordQuery.eq('vet_id', filters.vet_id);

      const [{ data: invData, error: invErr }, { data: ordData, error: ordErr }, allVets] =
        await Promise.all([invQuery, ordQuery, this.listVets()]);
      if (invErr) throw new Error(invErr.message);
      if (ordErr) throw new Error(ordErr.message);

      const vetMap = new Map(allVets.map((v) => [v.id, v]));
      const ordersByInvId = new Map<string, Order[]>();
      for (const o of (ordData || []) as Order[]) {
        if (!o.invoice_id) continue;
        const list = ordersByInvId.get(o.invoice_id);
        if (list) list.push(o);
        else ordersByInvId.set(o.invoice_id, [o]);
      }

      return ((invData || []) as Invoice[]).map((inv) =>
        this.normalizeInvoiceRow(inv, ordersByInvId.get(inv.id) || [], vetMap)
      );
    }

    const allVets = await this.listVets();
    const vetMap = new Map(allVets.map((v) => [v.id, v]));
    const activeOrders = this.state.orders.filter(
      (o) => !o.deleted_at && Boolean(o.invoice_id) && (!filters?.vet_id || o.vet_id === filters.vet_id)
    );
    const ordersByInvId = new Map<string, Order[]>();
    for (const o of activeOrders) {
      if (!o.invoice_id) continue;
      const list = ordersByInvId.get(o.invoice_id);
      if (list) list.push(o);
      else ordersByInvId.set(o.invoice_id, [o]);
    }

    let list = [...(this.state.invoices || [])];
    if (filters?.vet_id) list = list.filter((i) => i.vet_id === filters.vet_id);
    if (filters?.status && filters.status !== 'todos') list = list.filter((i) => i.status === filters.status);

    return list
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
      .map((inv) => this.normalizeInvoiceRow(inv, ordersByInvId.get(inv.id) || [], vetMap));
  }

  public async findInvoiceById(id: string): Promise<Invoice | null> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data: invData, error: invErr } = await sb
        .from('invoices')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (invErr) throw new Error(invErr.message);
      if (!invData) return null;

      const inv = invData as Invoice;
      const [{ data: ordData, error: ordErr }, { data: vetData }] = await Promise.all([
        sb
          .from('orders')
          .select('id, protocol_code, patient_id, vet_id, total_amount, status, invoice_id, payment_status, created_at')
          .eq('invoice_id', id)
          .is('deleted_at', null),
        sb
          .from('vets')
          .select('id, name, crmv, email, phone, clinic_name, address, created_at')
          .eq('id', inv.vet_id)
          .maybeSingle(),
      ]);
      if (ordErr) throw new Error(ordErr.message);

      const vetMap = new Map<string, Vet>();
      if (vetData) vetMap.set((vetData as Vet).id, vetData as Vet);
      return this.normalizeInvoiceRow(inv, (ordData || []) as Order[], vetMap);
    }

    const found = (this.state.invoices || []).find((inv) => inv.id === id);
    if (!found) return null;
    const linkedOrders = this.state.orders.filter((o) => !o.deleted_at && o.invoice_id === id);
    const vet = this.state.vets.find((v) => v.id === found.vet_id);
    const vetMap = new Map<string, Vet>();
    if (vet) vetMap.set(vet.id, vet);
    return this.normalizeInvoiceRow(found, linkedOrders, vetMap);
  }

  public async createInvoice(data: {
    vet_id: string;
    order_ids: string[];
    reference_month?: string;
    period_start?: string | null;
    period_end?: string | null;
    due_date?: string | null;
    discount_percent?: number;
    discount_reason?: string;
    mark_as_courtesy_paid?: boolean;
    boleto_filename?: string;
    boleto_pdf_url?: string | null;
    notes?: string;
    created_by?: string | null;
  }): Promise<Invoice> {
    const uniqueOrderIds = Array.from(new Set(data.order_ids || [])).filter(Boolean);
    if (uniqueOrderIds.length === 0) {
      throw new ValidationError('Selecione ao menos um atendimento para gerar a fatura.');
    }

    const rawDiscount = data.discount_percent ?? 0;
    if (typeof rawDiscount !== 'number' || !Number.isFinite(rawDiscount) || rawDiscount < 0 || rawDiscount > 100) {
      throw new ValidationError('Percentual de desconto inválido. Informe um valor entre 0 e 100%.');
    }
    const discountPercent = this.round2(rawDiscount);
    const discountReason = String(data.discount_reason || '').trim();

    const vetOrders = await this.listOrders({ vet_id: data.vet_id });
    const targetOrders = vetOrders.filter((o) => uniqueOrderIds.includes(o.id));
    if (targetOrders.length === 0) {
      throw new NotFoundError('Nenhum atendimento válido encontrado para este veterinário.');
    }

    const alreadyBilled = targetOrders.find(
      (o) => o.invoice_id && o.payment_status && o.payment_status !== 'nao_faturado'
    );
    if (alreadyBilled) {
      throw new ConflictError(
        `O atendimento ${alreadyBilled.protocol_code} já está vinculado a uma fatura.`
      );
    }

    const subtotalAmount = this.round2(
      targetOrders.reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0)
    );
    const discountAmount = this.round2(subtotalAmount * (discountPercent / 100));
    const totalAmount = this.round2(subtotalAmount - discountAmount);

    const isCourtesyPaid = discountPercent === 100 && data.mark_as_courtesy_paid === true;
    const now = new Date();
    const nowIso = now.toISOString();
    const year = now.getFullYear();
    const seq = String(Math.floor(1000 + Math.random() * 9000));
    const invoiceNumber = `FAT-${year}-${seq}`;
    const invoiceStatus: Invoice['status'] = isCourtesyPaid ? 'pago' : 'aguardando_pagamento';
    const orderPaymentStatus = isCourtesyPaid ? 'pago' : 'aguardando_pagamento';
    const resolvedCreatedBy = this.isValidUuid(data.created_by) ? String(data.created_by) : null;

    const invoiceRow: Invoice = {
      id: randomUUID(),
      invoice_number: invoiceNumber,
      vet_id: data.vet_id,
      reference_month: data.reference_month || `${year}-${String(now.getMonth() + 1).padStart(2, '0')}`,
      period_start: data.period_start || null,
      period_end: data.period_end || null,
      due_date: data.due_date || null,
      subtotal_amount: subtotalAmount,
      discount_percent: discountPercent,
      discount_amount: discountAmount,
      discount_reason: discountReason,
      total_amount: totalAmount,
      status: invoiceStatus,
      boleto_filename: data.boleto_filename || '',
      boleto_pdf_url: data.boleto_pdf_url || null,
      notes: data.notes || '',
      paid_at: isCourtesyPaid ? nowIso : null,
      created_by: resolvedCreatedBy,
      created_at: nowIso,
    };

    const sb = getSupabaseClient();
    if (sb) {
      const { error: invErr } = await sb.from('invoices').insert({
        id: invoiceRow.id,
        invoice_number: invoiceRow.invoice_number,
        vet_id: invoiceRow.vet_id,
        reference_month: invoiceRow.reference_month,
        period_start: invoiceRow.period_start,
        period_end: invoiceRow.period_end,
        due_date: invoiceRow.due_date,
        subtotal_amount: invoiceRow.subtotal_amount,
        discount_percent: invoiceRow.discount_percent,
        discount_amount: invoiceRow.discount_amount,
        discount_reason: invoiceRow.discount_reason,
        total_amount: invoiceRow.total_amount,
        status: invoiceRow.status,
        boleto_filename: invoiceRow.boleto_filename,
        boleto_pdf_url: invoiceRow.boleto_pdf_url,
        notes: invoiceRow.notes,
        paid_at: invoiceRow.paid_at,
        created_by: invoiceRow.created_by,
        created_at: invoiceRow.created_at,
      });
      if (invErr) throw new Error(invErr.message);

      const { error: ordErr } = await sb
        .from('orders')
        .update({ invoice_id: invoiceRow.id, payment_status: orderPaymentStatus })
        .in('id', targetOrders.map((o) => o.id));
      if (ordErr) throw new Error(ordErr.message);
    } else {
      this.state.invoices = [invoiceRow, ...(this.state.invoices || [])];
      const idSet = new Set(targetOrders.map((o) => o.id));
      this.state.orders = this.state.orders.map((o) =>
        idSet.has(o.id)
          ? { ...o, invoice_id: invoiceRow.id, payment_status: orderPaymentStatus }
          : o
      );
    }

    const updatedOrders: Order[] = targetOrders.map((o) => ({
      ...o,
      invoice_id: invoiceRow.id,
      payment_status: orderPaymentStatus as Order['payment_status'],
    }));
    const vet = await this.findVetById(data.vet_id);
    const vetMap = new Map<string, Vet>();
    if (vet) vetMap.set(vet.id, vet);
    return this.normalizeInvoiceRow(invoiceRow, updatedOrders, vetMap);
  }

  public async updateInvoiceBoleto(
    invoiceId: string,
    boletoFilename: string,
    boletoPdfUrl: string | null
  ): Promise<Invoice> {
    const existing = await this.findInvoiceById(invoiceId);
    if (!existing) {
      throw new NotFoundError(`Fatura '${invoiceId}' não encontrada.`);
    }

    const sb = getSupabaseClient();
    if (sb) {
      const { error } = await sb
        .from('invoices')
        .update({ boleto_filename: boletoFilename, boleto_pdf_url: boletoPdfUrl })
        .eq('id', invoiceId);
      if (error) throw new Error(error.message);
    } else {
      this.state.invoices = (this.state.invoices || []).map((inv) =>
        inv.id === invoiceId
          ? { ...inv, boleto_filename: boletoFilename, boleto_pdf_url: boletoPdfUrl }
          : inv
      );
    }

    return { ...existing, boleto_filename: boletoFilename, boleto_pdf_url: boletoPdfUrl };
  }

  public async markInvoiceAsPaid(invoiceId: string, paidAt?: string): Promise<Invoice> {
    const existing = await this.findInvoiceById(invoiceId);
    if (!existing) {
      throw new NotFoundError(`Fatura '${invoiceId}' não encontrada.`);
    }
    const resolvedPaidAt = paidAt || new Date().toISOString();

    const sb = getSupabaseClient();
    if (sb) {
      const { error: invErr } = await sb
        .from('invoices')
        .update({ status: 'pago', paid_at: resolvedPaidAt })
        .eq('id', invoiceId);
      if (invErr) throw new Error(invErr.message);

      const { error: ordErr } = await sb
        .from('orders')
        .update({ payment_status: 'pago' })
        .eq('invoice_id', invoiceId);
      if (ordErr) throw new Error(ordErr.message);
    } else {
      this.state.invoices = (this.state.invoices || []).map((inv) =>
        inv.id === invoiceId ? { ...inv, status: 'pago', paid_at: resolvedPaidAt } : inv
      );
      this.state.orders = this.state.orders.map((o) =>
        o.invoice_id === invoiceId ? { ...o, payment_status: 'pago' } : o
      );
    }

    return {
      ...existing,
      status: 'pago',
      paid_at: resolvedPaidAt,
      orders: (existing.orders || []).map((o) => ({ ...o, payment_status: 'pago' })),
    };
  }

  public async cancelInvoice(invoiceId: string): Promise<Invoice> {
    const existing = await this.findInvoiceById(invoiceId);
    if (!existing) {
      throw new NotFoundError(`Fatura '${invoiceId}' não encontrada.`);
    }

    const sb = getSupabaseClient();
    if (sb) {
      const { error: ordErr } = await sb
        .from('orders')
        .update({ invoice_id: null, payment_status: 'nao_faturado' })
        .eq('invoice_id', invoiceId);
      if (ordErr) throw new Error(ordErr.message);

      const { error: invErr } = await sb
        .from('invoices')
        .update({ status: 'cancelado' })
        .eq('id', invoiceId);
      if (invErr) throw new Error(invErr.message);
    } else {
      this.state.orders = this.state.orders.map((o) =>
        o.invoice_id === invoiceId
          ? { ...o, invoice_id: null, payment_status: 'nao_faturado' }
          : o
      );
      this.state.invoices = (this.state.invoices || []).map((inv) =>
        inv.id === invoiceId ? { ...inv, status: 'cancelado' } : inv
      );
    }

    return {
      ...existing,
      status: 'cancelado',
      orders: [],
      order_ids: [],
      orders_count: 0,
    };
  }

  // ===========================================================================
  // SIGNATURES (Cadastro de Assinaturas Digitais para Laudos — máx. 6)
  // ===========================================================================
  private getSortedSignatures(list: Signature[], activeOnly = false): Signature[] {
    return [...list]
      .filter((sig) => (!activeOnly ? true : Boolean(sig.is_active)))
      .sort((a, b) => {
        const orderDiff = Number(a.display_order ?? 0) - Number(b.display_order ?? 0);
        if (orderDiff !== 0) return orderDiff;
        return String(a.created_at || '').localeCompare(String(b.created_at || ''));
      });
  }

  private formatSignaturesDbError(err: { code?: string; message?: string }): Error {
    const msg = String(err.message || '');
    const isMissingTable =
      err.code === '42P01' ||
      err.code === 'PGRST205' ||
      /relation .*signatures.* does not exist/i.test(msg) ||
      /could not find the table .*signatures/i.test(msg);
    if (isMissingTable) {
      return new Error(
        "A tabela 'public.signatures' não existe no Supabase. Aplique a migration de assinaturas no banco antes de cadastrar assinaturas."
      );
    }
    return new Error(msg || 'Erro ao acessar a tabela de assinaturas no Supabase.');
  }

  public async listSignatures(activeOnly = false): Promise<Signature[]> {
    const now = Date.now();
    if (this.catalogCache.signatures && this.catalogCache.signatures.expiresAt > now) {
      return this.getSortedSignatures(this.catalogCache.signatures.data, activeOnly);
    }

    const sb = getSupabaseClient();
    let allSigs: Signature[];
    if (sb) {
      const { data, error } = await sb
        .from('signatures')
        .select('*')
        .order('display_order', { ascending: true })
        .order('created_at', { ascending: true });
      if (error) {
        throw this.formatSignaturesDbError(error);
      }
      allSigs = this.getSortedSignatures((data || []) as Signature[], false);
    } else {
      allSigs = this.getSortedSignatures(this.state.signatures || [], false);
    }

    this.catalogCache.signatures = {
      data: allSigs,
      expiresAt: Date.now() + HybridVetLifeRepository.CATALOG_CACHE_TTL_MS,
    };
    return this.getSortedSignatures(allSigs, activeOnly);
  }

  public async findSignatureById(id: string): Promise<Signature | null> {
    const sb = getSupabaseClient();
    if (sb) {
      const { data, error } = await sb
        .from('signatures')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (error) {
        throw this.formatSignaturesDbError(error);
      }
      return (data as Signature) || null;
    }
    return (this.state.signatures || []).find((s) => s.id === id) || null;
  }

  public async createSignature(
    data: Omit<Signature, 'id' | 'created_at'>
  ): Promise<Signature> {
    this.invalidateCatalogCache('signatures');
    const created: Signature = {
      id: randomUUID(),
      name: data.name.trim(),
      image_data_url: data.image_data_url.trim(),
      is_active: Boolean(data.is_active),
      display_order: Number(data.display_order ?? 0),
      created_at: new Date().toISOString(),
    };

    const sb = getSupabaseClient();
    if (sb) {
      const { data: inserted, error } = await sb
        .from('signatures')
        .insert({
          id: created.id,
          name: created.name,
          image_data_url: created.image_data_url,
          is_active: created.is_active,
          display_order: created.display_order,
        })
        .select('*')
        .single();
      if (error || !inserted) {
        throw this.formatSignaturesDbError(error || { message: 'Falha ao persistir assinatura no Supabase.' });
      }
      return inserted as Signature;
    }

    if (!Array.isArray(this.state.signatures)) {
      this.state.signatures = [];
    }
    this.state.signatures.push(created);
    return created;
  }

  public async updateSignature(
    id: string,
    data: Partial<Omit<Signature, 'id' | 'created_at'>>
  ): Promise<Signature> {
    this.invalidateCatalogCache('signatures');
    const sb = getSupabaseClient();
    if (sb) {
      const patch: Record<string, any> = {};
      if (data.name !== undefined) patch.name = data.name.trim();
      if (data.image_data_url !== undefined) patch.image_data_url = data.image_data_url.trim();
      if (data.is_active !== undefined) patch.is_active = Boolean(data.is_active);
      if (data.display_order !== undefined) patch.display_order = Number(data.display_order);

      const { data: updated, error } = await sb
        .from('signatures')
        .update(patch)
        .eq('id', id)
        .select('*')
        .single();
      if (error || !updated) {
        throw this.formatSignaturesDbError(error || { message: 'Falha ao atualizar assinatura no Supabase.' });
      }
      return updated as Signature;
    }

    if (!Array.isArray(this.state.signatures)) {
      this.state.signatures = [];
    }
    const idx = this.state.signatures.findIndex((s) => s.id === id);
    if (idx === -1) {
      throw new NotFoundError(`Assinatura '${id}' não encontrada.`);
    }
    const updated: Signature = {
      ...this.state.signatures[idx],
      ...data,
      id,
    };
    this.state.signatures[idx] = updated;
    return updated;
  }

  public async deleteSignature(id: string): Promise<void> {
    this.invalidateCatalogCache('signatures');
    const sb = getSupabaseClient();
    if (sb) {
      const { error } = await sb.from('signatures').delete().eq('id', id);
      if (error) {
        throw this.formatSignaturesDbError(error);
      }
      this.state.signatures = (this.state.signatures || []).filter((s) => s.id !== id);
      return;
    }

    if (!Array.isArray(this.state.signatures)) {
      this.state.signatures = [];
    }
    const idx = this.state.signatures.findIndex((s) => s.id === id);
    if (idx === -1) {
      throw new NotFoundError(`Assinatura '${id}' não encontrada.`);
    }
    this.state.signatures.splice(idx, 1);
  }

  // ===========================================================================
  // QUOTES / ORÇAMENTOS (Exclusivo Admin)
  // ===========================================================================
  private normalizeQuoteRow(
    q: any,
    items: QuoteItem[],
    vetMap: Map<string, Vet>,
    priceTableMap: Map<string, PriceTable>
  ): Quote {
    const pt = q.price_table_id ? priceTableMap.get(q.price_table_id) : undefined;
    return {
      id: String(q.id),
      quote_number: String(q.quote_number || ''),
      vet_id: q.vet_id ?? null,
      price_table_id: q.price_table_id ?? null,
      price_table_name: pt?.name || q.price_table_name || undefined,
      client_name: String(q.client_name || ''),
      clinic_name: String(q.clinic_name || ''),
      phone: String(q.phone || ''),
      email: String(q.email || ''),
      patient_name: String(q.patient_name || ''),
      species: String(q.species || ''),
      total_amount: this.round2(Number(q.total_amount || 0)),
      valid_until: q.valid_until ? String(q.valid_until).slice(0, 10) : null,
      status: (q.status || 'rascunho') as Quote['status'],
      notes: String(q.notes || ''),
      pdf_url: q.pdf_url ?? null,
      converted_order_id: q.converted_order_id ?? null,
      created_by: q.created_by ?? null,
      created_at: String(q.created_at || new Date().toISOString()),
      updated_at: String(q.updated_at || q.created_at || new Date().toISOString()),
      vet: q.vet_id ? vetMap.get(q.vet_id) : undefined,
      items: items.map((it) => ({
        ...it,
        delivery_days: Number(it.delivery_days ?? 1),
        quantity: Number(it.quantity ?? 1),
        unit_price: this.round2(Number(it.unit_price || 0)),
        subtotal: this.round2(Number(it.subtotal || 0)),
      })),
    };
  }

  public async listQuotes(filters?: {
    status?: string;
    vet_id?: string;
    search?: string;
  }): Promise<Quote[]> {
    const sb = getSupabaseClient();
    const [allVets, allPriceTables] = await Promise.all([
      this.listVets(),
      this.listPriceTables(),
    ]);
    const vetMap = new Map(allVets.map((v) => [v.id, v]));
    const ptMap = new Map(allPriceTables.map((pt) => [pt.id, pt]));

    let result: Quote[] = [];

    if (sb) {
      let query = sb.from('quotes').select('*').order('created_at', { ascending: false });
      if (filters?.status && filters.status !== 'todos') {
        query = query.eq('status', filters.status);
      }
      if (filters?.vet_id) {
        query = query.eq('vet_id', filters.vet_id);
      }
      const { data: quoteRows, error } = await query;
      if (error) throw new Error(error.message);

      const rows = quoteRows || [];
      if (rows.length === 0) return [];

      const quoteIds = rows.map((r: any) => r.id);
      const { data: itemRows, error: itemsErr } = await sb
        .from('quote_items')
        .select('*')
        .in('quote_id', quoteIds)
        .order('created_at', { ascending: true });
      if (itemsErr) throw new Error(itemsErr.message);

      const itemsByQuote = new Map<string, QuoteItem[]>();
      for (const item of (itemRows || []) as QuoteItem[]) {
        const list = itemsByQuote.get(item.quote_id) || [];
        list.push(item);
        itemsByQuote.set(item.quote_id, list);
      }

      result = rows.map((q: any) =>
        this.normalizeQuoteRow(q, itemsByQuote.get(q.id) || [], vetMap, ptMap)
      );
    } else {
      let list = [...(this.state.quotes || [])];
      if (filters?.status && filters.status !== 'todos') {
        list = list.filter((q) => q.status === filters.status);
      }
      if (filters?.vet_id) {
        list = list.filter((q) => q.vet_id === filters.vet_id);
      }
      result = list
        .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
        .map((q) => this.normalizeQuoteRow(q, q.items || [], vetMap, ptMap));
    }

    if (filters?.search && filters.search.trim()) {
      const term = filters.search.trim().toLowerCase();
      result = result.filter(
        (q) =>
          q.quote_number.toLowerCase().includes(term) ||
          q.client_name.toLowerCase().includes(term) ||
          q.clinic_name.toLowerCase().includes(term) ||
          q.patient_name.toLowerCase().includes(term) ||
          (q.vet?.name || '').toLowerCase().includes(term)
      );
    }

    return result;
  }

  public async findQuoteById(id: string): Promise<Quote | null> {
    const sb = getSupabaseClient();
    const [allVets, allPriceTables] = await Promise.all([
      this.listVets(),
      this.listPriceTables(),
    ]);
    const vetMap = new Map(allVets.map((v) => [v.id, v]));
    const ptMap = new Map(allPriceTables.map((pt) => [pt.id, pt]));

    if (sb) {
      const { data: q, error } = await sb.from('quotes').select('*').eq('id', id).maybeSingle();
      if (error) throw new Error(error.message);
      if (!q) return null;

      const { data: itemRows, error: itemsErr } = await sb
        .from('quote_items')
        .select('*')
        .eq('quote_id', id)
        .order('created_at', { ascending: true });
      if (itemsErr) throw new Error(itemsErr.message);

      return this.normalizeQuoteRow(q, (itemRows || []) as QuoteItem[], vetMap, ptMap);
    }

    const found = (this.state.quotes || []).find((q) => q.id === id);
    if (!found) return null;
    return this.normalizeQuoteRow(found, found.items || [], vetMap, ptMap);
  }

  public async getNextQuoteNumber(): Promise<string> {
    const year = new Date().getFullYear();
    const prefix = `ORC-${year}-`;
    const sb = getSupabaseClient();
    let maxSeq = 0;

    if (sb) {
      const { data, error } = await sb
        .from('quotes')
        .select('quote_number')
        .ilike('quote_number', `${prefix}%`)
        .order('quote_number', { ascending: false })
        .limit(50);
      if (error) throw new Error(error.message);
      for (const row of data || []) {
        const numStr = String((row as any).quote_number || '');
        const match = numStr.match(/^ORC-\d{4}-(\d+)$/i);
        if (match) {
          const n = parseInt(match[1], 10);
          if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
        }
      }
    } else {
      for (const q of this.state.quotes || []) {
        const match = String(q.quote_number || '').match(/^ORC-\d{4}-(\d+)$/i);
        if (match) {
          const n = parseInt(match[1], 10);
          if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
        }
      }
    }

    return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
  }

  public async createQuote(
    quoteData: Omit<Quote, 'id' | 'created_at' | 'updated_at' | 'items' | 'vet' | 'price_table_name'>,
    itemsData: Array<Omit<QuoteItem, 'id' | 'quote_id' | 'created_at'>>
  ): Promise<Quote> {
    const nowIso = new Date().toISOString();
    const quoteId = randomUUID();
    const resolvedCreatedBy = this.isValidUuid(quoteData.created_by)
      ? String(quoteData.created_by)
      : null;

    const quoteRow = {
      id: quoteId,
      quote_number: quoteData.quote_number,
      vet_id: quoteData.vet_id || null,
      price_table_id: quoteData.price_table_id || null,
      client_name: quoteData.client_name || '',
      clinic_name: quoteData.clinic_name || '',
      phone: quoteData.phone || '',
      email: quoteData.email || '',
      patient_name: quoteData.patient_name || '',
      species: quoteData.species || '',
      total_amount: this.round2(Number(quoteData.total_amount || 0)),
      valid_until: quoteData.valid_until || null,
      status: quoteData.status || 'rascunho',
      notes: quoteData.notes || '',
      pdf_url: quoteData.pdf_url || null,
      converted_order_id: quoteData.converted_order_id || null,
      created_by: resolvedCreatedBy,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const itemRows: QuoteItem[] = itemsData.map((it) => ({
      id: randomUUID(),
      quote_id: quoteId,
      exam_id: it.exam_id || null,
      exam_code: String(it.exam_code || ''),
      exam_name: String(it.exam_name || ''),
      tube_type: String(it.tube_type || ''),
      delivery_days: Number(it.delivery_days ?? 1),
      delivery_time_label: String(it.delivery_time_label || '1 dia útil'),
      quantity: Math.max(1, Number(it.quantity || 1)),
      unit_price: this.round2(Number(it.unit_price || 0)),
      subtotal: this.round2(Number(it.subtotal || 0)),
      created_at: nowIso,
    }));

    const sb = getSupabaseClient();
    if (sb) {
      const { error: qErr } = await sb.from('quotes').insert(quoteRow);
      if (qErr) throw new Error(qErr.message);

      if (itemRows.length > 0) {
        const { error: iErr } = await sb.from('quote_items').insert(itemRows);
        if (iErr) {
          await sb.from('quotes').delete().eq('id', quoteId);
          throw new Error(iErr.message);
        }
      }
    } else {
      if (!Array.isArray(this.state.quotes)) {
        this.state.quotes = [];
      }
      this.state.quotes = [{ ...quoteRow, items: itemRows }, ...this.state.quotes];
    }

    const hydrated = await this.findQuoteById(quoteId);
    if (!hydrated) {
      return { ...quoteRow, items: itemRows };
    }
    return hydrated;
  }

  public async updateQuote(
    id: string,
    data: Partial<Pick<Quote, 'status' | 'notes' | 'valid_until' | 'converted_order_id' | 'pdf_url'>>
  ): Promise<Quote> {
    const existing = await this.findQuoteById(id);
    if (!existing) {
      throw new NotFoundError(`Orçamento '${id}' não encontrado.`);
    }

    const nowIso = new Date().toISOString();
    const patch: Record<string, any> = { updated_at: nowIso };
    if (data.status !== undefined) patch.status = data.status;
    if (data.notes !== undefined) patch.notes = data.notes;
    if (data.valid_until !== undefined) patch.valid_until = data.valid_until;
    if (data.converted_order_id !== undefined) patch.converted_order_id = data.converted_order_id;
    if (data.pdf_url !== undefined) patch.pdf_url = data.pdf_url;

    const sb = getSupabaseClient();
    if (sb) {
      const { error } = await sb.from('quotes').update(patch).eq('id', id);
      if (error) throw new Error(error.message);
    } else {
      this.state.quotes = (this.state.quotes || []).map((q) =>
        q.id === id ? { ...q, ...patch } : q
      );
    }

    const refreshed = await this.findQuoteById(id);
    if (!refreshed) {
      throw new NotFoundError(`Orçamento '${id}' não encontrado.`);
    }
    return refreshed;
  }

  public async deleteQuote(id: string): Promise<void> {
    const existing = await this.findQuoteById(id);
    if (!existing) {
      throw new NotFoundError(`Orçamento '${id}' não encontrado.`);
    }

    const sb = getSupabaseClient();
    if (sb) {
      const { error } = await sb.from('quotes').delete().eq('id', id);
      if (error) throw new Error(error.message);
    } else {
      this.state.quotes = (this.state.quotes || []).filter((q) => q.id !== id);
    }
  }
}

export const repositorySingleton = new HybridVetLifeRepository();
