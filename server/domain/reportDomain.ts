import dayjs from 'dayjs';
import {
  Customer,
  DrilldownQuery,
  FollowTask,
  PaymentOrder,
  ReportData,
  ReportDrilldownResult,
  ReportEvidenceItem,
  ReportResponsibilityChain,
  User
} from '../../src/types';
import { twentyFiveGenerateReportMetrics } from '../../src/utils/report';
import { dedupeFollowTasks } from '../../src/utils/taskEngine';
import { canAccessCustomer } from '../auth';
import { ServerDB } from '../repository';

type ReportErrorCode = 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR';

export type ReportWorkflowResult<T> =
  | {
      ok: true;
      data: T;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: ReportErrorCode;
      message: string;
    };

type ReportScope = {
  customers: Customer[];
  tasks: FollowTask[];
};

const managerRoles = ['boss', 'admin', 'store_manager', 'system_admin'];
const groupRoles = ['boss', 'admin', 'system_admin'];

function customerIdSet(customers: Customer[]) {
  return new Set(customers.map((item) => item.id));
}

function buildReportData(db: ServerDB, customers: Customer[], tasks: FollowTask[], stores = db.stores, users = db.users): ReportData {
  const ids = customerIdSet(customers);
  return twentyFiveGenerateReportMetrics({
    customers,
    tasks: dedupeFollowTasks(tasks),
    interactions: db.interactions.filter((item) => ids.has(item.customerId)),
    orders: db.posOrders.filter((item) => ids.has(item.customerId)),
    templates: db.scriptTemplates,
    memberships: db.memberships.filter((item) => ids.has(item.customerId)),
    payments: db.paymentOrders.filter((item) => ids.has(item.customerId)),
    smsRecords: db.smsSendRecords.filter((item) => ids.has(item.customerId)),
    crmMembers: db.crmMembers.filter((item) => ids.has(item.customerId || '')),
    transfers: db.customerTransfers.filter((item) => ids.has(item.customerId)),
    stores,
    users
  });
}

function stripCustomerDetailsForFinance(report: ReportData): ReportData {
  return {
    ...report,
    riskCustomers: []
  };
}

function scopedForUser(db: ServerDB, user: User): ReportScope {
  if (groupRoles.includes(user.role) || user.role === 'finance') {
    return { customers: db.customers, tasks: db.followTasks };
  }
  if (user.role === 'store_manager') {
    return {
      customers: db.customers.filter((item) => item.storeId === user.storeId),
      tasks: db.followTasks.filter((item) => item.storeId === user.storeId)
    };
  }
  if (user.role === 'sales') {
    return {
      customers: db.customers.filter((item) => item.salesId === user.id),
      tasks: db.followTasks.filter((item) => item.assignedSalesId === user.id)
    };
  }
  return { customers: [], tasks: [] };
}

export function getBossReportWorkflow(db: ServerDB, user: User): ReportWorkflowResult<ReportData> {
  if (![...groupRoles, 'finance'].includes(user.role)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看集团报表' };
  }
  const report = buildReportData(db, db.customers, db.followTasks);
  return { ok: true, data: user.role === 'finance' ? stripCustomerDetailsForFinance(report) : report };
}

export function getStoreReportWorkflow(db: ServerDB, user: User, storeId: string): ReportWorkflowResult<ReportData> {
  if (!managerRoles.includes(user.role)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看门店管理报表' };
  }
  const store = db.stores.find((item) => item.id === storeId);
  if (!store) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '门店不存在' };
  if (user.role === 'store_manager' && user.storeId !== storeId) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '店长只能查看本店报表' };
  }
  const customers = db.customers.filter((item) => item.storeId === storeId);
  const report = buildReportData(
    db,
    customers,
    db.followTasks.filter((item) => item.storeId === storeId),
    db.stores.filter((item) => item.id === storeId),
    db.users.filter((item) => item.storeId === storeId || item.role !== 'sales')
  );
  return { ok: true, data: report };
}

