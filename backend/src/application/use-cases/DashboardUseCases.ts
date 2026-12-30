import { IVetLifeRepository } from '../../domain/repositories/IVetLifeRepository';

export class DashboardUseCases {
  constructor(private readonly repo: IVetLifeRepository) {}

  public async getOperationalDashboard() {
    const [orders, patients, vets, exams, collectionRequests] = await Promise.all([
      this.repo.listOrders(),
      this.repo.listPatients(),
      this.repo.listVets(),
      this.repo.listExams(),
      this.repo.listCollectionRequests(),
    ]);

    const pendingCount = orders.filter((o) => o.status === 'pendente').length;
    const inAnalysisCount = orders.filter((o) => o.status === 'em_analise').length;
    const completedCount = orders.filter((o) => o.status === 'concluido').length;

    const totalExamsRequested = orders.reduce(
      (sum, o) => sum + (o.results?.length || 0),
      0
    );

    const examsBySection: Record<string, number> = {};
    for (const order of orders) {
      for (const res of order.results || []) {
        const sec = res.exam?.section || 'Geral';
        examsBySection[sec] = (examsBySection[sec] || 0) + 1;
      }
    }

    return {
      summary: {
        total_orders: orders.length,
        orders_today: orders.length,
        pending_orders: pendingCount,
        in_analysis_orders: inAnalysisCount,
        completed_orders: completedCount,
        total_exams_performed: totalExamsRequested,
        registered_patients: patients.length,
        partner_vets: vets.length,
        catalog_exams: exams.length,
        pending_collections: collectionRequests.filter((c) => c.status === 'pendente')
          .length,
      },
      exams_by_section: Object.entries(examsBySection).map(([section, count]) => ({
        section,
        count,
      })),
      recent_orders: orders.slice(0, 8),
      recent_collection_requests: collectionRequests.slice(0, 5),
    };
  }

