import { Customer, DrilldownQuery, FollowTask, PaymentOrder, ReportDrilldownResult, ReportEvidenceItem, ReportResponsibilityChain } from '../types';
import { twentyFiveGenerateReportMetrics } from '../utils/report';
import { dedupeFollowTasks } from '../utils/taskEngine';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { getDemoRuntime, scopeCustomersForUser } from './demoRuntime';
import { wait } from './timing';

type DemoDB = Awaited<ReturnType<typeof getDemoRuntime>>['mockDB'];

const buildReportInput = (data: DemoDB) => ({
  customers: data.customers,
  tasks: dedupeFollowTasks(data.followTasks),
  interactions: data.interactions,
  orders: data.posOrders,
  templates: data.scriptTemplates,
  memberships: data.memberships,
  payments: data.paymentOrders,
  smsRecords: data.smsSendRecords,
  crmMembers: data.crmMembers,
  transfers: data.customerTransfers,
  stores: data.stores,
  users: data.users
});

function scopeReportDataByCustomers(data: DemoDB, customers: DemoDB['customers']): DemoDB {
  const customerIds = new Set(customers.map((item) => item.id));
  const storeIds = new Set(customers.map((item) => item.storeId));
  const salesIds = new Set(customers.map((item) => item.salesId).filter(Boolean));

  return {
    ...data,
    customers,
    followTasks: data.followTasks.filter((task) => customerIds.has(task.customerId)),
    interactions: data.interactions.filter((item) => customerIds.has(item.customerId)),
    posOrders: data.posOrders.filter((item) => customerIds.has(item.customerId)),
    memberships: data.memberships.filter((item) => customerIds.has(item.customerId)),
    paymentOrders: data.paymentOrders.filter((item) => customerIds.has(item.customerId)),
    smsSendRecords: data.smsSendRecords.filter((item) => customerIds.has(item.customerId)),
    crmMembers: data.crmMembers.filter((item) => customers.some((customer) => customer.memberId === item.memberNo || customer.phone === item.phone)),
    customerTransfers: data.customerTransfers.filter((item) => customerIds.has(item.customerId)),
    stores: data.stores.filter((item) => storeIds.has(item.id)),
    users: data.users.filter((item) => item.role !== 'sales' || salesIds.has(item.id))
  };
}

export async function getBossReport() {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<ReturnType<typeof twentyFiveGenerateReportMetrics>>('/api/reports/boss'));
  }
  const { mockDB } = await getDemoRuntime();
  return wait(twentyFiveGenerateReportMetrics(buildReportInput(mockDB)));
}

export async function getStoreReport(storeId: string) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<ReturnType<typeof twentyFiveGenerateReportMetrics>>(`/api/reports/store/${storeId}`));
  }
  const { mockDB } = await getDemoRuntime();
  const scoped = scopeReportDataByCustomers(mockDB, mockDB.customers.filter((item) => item.storeId === storeId));
  return wait(twentyFiveGenerateReportMetrics(buildReportInput(scoped)));
}

export async function getSalesReport(salesId: string) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<ReturnType<typeof twentyFiveGenerateReportMetrics>>(`/api/reports/sales/${salesId}`));
  }
  const { mockDB } = await getDemoRuntime();
  const scoped = scopeReportDataByCustomers(mockDB, mockDB.customers.filter((item) => item.salesId === salesId));
  return wait(twentyFiveGenerateReportMetrics(buildReportInput(scoped)));
}

export async function getRiskCustomers() {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<Customer[]>('/api/reports/risk-customers'));
  }
  const { mockDB, mockSession } = await getDemoRuntime();
  return wait(scopeCustomersForUser(mockDB.customers, mockSession.currentUser).filter((item) => item.riskLevel !== '低风险'));
}

export async function getSalesRanking() {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<ReturnType<typeof twentyFiveGenerateReportMetrics>['salesRanking']>('/api/reports/sales-ranking'));
  }
  const { mockDB, mockSession } = await getDemoRuntime();
  const scoped = scopeReportDataByCustomers(mockDB, scopeCustomersForUser(mockDB.customers, mockSession.currentUser));
  const report = twentyFiveGenerateReportMetrics(buildReportInput(scoped));
  return wait(report.salesRanking);
}