export function getSalesReportWorkflow(db: ServerDB, user: User, salesId: string): ReportWorkflowResult<ReportData> {
  const sales = db.users.find((item) => item.id === salesId && item.role === 'sales');
  if (!sales) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '销售不存在' };
  if (user.role === 'finance' || user.role === 'frontdesk') {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看销售行为报表' };
  }
  if (user.role === 'sales' && user.id !== salesId) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '销售只能查看自己的报表' };
  }
  if (user.role === 'store_manager' && user.storeId !== sales.storeId) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '店长只能查看本店销售报表' };
  }
  const customers = db.customers.filter((item) => item.salesId === salesId);
  const report = buildReportData(
    db,
    customers,
    db.followTasks.filter((item) => item.assignedSalesId === salesId),
    db.stores.filter((item) => item.id === sales.storeId),
    [sales]
  );
  return { ok: true, data: report };
}

export function getRiskCustomersWorkflow(db: ServerDB, user: User): ReportWorkflowResult<Customer[]> {
  if (user.role === 'finance' || user.role === 'frontdesk') {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看客户风险名单' };
  }
  const customers = scopedForUser(db, user).customers.filter((item) => item.riskLevel !== '低风险');
  return { ok: true, data: customers };
}

export function getSalesRankingWorkflow(db: ServerDB, user: User): ReportWorkflowResult<ReportData['salesRanking']> {
  if (!managerRoles.includes(user.role)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看销售排行' };
  }
  const scope = scopedForUser(db, user);
  const stores = user.role === 'store_manager' ? db.stores.filter((item) => item.id === user.storeId) : db.stores;
  const users = user.role === 'store_manager' ? db.users.filter((item) => item.storeId === user.storeId || item.role !== 'sales') : db.users;
  return { ok: true, data: buildReportData(db, scope.customers, scope.tasks, stores, users).salesRanking };
}

function taskDrilldown(tasks: FollowTask[], metricKey: string) {
  if (metricKey === 'todayDue') return tasks.filter((task) => dayjs(task.dueAt).isSame(dayjs(), 'day') && task.status !== '已取消');
  if (metricKey === 'todayCompleted') return tasks.filter((task) => dayjs(task.dueAt).isSame(dayjs(), 'day') && task.status === '已完成');
  if (metricKey === 'overdue') return tasks.filter((task) => task.status === '已逾期' || (task.status !== '已完成' && task.status !== '已取消' && dayjs(task.dueAt).isBefore(dayjs())));
  return tasks;
}

function customerDrilldown(customers: Customer[], metricKey: string) {
  if (metricKey === 'todayNewCustomers') return customers.filter((customer) => dayjs(customer.createdAt).isSame(dayjs(), 'day'));
  if (metricKey === 'todayNewVip') return customers.filter((customer) => customer.vipLevel !== '非VIP' && dayjs(customer.createdAt).isSame(dayjs(), 'day'));
  if (metricKey === 'highRisk') return customers.filter((customer) => customer.riskLevel === '高风险');
  if (metricKey === 'vipTotal') return customers.filter((customer) => customer.vipLevel !== '非VIP');
  return customers;
}

function paymentDrilldown(payments: PaymentOrder[], metricKey: string) {
  if (metricKey === 'renewAmount' || metricKey === 'paymentSuccess') return payments.filter((payment) => payment.paymentStatus === 'success');
  if (metricKey === 'paymentFailed') return payments.filter((payment) => payment.paymentStatus === 'failed');
  if (metricKey === 'offlinePending') return payments.filter((payment) => payment.paymentStatus === 'offline_pending_confirm');
  return payments;
}

