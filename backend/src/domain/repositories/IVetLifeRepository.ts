import {
  CollectionRequest,
  Exam,
  ExamInputField,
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
} from '../entities';

export interface IUserRepository {
  findUserByEmail(email: string): Promise<User | null>;
  findUserById(id: string): Promise<User | null>;
  listUsers(): Promise<User[]>;
  createUser(data: Omit<User, 'id' | 'created_at'>): Promise<User>;
  updateUser(id: string, data: Partial<User>): Promise<User>;
  deleteUser(id: string): Promise<void>;
}

export interface IExamRepository {
  listExams(): Promise<Exam[]>;
  findExamById(id: string): Promise<Exam | null>;
  findExamByCode(code: string): Promise<Exam | null>;
  createExam(data: Omit<Exam, 'id' | 'created_at'>): Promise<Exam>;
  updateExam(id: string, data: Partial<Exam>): Promise<Exam>;
  deleteExam(id: string): Promise<void>;
  listExamInputFields(examId: string): Promise<ExamInputField[]>;
  saveExamInputFields(
    examId: string,
    fields: Array<Omit<ExamInputField, 'id' | 'exam_id'> & { id?: string }>
  ): Promise<ExamInputField[]>;
  addExamInputField(
    examId: string,
    field: Omit<ExamInputField, 'id' | 'exam_id'>
  ): Promise<ExamInputField>;
  deleteExamInputField(examId: string, fieldId: string): Promise<void>;
}

export interface IPriceTableRepository {
  listPriceTables(): Promise<PriceTable[]>;
  findPriceTableById(id: string): Promise<PriceTable | null>;
  createPriceTable(
    data: Omit<PriceTable, 'id' | 'created_at' | 'prices'>,
    prices: Array<{ exam_id: string; price: number }>
  ): Promise<PriceTable>;
  updatePriceTable(
    id: string,
    data: Partial<Omit<PriceTable, 'id' | 'created_at' | 'prices'>>,
    prices?: Array<{ exam_id: string; price: number }>
  ): Promise<PriceTable>;
  deletePriceTable(id: string): Promise<void>;
  listExamPrices(priceTableId: string): Promise<ExamPrice[]>;
}

export interface IReferenceRepository {
  listExamReferences(filters?: {
    exam_id?: string;
    species?: string;
  }): Promise<ExamReference[]>;
  createExamReference(data: Omit<ExamReference, 'id'>): Promise<ExamReference>;
  updateExamReference(id: string, data: Partial<ExamReference>): Promise<ExamReference>;
  deleteExamReference(id: string): Promise<void>;
}

export interface IReportTemplateRepository {
  listReportTemplates(): Promise<ReportTemplate[]>;
  findReportTemplateById(id: string): Promise<ReportTemplate | null>;
  getDefaultReportTemplate(): Promise<ReportTemplate>;
  createReportTemplate(
    data: Omit<ReportTemplate, 'id' | 'created_at'>
  ): Promise<ReportTemplate>;
  updateReportTemplate(
    id: string,
    data: Partial<Omit<ReportTemplate, 'id' | 'created_at'>>
  ): Promise<ReportTemplate>;
  deleteReportTemplate(id: string): Promise<void>;
}

export interface IPatientRepository {
  listPatients(): Promise<Patient[]>;
  findPatientById(id: string): Promise<Patient | null>;
  createPatient(data: Omit<Patient, 'id' | 'created_at'>): Promise<Patient>;
  updatePatient(id: string, data: Partial<Patient>): Promise<Patient>;
  deletePatient(id: string): Promise<void>;
}

export interface IVetRepository {
  listVets(): Promise<Vet[]>;
  findVetById(id: string): Promise<Vet | null>;
  findVetByEmail(email: string): Promise<Vet | null>;
  findVetByEmailAndCrmv(email: string, crmv: string): Promise<Vet | null>;
  createVet(data: Omit<Vet, 'id' | 'created_at'>): Promise<Vet>;
  updateVet(id: string, data: Partial<Vet>): Promise<Vet>;
  deleteVet(id: string): Promise<void>;
}

