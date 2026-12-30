import assert from 'assert';
import { EventEmitter } from 'events';
import { app } from '../app';
import { ExamUseCases } from '../application/use-cases/ExamUseCases';
import { OrderAndRoutineUseCases } from '../application/use-cases/OrderAndRoutineUseCases';
import { PriceTableUseCases } from '../application/use-cases/PriceTableUseCases';
import { PublicAndPortalUseCases } from '../application/use-cases/PublicAndPortalUseCases';
import { ReferenceAndTemplateUseCases } from '../application/use-cases/ReferenceAndTemplateUseCases';
import { SignatureUseCases } from '../application/use-cases/SignatureUseCases';
import {
  ReferenceResolverService,
  sanitizeReferenceText,
} from '../domain/services/ReferenceResolverService';
import {
  ReportRendererService,
  buildSignaturesBlockHtml,
  expandInlineReferenceSegments,
  formatReferenceLinesHtml,
  isHemogramaStructuredExam,
  normalizePatientIdentificationOrder,
  resolveExamReportMaterialAndMethod,
  resolveSideBySideReference,
} from '../domain/services/ReportRendererService';
import { HybridVetLifeRepository } from '../infrastructure/repositories/HybridVetLifeRepository';
import {
  buildOrderPdfBuffer,
  buildThermalLabelsPdfBuffer,
  decodeImageDataUrlForPdf,
  encodePdfWinAnsiLiteral,
  extractPdfHeaderFooterFromTemplate,
  getContentTypeForStoragePath,
  uploadAttachmentToStorage,
} from '../utils/pdfStorage';

/**
 * In-process Express HTTP dispatcher (supports JSON & binary Buffer responses).
 */
async function invokeApp(
  method: string,
  path: string,
  body?: unknown,
  token?: string
): Promise<{ status: number; json: any; rawBuffer?: Buffer; headers: Record<string, string> }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      host: 'vetlifelab.com.br',
    };
    if (token) {
      headers.authorization = `Bearer ${token}`;
    }

    const req = Object.assign(new EventEmitter(), {
      method: method.toUpperCase(),
      url: `/api/v1${path}`,
      originalUrl: `/api/v1${path}`,
      headers,
      body: body !== undefined ? body : {},
      _body: true,
      connection: {},
      socket: {},
      ip: '127.0.0.1',
      get(headerName: string) {
        return headers[headerName.toLowerCase()];
      },
      header(headerName: string) {
        return headers[headerName.toLowerCase()];
      },
    });

    let statusCode = 200;
    const resHeaders: Record<string, string> = {};
    const chunks: Buffer[] = [];

    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      headersSent: false,
      status(code: number) {
        statusCode = code;
        this.statusCode = code;
        return this;
      },
      setHeader(name: string, val: string) {
        resHeaders[name.toLowerCase()] = String(val);
        return this;
      },
      getHeader(name: string) {
        return resHeaders[name.toLowerCase()];
      },
      removeHeader(name: string) {
        delete resHeaders[name.toLowerCase()];
      },
      set(name: string, val: string) {
        resHeaders[name.toLowerCase()] = String(val);
        return this;
      },
      writeHead(code: number, hdrs?: Record<string, string>) {
        statusCode = code;
        this.statusCode = code;
        if (hdrs) {
          for (const [k, v] of Object.entries(hdrs)) {
            resHeaders[k.toLowerCase()] = String(v);
          }
        }
        return this;
      },
      write(chunk: string | Buffer) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        return true;
      },
      json(payload: unknown) {
        this.headersSent = true;
        resolve({ status: statusCode, json: payload, headers: resHeaders });
        return this;
      },
      send(payload: unknown) {
        this.headersSent = true;
        if (Buffer.isBuffer(payload)) {
          resolve({ status: statusCode, json: null, rawBuffer: payload, headers: resHeaders });
        } else if (typeof payload === 'string') {
          try {
            resolve({ status: statusCode, json: JSON.parse(payload), headers: resHeaders });
          } catch {
            resolve({ status: statusCode, json: payload, headers: resHeaders });
          }
        } else {
          resolve({ status: statusCode, json: payload, headers: resHeaders });
        }
        return this;
      },
      end(chunk?: string | Buffer) {
        this.headersSent = true;
        if (chunk) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        const buf = Buffer.concat(chunks);
        const raw = buf.toString('utf8');
        try {
          resolve({ status: statusCode, json: raw ? JSON.parse(raw) : {}, rawBuffer: buf, headers: resHeaders });
        } catch {
          resolve({ status: statusCode, json: raw, rawBuffer: buf, headers: resHeaders });
        }
        return this;
      },
    });

    try {
      (app as any).handle(req, res, (err: unknown) => {
        if (err) reject(err);
      });
    } catch (err) {
      reject(err);
    }
  });
}