function metricTitle(metricKey: string) {
  const map: Record<string, string> = {
    todayDue: '今日应处理任务',
    todayCompleted: '今日已完成任务',
    overdue: '逾期任务责任链',
    highRisk: '高风险客户责任链',
    renewAmount: '续费成功明细',
    paymentSuccess: '支付成功明细',
    paymentFailed: '支付失败责任链',
    offlinePending: '线下支付待确认',
    completionRate: '任务完成率责任链',
    replyRate: '客户回复责任链'
  };
  return map[metricKey] || '报表下钻责任链';
}

function sortByTimeDesc<T>(items: T[], getTime: (item: T) => string | undefined) {
  return [...items].sort((a, b) => dayjs(getTime(b) || 0).valueOf() - dayjs(getTime(a) || 0).valueOf());
}

function buildEvidence(db: ServerDB, customerId?: string, taskId?: string, paymentId?: string) {
  const evidence: ReportEvidenceItem[] = [];
  if (customerId) {
    sortByTimeDesc(
      db.interactions.filter((item) => item.customerId === customerId && (!taskId || item.taskId === taskId)),
      (item) => item.createdAt
    )
      .slice(0, 2)
      .forEach((item) => evidence.push({ type: '互动记录', id: item.id, time: item.createdAt, summary: item.summary, status: item.result }));
    sortByTimeDesc(
      db.wecomMessages.filter((item) => item.customerId === customerId),
      (item) => item.sentAt
    )
      .slice(0, 1)
      .forEach((item) => evidence.push({ type: '企微', id: item.id, time: item.sentAt, summary: item.replyContent || item.content, status: item.status }));
    sortByTimeDesc(
      db.smsSendRecords.filter((item) => item.customerId === customerId),
      (item) => item.createdAt
    )
      .slice(0, 1)
      .forEach((item) => evidence.push({ type: '短信', id: item.id, time: item.createdAt, summary: item.content, status: item.status }));
    sortByTimeDesc(
      db.ticNoteRecords.filter((item) => item.customerId === customerId),
      (item) => item.callTime
    )
      .slice(0, 1)
      .forEach((item) => evidence.push({ type: 'TicNote', id: item.id, time: item.callTime, summary: item.summary, status: item.sentiment }));
  }
  if (paymentId) {
    const payment = db.paymentOrders.find((item) => item.id === paymentId);
    if (payment) {
      evidence.push({ type: '支付', id: payment.id, time: payment.paidAt || payment.createdAt, summary: payment.productName, status: payment.paymentStatus });
    }
  }
  const targetIds = new Set([customerId, taskId, paymentId].filter(Boolean));
  const audits = sortByTimeDesc(
    db.operationAudits.filter((item) => Boolean(item.targetId && targetIds.has(item.targetId))),
    (item) => item.createdAt
  )
    .slice(0, 3)
    .map<ReportEvidenceItem>((item) => ({
      type: '审计',
      id: item.id,
      time: item.createdAt,
      summary: `${item.action}：${item.summary}`,
      status: item.result
    }));
  return { evidence: evidence.slice(0, 5), audits };
}

function chainPriority(customer?: Customer, task?: FollowTask, payment?: PaymentOrder): ReportResponsibilityChain['priority'] {
  if (task?.priority === '高' || customer?.riskLevel === '高风险' || payment?.paymentStatus === 'failed') return '高';
  if (task?.priority === '中' || customer?.riskLevel === '中风险' || payment?.paymentStatus === 'offline_pending_confirm') return '中';
  return '低';
}

function taskIssue(task: FollowTask, customer?: Customer) {
  if (task.status === '已逾期' || dayjs(task.dueAt).isBefore(dayjs())) return '任务已逾期，需要管理督办责任销售';
  if (task.status === '等待店长处理') return '销售已转交店长，需要店长亲自判断处理';
  if (task.status === '需再跟进' || task.status === '无回应') return '客户未形成有效闭环，需要再次跟进';
  if (customer?.riskLevel === '高风险') return '客户处于高风险，需要优先处理';
  return '任务需要按服务节点继续执行';
}