export async function getReportDrilldown(query: DrilldownQuery) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<ReportDrilldownResult>('/api/reports/drilldown', { query }));
  }
  const { mockDB, mockSession } = await getDemoRuntime();
  const scoped = scopeReportDataByCustomers(mockDB, scopeCustomersForUser(mockDB.customers, mockSession.currentUser));
  const customerIds = new Set(scoped.customers.map((customer) => customer.id));
  const items =
    query.scope === 'task'
      ? scoped.followTasks.filter((task) => query.metricKey !== 'overdue' || task.status === '已逾期')
      : query.scope === 'payment'
        ? scoped.paymentOrders.filter((payment) => customerIds.has(payment.customerId))
        : query.scope === 'customer'
        ? scoped.customers.filter((customer) => query.metricKey !== 'highRisk' || customer.riskLevel === '高风险')
          : [];
  const evidenceFor = (customerId?: string, taskId?: string, paymentId?: string) => {
    const evidence: ReportEvidenceItem[] = [
      ...mockDB.interactions
        .filter((item) => item.customerId === customerId && (!taskId || item.taskId === taskId))
        .slice(0, 2)
        .map((item) => ({ type: '互动记录' as const, id: item.id, time: item.createdAt, summary: item.summary, status: item.result })),
      ...mockDB.smsSendRecords
        .filter((item) => item.customerId === customerId)
        .slice(0, 1)
        .map((item) => ({ type: '短信' as const, id: item.id, time: item.createdAt, summary: item.content, status: item.status })),
      ...mockDB.ticNoteRecords
        .filter((item) => item.customerId === customerId)
        .slice(0, 1)
        .map((item) => ({ type: 'TicNote' as const, id: item.id, time: item.callTime, summary: item.summary, status: item.sentiment }))
    ];
    const audits = mockDB.operationAudits
      .filter((item) => item.targetId && [customerId, taskId, paymentId].includes(item.targetId))
      .slice(0, 3)
      .map((item) => ({ type: '审计' as const, id: item.id, time: item.createdAt, summary: `${item.action}：${item.summary}`, status: item.result }));
    return { evidence: evidence.slice(0, 5), audits };
  };
  const chainFromTask = (task: FollowTask): ReportResponsibilityChain => {
    const customer = mockDB.customers.find((item) => item.id === task.customerId);
    const sales = mockDB.users.find((item) => item.id === task.assignedSalesId);
    const store = mockDB.stores.find((item) => item.id === task.storeId);
    const evidence = evidenceFor(task.customerId, task.id);
    return {
      id: `demo-chain-task-${task.id}`,
      metricKey: query.metricKey,
      storeId: task.storeId,
      storeName: store?.name,
      salesId: task.assignedSalesId,
      salesName: sales?.name,
      customerId: customer?.id,
      customerName: customer?.name,
      customerVipLevel: customer?.vipLevel,
      customerRiskLevel: customer?.riskLevel,
      taskId: task.id,
      taskStatus: task.status,
      taskDueAt: task.dueAt,
      priority: task.priority,
      issue: task.status === '已逾期' ? '任务已逾期，需要管理督办责任销售' : task.status === '等待店长处理' ? '需要店长亲自判断处理' : '任务需要继续执行',
      nextAction: task.status === '等待店长处理' ? '进入任务中心处理或退回销售' : '进入任务中心督办销售补齐跟进记录',
      route: `/customers/${task.customerId}`,
      ...evidence
    };
  };
  const chainFromCustomer = (customer: Customer): ReportResponsibilityChain => {
    const task = mockDB.followTasks.find((item) => item.customerId === customer.id && !['已完成', '已取消'].includes(item.status));
    const payment = mockDB.paymentOrders.find((item) => item.customerId === customer.id && item.paymentStatus === 'failed');
    const sales = mockDB.users.find((item) => item.id === customer.salesId);
    const store = mockDB.stores.find((item) => item.id === customer.storeId);
    const evidence = evidenceFor(customer.id, task?.id, payment?.id);
    return {
      id: `demo-chain-customer-${customer.id}`,
      metricKey: query.metricKey,
      storeId: customer.storeId,
      storeName: store?.name,
      salesId: customer.salesId,
      salesName: sales?.name,
      customerId: customer.id,
      customerName: customer.name,
      customerVipLevel: customer.vipLevel,
      customerRiskLevel: customer.riskLevel,
      taskId: task?.id,
      taskStatus: task?.status,
      taskDueAt: task?.dueAt,
      paymentId: payment?.id,
      paymentStatus: payment?.paymentStatus,
      priority: customer.riskLevel === '高风险' ? '高' : customer.riskLevel === '中风险' ? '中' : '低',
      issue: customer.riskLevel === '高风险' ? '高风险客户需要优先复盘最近互动' : '客户需要进一步跟进确认状态',
      nextAction: '进入客户作战页查看证据链并安排下一步动作',
      route: `/customers/${customer.id}`,
      ...evidence
    };
  };
  const chainFromPayment = (payment: PaymentOrder): ReportResponsibilityChain => {
    const customer = mockDB.customers.find((item) => item.id === payment.customerId);
    const task = mockDB.followTasks.find((item) => item.paymentOrderId === payment.id && !['已完成', '已取消'].includes(item.status));
    const evidence = evidenceFor(payment.customerId, task?.id, payment.id);
    return {
      id: `demo-chain-payment-${payment.id}`,
      metricKey: query.metricKey,
      storeId: payment.storeId,
      storeName: mockDB.stores.find((item) => item.id === payment.storeId)?.name,
      salesId: customer?.salesId,
      salesName: mockDB.users.find((item) => item.id === customer?.salesId)?.name,
      customerId: customer?.id,
      customerName: customer?.name,
      customerVipLevel: customer?.vipLevel,
      customerRiskLevel: customer?.riskLevel,
      taskId: task?.id,
      taskStatus: task?.status,
      taskDueAt: task?.dueAt,
      paymentId: payment.id,
      paymentStatus: payment.paymentStatus,
      priority: payment.paymentStatus === 'failed' ? '高' : '中',
      issue: payment.paymentStatus === 'failed' ? '续费支付失败，需要销售协助客户重新支付' : '支付记录需要核对后续权益状态',
      nextAction: payment.paymentStatus === 'failed' ? '重新协助支付或切换线下支付' : '核对支付状态和权益延期',
      route: customer ? `/customers/${customer.id}` : '/membership-payments',
      ...evidence
    };
  };
  const chains =
    query.scope === 'task'
      ? (items as FollowTask[]).map(chainFromTask)
      : query.scope === 'payment'
        ? (items as PaymentOrder[]).map(chainFromPayment)
        : query.scope === 'customer'
          ? (items as Customer[]).map(chainFromCustomer)
          : [];
  return wait({
    metricKey: query.metricKey,
    scope: query.scope,
    total: items.length,
    items,
    summary: {
      title: '报表下钻责任链',
      overdueTasks: scoped.followTasks.filter((task) => task.status === '已逾期').length,
      waitingManagerTasks: scoped.followTasks.filter((task) => task.status === '等待店长处理').length,
      highRiskCustomers: scoped.customers.filter((customer) => customer.riskLevel === '高风险').length,
      failedPayments: scoped.paymentOrders.filter((payment) => payment.paymentStatus === 'failed').length,
      evidenceCount: chains.reduce((sum, chain) => sum + chain.evidence.length + chain.audits.length, 0)
    },
    chains,
    generatedAt: new Date().toISOString()
  } satisfies ReportDrilldownResult);
}

export const reportService = { getBossReport, getStoreReport, getSalesReport, getRiskCustomers, getSalesRanking, getReportDrilldown };