export interface IOrderRepository {
  listOrders(filters?: {
    status?: string;
    vet_id?: string;
    patient_id?: string;
    search?: string;
    limit?: number;
    offset?: number;
  }): Promise<Order[]>;
  findOrderById(id: string): Promise<Order | null>;
  findOrderByProtocolCode(protocolCode: string): Promise<Order | null>;
  getNextProtocolCode(): Promise<string>;
  createOrder(
    orderData: Omit<Order, 'id' | 'created_at' | 'results' | 'patient' | 'vet'>,
    resultsData: Array<Omit<ExamResult, 'id' | 'order_id'>>
  ): Promise<Order>;
  updateOrder(
    orderId: string,
    orderData: Partial<Omit<Order, 'id' | 'created_at' | 'results' | 'patient' | 'vet'>>,
    resultsData?: Array<Omit<ExamResult, 'id' | 'order_id'>>
  ): Promise<Order>;
  deleteOrder(orderId: string): Promise<void>;
  updateOrderStatus(
    orderId: string,
    status: Order['status'],
    notes?: string,
    pdfUrl?: string | null
  ): Promise<Order>;
  updateExamResult(
    orderId: string,
    resultId: string,
    data: Partial<ExamResult>
  ): Promise<ExamResult>;
}

export interface ICollectionRequestRepository {
  listCollectionRequests(): Promise<CollectionRequest[]>;
  findCollectionRequestById(id: string): Promise<CollectionRequest | null>;
  createCollectionRequest(
    data: Omit<CollectionRequest, 'id' | 'created_at' | 'status'> & {
      status?: CollectionRequest['status'];
    }
  ): Promise<CollectionRequest>;
  updateCollectionRequestStatus(
    id: string,
    status: CollectionRequest['status'],
    scheduledDate?: string,
    scheduledTime?: string
  ): Promise<CollectionRequest>;
  updateCollectionRequest(
    id: string,
    data: Partial<Omit<CollectionRequest, 'id' | 'created_at'>>
  ): Promise<CollectionRequest>;
  deleteCollectionRequest(id: string): Promise<void>;
}

export interface IInvoiceRepository {
  listInvoices(filters?: { vet_id?: string; status?: string }): Promise<Invoice[]>;
  findInvoiceById(id: string): Promise<Invoice | null>;
  createInvoice(data: {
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
  }): Promise<Invoice>;
  updateInvoiceBoleto(
    invoiceId: string,
    boletoFilename: string,
    boletoPdfUrl: string | null
  ): Promise<Invoice>;
  markInvoiceAsPaid(invoiceId: string, paidAt?: string): Promise<Invoice>;
  cancelInvoice(invoiceId: string): Promise<Invoice>;
}

export interface IQuoteRepository {
  listQuotes(filters?: { status?: string; vet_id?: string; search?: string }): Promise<Quote[]>;
  findQuoteById(id: string): Promise<Quote | null>;
  getNextQuoteNumber(): Promise<string>;
  createQuote(
    quoteData: Omit<Quote, 'id' | 'created_at' | 'updated_at' | 'items' | 'vet' | 'price_table_name'>,
    itemsData: Array<Omit<QuoteItem, 'id' | 'quote_id' | 'created_at'>>
  ): Promise<Quote>;
  updateQuote(
    id: string,
    data: Partial<Pick<Quote, 'status' | 'notes' | 'valid_until' | 'converted_order_id' | 'pdf_url'>>
  ): Promise<Quote>;
  deleteQuote(id: string): Promise<void>;
}

export interface ISignatureRepository {
  listSignatures(activeOnly?: boolean): Promise<Signature[]>;
  findSignatureById(id: string): Promise<Signature | null>;
  createSignature(data: Omit<Signature, 'id' | 'created_at'>): Promise<Signature>;
  updateSignature(
    id: string,
    data: Partial<Omit<Signature, 'id' | 'created_at'>>
  ): Promise<Signature>;
  deleteSignature(id: string): Promise<void>;
}

export interface IVetLifeRepository
  extends IUserRepository,
    IExamRepository,
    IPriceTableRepository,
    IReferenceRepository,
    IReportTemplateRepository,
    IPatientRepository,
    IVetRepository,
    IOrderRepository,
    ICollectionRequestRepository,
    IInvoiceRepository,
    IQuoteRepository,
    ISignatureRepository {
  getStorageMode(): 'supabase' | 'in-memory-seeded';
}