function nextActionFor(metricKey: string, task?: FollowTask, customer?: Customer, payment?: PaymentOrder) {
  if (task?.status === '等待店长处理') return '进入任务中心执行“店长已处理”或“退回销售处理”';
  if (task && (task.status === '已逾期' || dayjs(task.dueAt).isBefore(dayjs()))) return '进入任务中心督办销售，并要求今天补齐跟进记录';
  if (payment?.paymentStatus === 'failed') return '由专属销售重新协助支付，必要时切换线下支付';
  if (payment?.paymentStatus === 'offline_pending_confirm') return '财务确认到账后再更新会员权益';
  if (customer?.riskLevel === '高风险') return '进入客户作战页查看证据链，安排电话或店长介入';
  if (metricKey === 'completionRate') return '查看未完成任务并按节点补齐';
  return '查看客户作战页并确认下一步动作';
}

function buildTaskChain(db: ServerDB, metricKey: string, task: FollowTask, hideCustomer = false): ReportResponsibilityChain | undefined {
  const customer = db.customers.find((item) => item.id === task.customerId);
  const sales = db.users.find((item) => item.id === task.assignedSalesId);
  const store = db.stores.find((item) => item.id === task.storeId);
  const { evidence, audits } = buildEvidence(db, task.customerId, task.id);
  return {
    id: `chain-task-${task.id}`,
    metricKey,
    storeId: task.storeId,
    storeName: store?.name,
    salesId: task.assignedSalesId,
    salesName: sales?.name,
    customerId: hideCustomer ? undefined : customer?.id,
    customerName: hideCustomer ? undefined : customer?.name,
    customerVipLevel: hideCustomer ? undefined : customer?.vipLevel,
    customerRiskLevel: hideCustomer ? undefined : customer?.riskLevel,
    taskId: task.id,
    taskStatus: task.status,
    taskDueAt: task.dueAt,
    priority: chainPriority(customer, task),
    issue: taskIssue(task, customer),
    nextAction: nextActionFor(metricKey, task, customer),
    route: hideCustomer ? '/tasks' : `/customers/${task.customerId}`,
    evidence,
    audits
  };
}

function buildCustomerChain(db: ServerDB, metricKey: string, customer: Customer): ReportResponsibilityChain {
  const activeTasks = sortByTimeDesc(
    db.followTasks.filter((task) => task.customerId === customer.id && !['已完成', '已取消'].includes(task.status)),
    (task) => task.dueAt
  );
  const task = activeTasks.find((item) => item.status === '已逾期' || dayjs(item.dueAt).isBefore(dayjs())) || activeTasks[0];
  const payment = sortByTimeDesc(
    db.paymentOrders.filter((item) => item.customerId === customer.id && ['failed', 'offline_pending_confirm', 'pending'].includes(item.paymentStatus)),
    (item) => item.createdAt
  )[0];
  const sales = db.users.find((item) => item.id === customer.salesId);
  const store = db.stores.find((item) => item.id === customer.storeId);
  const { evidence, audits } = buildEvidence(db, customer.id, task?.id, payment?.id);
  return {
    id: `chain-customer-${customer.id}`,
    metricKey,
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
    priority: chainPriority(customer, task, payment),
    issue: customer.riskLevel === '高风险' ? '高风险客户需要优先复盘最近互动和消费变化' : '客户需要进一步跟进确认状态',
    nextAction: nextActionFor(metricKey, task, customer, payment),
    route: `/customers/${customer.id}`,
    evidence,
    audits
  };
}