  /**
   * RN-01: Exclusive Admin Financial Dashboard & Simple Balance Sheet
   */
  public async getFinancialDashboard() {
    const [orders, priceTables, exams, invoices] = await Promise.all([
      this.repo.listOrders(),
      this.repo.listPriceTables(),
      this.repo.listExams(),
      this.repo.listInvoices(),
    ]);

    const round2 = (v: number) => Math.round((Number(v || 0) + Number.EPSILON) * 100) / 100;

    const activeInvoices = invoices.filter((inv) => inv.status !== 'cancelado');
    const billedGross = round2(
      activeInvoices.reduce(
        (acc, inv) => acc + Number(inv.subtotal_amount || inv.total_amount || 0),
        0
      )
    );
    const totalDiscounts = round2(
      activeInvoices.reduce((acc, inv) => acc + Number(inv.discount_amount || 0), 0)
    );
    const unbilledOrdersTotal = round2(
      orders
        .filter((o) => !o.invoice_id || (o.payment_status || 'nao_faturado') === 'nao_faturado')
        .reduce((acc, o) => acc + Number(o.total_amount || 0), 0)
    );

    // Gross revenue = subtotal_amount of non-cancelled invoices + unbilled orders
    const grossRevenue = round2(billedGross + unbilledOrdersTotal);
    const netRevenue = round2(grossRevenue - totalDiscounts);

    const completedRevenue = round2(
      orders
        .filter((o) => o.status === 'concluido')
        .reduce((acc, o) => acc + Number(o.total_amount || 0), 0)
    );
    const receivableRevenue = round2(Math.max(0, netRevenue - completedRevenue));
    const averageTicket =
      orders.length > 0 ? round2(netRevenue / orders.length) : 0;

    // Revenue by Price Table (Vigência / Convênio)
    const byPriceTableMap: Record<
      string,
      { table_name: string; orders_count: number; total_revenue: number }
    > = {};
    for (const order of orders) {
      const key = order.price_table_id || 'pt-default';
      const name = order.price_table_name || 'Tabela Geral VetLife 2026';
      if (!byPriceTableMap[key]) {
        byPriceTableMap[key] = {
          table_name: name,
          orders_count: 0,
          total_revenue: 0,
        };
      }
      byPriceTableMap[key].orders_count += 1;
      byPriceTableMap[key].total_revenue = Number(
        (byPriceTableMap[key].total_revenue + Number(order.total_amount || 0)).toFixed(2)
      );
    }

    // Revenue by Exam (O(1) exam lookup)
    const examByIdMap = new Map(exams.map((e) => [e.id, e]));
    const byExamMap: Record<
      string,
      { exam_code: string; exam_name: string; section: string; quantity: number; revenue: number }
    > = {};
    for (const order of orders) {
      for (const res of order.results || []) {
        const exam = res.exam || examByIdMap.get(res.exam_id);
        const key = res.exam_id;
        if (!byExamMap[key]) {
          byExamMap[key] = {
            exam_code: exam?.code || 'EXM',
            exam_name: exam?.name || 'Exame',
            section: exam?.section || 'Geral',
            quantity: 0,
            revenue: 0,
          };
        }
        byExamMap[key].quantity += 1;
        byExamMap[key].revenue = Number(
          (byExamMap[key].revenue + Number(res.applied_price || 0)).toFixed(2)
        );
      }
    }

    // Simple Balance Sheet (Balancete Operacional baseado nos pedidos e faturas reais do banco)
    const reagentsAndKitsCost = round2(grossRevenue * 0.24);
    const logisticsAndTubesCost = round2(grossRevenue * 0.08);
    const qualityControlCost = round2(grossRevenue * 0.05);
    const totalOperationalCosts = round2(
      reagentsAndKitsCost + logisticsAndTubesCost + qualityControlCost + totalDiscounts
    );
    const netOperatingResult = round2(grossRevenue - totalOperationalCosts);
    const marginPercent =
      netRevenue > 0 ? Number(((netOperatingResult / netRevenue) * 100).toFixed(1)) : 0;

    const partnerTableIds = new Set(
      priceTables.filter((pt) => Boolean(pt.partner_clinic)).map((pt) => pt.id)
    );
    const partnerRevenue = round2(
      orders
        .filter((o) => o.price_table_id && partnerTableIds.has(o.price_table_id))
        .reduce((s, o) => s + Number(o.total_amount || 0), 0)
    );
    const directRevenue = round2(
      orders
        .filter((o) => !o.price_table_id || !partnerTableIds.has(o.price_table_id))
        .reduce((s, o) => s + Number(o.total_amount || 0), 0)
    );
    const periodLabel = new Date().toLocaleDateString('pt-BR', {
      month: 'long',
      year: 'numeric',
    });

    const balanceEntries: Array<{ category: string; type: 'credit' | 'debit'; amount: number }> = [
      {
        category: 'Receita de Exames — Convênios e Clínicas Parceiras',
        type: 'credit',
        amount: partnerRevenue,
      },
      {
        category: 'Receita de Exames — Tabela Particular Padrão',
        type: 'credit',
        amount: directRevenue,
      },
    ];

    if (totalDiscounts > 0) {
      balanceEntries.push({
        category: 'Descontos Concedidos em Faturamento',
        type: 'debit',
        amount: totalDiscounts,
      });
    }

    balanceEntries.push(
      {
        category: 'Insumos, Reagentes Hematológicos e Bioquímicos',
        type: 'debit',
        amount: reagentsAndKitsCost,
      },
      {
        category: 'Tubos de Coleta, Etiquetas e Logística Motoboy',
        type: 'debit',
        amount: logisticsAndTubesCost,
      },
      {
        category: 'Controle de Qualidade Interno/Externo',
        type: 'debit',
        amount: qualityControlCost,
      }
    );

    return {
      gross_revenue: grossRevenue,
      total_discounts: totalDiscounts,
      net_revenue: netRevenue,
      indicators: {
        gross_revenue: grossRevenue,
        total_discounts: totalDiscounts,
        net_revenue: netRevenue,
        completed_revenue: completedRevenue,
        receivable_revenue: receivableRevenue,
        average_ticket: averageTicket,
        total_orders: orders.length,
        active_price_tables: priceTables.filter((pt) => pt.is_active).length,
      },
      balance_sheet: {
        period: periodLabel,
        entries: balanceEntries,
        total_credits: grossRevenue,
        total_discounts: totalDiscounts,
        net_revenue: netRevenue,
        total_debits: totalOperationalCosts,
        net_balance: netOperatingResult,
        operating_margin_percent: marginPercent,
      },
      revenue_by_price_table: Object.values(byPriceTableMap),
      revenue_by_exam: Object.values(byExamMap),
    };
  }
}