async function runCrudUnitTests(): Promise<void> {
  console.log('🧪 Iniciando suíte de testes unitários de todos os CRUDs, Agendamento e Etiquetas Zebra 50x30mm...\n');

  // Force isolated in-memory repo for pure unit tests
  const repo = new HybridVetLifeRepository();
  const examUC = new ExamUseCases(repo);
  const priceUC = new PriceTableUseCases(repo, repo);
  const refTplUC = new ReferenceAndTemplateUseCases(repo, repo);
  const orderUC = new OrderAndRoutineUseCases(repo);
  const publicUC = new PublicAndPortalUseCases(repo);

  // =========================================================================
  // 1. UNIT TEST: USERS CRUD
  // =========================================================================
  {
    const created = await repo.createUser({
      name: 'Dra. Unit Test',
      email: 'unit.user@vetlifelab.com.br',
      role: 'biomedical',
      password_hash: 'Unit@1234',
    });
    assert.ok(created.id);
    assert.strictEqual(created.email, 'unit.user@vetlifelab.com.br');

    const fetched = await repo.findUserById(created.id);
    assert.strictEqual(fetched?.name, 'Dra. Unit Test');

    const updated = await repo.updateUser(created.id, { name: 'Dra. Unit Updated', role: 'admin' });
    assert.strictEqual(updated.name, 'Dra. Unit Updated');
    assert.strictEqual(updated.role, 'admin');

    await assert.rejects(
      () =>
        repo.createUser({
          name: 'Dup',
          email: 'unit.user@vetlifelab.com.br',
          role: 'biomedical',
          password_hash: 'x',
        }),
      /Já existe um usuário/
    );

    await repo.deleteUser(created.id);
    assert.strictEqual(await repo.findUserById(created.id), null);
    await assert.rejects(() => repo.deleteUser(created.id), /não encontrado/);
    console.log('✅ [1/11] Unit CRUD: Users (Create, Read, Update, Conflict, Delete, NotFound)');
  }

  // =========================================================================
  // 2. UNIT TEST: EXAMS & EXAM INPUT FIELDS CRUD
  // =========================================================================
  {
    const exam = await examUC.createExam({
      code: 'UNIT-001',
      name: 'Exame Unitário de Perfil Hepático',
      section: 'Bioquímica',
      delivery_days: 2,
      tube_type: 'Tubo Amarelo com Gel Separador',
      label_qty: 2,
      price: 110,
    });
    assert.strictEqual(exam.code, 'UNIT-001');
    assert.strictEqual(exam.price, 110);

    const found = await examUC.getExamById(exam.id);
    assert.strictEqual(found.name, 'Exame Unitário de Perfil Hepático');

    const updated = await examUC.updateExam(exam.id, { name: 'Perfil Hepático Avançado', price: 125 });
    assert.strictEqual(updated.name, 'Perfil Hepático Avançado');
    assert.strictEqual(updated.price, 125);

    // Input fields CRUD
    const f1 = await examUC.addExamField(exam.id, {
      field_name: 'alt_tgp',
      field_label: 'ALT (TGP)',
      field_type: 'number',
      unit: 'U/L',
      options: [],
      is_required: true,
      display_order: 1,
    });
    assert.strictEqual(f1.field_name, 'alt_tgp');
    const fieldsAfterAdd = await examUC.listExamFields(exam.id);
    assert.ok(fieldsAfterAdd.some((f) => f.id === f1.id));

    const replaced = await examUC.replaceExamFields(exam.id, [
      {
        field_name: 'ast_tgo',
        field_label: 'AST (TGO)',
        field_type: 'number',
        unit: 'U/L',
        options: [],
        is_required: true,
        display_order: 1,
      },
    ]);
    assert.strictEqual(replaced.length, 1);
    assert.strictEqual(replaced[0].field_name, 'ast_tgo');

    await examUC.deleteExamField(exam.id, replaced[0].id);

    await examUC.deleteExam(exam.id);
    await assert.rejects(() => examUC.getExamById(exam.id), /não encontrado/);
    console.log('✅ [2/11] Unit CRUD: Exams & ExamInputFields');
  }

  // =========================================================================
  // 3. UNIT TEST: PRICE TABLES CRUD
  // =========================================================================
  {
    const pt = await priceUC.createPriceTable({
      name: 'Tabela Unitária 2026',
      partner_clinic: 'Clínica Unit',
      start_date: '2026-01-01',
      end_date: '2026-12-31',
      adjustment_percent: 10,
    });
    assert.ok(pt.id);
    assert.ok((pt.prices || []).length > 0);

    const updated = await priceUC.updatePriceTable(pt.id, {
      name: 'Tabela Unitária Atualizada',
      adjustment_percent: 5,
    });
    assert.strictEqual(updated.name, 'Tabela Unitária Atualizada');

    await priceUC.deletePriceTable(pt.id);
    await assert.rejects(() => priceUC.updatePriceTable(pt.id, { name: 'X' }), /não encontrada/);
    console.log('✅ [3/11] Unit CRUD: PriceTables (+ reajuste percentual)');
  }

  // =========================================================================
  // 4. UNIT TEST: EXAM REFERENCES CRUD
  // =========================================================================
  {
    const exams = await examUC.listExams();
    const targetExam = exams[0];
    const ref = await refTplUC.createReference({
      exam_id: targetExam.id,
      species: 'Felino',
      gender: 'Ambos',
      min_age_days: 90,
      max_age_days: 7300,
      reference_text_content: 'Valor normal felino: 10 a 50 U/L',
    });
    assert.ok(ref.id);

    const updated = await refTplUC.updateReference(ref.id, {
      reference_text_content: 'Valor normal felino atualizado: 12 a 55 U/L',
    });
    assert.ok(updated.reference_text_content.includes('12 a 55'));

    const filtered = await refTplUC.listReferences({ exam_id: targetExam.id, species: 'Felino' });
    assert.ok(filtered.some((r) => r.id === ref.id));

    await refTplUC.deleteReference(ref.id);
    await assert.rejects(() => refTplUC.deleteReference(ref.id), /não encontrada/);
    console.log('✅ [4/11] Unit CRUD: ExamReferences');
  }

  // =========================================================================
  // 5. UNIT TEST: REPORT TEMPLATES CRUD
  // =========================================================================
  {
    const tpl = await refTplUC.createReportTemplate({
      name: 'Modelo Unitário',
      header_html: '<h1>VetLife</h1>',
      body_template: '<p>{{resultados}}</p>',
      footer_html: '<small>Assinado</small>',
      is_default: false,
    });
    assert.ok(tpl.id);

    const updated = await refTplUC.updateReportTemplate(tpl.id, { name: 'Modelo Unitário v2' });
    assert.strictEqual(updated.name, 'Modelo Unitário v2');

    await refTplUC.deleteReportTemplate(tpl.id);
    await assert.rejects(() => refTplUC.deleteReportTemplate(tpl.id), /não encontrado/);
    console.log('✅ [5/11] Unit CRUD: ReportTemplates');
  }

  // =========================================================================
  // 6. UNIT TEST: PATIENTS CRUD
  // =========================================================================
  {
    const pat = await orderUC.createPatient({
      name: 'Gabrielle',
      species: 'Canino',
      breed: 'Shih-Tzu',
      gender: 'F',
      age_months: 24,
      tutor_name: 'Ana Karolina',
      tutor_phone: '(16) 99999-1234',
      tutor_email: 'ana@teste.com',
    });
    assert.ok(pat.id);
    assert.strictEqual(pat.name, 'Gabrielle');

    const updated = await orderUC.updatePatient(pat.id, { breed: 'Maltês' });
    assert.strictEqual(updated.breed, 'Maltês');

    await orderUC.deletePatient(pat.id);
    await assert.rejects(() => orderUC.deletePatient(pat.id), /não encontrado/);
    console.log('✅ [6/11] Unit CRUD: Patients');
  }

  // =========================================================================
  // 7. UNIT TEST: VETS CRUD (com CRMV obrigatório + senha de acesso)
  // =========================================================================
  {
    await assert.rejects(
      () =>
        orderUC.createVet({
          name: 'Tutor Sem CRMV',
          crmv: '',
          clinic_name: 'Sem Clínica',
          email: 'tutor@semcrmv.com.br',
          phone: '(16) 98888-0000',
        }),
      /CRMV é obrigatório/
    );

    const vetWithCrmv = await orderUC.createVet({
      name: 'Dr. Bruno Veterinário',
      crmv: 'CRMV-SP 77441',
      clinic_name: 'Clínica Bicho Feliz',
      email: 'bruno@bichofeliz.com.br',
      phone: '(16) 98888-0001',
      password_hash: 'VetPass@2026',
    });
    assert.ok(vetWithCrmv.id);
    assert.strictEqual(vetWithCrmv.crmv, 'CRMV-SP 77441');
    assert.strictEqual(vetWithCrmv.password_hash, 'VetPass@2026');

    const updated = await orderUC.updateVet(vetWithCrmv.id, { crmv: 'CRMV-SP 99887' });
    assert.strictEqual(updated.crmv, 'CRMV-SP 99887');

    await orderUC.deleteVet(vetWithCrmv.id);
    await assert.rejects(() => orderUC.deleteVet(vetWithCrmv.id), /não encontrado/);
    console.log('✅ [7/11] Unit CRUD: Vets (com CRMV obrigatório e senha)');
  }

  // =========================================================================
  // 8. UNIT TEST: ORDERS CRUD (Create, Read, Update, Labels, Delete)
  // =========================================================================
  {
    const vets = await orderUC.listVets();
    const exams = await examUC.listExams();
    const e1 = exams[0];
    const e2 = exams[1];

    const created = await orderUC.createOrder({
      patient: {
        name: 'Gabrielle',
        species: 'Canino',
        breed: 'Poodle',
        gender: 'F',
        tutor_name: 'Ana Karolina',
        tutor_phone: '(16) 99999-1111',
      },
      vet_id: vets[0].id,
      exam_ids: [e1.id],
      notes: 'Pedido inicial',
    });
    assert.ok(created.id);
    assert.strictEqual(created.results?.length, 1);

    const updated = await orderUC.updateOrder(created.id, {
      exam_ids: [e1.id, e2.id],
      notes: 'Pedido editado com 2 exames',
    });
    assert.strictEqual(updated.results?.length, 2);
    assert.strictEqual(updated.notes, 'Pedido editado com 2 exames');

    const labels = await orderUC.generateOrderLabels(created.id);
    assert.ok(labels.total_labels >= 2);

    // N:1 Exam Label Templates test: exam with 1x Tampa Roxa + 1x Tampa Amarela
    const multiTubeExam = await examUC.createExam({
      code: 'MULTI-TUBE-01',
      name: 'Painel Múltiplos Tubos N:1',
      section: 'Bioquímica',
      delivery_days: 1,
      tube_type: 'Tubo Tampa Roxa + Tubo Tampa Amarela',
      label_qty: 2,
      label_templates: [
        { tube_type: 'Sangue em tubo de tampa roxa com EDTA', label_qty: 1, display_order: 1 },
        { tube_type: 'Sangue em tubo de tampa amarela com gel separador', label_qty: 1, display_order: 2 },
      ],
      price: 150,
    });
    assert.strictEqual(multiTubeExam.label_templates?.length, 2);
    assert.strictEqual(multiTubeExam.label_qty, 2);

    const multiOrder = await orderUC.createOrder({
      patient: {
        name: 'Paciente MultiTubo',
        species: 'Canino',
        breed: 'SRD',
        gender: 'M',
        tutor_name: 'Tutor MultiTubo',
      },
      vet_id: vets[0].id,
      exam_ids: [multiTubeExam.id],
    });
    const multiLabels = await orderUC.generateOrderLabels(multiOrder.id);
    assert.strictEqual(multiLabels.total_labels, 2);
    assert.strictEqual(multiLabels.labels[0].tube_type, 'Sangue em tubo de tampa roxa com EDTA');
    assert.strictEqual(multiLabels.labels[1].tube_type, 'Sangue em tubo de tampa amarela com gel separador');

    await orderUC.deleteOrder(multiOrder.id);
    await examUC.deleteExam(multiTubeExam.id);

    await orderUC.deleteOrder(created.id);
    await assert.rejects(() => orderUC.getOrderById(created.id), /não encontrado/);
    console.log('✅ [8/11] Unit CRUD: Orders (Create, Read, Update, Labels, Delete)');
  }

  // =========================================================================
  // 9. UNIT TEST: COLLECTION REQUESTS / AGENDAMENTO CRUD (CRMV obrigatório)
  // =========================================================================
  {
    const reqCol = await publicUC.createCollectionRequest({
      clinic_or_tutor_name: 'Clínica São Francisco',
      crmv: 'CRMV-MG 18920',
      phone: '(16) 99123-4567',
      email: 'coleta@saofrancisco.vet.br',
      address: 'Rua Rui Barbosa, 450 - Centro',
      preferred_date: '2026-11-20',
      notes: '3 tubos EDTA + 2 tubos soro',
    });
    assert.ok(reqCol.id);
    assert.strictEqual(reqCol.status, 'pendente');
    assert.strictEqual(reqCol.crmv, 'CRMV-MG 18920');

    const fetched = await publicUC.getCollectionRequestById(reqCol.id);
    assert.strictEqual(fetched.clinic_or_tutor_name, 'Clínica São Francisco');

    // Agendar coleta
    const scheduled = await publicUC.updateCollectionRequestStatus(
      reqCol.id,
      'agendada',
      '2026-11-21',
      '09:30'
    );
    assert.strictEqual(scheduled.status, 'agendada');
    assert.strictEqual(scheduled.scheduled_date, '2026-11-21');
    assert.strictEqual(scheduled.scheduled_time, '09:30');

    // Status inválido deve lançar erro de validação
    await assert.rejects(
      () => publicUC.updateCollectionRequestStatus(reqCol.id, 'invalido'),
      /Status de coleta inválido/
    );

    // Atualização completa
    const edited = await publicUC.updateCollectionRequest(reqCol.id, {
      scheduled_time: '10:15',
      notes: 'Reagendado para 10:15',
    });
    assert.strictEqual(edited.scheduled_time, '10:15');
    assert.strictEqual(edited.notes, 'Reagendado para 10:15');

    // Filtro por status e busca
    const onlyScheduled = await publicUC.listCollectionRequests({
      status: 'agendada',
      search: 'São Francisco',
    });
    assert.ok(onlyScheduled.some((c) => c.id === reqCol.id));

    await publicUC.deleteCollectionRequest(reqCol.id);
    await assert.rejects(() => publicUC.getCollectionRequestById(reqCol.id), /não encontrada/);
    console.log('✅ [9/11] Unit CRUD: CollectionRequests / Agendamento completo');
  }

  // =========================================================================
  // 10. HTTP TESTS: AGENDAMENTO ENDPOINTS & ORDERS PUT/DELETE & VETS OPTIONAL CRMV
  // =========================================================================
  {
    const adminLogin = await invokeApp('POST', '/auth/login', {
      email: 'admin@vetlifelab.com.br',
      password: 'VetLifeL@b2026',
    });
    assert.strictEqual(adminLogin.status, 200);
    const adminToken: string = adminLogin.json.token;

    // 10a. Criar solicitação pública de coleta (com CRMV obrigatório)
    const colCreate = await invokeApp('POST', '/public/collection-requests', {
      clinic_or_tutor_name: 'Hospital Vet Vida HTTP',
      crmv: 'CRMV-SP 60123',
      phone: '(16) 99222-3344',
      email: 'contato@vetvidahttp.com.br',
      address: 'Av. Independência, 1200',
      notes: 'Coleta urgente',
    });
    assert.strictEqual(colCreate.status, 201);
    const colId = colCreate.json.data.id;

    // 10b. GET /collection-requests/:id
    const colGet = await invokeApp('GET', `/collection-requests/${colId}`, undefined, adminToken);
    assert.strictEqual(colGet.status, 200);
    assert.strictEqual(colGet.json.data.id, colId);

    // 10c. PATCH /collection-requests/:id/status (agendar com data e hora)
    const colPatch = await invokeApp(
      'PATCH',
      `/collection-requests/${colId}/status`,
      { status: 'agendada', scheduled_date: '2026-11-25', scheduled_time: '14:00' },
      adminToken
    );
    assert.strictEqual(colPatch.status, 200);
    assert.strictEqual(colPatch.json.data.status, 'agendada');
    assert.strictEqual(colPatch.json.data.scheduled_date, '2026-11-25');
    assert.strictEqual(colPatch.json.data.scheduled_time, '14:00');

    // 10c-2. PATCH /collection-requests/col-002/status (suporte a ID legado 'col-002')
    const colLegacyPatch = await invokeApp(
      'PATCH',
      '/collection-requests/col-002/status',
      { status: 'agendada', scheduled_date: '2026-11-24', scheduled_time: '10:30' },
      adminToken
    );
    assert.strictEqual(colLegacyPatch.status, 200);
    assert.strictEqual(colLegacyPatch.json.data.status, 'agendada');
    assert.strictEqual(colLegacyPatch.json.data.scheduled_date, '2026-11-24');
    assert.strictEqual(colLegacyPatch.json.data.scheduled_time, '10:30');

    // 10d. PUT /collection-requests/:id/status (camelCase alias)
    const colPutStatus = await invokeApp(
      'PUT',
      `/collection-requests/${colId}/status`,
      { status: 'agendada', scheduledDate: '2026-11-26', scheduledTime: '16:30' },
      adminToken
    );
    assert.strictEqual(colPutStatus.status, 200);
    assert.strictEqual(colPutStatus.json.data.scheduled_date, '2026-11-26');
    assert.strictEqual(colPutStatus.json.data.scheduled_time, '16:30');

    // 10e. Status inválido -> 400
    const colBadStatus = await invokeApp(
      'PATCH',
      `/collection-requests/${colId}/status`,
      { status: 'status_errado' },
      adminToken
    );
    assert.strictEqual(colBadStatus.status, 400);

    // 10f. PUT /collection-requests/:id (edição completa)
    const colPut = await invokeApp(
      'PUT',
      `/collection-requests/${colId}`,
      { notes: 'Atualizado via PUT', status: 'concluida' },
      adminToken
    );
    assert.strictEqual(colPut.status, 200);
    assert.strictEqual(colPut.json.data.status, 'concluida');

    // 10g. DELETE /collection-requests/:id
    const colDel = await invokeApp('DELETE', `/collection-requests/${colId}`, undefined, adminToken);
    assert.strictEqual(colDel.status, 200);

    // 10h. Vet sem CRMV deve ser rejeitado (400) + Vet com CRMV e login com senha
    const vetNoCrmvCreate = await invokeApp(
      'POST',
      '/vets',
      {
        name: 'Tutor Sem CRMV HTTP',
        email: 'semcrmv.http@vet.com.br',
        phone: '(16) 99000-1122',
        password: 'SenhaSegura@2026',
        clinic_name: 'Clínica HTTP',
      },
      adminToken
    );
    assert.strictEqual(vetNoCrmvCreate.status, 400);

    const vetCreate = await invokeApp(
      'POST',
      '/vets',
      {
        name: 'Dra. Com CRMV HTTP',
        crmv: 'CRMV-SP 88776',
        email: 'comcrmv.http@vet.com.br',
        phone: '(16) 99000-1122',
        password: 'SenhaSegura@2026',
        clinic_name: 'Clínica HTTP',
      },
      adminToken
    );
    assert.strictEqual(vetCreate.status, 201);
    const vetLogin = await invokeApp('POST', '/auth/vet-login', {
      email: 'comcrmv.http@vet.com.br',
      password: 'SenhaSegura@2026',
    });
    assert.strictEqual(vetLogin.status, 200);
    assert.ok(vetLogin.json.token);

    // 10i. PUT /orders/:id e DELETE /orders/:id
    const examsRes = await invokeApp('GET', '/exams', undefined, adminToken);
    const ordCreate = await invokeApp(
      'POST',
      '/orders',
      {
        patient: {
          name: 'Gabrielle',
          species: 'Canino',
          breed: 'SRD',
          gender: 'F',
          tutor_name: 'Ana Karolina',
          tutor_phone: '(16) 99999-0000',
        },
        vet_id: vetCreate.json.data.id,
        exam_ids: [examsRes.json.data[0].id],
      },
      adminToken
    );
    assert.strictEqual(ordCreate.status, 201);
    const ordId = ordCreate.json.data.id;

    const ordUpdate = await invokeApp(
      'PUT',
      `/orders/${ordId}`,
      {
        exam_ids: [examsRes.json.data[0].id, examsRes.json.data[1].id],
        notes: 'Atualizado via PUT /orders/:id',
      },
      adminToken
    );
    assert.strictEqual(ordUpdate.status, 200);
    assert.strictEqual(ordUpdate.json.data.results.length, 2);

    // 10j. GET /orders/:id/labels/pdf (Zebra 50mm x 30mm, P&B, sem código de barras)
    const pdfRes = await invokeApp('GET', `/orders/${ordId}/labels/pdf`, undefined, adminToken);
    assert.strictEqual(pdfRes.status, 200);
    assert.strictEqual(pdfRes.headers['content-type'], 'application/pdf');
    assert.ok(pdfRes.rawBuffer && pdfRes.rawBuffer.length > 300);
    const pdfText = pdfRes.rawBuffer!.toString('latin1');
    assert.ok(pdfText.startsWith('%PDF-1.4'), 'PDF deve iniciar com %PDF-1.4');
    assert.ok(pdfText.includes('/MediaBox [0 0 141.73 85.04]'), 'Página deve ter exatos 50mm x 30mm (141.73 x 85.04 pt)');
    assert.ok(pdfText.includes('GABRIELLE'), 'Nome do paciente deve estar no PDF');
    assert.ok(pdfText.includes('Tutor: Ana Karolina'), 'Nome do tutor deve estar no PDF');
    assert.ok(!/\d\.\d+\s+\d\.\d+\s+\d\.\d+\s+rg/.test(pdfText), 'PDF térmico deve ser estritamente P&B (sem cores RGB)');

    const ordDel = await invokeApp('DELETE', `/orders/${ordId}`, undefined, adminToken);
    assert.strictEqual(ordDel.status, 200);
    await invokeApp('DELETE', `/vets/${vetCreate.json.data.id}`, undefined, adminToken);

    console.log('✅ [10/11] HTTP Endpoints: Agendamento CRUD, Vets sem CRMV, Orders PUT/DELETE e Labels PDF 50x30mm');
  }

  // =========================================================================
  // 11. UNIT TEST: GERADOR DE ETIQUETA TÉRMICA ZEBRA 50x30mm (P&B, SEM BARCODE)
  // =========================================================================
  {
    const buf = buildThermalLabelsPdfBuffer([
      {
        label_id: 'lbl-1',
        protocol_code: '007412',
        barcode_value: '0074120571',
        patient_name: 'Gabrielle',
        species: 'Canino',
        tutor_name: 'Ana Karolina',
        vet_name: 'Dr. Carlos',
        exam_code: '057',
        exam_name: 'Hemograma Completo',
        section: 'Hematologia',
        material: 'Sangue',
        tube_type: 'tubo roxo com edta',
        label_index: 1,
        total_labels_for_exam: 2,
        created_at: '2026-11-17T10:00:00.000Z',
      },
      {
        label_id: 'lbl-2',
        protocol_code: '007412',
        barcode_value: '0074120781',
        patient_name: 'Gabrielle',
        species: 'Canino',
        tutor_name: 'Ana Karolina',
        vet_name: 'Dr. Carlos',
        exam_code: '078',
        exam_name: 'Perfil Renal',
        section: 'Bioquímica',
        material: 'Soro',
        tube_type: 'tubo amarelo com gel separador',
        label_index: 2,
        total_labels_for_exam: 2,
        created_at: '2026-11-17T10:00:00.000Z',
      },
    ]);
    const txt = buf.toString('latin1');
    assert.ok(txt.startsWith('%PDF-1.4'));
    assert.ok(txt.includes('/Count 2'), 'PDF deve gerar 1 página por etiqueta (2 páginas)');
    assert.ok(txt.includes('/MediaBox [0 0 141.73 85.04]'), 'Tamanho exato 50mm x 30mm');
    assert.ok(txt.includes('Material: Sangue'), 'Deve conter Material: Sangue');
    assert.ok(txt.includes('Tubo: tubo roxo'), 'Deve conter tipo de tubo');
    assert.ok(txt.includes('edta'), 'Deve preservar continuação da linha quebrada do tubo');
    assert.ok(txt.includes('057'));
    assert.ok(txt.includes('078'));
    assert.ok(!txt.includes('0074120571'), 'Não deve renderizar valor de código de barras');
    console.log('✅ [11/13] Unit Test: buildThermalLabelsPdfBuffer (50x30mm, P&B, sem código de barras)');
  }

  // =========================================================================
  // 12. UNIT & HTTP TEST: SIGNATURES CRUD (MAX 6, ACTIVE TOGGLE, LAYOUT)
  // =========================================================================
  {
    const sigUC = new SignatureUseCases(repo);
    const samplePng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    // Create 6 signatures (max allowed)
    const createdIds: string[] = [];
    for (let i = 1; i <= 6; i++) {
      const sig = await sigUC.createSignature({
        name: `Dra. Assinatura ${i}`,
        image_data_url: samplePng,
        is_active: i <= 5, // 5 active, 1 inactive
        display_order: i - 1,
      });
      assert.ok(sig.id);
      createdIds.push(sig.id);
    }

    // 7th signature MUST fail with exact max-6 message
    await assert.rejects(
      () =>
        sigUC.createSignature({
          name: 'Dra. Setima Assinatura',
          image_data_url: samplePng,
          is_active: true,
        }),
      /Limite máximo de 6 assinaturas cadastradas atingido\./
    );

    const allSigs = await sigUC.listSignatures(false);
    assert.strictEqual(allSigs.length, 6);
    const activeSigs = await sigUC.listSignatures(true);
    assert.strictEqual(activeSigs.length, 5);

    // Toggle active status on 6th signature -> now 6 active
    const toggled = await sigUC.updateSignature(createdIds[5], { is_active: true });
    assert.strictEqual(toggled.is_active, true);
    const allSixActive = await sigUC.listSignatures(true);
    assert.strictEqual(allSixActive.length, 6);

    // Verify buildSignaturesBlockHtml layout: 6 -> 2 tables of 3 columns (33.3333%)
    const html6 = buildSignaturesBlockHtml(allSixActive);
    assert.strictEqual((html6.match(/<table /g) || []).length, 2);
    assert.strictEqual((html6.match(/<img /g) || []).length, 6);
    assert.ok(!html6.includes('border-top'), 'Assinaturas não devem renderizar linha border-top duplicada');
    assert.ok(!html6.includes('>Dra. Assinatura 1<'), 'Assinaturas não devem duplicar nome em texto no laudo');

    // Verify 4 active -> 2 rows: 3 cols + 1 col (100%)
    const html4 = buildSignaturesBlockHtml(allSixActive.slice(0, 4));
    assert.strictEqual((html4.match(/<table /g) || []).length, 2);
    assert.ok(html4.includes('width:100%'), 'Segunda linha com 1 assinatura deve ser centralizada em 1 coluna (100%)');

    // Verify HTTP endpoints & 400 on 7th
    const adminLogin = await invokeApp('POST', '/auth/login', {
      email: 'admin@vetlifelab.com.br',
      password: 'VetLifeL@b2026',
    });
    const adminToken: string = adminLogin.json.token;

    const httpCreatedIds: string[] = [];
    for (let i = 1; i <= 6; i++) {
      const r = await invokeApp(
        'POST',
        '/signatures',
        { name: `HTTP Sig ${i}`, image_data_url: samplePng, is_active: i <= 2 },
        adminToken
      );
      assert.strictEqual(r.status, 201);
      assert.ok(r.json.signature?.id);
      httpCreatedIds.push(r.json.signature.id);
    }

    const seventhRes = await invokeApp(
      'POST',
      '/signatures',
      { name: 'HTTP Sig 7', image_data_url: samplePng, is_active: true },
      adminToken
    );
    assert.strictEqual(seventhRes.status, 400);
    assert.ok(
      String(seventhRes.json.message || '').includes('Limite máximo de 6 assinaturas cadastradas atingido.')
    );

    const listAllHttp = await invokeApp('GET', '/signatures');
    assert.strictEqual(listAllHttp.status, 200);
    assert.strictEqual(listAllHttp.json.signatures.length, 6);

    const listActiveHttp = await invokeApp('GET', '/signatures?activeOnly=true');
    assert.strictEqual(listActiveHttp.status, 200);
    assert.strictEqual(listActiveHttp.json.signatures.length, 2);

    const updHttp = await invokeApp(
      'PUT',
      `/signatures/${httpCreatedIds[0]}`,
      { is_active: false, name: 'HTTP Sig 1 Editada' },
      adminToken
    );
    assert.strictEqual(updHttp.status, 200);
    assert.strictEqual(updHttp.json.signature.is_active, false);
    assert.strictEqual(updHttp.json.signature.name, 'HTTP Sig 1 Editada');

    for (const sid of httpCreatedIds) {
      const delRes = await invokeApp('DELETE', `/signatures/${sid}`, undefined, adminToken);
      assert.strictEqual(delRes.status, 200);
      assert.strictEqual(delRes.json.deleted, true);
    }

    for (const sid of createdIds) {
      await sigUC.deleteSignature(sid);
    }
    console.log('✅ [12/13] Unit & HTTP CRUD: Signatures (Max 6, Active Toggle, Layout 1..6)');
  }

  // =========================================================================
  // 13. UNIT TEST: EXAM DYNAMIC FIELDS & PRE-TEXT TEMPLATES (ALL 195 EXAMS)
  // =========================================================================
  {
    const allExams = await examUC.listExams();
    assert.ok(allExams.length >= 195, `Esperado >= 195 exames, encontrado ${allExams.length}`);

    // Every single exam must have dynamic input_fields
    const missingFields = allExams.filter((e) => !e.input_fields || e.input_fields.length === 0);
    assert.strictEqual(
      missingFields.length,
      0,
      `Exames sem input_fields: ${missingFields.map((e) => e.code).join(', ')}`
    );

    // Hemograma Completo (057) & Silvestres (200)
    const hemo057 = allExams.find((e) => e.code === '057');
    assert.ok(hemo057);
    assert.strictEqual(hemo057!.report_mode, 'hybrid');
    assert.ok(hemo057!.default_report_html && hemo057!.default_report_html.includes('HEMOGRAMA COMPLETO'));
    const hemoFieldNames = new Set((hemo057!.input_fields || []).map((f) => f.field_name));
    for (const reqField of [
      'eritrocitos',
      'hemoglobina',
      'hematocrito',
      'vcm',
      'hcm',
      'chcm',
      'observacao_eritrograma',
      'plaquetas',
      'leucocitos_totais',
      'bastonetes_rel',
      'bastonetes_abs',
      'segmentados_rel',
      'segmentados_abs',
      'linfocitos_rel',
      'linfocitos_abs',
      'monocitos_rel',
      'monocitos_abs',
      'eosinofilos_rel',
      'eosinofilos_abs',
      'basofilos_rel',
      'basofilos_abs',
      'observacao_leucograma',
      'proteinas_plasmaticas',
      'material',
      'metodo',
    ]) {
      assert.ok(hemoFieldNames.has(reqField), `Hemograma 057 deve conter campo '${reqField}'`);
    }

    // Rich-text pre-filled templates
    for (const code of ['193', '195', '197', '207', '191', '136', '137', '058', '104', '204', '017']) {
      const ex = allExams.find((e) => e.code === code);
      assert.ok(ex, `Exame ${code} deve existir`);
      assert.strictEqual(ex!.report_mode, 'rich_text', `Exame ${code} deve ser rich_text`);
      assert.ok(ex!.default_report_html && ex!.default_report_html.length > 30, `Exame ${code} deve ter pré-texto`);
    }

    // Hybrid templates
    for (const code of ['057', '200', '107', '205', '108', '143', '145']) {
      const ex = allExams.find((e) => e.code === code);
      assert.ok(ex, `Exame ${code} deve existir`);
      assert.strictEqual(ex!.report_mode, 'hybrid', `Exame ${code} deve ser hybrid`);
      assert.ok(ex!.default_report_html && ex!.default_report_html.length > 30, `Exame ${code} deve ter pré-texto`);
    }

    // Pure structured exams must NOT force default_report_html
    for (const code of ['065', '078', '149', '120', '182']) {
      const ex = allExams.find((e) => e.code === code);
      assert.ok(ex, `Exame ${code} deve existir`);
      assert.strictEqual(ex!.report_mode, 'structured', `Exame ${code} deve ser structured`);
      assert.strictEqual(ex!.default_report_html, null, `Exame ${code} não deve ter default_report_html`);
    }

    // ReportRendererService renders rich_report_html without double-escaping and replaces {{assinaturas}}
    const renderer = new ReportRendererService();
    const defaultTpl = await repo.getDefaultReportTemplate();
    assert.ok(defaultTpl.footer_html.includes('{{assinaturas}}'), 'Template padrão deve usar {{assinaturas}}');
    const orders = await repo.listOrders();
    const sampleOrder = orders[0];
    const sampleRes = sampleOrder.results![0];
    const rendered = renderer.renderExamResultHtml({
      template: defaultTpl,
      order: sampleOrder,
      patient: sampleOrder.patient!,
      vet: sampleOrder.vet!,
      exam: sampleRes.exam!,
      result: { ...sampleRes, rich_report_html: '<p><strong>Achado rico</strong> formatado.</p>' },
      signatures: [
        {
          id: 'sig-1',
          name: 'Dra. Teste',
          image_data_url: 'data:image/png;base64,AAAA',
          is_active: true,
          display_order: 0,
          created_at: new Date().toISOString(),
        },
      ],
    });
    assert.ok(rendered.includes('<strong>Achado rico</strong>'), 'rich_report_html não deve ser escapado');
    assert.ok(rendered.includes('data:image/png;base64,AAAA'), 'Assinatura ativa deve ser renderizada no rodapé');
    assert.ok(!rendered.includes('{{assinaturas}}'), 'Tag {{assinaturas}} deve ser substituída');
    console.log('✅ [13/14] Unit Test: Exam Fields/Templates (195 exames) & ReportRendererService (rich_report_html + {{assinaturas}})');
  }

  // =========================================================================
  // 14. UNIT TEST: BUGS 1, 2, 3, 4 (REFS INDIVIDUAIS, HEMOGRAMA GRID, PDF SIGNATURES)
  // =========================================================================
  {
    const refResolver = new ReferenceResolverService();
    const renderer = new ReportRendererService();
    const defaultTpl = await repo.getDefaultReportTemplate();
    const orders = await repo.listOrders();
    const baseOrder = orders[0];

    // 14a. Bioquímica [01CAT]: ALT/ TGP (com espaço), CREATININA, Fosfatase Alcalina, Uréia
    const catRefs = [
      {
        id: 'ref-alt-ind',
        exam_id: 'exam-01cat',
        parameter_name: 'ALT/TGP',
        species: 'Felino',
        gender: 'Ambos' as const,
        min_age_days: 0,
        max_age_days: 9125,
        reference_text_content: '21 - 102 U/L',
      },
      {
        id: 'ref-creat-ind',
        exam_id: 'exam-01cat',
        parameter_name: 'CREATININA',
        species: 'Felino',
        gender: 'Ambos' as const,
        min_age_days: 0,
        max_age_days: 9125,
        reference_text_content: '0,5 - 1,5 mg/dL',
      },
      {
        id: 'ref-01cat-block',
        exam_id: 'exam-01cat',
        parameter_name: 'Perfil 01CAT',
        species: 'Felino',
        gender: 'Ambos' as const,
        min_age_days: 0,
        max_age_days: 9125,
        reference_text_content: 'Fosfatase Alcalina: 10 - 80 U/L | Uréia: 30 - 65 mg/dL',
      },
    ];

    const catSnapshot = refResolver.buildReferenceSnapshotText(catRefs);
    assert.ok(catSnapshot.includes('ALT/TGP: 21 - 102 U/L'), 'Snapshot deve prefixar parameter_name de ref individual ALT/TGP');
    assert.ok(catSnapshot.includes('CREATININA: 0,5 - 1,5 mg/dL'), 'Snapshot deve prefixar parameter_name de ref individual CREATININA');

    assert.strictEqual(
      resolveSideBySideReference('alt_tgp', 'ALT/ TGP', catSnapshot, catRefs),
      '21 - 102 U/L',
      'ALT/ TGP (com espaço) deve casar com ALT/TGP sem vazar o bloco'
    );
    assert.strictEqual(
      resolveSideBySideReference('creatinina', 'Creatinina', catSnapshot, catRefs),
      '0,5 - 1,5 mg/dL',
      'Creatinina deve casar com CREATININA sem vazar o bloco'
    );
    assert.strictEqual(
      resolveSideBySideReference('fosfatase_alcalina', 'Fosfatase Alcalina', catSnapshot, catRefs),
      '10 - 80 U/L'
    );
    assert.strictEqual(
      resolveSideBySideReference('ureia', 'Uréia', catSnapshot, catRefs),
      '30 - 65 mg/dL'
    );
    assert.strictEqual(
      resolveSideBySideReference('parametro_inexistente', 'Parâmetro Sem Ref', catSnapshot, catRefs),
      '—',
      'Parâmetro sem correspondência nunca deve vazar o bloco inteiro'
    );

    // Também testa snapshot legado (sem parameter_name prefixado no texto) usando matched_references
    const legacySnapshot =
      '[Felino | Sexo: Ambos | Idade: 0 a 9125 dias] 21 - 102 U/L\n' +
      '[Felino | Sexo: Ambos | Idade: 0 a 9125 dias] 0,5 - 1,5 mg/dL\n' +
      '[Felino | Sexo: Ambos | Idade: 0 a 9125 dias] Fosfatase Alcalina: 10 - 80 U/L | Uréia: 30 - 65 mg/dL';
    assert.strictEqual(
      resolveSideBySideReference('alt_tgp', 'ALT/ TGP', legacySnapshot, catRefs),
      '21 - 102 U/L',
      'Snapshot legado deve resolver ALT/ TGP via matched_references'
    );
    assert.strictEqual(
      resolveSideBySideReference('creatinina', 'Creatinina', legacySnapshot, catRefs),
      '0,5 - 1,5 mg/dL',
      'Snapshot legado deve resolver Creatinina via matched_references'
    );

    // Cross-exam individual reference lookup via resolveReferencesForPatient(examContext)
    const crossExamRefs = refResolver.resolveReferencesForPatient(
      [
        { ...catRefs[0], exam_id: 'exam-standalone-alt' },
        { ...catRefs[1], exam_id: 'exam-standalone-creat' },
        catRefs[2],
      ],
      'exam-01cat',
      'Felino',
      'Ambos',
      730,
      {
        inputFields: [
          { id: 'f1', exam_id: 'exam-01cat', field_name: 'alt_tgp', field_label: 'ALT/ TGP', field_type: 'number', unit: 'U/L', options: [], is_required: true, display_order: 1 },
          { id: 'f2', exam_id: 'exam-01cat', field_name: 'creatinina', field_label: 'Creatinina', field_type: 'number', unit: 'mg/dL', options: [], is_required: true, display_order: 2 },
          { id: 'f3', exam_id: 'exam-01cat', field_name: 'fosfatase_alcalina', field_label: 'Fosfatase Alcalina', field_type: 'number', unit: 'U/L', options: [], is_required: true, display_order: 3 },
          { id: 'f4', exam_id: 'exam-01cat', field_name: 'ureia', field_label: 'Uréia', field_type: 'number', unit: 'mg/dL', options: [], is_required: true, display_order: 4 },
        ],
      }
    );
    assert.strictEqual(crossExamRefs.length, 3, 'Deve complementar perfil 01CAT com refs individuais de ALT/TGP e CREATININA');

    // 14b. Hemograma Completo: Hemácias <-> Eritrócitos, siglas V.C.M./H.C.M/C.H.C.M., e observações sem vazamento
    const hemoSnapshot =
      '[Canino | Sexo: Ambos | Idade: 366 a 9125 dias] ' +
      'Eritrócitos: 5,5 a 8,5 milhões/µL | Hemoglobina: 12,0 a 18,0 g/dL | Hematócrito: 37 a 55% | ' +
      'VCM: 60 a 77 fL | HCM: 19 a 24 pg | CHCM: 32 a 36% | Plaquetas: 175 a 500 mil/µL | ' +
      'Leucócitos Totais: 6.000 a 17.000 /µL | Bastonetes: 0 - 3% | Segmentados: 60 - 77% | ' +
      'Proteína Plasmática: 6,0 a 8,0 g/dL';

    assert.strictEqual(
      resolveSideBySideReference('hemacias', 'Hemácias', hemoSnapshot),
      '5,5 a 8,5 milhões/µL',
      'Hemácias deve casar com Eritrócitos na referência'
    );
    assert.strictEqual(
      resolveSideBySideReference('vcm', 'V.C.M.', hemoSnapshot),
      '60 a 77 fL'
    );
    assert.strictEqual(
      resolveSideBySideReference('hcm', 'H.C.M', hemoSnapshot),
      '19 a 24 pg'
    );
    assert.strictEqual(
      resolveSideBySideReference('chcm', 'C.H.C.M.', hemoSnapshot),
      '32 a 36%'
    );
    assert.strictEqual(
      resolveSideBySideReference('observacao_eritrograma', 'Observação Eritrograma', hemoSnapshot),
      '—',
      'Observação Eritrograma nunca deve vazar o bloco de referências'
    );
    assert.strictEqual(
      resolveSideBySideReference('observacao_leucograma', 'Observação Leucograma', hemoSnapshot),
      '—',
      'Observação Leucograma nunca deve vazar o bloco de referências'
    );
    assert.strictEqual(
      resolveSideBySideReference('material', 'Material', hemoSnapshot),
      '—'
    );
    assert.strictEqual(
      resolveSideBySideReference('metodo', 'Método', hemoSnapshot),
      '—'
    );

    // 14c. Hemograma Completo alinhamento vertical no HTML e no PDF
    const hemoExam = (await examUC.listExams()).find((e) => e.code === '057')!;
    const hemoResult = {
      id: 'res-hemo-align',
      order_id: baseOrder.id,
      exam_id: hemoExam.id,
      exam: hemoExam,
      applied_price: 55,
      dynamic_content: {
        eritrocitos: '6,8',
        hemoglobina: '15,2',
        hematocrito: '45',
        vcm: '66,2',
        observacao_eritrograma: 'Normocitose e normocromia.',
        plaquetas: '280.000',
        leucocitos_totais: '9.400',
        bastonetes_rel: '1',
        bastonetes_abs: '94',
        segmentados_rel: '68',
        segmentados_abs: '6.392',
        observacao_leucograma: 'Sem alterações tóxicas.',
        proteinas_plasmaticas: '6,8',
      },
      reference_snapshot: hemoSnapshot,
      rich_report_html: null,
      attachments: [],
      pdf_url: null,
      released_at: new Date().toISOString(),
      released_by: 'usr-biomed-001',
    };

    const hemoHtml = renderer.renderExamResultHtml({
      template: defaultTpl,
      order: baseOrder,
      patient: baseOrder.patient!,
      vet: baseOrder.vet!,
      exam: hemoExam,
      result: hemoResult,
    });
    assert.ok(hemoHtml.includes('vetlife-hemograma-table'), 'HTML do Hemograma deve usar tabela alinhada de 4 colunas');
    assert.ok(hemoHtml.includes('table-layout:fixed'), 'Tabela do Hemograma deve usar table-layout:fixed');
    assert.ok(hemoHtml.includes('ERITROGRAMA') && hemoHtml.includes('PLAQUETAS') && hemoHtml.includes('LEUCOGRAMA') && hemoHtml.includes('PROTEÍNA PLASMÁTICA'));
    assert.ok(hemoHtml.includes('5,5 a 8,5 milhões/µL'), 'HTML do Hemograma deve casar Hemácias com Eritrócitos');
    // Verifica que a linha de Observação Eritrograma tem '—' na coluna de referência (sem vazar o bloco)
    const obsRowMatch = hemoHtml.match(/Observação Eritrograma[\s\S]*?<\/tr>/);
    assert.ok(obsRowMatch && !obsRowMatch[0].includes('Eritrócitos:'), 'Observação Eritrograma no HTML não deve vazar referência');

    // 14d. PDF buildOrderPdfBuffer: Hemograma alinhado + Imagens de assinatura (PNG & JPEG XObjects)
    const samplePng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const decodedPng = decodeImageDataUrlForPdf(samplePng);
    assert.ok(decodedPng && decodedPng.width === 1 && decodedPng.height === 1 && decodedPng.filter === '/FlateDecode');

    const sigKerollyn = {
      id: 'sig-kerollyn',
      name: 'Kerollyn',
      image_data_url: samplePng,
      is_active: true,
      display_order: 0,
      created_at: new Date().toISOString(),
    };
    const sigRogerio = {
      id: 'sig-rogerio',
      name: 'Rogério',
      image_data_url: samplePng,
      is_active: true,
      display_order: 1,
      created_at: new Date().toISOString(),
    };
    const sigInactive = {
      id: 'sig-inactive',
      name: 'Inativa',
      image_data_url: samplePng,
      is_active: false,
      display_order: 2,
      created_at: new Date().toISOString(),
    };

    const hemoPdfBuf = buildOrderPdfBuffer(
      { ...baseOrder, results: [hemoResult] },
      hemoResult.id,
      [sigKerollyn, sigRogerio, sigInactive]
    );
    const hemoPdfStr = hemoPdfBuf.toString('latin1');
    assert.ok(hemoPdfStr.startsWith('%PDF-1.4'), 'PDF deve iniciar com %PDF-1.4');
    assert.ok(
      hemoPdfStr.includes('ERITROGRAMA') &&
        hemoPdfStr.includes('PLAQUETAS') &&
        hemoPdfStr.includes('LEUCOGRAMA') &&
        hemoPdfStr.includes(encodePdfWinAnsiLiteral('PROTEÍNA PLASMÁTICA')),
      'PDF do Hemograma deve conter seções alinhadas com acentuação WinAnsi'
    );
    assert.ok(hemoPdfStr.includes('/Type /XObject /Subtype /Image'), 'PDF deve embutir imagens de assinatura como Image XObject');
    assert.ok(hemoPdfStr.includes('/Im1') && hemoPdfStr.includes('/Im2'), 'PDF deve registrar XObjects /Im1 e /Im2 para Kerollyn e Rogério');
    assert.ok(!hemoPdfStr.includes('/Im3'), 'Assinatura inativa não deve ser embutida no PDF');
    assert.ok(hemoPdfStr.includes('/Im1 Do') && hemoPdfStr.includes('/Im2 Do'), 'PDF deve desenhar /Im1 e /Im2 no stream da página');
    assert.ok(!hemoPdfStr.includes('(Kerollyn) Tj'), 'Quando imagem da assinatura é embutida, não deve duplicar nome em texto');
    assert.ok(!hemoPdfStr.includes('(Rogerio) Tj'), 'Quando imagem da assinatura é embutida, não deve duplicar nome em texto');

    console.log('✅ [14/15] Unit Test: Referências individuais sem vazamento, Hemograma alinhado e Assinaturas PNG/JPEG no PDF');
  }

  // =========================================================================
  // 15. UNIT TEST: ASSINATURA NO RODAPÉ DA ÚLTIMA PÁGINA & IDENTIFICAÇÃO DO PACIENTE NO TOPO
  // =========================================================================
  {
    const renderer = new ReportRendererService();
    const defaultTpl = await repo.getDefaultReportTemplate();
    const orders = await repo.listOrders();
    const baseOrder = orders[0];
    const samplePng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    // 15a. Assinatura ancorada no rodapé da última página no PDF nativo (não no meio da folha)
    const shortRes = {
      ...baseOrder.results![0],
      dynamic_content: { creatinina: '1,1' },
      rich_report_html: null,
    };
    const sigPdfBuf = buildOrderPdfBuffer(
      { ...baseOrder, results: [shortRes] },
      shortRes.id,
      [
        {
          id: 'sig-k',
          name: 'Kerollyn',
          image_data_url: samplePng,
          is_active: true,
          display_order: 0,
          created_at: new Date().toISOString(),
        },
        {
          id: 'sig-r',
          name: 'Rogério',
          image_data_url: samplePng,
          is_active: true,
          display_order: 1,
          created_at: new Date().toISOString(),
        },
      ]
    );
    const sigPdfStr = sigPdfBuf.toString('latin1');
    const im1Match = sigPdfStr.match(/q\s+[\d.]+\s+0\s+0\s+([\d.]+)\s+[\d.]+\s+([\d.]+)\s+cm\s+\/Im1\s+Do\s+Q/);
    assert.ok(im1Match, 'PDF deve desenhar /Im1 com matriz cm');
    const im1DrawY = Number(im1Match![2]);
    assert.ok(
      im1DrawY >= 104 && im1DrawY <= 130,
      `Assinatura deve ficar ancorada na base da página (esperado 104..130 pt, obtido ${im1DrawY} pt)`
    );

    // 15b. HTML renderizado pelo backend envolve footer+assinaturas em flex column com margin-top:auto
    const renderedAnchoredHtml = renderer.renderExamResultHtml({
      template: defaultTpl,
      order: baseOrder,
      patient: baseOrder.patient!,
      vet: baseOrder.vet!,
      exam: shortRes.exam!,
      result: shortRes,
      signatures: [
        {
          id: 'sig-k',
          name: 'Kerollyn',
          image_data_url: samplePng,
          is_active: true,
          display_order: 0,
          created_at: new Date().toISOString(),
        },
      ],
    });
    assert.ok(renderedAnchoredHtml.includes('vetlife-report-page'), 'HTML deve conter container .vetlife-report-page');
    assert.ok(renderedAnchoredHtml.includes('vetlife-report-footer'), 'HTML deve conter container .vetlife-report-footer');
    assert.ok(renderedAnchoredHtml.includes('margin-top:auto'), 'Footer+assinaturas deve usar margin-top:auto para ancorar na base');

    // 15c. Template legado com "Identificação do Paciente" vazio no topo e dados deslocados para baixo (caso VET-2026-0023)
    const brokenLegacyBody =
      '<section><h3>Identificação do Paciente</h3><hr/>' +
      '<h3>Resultados Analíticos</h3><div>{{resultados}}</div>' +
      '<h3>Valores de Referência</h3><div>{{referencias}}</div>' +
      '<p><strong>Paciente:</strong> {{paciente}} ({{especie}} - {{raca}} - {{sexo}} - {{idade}}) | <strong>Tutor:</strong> {{tutor}}</p>' +
      '<p><strong>Médico(a) Veterinário(a) Solicitante:</strong> {{veterinario}} ({{crmv}})</p></section>';

    const repairedBody = normalizePatientIdentificationOrder(brokenLegacyBody);
    const idxIdent = repairedBody.indexOf('Identificação do Paciente');
    const idxPacTag = repairedBody.indexOf('{{paciente}}');
    const idxVetTag = repairedBody.indexOf('{{veterinario}}');
    const idxResHeading = repairedBody.indexOf('Resultados Analíticos');
    assert.ok(
      idxIdent >= 0 && idxPacTag > idxIdent && idxVetTag > idxIdent && idxPacTag < idxResHeading && idxVetTag < idxResHeading,
      'Dados de Paciente e Veterinário Solicitante devem ser reposicionados logo abaixo de Identificação do Paciente e antes de Resultados Analíticos'
    );

    const renderedFromBrokenTpl = renderer.renderExamResultHtml({
      template: {
        ...defaultTpl,
        header_html: '<div><h1>VETLIFE LABORATÓRIO VETERINÁRIO</h1><div>Protocolo: {{protocolo}}</div></div>',
        body_template: brokenLegacyBody,
      },
      order: baseOrder,
      patient: { ...baseOrder.patient!, name: 'Penélope', tutor_name: 'Stefani' },
      vet: { ...baseOrder.vet!, name: 'Dr. Luiz Antônio da Costa de Campos', crmv: 'CRMV-MG 11691' },
      exam: shortRes.exam!,
      result: shortRes,
    });
    const rIdxIdent = renderedFromBrokenTpl.indexOf('Identificação do Paciente');
    const rIdxPenelope = renderedFromBrokenTpl.indexOf('Penélope');
    const rIdxLuiz = renderedFromBrokenTpl.indexOf('Dr. Luiz Antônio da Costa de Campos');
    const rIdxResults = renderedFromBrokenTpl.indexOf('Resultados Analíticos');
    assert.ok(
      rIdxIdent >= 0 && rIdxPenelope > rIdxIdent && rIdxPenelope < rIdxResults && rIdxLuiz > rIdxIdent && rIdxLuiz < rIdxResults,
      'Laudo renderizado a partir de template legado deve exibir Penélope e Dr. Luiz Antônio no topo sob Identificação do Paciente'
    );

    // 15d. Template já ordenado não é alterado (no-op)
    const alreadyOrderedBody =
      '<section><h3>Identificação do Paciente</h3>' +
      '<p><strong>Paciente:</strong> {{paciente}} | <strong>Tutor:</strong> {{tutor}}</p>' +
      '<hr/><h3>Resultados Analíticos</h3><div>{{resultados}}</div></section>';
    assert.strictEqual(
      normalizePatientIdentificationOrder(alreadyOrderedBody),
      alreadyOrderedBody,
      'Template já ordenado não deve ser modificado'
    );

    console.log('✅ [15/16] Unit Test: Assinatura ancorada no rodapé da última página & Identificação do Paciente no topo');
  }

  // =========================================================================
  // 16. UNIT TEST: ACENTUAÇÃO PORTUGUESA (WinAnsiEncoding / CP1252) & XREF NO PDF
  // =========================================================================
  {
    const orders = await repo.listOrders();
    const baseOrder = orders[0];

    // Verifica escapes octais CP1252 individuais
    assert.strictEqual(encodePdfWinAnsiLiteral('Fumaça'), 'Fuma\\347a');
    assert.strictEqual(encodePdfWinAnsiLiteral('Espaço Pet'), 'Espa\\347o Pet');
    assert.strictEqual(encodePdfWinAnsiLiteral('Lesão'), 'Les\\343o');
    assert.strictEqual(encodePdfWinAnsiLiteral('Ácaros'), '\\301caros');
    assert.strictEqual(encodePdfWinAnsiLiteral('células inflamatórias'), 'c\\351lulas inflamat\\363rias');
    assert.strictEqual(encodePdfWinAnsiLiteral('Observações'), 'Observa\\347\\365es');
    assert.strictEqual(encodePdfWinAnsiLiteral('Método'), 'M\\351todo');
    assert.strictEqual(encodePdfWinAnsiLiteral('Referência'), 'Refer\\352ncia');
    assert.strictEqual(encodePdfWinAnsiLiteral('100 /mm³ • 5 µL – —'), '100 /mm\\263 \\225 5 \\265L \\226 \\227');

    const raspadoExam = (await examUC.listExams()).find((e) => e.code === '142') || baseOrder.results![0].exam!;
    const raspadoResult = {
      ...baseOrder.results![0],
      id: 'res-vet-0027',
      exam: { ...raspadoExam, name: 'Raspado de Pele - Pesquisa de Ácaros e Fungos' },
      dynamic_content: {},
      rich_report_html:
        '<p><strong>Local da Lesão:</strong> Região dorsal</p>' +
        '<p><strong>Pesquisa de Ácaros:</strong> Negativo</p>' +
        '<p>Presença de hifas fúngicas. Também observadas células inflamatórias e eritrócitos.</p>' +
        '<p><strong>Observações:</strong> Recomenda-se realização de cultura fúngica para elucidação diagnóstica.</p>' +
        '<p><strong>Método:</strong> Microscopia óptica com clarificação em KOH 10%.</p>',
      reference_snapshot: 'Valores de referência padrão segundo literatura médico-veterinária vigente.',
      matched_references: [],
    };

    const pdfBuf = buildOrderPdfBuffer(
      {
        ...baseOrder,
        protocol_code: 'VET-2026-0027',
        patient: {
          ...baseOrder.patient!,
          name: 'Fumaça',
          species: 'Felino',
          breed: 'Siamês',
          gender: 'F',
        },
        vet: {
          ...baseOrder.vet!,
          crmv: 'CRMV-MG 11691',
          clinic_name: 'Espaço Pet',
        },
        results: [raspadoResult],
      },
      raspadoResult.id
    );

    const pdfStr = pdfBuf.toString('latin1');
    assert.ok(pdfStr.startsWith('%PDF-1.4'), 'PDF deve iniciar com %PDF-1.4');
    assert.ok(
      pdfStr.includes('/BaseFont /Helvetica /Encoding /WinAnsiEncoding'),
      'Fonte Helvetica deve declarar /Encoding /WinAnsiEncoding'
    );
    assert.ok(
      pdfStr.includes('/BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding'),
      'Fonte Helvetica-Bold deve declarar /Encoding /WinAnsiEncoding'
    );

    // Verifica preservação de acentos nos dados do paciente e resultado
    for (const expectedTerm of [
      'Fumaça',
      'Espaço Pet',
      'Fêmea',
      'Lesão',
      'Ácaros',
      'Presença',
      'hifas fúngicas',
      'Também',
      'células inflamatórias',
      'eritrócitos',
      'Observações',
      'realização',
      'elucidação diagnóstica',
      'Método',
      'Microscopia óptica',
      'clarificação',
      'padrão',
      'médico-veterinária',
    ]) {
      const encoded = encodePdfWinAnsiLiteral(expectedTerm);
      assert.ok(
        pdfStr.includes(encoded),
        `PDF deve preservar acentuação WinAnsi de '${expectedTerm}' (esperado '${encoded}')`
      );
    }

    // Verifica preservação de acentos nos rótulos fixos do layout
    for (const fixedLabel of [
      'DIAGNÓSTICOS VETERINÁRIOS',
      'Laboratório Clínico Veterinário',
      'ESPÉCIE / RAÇA',
      'VETERINÁRIO',
      'CLÍNICA / DATA',
      'RESULTADO(S) ANALÍTICO(S) - LAUDO INDIVIDUAL',
      'Valores de Referência',
      'ENDEREÇO',
      'HORÁRIOS',
      'Página 1 de 1',
    ]) {
      const encoded = encodePdfWinAnsiLiteral(fixedLabel);
      assert.ok(
        pdfStr.includes(encoded),
        `PDF deve preservar acentuação no rótulo fixo '${fixedLabel}' (esperado '${encoded}')`
      );
    }

    // Garante que PNCQ e Registro CRMV-SP PJ 09842 foram removidos do cabeçalho do PDF
    assert.ok(!pdfStr.includes('PNCQ'), 'PDF não deve conter "PNCQ" no cabeçalho');
    assert.ok(!pdfStr.includes('09842'), 'PDF não deve conter registro "09842" no cabeçalho');
    assert.ok(!pdfStr.includes('CRMV-SP'), 'PDF não deve conter "CRMV-SP" fixo no cabeçalho');

    // Verifica integridade da tabela xref (cada offset aponta exatamente para "<id> 0 obj")
    const startXrefMatch = pdfStr.match(/startxref\n(\d+)\n%%EOF/);
    assert.ok(startXrefMatch, 'PDF deve conter startxref válido');
    const xrefOffset = Number(startXrefMatch![1]);
    assert.strictEqual(
      pdfBuf.subarray(xrefOffset, xrefOffset + 4).toString('latin1'),
      'xref',
      'startxref deve apontar exatamente para a palavra-chave xref'
    );
    const xrefSection = pdfStr.slice(xrefOffset);
    const entryLines = xrefSection
      .split('\n')
      .filter((l) => /^\d{10} 00000 n /.test(l));
    assert.ok(entryLines.length >= 6, 'xref deve listar todos os objetos do PDF');
    entryLines.forEach((line, idx) => {
      const objId = idx + 1;
      const offset = Number(line.slice(0, 10));
      const slice = pdfBuf.subarray(offset, offset + 12).toString('latin1');
      assert.ok(
        slice.startsWith(`${objId} 0 obj`),
        `xref offset ${offset} para objeto ${objId} deve apontar para '${objId} 0 obj' (obtido '${slice}')`
      );
    });

    console.log('✅ [16/17] Unit Test: Acentuação portuguesa (WinAnsiEncoding/CP1252) & integridade xref no PDF');
  }

  // =========================================================================
  // 17. UNIT TEST: REPORT_MATERIAL / REPORT_METHOD EDITÁVEIS (LAUDOS + ETIQUETAS)
  // =========================================================================
  {
    const renderer = new ReportRendererService();
    const defaultTpl = await repo.getDefaultReportTemplate();
    const orders = await repo.listOrders();
    const baseOrder = orders[0];

    // 17a. CRUD de report_material e report_method em Exam (criar, atualizar e limpar para null)
    const createdPanel = await examUC.createExam({
      code: '000VP',
      name: 'PAINEL CHECK UP 1 000VP – HEMOGRAMA, ALT, FOSFATASE ALCALINA, CREATININA, UREIA, PROTEÍNA TOTAL, ALBUMINA E GLOBULINA',
      section: 'Bioquímica Clínica',
      delivery_days: 1,
      tube_type: 'Tubo tampa amarela com gel separador',
      report_material: 'Soro',
      report_method: 'Analisador Bioquímico Automático',
      price: 120,
      input_fields: [
        { field_name: 'alt_tgp', field_label: 'ALT/TGP', field_type: 'number', unit: 'U/L', is_required: true, display_order: 1 },
        { field_name: 'creatinina', field_label: 'Creatinina', field_type: 'number', unit: 'mg/dL', is_required: true, display_order: 2 },
      ],
    });
    assert.strictEqual(createdPanel.report_material, 'Soro');
    assert.strictEqual(createdPanel.report_method, 'Analisador Bioquímico Automático');

    // Não deve classificar painel bioquímico como Hemograma puro apenas pelo nome conter "HEMOGRAMA"
    assert.strictEqual(
      isHemogramaStructuredExam(createdPanel, { alt_tgp: '45', creatinina: '1,1' }),
      false,
      'Painel bioquímico com HEMOGRAMA no nome não deve cair no layout de Hemograma puro'
    );

    // 17b. Precedência: override do laudo -> cadastro do exame -> vazio (sem hardcoded)
    assert.deepStrictEqual(
      resolveExamReportMaterialAndMethod(createdPanel, { alt_tgp: '45' }),
      { material: 'Soro', method: 'Analisador Bioquímico Automático' }
    );
    assert.deepStrictEqual(
      resolveExamReportMaterialAndMethod(createdPanel, {
        alt_tgp: '45',
        material: 'Plasma Heparinizado',
        metodo: 'Espectrofotometria Cinética',
      }),
      { material: 'Plasma Heparinizado', method: 'Espectrofotometria Cinética' }
    );

    // Renderização HTML + PDF com report_material e report_method do exame (sem duplicar na tabela)
    const panelRes = {
      id: 'res-panel-000vp',
      order_id: baseOrder.id,
      exam_id: createdPanel.id,
      exam: createdPanel,
      applied_price: 120,
      dynamic_content: { alt_tgp: '45', creatinina: '1,1' },
      reference_snapshot: 'ALT/TGP: 21 - 102 U/L | Creatinina: 0,5 - 1,5 mg/dL',
      rich_report_html: null,
      attachments: [],
      pdf_url: null,
      released_at: new Date().toISOString(),
      released_by: 'usr-biomed-001',
    };
    const panelHtml = renderer.renderExamResultHtml({
      template: { ...defaultTpl, body_template: `${defaultTpl.body_template}<!-- {{material}} | {{metodo}} -->` },
      order: baseOrder,
      patient: baseOrder.patient!,
      vet: baseOrder.vet!,
      exam: createdPanel,
      result: panelRes,
    });
    assert.ok(panelHtml.includes('Material:</strong> Soro'), 'HTML deve exibir Material: Soro cadastrado no exame');
    assert.ok(panelHtml.includes('Método:</strong> Analisador Bioquímico Automático'), 'HTML deve exibir Método cadastrado no exame');
    assert.ok(!panelHtml.includes('Sangue Total'), 'Painel bioquímico não deve exibir Sangue Total hardcoded');
    assert.ok(!panelHtml.includes('Analisador hematológico'), 'Painel bioquímico não deve exibir método hematológico hardcoded');

    const panelPdfStr = buildOrderPdfBuffer({ ...baseOrder, results: [panelRes] }, panelRes.id).toString('latin1');
    assert.ok(panelPdfStr.includes('Material: Soro'), 'PDF deve exibir Material: Soro cadastrado no exame');
    assert.ok(
      panelPdfStr.includes(encodePdfWinAnsiLiteral('Método: Analisador Bioquímico Automático')),
      'PDF deve exibir Método cadastrado no exame com acentuação'
    );
    assert.ok(!panelPdfStr.includes('Sangue Total'), 'PDF de painel bioquímico não deve conter Sangue Total');

    // 17c. Limpar report_material e report_method no exame não deve restaurar nenhum texto hardcoded
    const clearedPanel = await examUC.updateExam(createdPanel.id, {
      report_material: null,
      report_method: null,
    });
    assert.strictEqual(clearedPanel.report_material, null);
    assert.strictEqual(clearedPanel.report_method, null);

    const clearedHtml = renderer.renderExamResultHtml({
      template: defaultTpl,
      order: baseOrder,
      patient: baseOrder.patient!,
      vet: baseOrder.vet!,
      exam: clearedPanel,
      result: { ...panelRes, exam: clearedPanel },
    });
    assert.ok(!clearedHtml.includes('vetlife-exam-meta-footer'), 'Quando material e método estão vazios, não deve renderizar rodapé hardcoded');

    // 17d. Etiquetas térmicas usam report_material cadastrado no exame
    const labelWithReportMat = buildThermalLabelsPdfBuffer([
      {
        label_id: 'lbl-custom-mat',
        protocol_code: 'VET-2026-0099',
        barcode_value: 'VET20260099',
        patient_name: 'Thor',
        species: 'Canino',
        tutor_name: 'Maria',
        vet_name: 'Dr. Carlos',
        exam_code: '000VP',
        exam_name: 'PAINEL CHECK UP 1',
        section: 'Bioquímica',
        material: 'Tubo tampa roxa com EDTA',
        report_material: 'Plasma Citrato',
        tube_type: 'Tubo tampa roxa com EDTA',
        label_index: 1,
        total_labels_for_exam: 1,
        created_at: new Date().toISOString(),
      },
    ]).toString('latin1');
    assert.ok(
      labelWithReportMat.includes('Material: Plasma Citrato'),
      'Etiqueta térmica deve priorizar report_material cadastrado no exame sem sobrescrever por inferência de tubo'
    );

    await examUC.deleteExam(createdPanel.id);
    console.log('✅ [17/18] Unit Test: report_material/report_method editáveis (CRUD, precedência, HTML, PDF e Etiquetas)');
  }

  // =========================================================================
  // 18. UNIT TEST: PAINEL MISTO (HEMOGRAMA + BIOQUÍMICA) & HERANÇA DE REFS [057]
  // =========================================================================
  {
    const refResolver = new ReferenceResolverService();
    const renderer = new ReportRendererService();
    const defaultTpl = await repo.getDefaultReportTemplate();
    const allExams = await examUC.listExams();
    const orders = await repo.listOrders();
    const baseOrder = orders[0];

    const hemo057 = allExams.find((e) => e.code === '057')!;
    const checkup000 = allExams.find((e) => e.code === '000')!;

    // 18a. Herança automática de referência do [057] HEMOGRAMA COMPLETO em painel composto [000]
    const allRefsForMixed = [
      {
        id: 'ref-057-canino-filhote',
        exam_id: hemo057.id,
        parameter_name: 'Hemograma Canino Filhote',
        species: 'Canino',
        gender: 'Ambos' as const,
        min_age_days: 0,
        max_age_days: 365,
        reference_text_content:
          'Eritrócitos: 4,5 a 6,5 milhões/µL | Hemoglobina: 10,0 a 15,0 g/dL | Hematócrito: 32 a 45% | Plaquetas: 200 a 500 mil/µL | Leucócitos Totais: 7.000 a 18.500 /µL',
      },
      {
        id: 'ref-057-canino-adulto',
        exam_id: hemo057.id,
        parameter_name: 'Hemograma Canino Adulto',
        species: 'Canino',
        gender: 'Ambos' as const,
        min_age_days: 366,
        max_age_days: 9125,
        reference_text_content:
          'Eritrócitos: 5,5 a 8,5 milhões/µL | Hemoglobina: 12,0 a 18,0 g/dL | Hematócrito: 37 a 55% | Plaquetas: 175 a 500 mil/µL | Leucócitos Totais: 6.000 a 17.000 /µL | Segmentados: 60 a 77% | Proteína Plasmática: 6,0 a 8,0 g/dL',
      },
      {
        id: 'ref-000-bioq-canino',
        exam_id: checkup000.id,
        parameter_name: 'Bioquímica Check Up 1',
        species: 'Canino',
        gender: 'Ambos' as const,
        min_age_days: 0,
        max_age_days: 9125,
        reference_text_content:
          'ALT (TGP): 10 a 109 U/L | Fosfatase Alcalina (FA): 20 a 156 U/L | Ureia: 21 a 60 mg/dL | Creatinina: 0,5 a 1,5 mg/dL | Proteínas Totais: 5,4 a 7,5 g/dL',
      },
    ];

    const resolvedMixedRefs = refResolver.resolveReferencesForPatient(
      allRefsForMixed,
      checkup000.id,
      'Canino',
      'M',
      730, // adulto (2 anos)
      {
        inputFields: checkup000.input_fields,
        allExams,
      }
    );
    assert.ok(
      resolvedMixedRefs.some((r) => r.id === 'ref-000-bioq-canino'),
      'Painel 000 deve manter sua própria referência bioquímica'
    );
    assert.ok(
      resolvedMixedRefs.some((r) => r.id === 'ref-057-canino-adulto'),
      'Painel 000 deve herdar automaticamente a referência de Canino Adulto do [057]'
    );
    assert.ok(
      !resolvedMixedRefs.some((r) => r.id === 'ref-057-canino-filhote'),
      'Painel 000 não deve herdar faixa etária incorreta (filhote) para paciente adulto'
    );

    const mixedSnapshot = refResolver.buildReferenceSnapshotText(resolvedMixedRefs);

    // 18b. Renderização de Painel Misto (chaves com acento + *_pct sem *_abs + Bioquímica)
    const mixedContent: Record<string, string> = {
      'eritrócitos': '6,8',
      hemoglobina: '15,2',
      'hematócrito': '45',
      plaquetas: '280.000',
      leucocitos_totais: '9.400',
      bastonetes_pct: '1',
      segmentados_pct: '68',
      proteina_plasmatica: '6,9',
      alt_tgp: '42',
      fosfatase_alcalina: '85',
      ureia: '35',
      creatinina: '1,0',
      proteinas_totais: '6,5',
    };

    assert.strictEqual(
      isHemogramaStructuredExam(checkup000, mixedContent),
      true,
      'Painel misto com campos de Hemograma preenchidos deve ativar layout agrupado'
    );

    const mixedResult = {
      id: 'res-mixed-000',
      order_id: baseOrder.id,
      exam_id: checkup000.id,
      exam: checkup000,
      applied_price: 150,
      dynamic_content: mixedContent,
      reference_snapshot: mixedSnapshot,
      matched_references: resolvedMixedRefs,
      rich_report_html: null,
      attachments: [],
      pdf_url: null,
      released_at: new Date().toISOString(),
      released_by: 'usr-biomed-001',
    };

    // HTML
    const mixedHtml = renderer.renderExamResultHtml({
      template: defaultTpl,
      order: baseOrder,
      patient: baseOrder.patient!,
      vet: baseOrder.vet!,
      exam: checkup000,
      result: mixedResult,
    });
    assert.ok(mixedHtml.includes('vetlife-hemograma-table'), 'HTML de painel misto deve renderizar bloco Hemograma');
    assert.ok(mixedHtml.includes('6.392 /mm³'), 'HTML de painel misto deve calcular automaticamente absoluto /mm³ (68% de 9.400 = 6.392)');
    assert.ok(mixedHtml.includes('5,5 a 8,5 milhões/µL'), 'HTML de painel misto deve usar referência herdada do [057] para Hemácias');
    assert.ok(mixedHtml.includes('vetlife-mixed-extra-section'), 'HTML de painel misto deve renderizar seção separada OUTROS PARÂMETROS / BIOQUÍMICA');
    assert.ok(mixedHtml.includes('OUTROS PARÂMETROS / BIOQUÍMICA'));
    assert.ok(mixedHtml.includes('0,5 a 1,5 mg/dL'), 'Tabela extra deve manter referência individual da Creatinina');
    assert.ok(mixedHtml.includes('21 a 60 mg/dL'), 'Tabela extra deve manter referência individual da Ureia');
    assert.ok(mixedHtml.includes('5,4 a 7,5 g/dL'), 'Tabela extra deve manter referência de Proteínas Totais separada da Proteína Plasmática');

    // PDF nativo
    const mixedPdfStr = buildOrderPdfBuffer({ ...baseOrder, results: [mixedResult] }, mixedResult.id).toString('latin1');
    assert.ok(mixedPdfStr.includes('ERITROGRAMA') && mixedPdfStr.includes('LEUCOGRAMA'), 'PDF de painel misto deve conter seções do Hemograma');
    assert.ok(
      mixedPdfStr.includes(encodePdfWinAnsiLiteral('6.392 /mm³')),
      'PDF de painel misto deve conter valor absoluto /mm³ calculado automaticamente'
    );
    assert.ok(
      mixedPdfStr.includes(encodePdfWinAnsiLiteral('OUTROS PARÂMETROS / BIOQUÍMICA')),
      'PDF de painel misto deve conter seção separada OUTROS PARÂMETROS / BIOQUÍMICA'
    );
    assert.ok(mixedPdfStr.includes('0,5 a 1,5 mg/dL'), 'PDF de painel misto deve conter referência da Creatinina na tabela extra');

    // 18c. Painel somente Bioquímico (sem campos de Hemograma preenchidos) continua como tabela normal de 3 colunas
    const bioOnlyResult = {
      ...mixedResult,
      id: 'res-bio-only-000',
      dynamic_content: { alt_tgp: '42', creatinina: '1,0', ureia: '35' },
    };
    assert.strictEqual(
      isHemogramaStructuredExam(checkup000, bioOnlyResult.dynamic_content),
      false,
      'Painel sem campos de Hemograma preenchidos não deve virar Hemograma'
    );
    const bioOnlyHtml = renderer.renderExamResultHtml({
      template: defaultTpl,
      order: baseOrder,
      patient: baseOrder.patient!,
      vet: baseOrder.vet!,
      exam: checkup000,
      result: bioOnlyResult,
    });
    assert.ok(!bioOnlyHtml.includes('vetlife-hemograma-table'), 'Painel somente bioquímico deve renderizar tabela normal de 3 colunas');
    assert.ok(!bioOnlyHtml.includes('vetlife-mixed-extra-section'), 'Painel somente bioquímico não deve renderizar bloco misto');

    console.log('✅ [18/19] Unit Test: Painel Misto (Hemograma + Bioquímica), cálculo /mm³ e herança de refs [057]');
  }

  // =========================================================================
  // 19. UNIT TEST: TEMPLATE UNIFICADO EDITÁVEL REFLETIDO NO PDF NATIVO E HTML
  // =========================================================================
  {
    const renderer = new ReportRendererService();
    const defaultTpl = await repo.getDefaultReportTemplate();
    const orders = await repo.listOrders();
    const baseOrder = orders[0];
    const sampleRes = baseOrder.results![0];

    // 19a. Template padrão unificado contém todos os data-slots e substitui {{contato}}, {{raca}}, {{sexo}}, {{idade}}, {{clinica}}, {{data}}
    for (const slot of [
      'data-slot="lab-title"',
      'data-slot="lab-subtitle"',
      'data-slot="lab-tagline"',
      'data-slot="header-right-1"',
      'data-slot="header-right-2"',
      'data-slot="header-meta"',
      'data-slot="footer-col-1"',
      'data-slot="footer-col-2"',
      'data-slot="footer-col-3"',
      'data-slot="footer-disclaimer"',
    ]) {
      assert.ok(
        defaultTpl.header_html.includes(slot) || defaultTpl.footer_html.includes(slot),
        `Template padrão unificado deve conter ${slot}`
      );
    }

    const renderedUnified = renderer.renderExamResultHtml({
      template: defaultTpl,
      order: baseOrder,
      patient: { ...baseOrder.patient!, tutor_phone: '(35) 98888-7777' },
      vet: baseOrder.vet!,
      exam: sampleRes.exam!,
      result: sampleRes,
    });
    assert.ok(renderedUnified.includes('(35) 98888-7777'), 'Tag {{contato}} deve ser substituída no HTML');
    assert.ok(!/\{\{[a-z0-9_]+\}\}/i.test(renderedUnified), 'Nenhuma tag {{...}} crua deve sobrar no HTML renderizado');

    // 19b. Edições feitas pelo cliente no ReportTemplate (Controllab, CRMV-MG, telefone e aviso) refletem no PDF nativo
    const customTemplate = {
      ...defaultTpl,
      header_html: defaultTpl.header_html
        .replace(
          'Laboratório Clínico Veterinário',
          'Laboratório Clínico Veterinário | Controllab'
        )
        .replace(
          '<div data-slot="header-meta"',
          '<div>Registro CRMV-MG PJ 99999</div><div data-slot="header-meta"'
        ),
      footer_html: defaultTpl.footer_html
        .replace('Recepção / Técnico: (35) 98458-1997', 'Recepção / Técnico: (35) 99999-8888')
        .replace(
          'Este laudo possui caráter técnico-laboratorial e deve ser interpretado exclusivamente por Médico Veterinário. Documento validado eletronicamente.',
          'Aviso técnico customizado pelo laboratório VetLife.'
        ),
    };

    const extracted = extractPdfHeaderFooterFromTemplate(customTemplate, {
      protocolCode: baseOrder.protocol_code,
      releaseStr: '14/12/2026 17:30',
      orderDateStr: '14/12/2026',
    });
    assert.strictEqual(extracted.labTagline, 'Laboratório Clínico Veterinário | Controllab');
    assert.ok(
      extracted.headerRightLines.some((l) => l.text === 'Registro CRMV-MG PJ 99999'),
      'Extrator deve capturar linha extra adicionada pelo cliente no cabeçalho direito'
    );
    assert.ok(
      extracted.footerCols[1].lines.some((l) => l.includes('(35) 99999-8888')),
      'Extrator deve capturar telefone editado na coluna 2 do rodapé'
    );
    assert.strictEqual(
      extracted.footerDisclaimer,
      'Aviso técnico customizado pelo laboratório VetLife.'
    );

    const customPdfStr = buildOrderPdfBuffer(
      baseOrder,
      sampleRes.id,
      undefined,
      customTemplate
    ).toString('latin1');
    assert.ok(customPdfStr.startsWith('%PDF-1.4'));
    assert.ok(
      customPdfStr.includes(encodePdfWinAnsiLiteral('Laboratório Clínico Veterinário | Controllab')),
      'PDF deve refletir tagline editada ("Controllab") do ReportTemplate'
    );
    assert.ok(
      customPdfStr.includes('Registro CRMV-MG PJ 99999'),
      'PDF deve refletir linha extra ("Registro CRMV-MG PJ 99999") adicionada no ReportTemplate'
    );
    assert.ok(
      customPdfStr.includes(encodePdfWinAnsiLiteral('(35) 99999-8888')),
      'PDF deve refletir telefone editado no rodapé do ReportTemplate'
    );
    assert.ok(
      customPdfStr.includes(encodePdfWinAnsiLiteral('Aviso técnico customizado pelo laboratório VetLife.')),
      'PDF deve refletir aviso técnico editado no rodapé do ReportTemplate'
    );

    console.log('✅ [19/20] Unit Test: Template padrão unificado editável refletido no HTML e PDF nativo');
  }

  // =========================================================================
  // 20. UNIT TEST: BLOQUEIO ENTRE ESPÉCIES + QUEBRA DE PÁGINA LIMPA NO PDF
  // =========================================================================
  {
    const refResolver = new ReferenceResolverService();
    const renderer = new ReportRendererService();
    const defaultTpl = await repo.getDefaultReportTemplate();
    const allExams = await examUC.listExams();
    const orders = await repo.listOrders();
    const baseOrder = orders[0];
    const checkup000 = allExams.find((e) => e.code === '000')!;
    const hemo057 = allExams.find((e) => e.code === '057')!;

    // 20a. Paciente Canino com exame que SÓ tem referência Felino -> NUNCA retorna Felino!
    const felinoOnlyRefs = [
      {
        id: 'ref-000-felino-only',
        exam_id: checkup000.id,
        parameter_name: 'Bioquímica Check Up 1 (Felino)',
        species: 'Felino',
        gender: 'Ambos' as const,
        min_age_days: 0,
        max_age_days: 9125,
        reference_text_content: 'Ureia: 42,8 - 64,2 mg/dL | Creatinina: 0,8 - 1,8 mg/dL',
      },
    ];
    const resolvedForCanino = refResolver.resolveReferencesForPatient(
      felinoOnlyRefs,
      checkup000.id,
      'Canino',
      'M',
      730,
      { inputFields: checkup000.input_fields, allExams }
    );
    assert.strictEqual(
      resolvedForCanino.length,
      0,
      'Paciente Canino NUNCA deve receber referência cadastrada apenas para Felino'
    );

    // Mesmo sem ref Canino no [000], ainda pode herdar ref Canino do [057], sem jamais incluir Felino
    const felino000PlusCanino057 = [
      ...felinoOnlyRefs,
      {
        id: 'ref-057-canino-only',
        exam_id: hemo057.id,
        parameter_name: 'Hemograma Canino',
        species: 'Canino',
        gender: 'Ambos' as const,
        min_age_days: 0,
        max_age_days: 9125,
        reference_text_content: 'Eritrócitos: 5,5 a 8,5 milhões/µL | Hemoglobina: 12,0 a 18,0 g/dL',
      },
    ];
    const resolvedWithHemoCanino = refResolver.resolveReferencesForPatient(
      felino000PlusCanino057,
      checkup000.id,
      'Canino',
      'M',
      730,
      { inputFields: checkup000.input_fields, allExams }
    );
    assert.ok(
      resolvedWithHemoCanino.some((r) => r.id === 'ref-057-canino-only'),
      'Deve herdar referência Canino do [057]'
    );
    assert.ok(
      !resolvedWithHemoCanino.some((r) => r.species === 'Felino'),
      'NUNCA deve incluir referência de Felino para paciente Canino'
    );

    // 20b. Matching individual: Ureia Sérica, Creatinina Sérica, Proteínas Totais, Albumina, Globulina
    const bioqSnapshot =
      'ALT (TGP): 10 a 109 U/L | Fosfatase Alcalina: 20 a 156 U/L | Ureia: 21 a 60 mg/dL | ' +
      'Creatinina: 0,5 a 1,5 mg/dL | Proteína Total: 5,4 a 7,5 g/dL | Albumina: 2,6 a 3,3 g/dL | Globulinas: 2,7 a 4,4 g/dL';
    assert.strictEqual(resolveSideBySideReference('ureia', 'Ureia Sérica', bioqSnapshot), '21 a 60 mg/dL');
    assert.strictEqual(resolveSideBySideReference('creatinina', 'Creatinina Sérica', bioqSnapshot), '0,5 a 1,5 mg/dL');
    assert.strictEqual(resolveSideBySideReference('proteinas_totais', 'Proteínas Totais', bioqSnapshot), '5,4 a 7,5 g/dL');
    assert.strictEqual(resolveSideBySideReference('albumina', 'Albumina', bioqSnapshot), '2,6 a 3,3 g/dL');
    assert.strictEqual(resolveSideBySideReference('globulina', 'Globulina', bioqSnapshot), '2,7 a 4,4 g/dL');

    // 20c. Painel Misto no PDF: OUTROS PARÂMETROS / BIOQUÍMICA em página separada do Hemograma e Valores de Referência intacto
    const mixedPageRes = {
      id: 'res-mixed-page-break',
      order_id: baseOrder.id,
      exam_id: checkup000.id,
      exam: checkup000,
      applied_price: 150,
      dynamic_content: {
        eritrocitos: '6,8',
        hemoglobina: '15,2',
        hematocrito: '45',
        plaquetas: '280.000',
        leucocitos_totais: '9.400',
        bastonetes_pct: '1',
        segmentados_pct: '68',
        proteina_plasmatica: '6,9',
        alt_tgp: '42',
        fosfatase_alcalina: '85',
        ureia: '35',
        creatinina: '1,0',
        proteinas_totais: '6,5',
        albumina: '3,0',
        globulina: '3,5',
      },
      reference_snapshot:
        'Eritrócitos: 5,5 a 8,5 milhões/µL | Hemoglobina: 12,0 a 18,0 g/dL | Hematócrito: 37 a 55% | ' +
        'Plaquetas: 175 a 500 mil/µL | Leucócitos Totais: 6.000 a 17.000 /µL | ' +
        bioqSnapshot,
      rich_report_html: null,
      attachments: [],
      pdf_url: null,
      released_at: new Date().toISOString(),
      released_by: 'usr-biomed-001',
    };

    const mixedHtml = renderer.renderExamResultHtml({
      template: defaultTpl,
      order: baseOrder,
      patient: baseOrder.patient!,
      vet: baseOrder.vet!,
      exam: checkup000,
      result: mixedPageRes,
    });
    assert.ok(
      mixedHtml.includes('data-pdf-page-break="before"') && mixedHtml.includes('break-before:page'),
      'HTML de painel misto deve marcar quebra de página limpa antes de OUTROS PARÂMETROS / BIOQUÍMICA'
    );

    const mixedPdfStr = buildOrderPdfBuffer(
      { ...baseOrder, results: [mixedPageRes] },
      mixedPageRes.id,
      undefined,
      defaultTpl
    ).toString('latin1');
    const pageCountMatch = mixedPdfStr.match(/\/Count\s+(\d+)/);
    assert.ok(pageCountMatch && Number(pageCountMatch[1]) >= 2, 'PDF de painel misto deve separar Hemograma e Bioquímica em >= 2 páginas');
    const refTitleEncoded = encodePdfWinAnsiLiteral('Valores de Referência (Canino):');
    const refTitleOccurrences = mixedPdfStr.split(refTitleEncoded).length - 1;
    assert.strictEqual(
      refTitleOccurrences,
      1,
      'Caixa de Valores de Referência deve aparecer em bloco único sem quebrar o cabeçalho'
    );

    console.log('✅ [20/21] Unit Test: Bloqueio entre espécies (Canino ≠ Felino), aliases bioquímicos e quebra de página limpa');
  }

  // =========================================================================
  // 21. UNIT TEST: SANITIZE REFERENCE TEXT, MATERIAL/MÉTODO EM RICH_TEXT & FALLBACK PADRÃO
  // =========================================================================
  {
    const renderer = new ReportRendererService();
    const defaultTpl = await repo.getDefaultReportTemplate();
    const orders = await repo.listOrders();
    const baseOrder = orders[0];
    const allExams = await examUC.listExams();

    // 21a. sanitizeReferenceText remove HTML/estilos inline/&nbsp; preservando multi-linha e acentos
    assert.strictEqual(
      sanitizeReferenceText('<div><span style="background-color: rgb(245,245,247);">21 - 102 U/L</span></div>&nbsp;'),
      '21 - 102 U/L'
    );
    assert.strictEqual(
      sanitizeReferenceText('<p>Eritrócitos: 5,5 a 8,5 milhões/&mu;L</p><div>Hemoglobina: 12 - 18 g/dL</div>'),
      'Eritrócitos: 5,5 a 8,5 milhões/µL\nHemoglobina: 12 - 18 g/dL'
    );

    // 21b. createReference / updateReference persistem texto limpo sem HTML cru
    const createdRef = await refTplUC.createReference({
      exam_id: allExams[0].id,
      parameter_name: 'ALT/TGP',
      species: 'Canino',
      gender: 'Ambos',
      min_age_days: 0,
      max_age_days: 9125,
      reference_text_content: '<div><span style="background-color: rgb(245, 245, 247);">21 - 102 U/L</span></div>&nbsp;',
    });
    assert.strictEqual(createdRef.reference_text_content, '21 - 102 U/L', 'createReference deve persistir texto limpo sem HTML');

    const updatedRef = await refTplUC.updateReference(createdRef.id, {
      reference_text_content: '<p><span style="color: #000;">10 - 109 U/L</span></p>',
    });
    assert.strictEqual(updatedRef.reference_text_content, '10 - 109 U/L', 'updateReference deve persistir texto limpo sem HTML');
    await refTplUC.deleteReference(createdRef.id);

    // 21c. Exame descritivo / rich_text exibe Material e Método cadastrados sem duplicar quando já presentes no HTML rico
    const richExam = {
      ...baseOrder.results![0].exam!,
      report_mode: 'rich_text' as const,
      report_material: 'Raspado de Pele',
      report_method: 'Microscopia óptica com KOH 10%',
    };
    const richResWithoutMeta = {
      ...baseOrder.results![0],
      id: 'res-rich-no-meta',
      exam: richExam,
      dynamic_content: {},
      rich_report_html: '<p><strong>Resultado:</strong> Ausência de ácaros e estruturas fúngicas.</p>',
    };
    const richHtmlWithFooter = renderer.renderExamResultHtml({
      template: defaultTpl,
      order: baseOrder,
      patient: baseOrder.patient!,
      vet: baseOrder.vet!,
      exam: richExam,
      result: richResWithoutMeta,
    });
    assert.ok(richHtmlWithFooter.includes('Material:</strong> Raspado de Pele'), 'HTML rich_text deve exibir Material cadastrado no exame');
    assert.ok(richHtmlWithFooter.includes('Método:</strong> Microscopia óptica com KOH 10%'), 'HTML rich_text deve exibir Método cadastrado no exame');

    const richPdfWithFooter = buildOrderPdfBuffer(
      { ...baseOrder, results: [richResWithoutMeta] },
      richResWithoutMeta.id,
      undefined,
      defaultTpl
    ).toString('latin1');
    assert.ok(richPdfWithFooter.includes('Material: Raspado de Pele'), 'PDF rich_text deve exibir Material cadastrado no exame');
    assert.ok(
      richPdfWithFooter.includes(encodePdfWinAnsiLiteral('Método: Microscopia óptica com KOH 10%')),
      'PDF rich_text deve exibir Método cadastrado no exame'
    );

    // Quando o texto rico JÁ contém Material: e Método:, NÃO deve duplicar
    const richResAlreadyHasMeta = {
      ...richResWithoutMeta,
      id: 'res-rich-has-meta',
      rich_report_html:
        '<p><strong>Resultado:</strong> Negativo.</p><p><em>Material:</em> Raspado cutâneo<br/><em>Método:</em> Exame direto</p>',
    };
    const richHtmlNoDup = renderer.renderExamResultHtml({
      template: defaultTpl,
      order: baseOrder,
      patient: baseOrder.patient!,
      vet: baseOrder.vet!,
      exam: richExam,
      result: richResAlreadyHasMeta,
    });
    assert.ok(!richHtmlNoDup.includes('vetlife-exam-meta-footer'), 'HTML rich_text não deve duplicar Material/Método já presentes no texto rico');

    // 21d. resolveSideBySideReference retorna '—' para a frase genérica padrão de fallback
    assert.strictEqual(
      resolveSideBySideReference(
        'ureia',
        'Ureia',
        'Valores de referência padrão segundo literatura médico-veterinária vigente.'
      ),
      '—',
      'Frase genérica padrão não deve ser repetida na coluna individual de cada analito'
    );

    console.log('✅ [21/21] Unit Test: sanitizeReferenceText, Material/Método em rich_text sem duplicação e fallback genérico');
  }

  // =========================================================================
  // 22. ROUND 10: Check Up 1 (000) referências bioquímicas inline (uma por linha)
  //     + robustez de releaseOrderReport (sem pdf_base64, resultId por id/exam_id, 404 se inválido)
  // =========================================================================
  {
    // 22a. Referências bioquímicas coladas na mesma linha (vírgula, •, ; ou espaço)
    const inlineCommaRef =
      '[Canino | Sexo: Ambos | Idade: 0 a 9125 dias] ALT: 10 a 109 U/L, Fosfatase Alcalina: 20 a 156 U/L, Ureia: 21 a 60 mg/dL, Creatinina: 0,5 a 1,5 mg/dL';
    assert.strictEqual(
      resolveSideBySideReference('ureia', 'Ureia', inlineCommaRef),
      '21 a 60 mg/dL',
      'Ureia em referência inline por vírgula deve extrair apenas sua faixa'
    );
    assert.strictEqual(
      resolveSideBySideReference('creatinina', 'Creatinina', inlineCommaRef),
      '0,5 a 1,5 mg/dL',
      'Creatinina em referência inline por vírgula deve extrair apenas sua faixa'
    );
    assert.strictEqual(
      resolveSideBySideReference('alt_tgp', 'ALT/TGP', inlineCommaRef),
      '10 a 109 U/L',
      'ALT em referência inline por vírgula deve extrair apenas sua faixa'
    );
    assert.strictEqual(
      resolveSideBySideReference('fosfatase_alcalina', 'Fosfatase Alcalina', inlineCommaRef),
      '20 a 156 U/L',
      'Fosfatase Alcalina em referência inline por vírgula deve extrair apenas sua faixa'
    );

    const inlineBulletRef =
      'Ureia: 21 - 60 mg/dL • Creatinina: 0,5 - 1,5 mg/dL • ALT: 21 - 102 U/L';
    assert.strictEqual(
      resolveSideBySideReference('ureia', 'Ureia', inlineBulletRef),
      '21 - 60 mg/dL',
      'Ureia separada por bullet (•) deve extrair apenas sua faixa'
    );
    assert.strictEqual(
      resolveSideBySideReference('creatinina', 'Creatinina', inlineBulletRef),
      '0,5 - 1,5 mg/dL',
      'Creatinina separada por bullet (•) deve extrair apenas sua faixa'
    );

    const inlineSpaceRef =
      'Ureia: 21 a 60 mg/dL Creatinina: 0,5 a 1,5 mg/dL ALT: 10 a 109 U/L';
    assert.deepStrictEqual(
      expandInlineReferenceSegments(inlineSpaceRef),
      ['Ureia: 21 a 60 mg/dL', 'Creatinina: 0,5 a 1,5 mg/dL', 'ALT: 10 a 109 U/L'],
      'expandInlineReferenceSegments deve separar pares Parâmetro: valor escritos juntos na mesma linha'
    );

    // 22b. formatReferenceLinesHtml deve quebrar cada bioquímica em uma linha (<br/>) mantendo cabeçalho [...] intacto
    const formattedInlineHtml = formatReferenceLinesHtml(inlineCommaRef);
    const htmlLines = formattedInlineHtml.split('<br/>');
    assert.strictEqual(
      htmlLines.length,
      5,
      'formatReferenceLinesHtml deve gerar 1 linha de cabeçalho [...] + 4 linhas bioquímicas individuais'
    );
    assert.ok(
      htmlLines[0].startsWith('[Canino') && htmlLines[0].endsWith(']'),
      'Cabeçalho [...] deve permanecer intacto na própria linha'
    );
    assert.strictEqual(htmlLines[1], 'ALT: 10 a 109 U/L');
    assert.strictEqual(htmlLines[2], 'Fosfatase Alcalina: 20 a 156 U/L');
    assert.strictEqual(htmlLines[3], 'Ureia: 21 a 60 mg/dL');
    assert.strictEqual(htmlLines[4], 'Creatinina: 0,5 a 1,5 mg/dL');

    // 22c. releaseOrderReport: conclui pedido sem pdf_base64, aceita resultId por res.id ou res.exam_id e lança 404 para resultId inválido
    const allOrdersForRelease = await orderUC.listOrders();
    const allExamsForRelease = await examUC.listExams();
    const targetVetId = allOrdersForRelease[0]?.vet_id || 'vet-001';
    const targetPatientId = allOrdersForRelease[0]?.patient_id || 'pat-001';
    const targetExam = allExamsForRelease[0];

    const newOrderForRelease = await orderUC.createOrder({
      vet_id: targetVetId,
      patient_id: targetPatientId,
      exam_ids: [targetExam.id],
      notes: 'Teste Round 10 releaseOrderReport',
    });
    const createdRes = newOrderForRelease.results![0];

    // Salva resultado -> em_analise
    await orderUC.saveExamResult(newOrderForRelease.id, createdRes.id, {
      dynamic_content: { resultado: 'Normal' },
    });
    const afterSave = await orderUC.getOrderById(newOrderForRelease.id);
    assert.strictEqual(afterSave.status, 'em_analise', 'Após salvar resultado, pedido deve ficar em_analise');

    // resultId inválido deve lançar NotFoundError (não falhar silenciosamente)
    let invalidResultThrew = false;
    try {
      await orderUC.releaseOrderReport(
        newOrderForRelease.id,
        'usr-biomed-001',
        undefined,
        'id-inexistente-999'
      );
    } catch (err: any) {
      invalidResultThrew = err?.statusCode === 404 || /não encontrado/i.test(String(err?.message || ''));
    }
    assert.strictEqual(invalidResultThrew, true, 'releaseOrderReport com resultId inexistente deve lançar 404');

    // Libera passando exam_id (compatibilidade) e sem pdf_base64 -> deve concluir pedido
    const releasedOrder = await orderUC.releaseOrderReport(
      newOrderForRelease.id,
      'usr-biomed-001',
      undefined,
      createdRes.exam_id
    );
    assert.strictEqual(
      releasedOrder.status,
      'concluido',
      'releaseOrderReport sem pdf_base64 e com resultId=exam_id deve concluir o atendimento'
    );
    assert.ok(
      Boolean(releasedOrder.results?.[0]?.released_at),
      'Resultado liberado deve ter released_at preenchido'
    );

    console.log('✅ [22/22] Unit Test: Check Up 1 (000) referências bioquímicas inline + robustez de releaseOrderReport');
  }

  // =========================================================================
  // 23. ROUND 12: Hemograma com reference_snapshot antigo/genérico vs matched_references,
  //     Painel Misto (000) com snapshot incompleto + normalização de espécie/sexo
  // =========================================================================
  {
    const refResolver23 = new ReferenceResolverService();
    const allOrders23 = await orderUC.listOrders();
    const baseOrder23 = allOrders23[0];
    const defaultTpl23 = await repo.getDefaultReportTemplate();

    const hemoRefCanino = {
      id: 'ref-hemo-23-canino',
      exam_id: 'exam-057-23',
      parameter_name: 'Hemograma Completo Canino',
      species: 'Canino',
      gender: 'Ambos' as const,
      min_age_days: 0,
      max_age_days: 9125,
      reference_text_content:
        'Eritrócitos: 5,5 a 8,5 milhões/µL | Hemoglobina: 12,0 a 18,0 g/dL | Hematócrito: 37 a 55% | Plaquetas: 175 a 500 mil/µL | Leucócitos Totais: 6.000 a 17.000 /µL',
    };

    const hemoExam23 = {
      ...baseOrder23.results![0].exam!,
      id: 'exam-057-23',
      code: '057',
      name: 'Hemograma Completo',
      section: 'Hematologia',
      report_mode: 'structured' as const,
      input_fields: [
        { id: 'f23-1', exam_id: 'exam-057-23', field_name: 'hemacias', field_label: 'Hemácias', field_type: 'number' as const, is_required: false, unit: 'milhões/µL', display_order: 1, options: [] },
        { id: 'f23-2', exam_id: 'exam-057-23', field_name: 'hemoglobina', field_label: 'Hemoglobina', field_type: 'number' as const, is_required: false, unit: 'g/dL', display_order: 2, options: [] },
        { id: 'f23-3', exam_id: 'exam-057-23', field_name: 'hematocrito', field_label: 'Hematócrito', field_type: 'number' as const, is_required: false, unit: '%', display_order: 3, options: [] },
        { id: 'f23-4', exam_id: 'exam-057-23', field_name: 'plaquetas', field_label: 'Plaquetas', field_type: 'number' as const, is_required: false, unit: 'mil/µL', display_order: 4, options: [] },
        { id: 'f23-5', exam_id: 'exam-057-23', field_name: 'leucocitos_totais', field_label: 'Leucócitos Totais', field_type: 'number' as const, is_required: false, unit: '/µL', display_order: 5, options: [] },
      ],
    };

    // 23a. Hemograma com reference_snapshot antigo/genérico mas com matched_references válidos
    const staleGenericSnapshot =
      'Valores de referência padrão segundo literatura médico-veterinária vigente.';
    const hemoResStale = {
      ...baseOrder23.results![0],
      id: 'res-hemo-stale-23',
      exam_id: hemoExam23.id,
      exam: hemoExam23,
      dynamic_content: {
        hemacias: '6,8',
        hemoglobina: '15,1',
        hematocrito: '44',
        plaquetas: '280',
        leucocitos_totais: '9.500',
      },
      reference_snapshot: staleGenericSnapshot,
      matched_references: [hemoRefCanino],
      rich_report_html: null,
    };

    assert.strictEqual(
      resolveSideBySideReference('hemacias', 'Hemácias', staleGenericSnapshot, [hemoRefCanino]),
      '5,5 a 8,5 milhões/µL',
      'resolveSideBySideReference deve usar fallback de matchedReferences multi-linha quando referenceSnapshot for frase genérica'
    );

    const hemoPdfStale = buildOrderPdfBuffer(
      { ...baseOrder23, results: [hemoResStale] },
      hemoResStale.id,
      undefined,
      defaultTpl23
    ).toString('latin1');
    assert.ok(
      hemoPdfStale.includes(encodePdfWinAnsiLiteral('5,5 a 8,5')),
      'PDF do Hemograma deve exibir referência de Eritrócitos/Hemácias mesmo quando reference_snapshot salvo era genérico'
    );
    assert.ok(
      hemoPdfStale.includes(encodePdfWinAnsiLiteral('12,0 a 18,0 g/dL')),
      'PDF do Hemograma deve exibir referência de Hemoglobina vinda de matched_references'
    );
    assert.ok(
      !hemoPdfStale.includes(encodePdfWinAnsiLiteral('literatura médico-veterinária vigente')),
      'PDF do Hemograma não deve exibir a frase genérica obsoleta quando há matched_references válidos'
    );

    // 23b. Painel Misto (000) com snapshot antigo só de Bioquímica, mas matched_references com [057] + Bioquímica
    const bioqRef23 = {
      id: 'ref-bioq-23',
      exam_id: 'exam-000-23',
      parameter_name: 'Bioquímica Check Up 1',
      species: 'Canino',
      gender: 'Ambos' as const,
      min_age_days: 0,
      max_age_days: 9125,
      reference_text_content: 'Ureia: 21 a 60 mg/dL | Creatinina: 0,5 a 1,5 mg/dL',
    };
    const bioqOnlySnapshot = 'Ureia: 21 a 60 mg/dL | Creatinina: 0,5 a 1,5 mg/dL';
    assert.strictEqual(
      resolveSideBySideReference('hemacias', 'Hemácias', bioqOnlySnapshot, [bioqRef23, hemoRefCanino]),
      '5,5 a 8,5 milhões/µL',
      'Painel Misto com snapshot antigo só de Bioquímica deve resolver Hemácias via matchedReferences herdado do [057]'
    );
    assert.strictEqual(
      resolveSideBySideReference('ureia', 'Ureia', bioqOnlySnapshot, [bioqRef23, hemoRefCanino]),
      '21 a 60 mg/dL',
      'Painel Misto deve continuar resolvendo Ureia normalmente'
    );

    const mixedExam23 = {
      ...hemoExam23,
      id: 'exam-000-23',
      code: '000',
      name: 'PAINEL CHECK UP 1',
      input_fields: [
        ...hemoExam23.input_fields,
        { id: 'f23-6', exam_id: 'exam-000-23', field_name: 'ureia', field_label: 'Ureia', field_type: 'number' as const, is_required: false, unit: 'mg/dL', display_order: 6, options: [] },
        { id: 'f23-7', exam_id: 'exam-000-23', field_name: 'creatinina', field_label: 'Creatinina', field_type: 'number' as const, is_required: false, unit: 'mg/dL', display_order: 7, options: [] },
      ],
    };
    const mixedRes23 = {
      ...hemoResStale,
      id: 'res-mixed-23',
      exam_id: mixedExam23.id,
      exam: mixedExam23,
      dynamic_content: {
        hemacias: '6,8',
        hemoglobina: '15,1',
        hematocrito: '44',
        ureia: '35',
        creatinina: '1,0',
      },
      reference_snapshot: bioqOnlySnapshot,
      matched_references: [bioqRef23, hemoRefCanino],
    };
    const mixedPdf23 = buildOrderPdfBuffer(
      { ...baseOrder23, results: [mixedRes23] },
      mixedRes23.id,
      undefined,
      defaultTpl23
    ).toString('latin1');
    assert.ok(
      mixedPdf23.includes(encodePdfWinAnsiLiteral('5,5 a 8,5')) &&
        mixedPdf23.includes(encodePdfWinAnsiLiteral('21 a 60 mg/dL')),
      'PDF do Painel Misto deve exibir tanto referências do Hemograma quanto da Bioquímica'
    );

    // 23c. Normalização de espécie ('canina' <-> 'Canino', 'felina' <-> 'Felino', 'Geral') e sexo ('ambos', 'M' <-> 'Macho', 'F' <-> 'Fêmea')
    const normRefs = [
      {
        id: 'ref-norm-canino-m',
        exam_id: 'exam-norm-1',
        parameter_name: 'Ref Canino Macho',
        species: 'Canino',
        gender: 'Macho' as any,
        min_age_days: 0,
        max_age_days: 9125,
        reference_text_content: 'Eritrócitos: 5,5 a 8,5 milhões/µL',
      },
      {
        id: 'ref-norm-felino-f',
        exam_id: 'exam-norm-1',
        parameter_name: 'Ref Felino Fêmea',
        species: 'Felino',
        gender: 'Fêmea' as any,
        min_age_days: 0,
        max_age_days: 9125,
        reference_text_content: 'Eritrócitos: 5,0 a 10,0 milhões/µL',
      },
      {
        id: 'ref-norm-geral-ambos',
        exam_id: 'exam-norm-2',
        parameter_name: 'Ref Geral',
        species: 'Geral',
        gender: 'ambos' as any,
        min_age_days: 0,
        max_age_days: 9125,
        reference_text_content: 'Glicose: 70 a 110 mg/dL',
      },
    ];
    const matchedCaninaM = refResolver23.resolveReferencesForPatient(
      normRefs,
      'exam-norm-1',
      'Canina',
      'M',
      730
    );
    assert.strictEqual(matchedCaninaM.length, 1, 'Espécie "Canina" + sexo "M" deve casar com "Canino" + "Macho"');
    assert.strictEqual(matchedCaninaM[0].id, 'ref-norm-canino-m');

    const matchedFelinaF = refResolver23.resolveReferencesForPatient(
      normRefs,
      'exam-norm-1',
      'felina',
      'F',
      730
    );
    assert.strictEqual(matchedFelinaF.length, 1, 'Espécie "felina" + sexo "F" deve casar com "Felino" + "Fêmea"');
    assert.strictEqual(matchedFelinaF[0].id, 'ref-norm-felino-f');

    const matchedGeral = refResolver23.resolveReferencesForPatient(
      normRefs,
      'exam-norm-2',
      'Canino',
      'F',
      730
    );
    assert.strictEqual(matchedGeral.length, 1, 'Espécie "Geral" + sexo "ambos" (minúsculo) deve casar');
    assert.strictEqual(matchedGeral[0].id, 'ref-norm-geral-ambos');

    console.log('✅ [23/23] Unit Test: Precedência matched_references no Hemograma/Painel Misto + normalização espécie/sexo');
  }

  // =========================================================================
  // 24. ROUND 13: getNextProtocolCode() leve em createOrder + geração imediata de etiquetas
  // =========================================================================
  {
    const nextProto = await repo.getNextProtocolCode();
    assert.ok(/^VET-2026-\d{4,}$/.test(nextProto), 'getNextProtocolCode deve retornar formato VET-2026-XXXX');

    const allExams24 = await examUC.listExams();
    const hemo057 = allExams24.find((e) => e.code === '057') || allExams24[0];
    const allOrders24 = await orderUC.listOrders();
    const createdOrd24 = await orderUC.createOrder({
      vet_id: allOrders24[0].vet_id,
      patient_id: allOrders24[0].patient_id,
      exam_ids: [hemo057.id],
      notes: 'Teste Round 13 protocolo leve e etiquetas',
    });

    assert.strictEqual(
      createdOrd24.protocol_code,
      nextProto,
      'createOrder deve usar o protocolo sequencial gerado por getNextProtocolCode()'
    );
    assert.ok(
      (createdOrd24.results || []).length === 1 && createdOrd24.results![0].exam?.code === hemo057.code,
      'createOrder deve retornar pedido hidratado com exam para exibição e etiquetas imediatas'
    );

    const labels24 = await orderUC.generateOrderLabels(createdOrd24.id);
    assert.ok(
      labels24.total_labels >= 1 && labels24.labels[0].exam_code === hemo057.code,
      'generateOrderLabels deve gerar etiquetas imediatamente após createOrder com código/nome do exame'
    );

    console.log('✅ [24/24] Unit Test: getNextProtocolCode() leve em createOrder + geração imediata de etiquetas');
  }

  // =========================================================================
  // 25. ROUND 14: Check Up 2 (001) Albumina ≠ Glicose, Check Up Geral (002) Proteína Total/Glicose,
  //     Painel Tireoidiano (028) T4 Livre/T4 Total/TSH e Cultura Aeróbios/Anaeróbios (140) em 2 seções
  // =========================================================================
  {
    const refResolver25 = new ReferenceResolverService();
    const renderer25 = new ReportRendererService();
    const allExams25 = await examUC.listExams();
    const allOrders25 = await orderUC.listOrders();
    const baseOrder25 = allOrders25[0];
    const defaultTpl25 = await repo.getDefaultReportTemplate();

    const exam001 = allExams25.find((e) => e.code === '001')!;
    const exam002 = allExams25.find((e) => e.code === '002')!;
    const examGlicose = allExams25.find((e) => /glicose/i.test(e.name) && !/painel|perfil/i.test(e.name))!;
    const examProtTotal = allExams25.find((e) => /prote[ií]na\s+total$/i.test(e.name.trim()))!;
    const examAlbumina = allExams25.find((e) => /^albumina$/i.test(e.name.trim()))!;

    // 25a. Check Up 2 (001): Albumina NÃO pode puxar referência de Glicose de outro painel composto
    const refs25 = [
      {
        id: 'ref-25-diabetes-panel',
        exam_id: allExams25.find((e) => /diabetes/i.test(e.name))?.id || 'exam-panel-other',
        parameter_name: '',
        species: 'Canino',
        gender: 'Ambos' as const,
        min_age_days: 0,
        max_age_days: 9125,
        reference_text_content: '70 - 110 mg/dL',
      },
      {
        id: 'ref-25-glicose',
        exam_id: examGlicose.id,
        parameter_name: 'GLICOSE/GLICEMIA',
        species: 'Canino',
        gender: 'Ambos' as const,
        min_age_days: 365,
        max_age_days: 9125,
        reference_text_content: '65 - 118 mg/dL',
      },
      {
        id: 'ref-25-prot-total',
        exam_id: examProtTotal.id,
        parameter_name: 'PROTEÍNA TOTAL',
        species: 'Canino',
        gender: 'Ambos' as const,
        min_age_days: 0,
        max_age_days: 9125,
        reference_text_content: '5,4 - 7,5 g/dL',
      },
      {
        id: 'ref-25-albumina',
        exam_id: examAlbumina.id,
        parameter_name: 'ALBUMINA',
        species: 'Canino',
        gender: 'Ambos' as const,
        min_age_days: 0,
        max_age_days: 9125,
        reference_text_content: '2,6 - 3,3 g/dL',
      },
    ];

    const resolved001 = refResolver25.resolveReferencesForPatient(
      refs25,
      exam001.id,
      'Canino',
      'M',
      730,
      { inputFields: exam001.input_fields, allExams: allExams25 }
    );
    const snap001 = refResolver25.buildReferenceSnapshotText(resolved001);
    assert.strictEqual(
      resolveSideBySideReference('albumina', 'Albumina', snap001, resolved001),
      '2,6 - 3,3 g/dL',
      'Check Up 2 (001): Albumina deve puxar apenas sua própria referência e nunca a de Glicose'
    );
    assert.strictEqual(
      resolveSideBySideReference('glicose', 'Glicose', snap001, resolved001),
      '65 - 118 mg/dL',
      'Check Up 2 (001): Glicose deve casar com GLICOSE/GLICEMIA'
    );

    // 25b. Check Up Geral (002): Proteína Total e Glicose (mesmo para filhote via fallback mesma espécie)
    const resolved002 = refResolver25.resolveReferencesForPatient(
      refs25,
      exam002.id,
      'Canino',
      'F',
      180,
      { inputFields: exam002.input_fields, allExams: allExams25 }
    );
    const snap002 = refResolver25.buildReferenceSnapshotText(resolved002);
    assert.strictEqual(
      resolveSideBySideReference('proteinas_totais', 'Proteína Total', snap002, resolved002),
      '5,4 - 7,5 g/dL',
      'Check Up Geral (002): Proteína Total deve herdar referência de PROTEÍNA TOTAL'
    );
    assert.strictEqual(
      resolveSideBySideReference('glicose', 'Glicose', snap002, resolved002),
      '65 - 118 mg/dL',
      'Check Up Geral (002): Glicose deve herdar referência de GLICOSE/GLICEMIA (com fallback mesma espécie)'
    );

    // 25c. Painel Tireoidiano Completo (028): T4 Livre, TSH Canino e T4 Total sem cruzamento
    const ref028Inline =
      'T4 Livre: 0,60 - 3,0 ng/dL TSH Canino: 0,10 - 0,60 ng/mL\nT4 Total: 1,0 - 4,0 ug/dL';
    assert.strictEqual(
      resolveSideBySideReference('t4_livre', 'T4 Livre', ref028Inline),
      '0,60 - 3,0 ng/dL',
      'Painel 028: T4 Livre deve casar exatamente com sua faixa (sem confundir com T4 Total)'
    );
    assert.strictEqual(
      resolveSideBySideReference('t4_total', 'T4 Total', ref028Inline),
      '1,0 - 4,0 ug/dL',
      'Painel 028: T4 Total deve casar exatamente com sua faixa'
    );
    assert.strictEqual(
      resolveSideBySideReference('tsh', 'TSH', ref028Inline),
      '0,10 - 0,60 ng/mL',
      'Painel 028: TSH deve casar exatamente com TSH Canino'
    );

    const ref028Multiline = 'T4 Livre\n0,60 - 3,0 ng/dL\nT4 Total\n1,0 - 4,0 ug/dL';
    assert.strictEqual(
      resolveSideBySideReference('t4_livre', 'T4 Livre', ref028Multiline),
      '0,60 - 3,0 ng/dL',
      'Painel 028: rótulo standalone com dígito ("T4 Livre") em linha separada deve mesclar corretamente com a faixa'
    );

    // 25d. Cultura de Aeróbios e Anaeróbios (140): 2 seções separadas no HTML e no PDF nativo
    const exam140 = allExams25.find((e) => e.code === '140')!;
    assert.ok(
      (exam140.input_fields || []).some((f) => f.field_name.startsWith('aerobios_')) &&
        (exam140.input_fields || []).some((f) => f.field_name.startsWith('anaerobios_')),
      'Exame 140 deve possuir campos padronizados aerobios_* e anaerobios_*'
    );
    const cultureResult140 = {
      ...baseOrder25.results![0],
      id: 'res-cultura-140-25',
      exam_id: exam140.id,
      exam: exam140,
      rich_report_html: null,
      dynamic_content: {
        aerobios_crescimento: 'Positivo (> 100.000 UFC/mL)',
        aerobios_agente_isolado: 'Staphylococcus pseudintermedius',
        aerobios_antibiograma_sensivel: 'Amoxicilina + Clavulanato, Cefalexina',
        aerobios_antibiograma_resistente: 'Penicilina G',
        anaerobios_crescimento: 'Positivo (Crescimento em meio de cultivo)',
        anaerobios_agente_isolado: 'Bacteroides fragilis',
        anaerobios_antibiograma_sensivel: 'Metronidazol, Clindamicina',
        nota_tecnica: 'Amostra processada em aerobiose e anaerobiose estrita.',
      },
      reference_snapshot: '',
      matched_references: [],
    };
    const cultureHtml140 = renderer25.renderExamResultHtml({
      template: defaultTpl25,
      order: baseOrder25,
      patient: baseOrder25.patient!,
      vet: baseOrder25.vet!,
      exam: exam140,
      result: cultureResult140,
    });
    assert.ok(
      cultureHtml140.includes('CULTURA DE AERÓBIOS') &&
        cultureHtml140.includes('CULTURA DE ANAERÓBIOS') &&
        cultureHtml140.includes('Staphylococcus pseudintermedius') &&
        cultureHtml140.includes('Bacteroides fragilis'),
      'HTML do exame 140 deve renderizar as duas seções separadas (CULTURA DE AERÓBIOS e CULTURA DE ANAERÓBIOS)'
    );

    const culturePdf140 = buildOrderPdfBuffer(
      { ...baseOrder25, results: [cultureResult140] },
      cultureResult140.id,
      undefined,
      defaultTpl25
    ).toString('latin1');
    assert.ok(
      culturePdf140.includes(encodePdfWinAnsiLiteral('CULTURA DE AERÓBIOS')) &&
        culturePdf140.includes(encodePdfWinAnsiLiteral('CULTURA DE ANAERÓBIOS')) &&
        culturePdf140.includes('Staphylococcus pseudintermedius') &&
        culturePdf140.includes('Bacteroides fragilis'),
      'PDF nativo do exame 140 deve renderizar as duas seções separadas (CULTURA DE AERÓBIOS e CULTURA DE ANAERÓBIOS)'
    );

    console.log('✅ [25/25] Unit Test: Check Up 2 (001), Check Up Geral (002), Tireoidiano (028) e Cultura Aeróbios/Anaeróbios (140)');
  }

  // =========================================================================
  // 26. ONDA 1 + ONDA 2: Cache TTL + Invalidação, Faturas diretas, Paginação em listOrders
  //     e Offload de Anexos Base64 + Content-Type / Path Traversal Guard
  // =========================================================================
  {
    // 26a. Cache TTL em listExams + invalidação automática em create/update/delete
    const examsBeforeCache = await repo.listExams();
    const examsCachedRef = await repo.listExams();
    assert.strictEqual(
      examsBeforeCache,
      examsCachedRef,
      'Segunda chamada imediata de listExams() deve retornar referência do cache TTL'
    );
    const createdCachedExam = await repo.createExam({
      code: 'TST-CACHE-26',
      name: 'Exame Teste Cache TTL',
      section: 'Bioquímica',
      delivery_days: 1,
      tube_type: 'Tubo Amarelo',
      label_qty: 1,
      base_price: 55,
      material: 'Soro',
      reference_template_id: null,
    });
    const examsAfterCreate = await repo.listExams();
    assert.notStrictEqual(
      examsAfterCreate,
      examsCachedRef,
      'createExam() deve invalidar o cache TTL de listExams()'
    );
    assert.ok(
      examsAfterCreate.some((e) => e.id === createdCachedExam.id),
      'listExams() após createExam() deve incluir o novo exame'
    );
    await repo.updateExam(createdCachedExam.id, { name: 'Exame Teste Cache Atualizado' });
    const examsAfterUpdate = await repo.listExams();
    assert.strictEqual(
      examsAfterUpdate.find((e) => e.id === createdCachedExam.id)?.name,
      'Exame Teste Cache Atualizado',
      'updateExam() deve invalidar cache TTL e refletir alteração'
    );
    await repo.deleteExam(createdCachedExam.id);
    const examsAfterDelete = await repo.listExams();
    assert.ok(
      !examsAfterDelete.some((e) => e.id === createdCachedExam.id),
      'deleteExam() deve invalidar cache TTL e remover o exame'
    );

    // 26b. Faturas (listInvoices, findInvoiceById, createInvoice, markInvoiceAsPaid, cancelInvoice)
    const allOrders26 = await orderUC.listOrders();
    const unbilledOrder26 = allOrders26.find(
      (o) => !o.invoice_id || o.payment_status === 'nao_faturado'
    );
    assert.ok(unbilledOrder26, 'Deve existir ao menos 1 atendimento não faturado para teste de fatura');
    const createdInv26 = await repo.createInvoice({
      vet_id: unbilledOrder26!.vet_id,
      order_ids: [unbilledOrder26!.id],
      reference_month: '2026-12',
      discount_percent: 10,
      discount_reason: 'Convênio teste',
    });
    const fetchedInv26 = await repo.findInvoiceById(createdInv26.id);
    assert.ok(fetchedInv26 && fetchedInv26.id === createdInv26.id, 'findInvoiceById deve localizar fatura criada');
    assert.strictEqual(fetchedInv26!.orders_count, 1, 'Fatura deve ter 1 atendimento vinculado');
    const invList26 = await repo.listInvoices({ vet_id: unbilledOrder26!.vet_id });
    assert.ok(
      invList26.some((i) => i.id === createdInv26.id),
      'listInvoices deve listar a fatura recém-criada sem chamar listOrders()'
    );
    const paidInv26 = await repo.markInvoiceAsPaid(createdInv26.id);
    assert.strictEqual(paidInv26.status, 'pago', 'markInvoiceAsPaid deve marcar fatura como paga');
    const cancelledInv26 = await repo.cancelInvoice(createdInv26.id);
    assert.strictEqual(cancelledInv26.status, 'cancelado', 'cancelInvoice deve cancelar fatura e desvincular pedidos');
    assert.strictEqual(cancelledInv26.orders_count, 0, 'Fatura cancelada deve ter 0 pedidos vinculados');

    // 26c. Paginação opcional em listOrders (limit + offset)
    const page1 = await orderUC.listOrders({ limit: 2, offset: 0 });
    const page2 = await orderUC.listOrders({ limit: 2, offset: 1 });
    assert.ok(page1.length <= 2, 'listOrders com limit=2 deve retornar no máximo 2 pedidos');
    if (allOrders26.length >= 2) {
      assert.strictEqual(page1.length, 2, 'listOrders com limit=2 deve retornar exatamente 2 pedidos quando há >=2');
      assert.strictEqual(
        page2[0]?.id,
        page1[1]?.id,
        'listOrders com offset=1 deve deslocar corretamente a janela de resultados'
      );
    }

    // 26d. Onda 2: uploadAttachmentToStorage (fallback seguro + passthrough HTTP) + Content-Type + Path Traversal
    assert.strictEqual(getContentTypeForStoragePath('anexos/VET-2026-0001/a.pdf'), 'application/pdf');
    assert.strictEqual(getContentTypeForStoragePath('anexos/VET-2026-0001/a.png'), 'image/png');
    assert.strictEqual(getContentTypeForStoragePath('anexos/VET-2026-0001/a.jpg'), 'image/jpeg');
    assert.strictEqual(getContentTypeForStoragePath('anexos/VET-2026-0001/a.jpeg'), 'image/jpeg');
    assert.strictEqual(getContentTypeForStoragePath('anexos/VET-2026-0001/a.webp'), 'image/webp');

    const httpAtt = await uploadAttachmentToStorage('VET-2026-0001', 'res-1', {
      id: 'att-http',
      name: 'laudo.pdf',
      type: 'pdf',
      url: 'https://blob.vercel-storage.com/anexos/laudo.pdf',
    });
    assert.strictEqual(
      httpAtt.url,
      'https://blob.vercel-storage.com/anexos/laudo.pdf',
      'Anexo que já é URL HTTP não deve ser alterado por uploadAttachmentToStorage'
    );

    const tinyPdfDataUrl = `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64')}`;
    const localAtt = await uploadAttachmentToStorage('VET-2026-0001', 'res-1', {
      id: 'att-b64',
      name: 'complementar.pdf',
      type: 'pdf',
      url: tinyPdfDataUrl,
    });
    assert.ok(
      typeof localAtt.url === 'string' && localAtt.url.length > 0,
      'uploadAttachmentToStorage deve retornar URL válida (Blob/Storage ou fallback seguro data URL)'
    );

    const traversalRes = await invokeApp(
      'GET',
      `/public/pdfs?path=${encodeURIComponent('anexos/../etc/passwd')}`
    );
    assert.strictEqual(
      traversalRes.status,
      400,
      'Endpoint /api/v1/public/pdfs deve bloquear path traversal (..) com HTTP 400'
    );

    console.log('✅ [26/26] Unit Test: Onda 1 + Onda 2 (Cache TTL, Faturas diretas, Paginação listOrders, Offload Anexos & Guard)');
  }

  console.log('\n🎉 TODOS OS 26 GRUPOS DE TESTES UNITÁRIOS PASSARAM!');
}

runCrudUnitTests().catch((err) => {
  console.error('❌ Falha nos testes unitários:', err);
  process.exit(1);
});