function buildPaymentChain(db: ServerDB, metricKey: string, payment: PaymentOrder, hideCustomer = false): ReportResponsibilityChain {
  const customer = db.customers.find((item) => item.id === payment.customerId);
  const sales = customer?.salesId ? db.users.find((item) => item.id === customer.salesId) : undefined;
  const store = db.stores.find((item) => item.id === payment.storeId);
  const task = db.followTasks.find((item) => item.paymentOrderId === payment.id && !['已完成', '已取消'].includes(item.status));
  const { evidence, audits } = buildEvidence(db, payment.customerId, task?.id, payment.id);
  return {
    id: `chain-payment-${payment.id}`,
    metricKey,
    storeId: payment.storeId,
    storeName: store?.name,
    salesId: customer?.salesId,
    salesName: sales?.name,
    customerId: hideCustomer ? undefined : customer?.id,
    customerName: hideCustomer ? undefined : customer?.name,
    customerVipLevel: hideCustomer ? undefined : customer?.vipLevel,
    customerRiskLevel: hideCustomer ? undefined : customer?.riskLevel,
    taskId: task?.id,
    taskStatus: task?.status,
    taskDueAt: task?.dueAt,
    paymentId: payment.id,
    paymentStatus: payment.paymentStatus,
    priority: chainPriority(customer, task, payment),
    issue: payment.paymentStatus === 'failed' ? '续费支付失败，需要销售协助客户重新完成支付' : payment.paymentStatus === 'offline_pending_confirm' ? '线下支付等待财务确认' : '支付记录需要核对后续权益状态',
    nextAction: nextActionFor(metricKey, task, customer, payment),
    route: hideCustomer ? '/membership-payments' : `/customers/${payment.customerId}`,
    evidence,
    audits
  };
}

function buildResponsibilityChains(db: ServerDB, user: User, scope: ReportScope, query: DrilldownQuery, items: unknown[]): ReportResponsibilityChain[] {
  const hideCustomer = user.role === 'finance';
  if (query.scope === 'task') {
    return (items as FollowTask[]).map((task) => buildTaskChain(db, query.metricKey, task, hideCustomer)).filter(Boolean).slice(0, 20) as ReportResponsibilityChain[];
  }
  if (query.scope === 'payment') {
    return (items as PaymentOrder[]).map((payment) => buildPaymentChain(db, query.metricKey, payment, hideCustomer)).slice(0, 20);
  }
  if (query.scope === 'customer' && !hideCustomer) {
    return (items as Customer[]).map((customer) => buildCustomerChain(db, query.metricKey, customer)).slice(0, 20);
  }
  if (query.scope === 'sales') {
    return (items as Array<{ salesId: string }>).flatMap((item) =>
      scope.tasks
        .filter((task) => task.assignedSalesId === item.salesId && !['已完成', '已取消'].includes(task.status))
        .slice(0, 2)
        .map((task) => buildTaskChain(db, query.metricKey, task, hideCustomer))
        .filter(Boolean) as ReportResponsibilityChain[]
    ).slice(0, 20);
  }
  if (query.scope === 'store') {
    return (items as Array<{ store: string }>).flatMap((item) => {
      const store = db.stores.find((candidate) => candidate.name === item.store);
      return scope.tasks
        .filter((task) => !store || task.storeId === store.id)
        .filter((task) => task.status === '已逾期' || task.status === '等待店长处理' || dayjs(task.dueAt).isBefore(dayjs()))
        .slice(0, 2)
        .map((task) => buildTaskChain(db, query.metricKey, task, hideCustomer))
        .filter(Boolean) as ReportResponsibilityChain[];
    }).slice(0, 20);
  }
  const ids = customerIdSet(scope.customers);
  return [
    ...taskDrilldown(scope.tasks, 'overdue').map((task) => buildTaskChain(db, query.metricKey, task, hideCustomer)),
    ...scope.customers.filter((customer) => customer.riskLevel === '高风险').map((customer) => (hideCustomer ? undefined : buildCustomerChain(db, query.metricKey, customer))),
    ...db.paymentOrders.filter((payment) => ids.has(payment.customerId) && payment.paymentStatus === 'failed').map((payment) => buildPaymentChain(db, query.metricKey, payment, hideCustomer))
  ]
    .filter(Boolean)
    .slice(0, 20) as ReportResponsibilityChain[];
}

function buildDrilldownSummary(db: ServerDB, scope: ReportScope, query: DrilldownQuery, chains: ReportResponsibilityChain[]) {
  const ids = customerIdSet(scope.customers);
  return {
    title: metricTitle(query.metricKey),
    overdueTasks: taskDrilldown(scope.tasks, 'overdue').length,
    waitingManagerTasks: scope.tasks.filter((task) => task.status === '等待店长处理').length,
    highRiskCustomers: scope.customers.filter((customer) => customer.riskLevel === '高风险').length,
    failedPayments: db.paymentOrders.filter((payment) => ids.has(payment.customerId) && payment.paymentStatus === 'failed').length,
    evidenceCount: chains.reduce((sum, chain) => sum + chain.evidence.length + chain.audits.length, 0)
  };
}

export function getReportDrilldownWorkflow(db: ServerDB, user: User, query: DrilldownQuery): ReportWorkflowResult<ReportDrilldownResult> {
  if (user.role === 'frontdesk') {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '前台不能查看报表下钻' };
  }
  if (!query.metricKey || !query.scope) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: 'metricKey和scope不能为空' };
  }

  let scope = scopedForUser(db, user);
  if (query.storeId) {
    if (user.role === 'store_manager' && user.storeId !== query.storeId) {
      return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '店长只能下钻本店数据' };
    }
    scope = {
      customers: scope.customers.filter((customer) => customer.storeId === query.storeId),
      tasks: scope.tasks.filter((task) => task.storeId === query.storeId)
    };
  }
  if (query.salesId) {
    if (user.role === 'sales' && user.id !== query.salesId) {
      return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '销售只能下钻自己的数据' };
    }
    const sales = db.users.find((item) => item.id === query.salesId);
    if (!sales) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '销售不存在' };
    if (user.role === 'store_manager' && user.storeId !== sales.storeId) {
      return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '店长只能下钻本店销售数据' };
    }
    scope = {
      customers: scope.customers.filter((customer) => customer.salesId === query.salesId),
      tasks: scope.tasks.filter((task) => task.assignedSalesId === query.salesId)
    };
  }
  if (query.customerId) {
    const customer = db.customers.find((item) => item.id === query.customerId);
    if (!customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在' };
    if (!canAccessCustomer(user, customer)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权下钻该客户' };
    scope = {
      customers: scope.customers.filter((item) => item.id === query.customerId),
      tasks: scope.tasks.filter((task) => task.customerId === query.customerId)
    };
  }

  const ids = customerIdSet(scope.customers);
  let items: unknown[];
  if (query.scope === 'task') items = taskDrilldown(scope.tasks, query.metricKey);
  else if (query.scope === 'payment') items = paymentDrilldown(db.paymentOrders.filter((payment) => ids.has(payment.customerId)), query.metricKey);
  else if (query.scope === 'customer') items = user.role === 'finance' ? [] : customerDrilldown(scope.customers, query.metricKey);
  else if (query.scope === 'sales') {
    const ranking = getSalesRankingWorkflow(db, user);
    items = ranking.ok ? ranking.data : [];
  }
  else if (query.scope === 'store') items = buildReportData(db, scope.customers, scope.tasks).storeComparison;
  else items = buildReportData(db, scope.customers, scope.tasks).metrics;

  if (query.from) items = items.filter((item) => !('createdAt' in (item as Record<string, unknown>)) || dayjs(String((item as Record<string, unknown>).createdAt)).isAfter(dayjs(query.from)));
  if (query.to) items = items.filter((item) => !('createdAt' in (item as Record<string, unknown>)) || dayjs(String((item as Record<string, unknown>).createdAt)).isBefore(dayjs(query.to)));

  const chains = buildResponsibilityChains(db, user, scope, query, items);
  return {
    ok: true,
    data: {
      metricKey: query.metricKey,
      scope: query.scope,
      total: items.length,
      items,
      summary: buildDrilldownSummary(db, scope, query, chains),
      chains,
      generatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
    }
  };
}
