import dayjs from 'dayjs';
import { CustomizedTrainingTask, Customer, SalesKpiMetricKey, SalesKpiMetricSnapshot, SalesKpiSnapshot, User } from '../types';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { getDemoCurrentUser, getDemoRuntime } from './demoRuntime';
import { wait } from './timing';
import { getCustomerValueSummary } from '../utils/vip';

const kpiLabels: Record<SalesKpiMetricKey, { label: string; target: number; unit: SalesKpiMetricSnapshot['unit']; direction: SalesKpiMetricSnapshot['direction']; weight: number }> = {
  vipFollowCompletionRate: { label: 'VIP跟进完成率', target: 90, unit: '%', direction: 'higher_better', weight: 12 },
  overdueRate: { label: '逾期任务率', target: 8, unit: '%', direction: 'lower_better', weight: 10 },
  anniversaryCompletionRate: { label: '生日/纪念日完成率', target: 95, unit: '%', direction: 'higher_better', weight: 8 },
  renewAmount: { label: '会员续费金额', target: 30000, unit: '元', direction: 'higher_better', weight: 12 },
  renewConversionRate: { label: '续费转化率', target: 42, unit: '%', direction: 'higher_better', weight: 10 },
  paymentSuccessRate: { label: '支付成功率', target: 82, unit: '%', direction: 'higher_better', weight: 8 },
  wecomReplyRate: { label: '企微回复率', target: 55, unit: '%', direction: 'higher_better', weight: 8 },
  phoneFollowCount: { label: '电话跟进数', target: 16, unit: '次', direction: 'higher_better', weight: 6 },
  ticNoteValidCount: { label: 'TicNote有效记录', target: 10, unit: '次', direction: 'higher_better', weight: 6 },
  profileCompletenessRate: { label: '客户画像完善率', target: 85, unit: '%', direction: 'higher_better', weight: 6 },
  riskRecoveryRate: { label: '高风险客户挽回率', target: 60, unit: '%', direction: 'higher_better', weight: 6 },
  aiReviewAvgScore: { label: 'AI跟进评估平均分', target: 82, unit: '分', direction: 'higher_better', weight: 8 },
  aiTrainingCompleted: { label: 'AI训练完成数', target: 4, unit: '次', direction: 'higher_better', weight: 6 }
};

const anniversaryNodeIds = ['node-birthday', 'node-family-birthday', 'node-wedding', 'node-company'];

type DemoDB = Awaited<ReturnType<typeof getDemoRuntime>>['mockDB'];

function scopedSales(db: DemoDB, user: User | null) {
  if (!user) return [];
  const sales = db.users.filter((item) => item.role === 'sales');
  if (['boss', 'admin', 'system_admin'].includes(user.role)) return sales;
  if (user.role === 'store_manager' && user.storeId) return sales.filter((item) => item.storeId === user.storeId);
  if (user.role === 'sales') return sales.filter((item) => item.id === user.id);
  return [];
}

function ratio(done: number, total: number, emptyValue = 0) {
  return total ? Math.round((done / total) * 100) : emptyValue;
}

function profileCompleteness(customer: Customer) {
  const checks = [
    customer.profile.gender,
    customer.profile.birthday,
    customer.profile.vehiclePlate,
    customer.profile.workUnit || customer.companyName,
    customer.profile.familyBirthdays.length > 0,
    customer.profile.weddingAnniversary || customer.profile.companyAnniversary,
    customer.profile.appearanceNote,
    customer.preference.taste.length > 0,
    customer.preference.favoriteDishes.length > 0,
    customer.preference.avoidFood.length > 0 || customer.preference.allergies.length > 0,
    customer.preference.seatPreference,
    customer.preference.parkingNeed
  ];
  return Math.round((checks.filter(Boolean).length / checks.length) * 100);
}

function buildMetric(key: SalesKpiMetricKey, current: number): SalesKpiMetricSnapshot {
  const config = kpiLabels[key];
  const rawCompletion =
    config.direction === 'higher_better'
      ? config.target ? (current / config.target) * 100 : 100
      : current <= config.target
        ? 100
        : (config.target / Math.max(current, 1)) * 100;
  const completionRate = Math.max(0, Math.min(120, Math.round(rawCompletion)));
  const gap =
    config.direction === 'higher_better'
      ? Math.max(0, config.target - current)
      : Math.max(0, current - config.target);
  const status = completionRate >= 95 ? '达标' : completionRate >= 75 ? '预警' : '未达标';
  const aiDiagnosis =
    key === 'wecomReplyRate'
      ? '客户回复不足，建议训练低压开场和短信补充联系节奏。'
      : key === 'renewAmount' || key === 'renewConversionRate'
        ? '续费推进不足，建议训练权益价值表达和支付协助。'
        : key === 'overdueRate' || key === 'vipFollowCompletionRate'
          ? '执行节奏存在风险，建议店长检查今日任务排程。'
          : key === 'aiReviewAvgScore'
            ? 'AI跟进评估分偏低，建议复盘客户画像引用、异议处理和下一步闭环。'
            : key === 'profileCompletenessRate'
              ? '客户资料沉淀不足，建议训练沟通中提取偏好、忌口和纪念日。'
              : '该指标未达目标，建议结合客户任务做定制训练。';
  return { key, ...config, current, gap, completionRate, status, aiDiagnosis };
}

function suggestedScenarios(gaps: SalesKpiMetricSnapshot[]) {
  const ids = new Set<string>();
  gaps.forEach((gap) => {
    if (['renewAmount', 'renewConversionRate', 'paymentSuccessRate'].includes(gap.key)) ids.add('train-renewal-7');
    if (gap.key === 'wecomReplyRate') ids.add('train-wecom-no-reply');
    if (gap.key === 'anniversaryCompletionRate') ids.add('train-birthday');
    if (gap.key === 'riskRecoveryRate') ids.add('train-complaint');
    if (gap.key === 'profileCompletenessRate') ids.add('train-balance-wakeup');
    if (gap.key === 'aiReviewAvgScore') ids.add('train-complaint');
  });
  return Array.from(ids).slice(0, 3);
}

function buildSnapshot(db: DemoDB, sales: User): SalesKpiSnapshot {
  const month = dayjs().format('YYYY-MM');
  const store = db.stores.find((item) => item.id === sales.storeId);
  const customers = db.customers.filter((customer) => customer.salesId === sales.id);
  const customerIds = new Set(customers.map((customer) => customer.id));
  const vipCustomerIds = new Set(customers.filter((customer) => customer.vipLevel !== '非VIP').map((customer) => customer.id));
  const tasks = db.followTasks.filter((task) => task.assignedSalesId === sales.id && customerIds.has(task.customerId));
  const dueTasks = tasks.filter((task) => task.status !== '已取消' && dayjs(task.dueAt).format('YYYY-MM') === month);
  const completedTasks = dueTasks.filter((task) => task.status === '已完成');
  const overdueTasks = dueTasks.filter((task) => task.status === '已逾期');
  const vipTasks = dueTasks.filter((task) => vipCustomerIds.has(task.customerId));
  const anniversaryTasks = dueTasks.filter((task) => anniversaryNodeIds.includes(task.nodeId));
  const payments = db.paymentOrders.filter((order) => customerIds.has(order.customerId));
  const monthPayments = payments.filter((order) => dayjs(order.createdAt).format('YYYY-MM') === month || dayjs(order.paidAt || '').format('YYYY-MM') === month);
  const monthSuccessPayments = payments.filter((order) => order.paymentStatus === 'success' && dayjs(order.paidAt || order.createdAt).format('YYYY-MM') === month);
  const renewalPayments = monthPayments.filter((order) => ['success', 'failed', 'pending', 'offline_pending_confirm'].includes(order.paymentStatus));
  const wecomMessages = db.wecomMessages.filter((message) => message.salesId === sales.id && customerIds.has(message.customerId) && dayjs(message.sentAt).format('YYYY-MM') === month);
  const phoneInteractions = db.interactions.filter((item) => item.salesId === sales.id && item.channel === '电话' && dayjs(item.createdAt).format('YYYY-MM') === month);
  const ticNotes = db.ticNoteRecords.filter((item) => item.customerId && customerIds.has(item.customerId) && item.syncStatus === '已同步' && dayjs(item.callTime).format('YYYY-MM') === month);
  const highRiskCustomers = customers.filter((customer) => customer.riskLevel === '高风险');
  const recoveredHighRisk = highRiskCustomers.filter((customer) =>
    db.interactions.some((item) => item.customerId === customer.id && item.result === '成功跟进' && dayjs(item.createdAt).isAfter(dayjs().subtract(30, 'day')))
  );
  const reviews = db.salesActionReviews.filter((review) => review.salesId === sales.id && dayjs(review.createdAt).format('YYYY-MM') === month);
  const lowScoreReviews = reviews.filter((review) => review.score < 75);
  const trainingCompleted = Math.max(0, Math.min(6, reviews.filter((review) => review.score >= 80).length % 7));
  const profileAvg = customers.length ? Math.round(customers.reduce((sum, customer) => sum + profileCompleteness(customer), 0) / customers.length) : 100;
  const reviewAvg = reviews.length ? Math.round(reviews.reduce((sum, review) => sum + review.score, 0) / reviews.length) : 0;

  const metrics = [
    buildMetric('vipFollowCompletionRate', ratio(vipTasks.filter((task) => task.status === '已完成').length, vipTasks.length, 100)),
    buildMetric('overdueRate', ratio(overdueTasks.length, dueTasks.length, 0)),
    buildMetric('anniversaryCompletionRate', ratio(anniversaryTasks.filter((task) => task.status === '已完成').length, anniversaryTasks.length, 100)),
    buildMetric('renewAmount', monthSuccessPayments.reduce((sum, order) => sum + order.actualAmount, 0)),
    buildMetric('renewConversionRate', ratio(renewalPayments.filter((order) => order.paymentStatus === 'success').length, renewalPayments.length)),
    buildMetric('paymentSuccessRate', ratio(monthPayments.filter((order) => order.paymentStatus === 'success').length, monthPayments.length)),
    buildMetric('wecomReplyRate', ratio(wecomMessages.filter((message) => message.status === '已回复').length, wecomMessages.length)),
    buildMetric('phoneFollowCount', phoneInteractions.length),
    buildMetric('ticNoteValidCount', ticNotes.length),
    buildMetric('profileCompletenessRate', profileAvg),
    buildMetric('riskRecoveryRate', ratio(recoveredHighRisk.length, highRiskCustomers.length, 100)),
    buildMetric('aiReviewAvgScore', reviewAvg),
    buildMetric('aiTrainingCompleted', trainingCompleted)
  ];
  const totalWeight = metrics.reduce((sum, metric) => sum + metric.weight, 0);
  const totalScore = Math.round(metrics.reduce((sum, metric) => sum + Math.min(metric.completionRate, 100) * metric.weight, 0) / totalWeight);
  const topGaps = metrics
    .filter((metric) => metric.status !== '达标')
    .sort((a, b) => (b.gap * b.weight) - (a.gap * a.weight))
    .slice(0, 4);
  const riskLevel = totalScore >= 90 ? '达标' : totalScore >= 75 ? '预警' : '危险';
  const focusCustomerIds = [...customers]
    .sort((a, b) => {
      const risk = (b.riskLevel === '高风险' ? 2 : b.riskLevel === '中风险' ? 1 : 0) - (a.riskLevel === '高风险' ? 2 : a.riskLevel === '中风险' ? 1 : 0);
      return risk || b.totalSpend - a.totalSpend;
    })
    .slice(0, 5)
    .map((customer) => customer.id);
  return {
    salesId: sales.id,
    salesName: sales.name,
    storeId: sales.storeId,
    storeName: store?.name,
    period: month,
    totalScore,
    riskLevel,
    projectedCompletionRate: Math.min(100, Math.max(0, totalScore + (completedTasks.length > overdueTasks.length ? 4 : -6))),
    metrics,
    topGaps,
    aiDiagnosis: topGaps.length ? `主要短板：${topGaps.map((item) => item.label).join('、')}。${topGaps[0].aiDiagnosis}` : '本月执行稳定，建议沉淀高回复话术并复制到团队。',
    managerAction: riskLevel === '危险' ? '店长今天需要介入排程，并安排一次定制训练。' : riskLevel === '预警' ? '店长本周跟进一次短板指标和重点客户。' : '保持当前节奏，挑选优秀跟进记录沉淀话术。',
    suggestedTrainingScenarioIds: suggestedScenarios(topGaps),
    focusCustomerIds
  };
}

export async function getSalesKpiSnapshots(user?: User | null) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SalesKpiSnapshot[]>('/api/sales-kpi/snapshots'));
  const { mockDB } = await getDemoRuntime();
  const current = user ?? await getDemoCurrentUser();
  return wait(scopedSales(mockDB, current).map((sales) => buildSnapshot(mockDB, sales)).sort((a, b) => a.totalScore - b.totalScore));
}

export async function getSalesKpiSnapshot(salesId: string, user?: User | null) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SalesKpiSnapshot | undefined>(`/api/sales-kpi/snapshots/${salesId}`));
  const { mockDB } = await getDemoRuntime();
  const current = user ?? await getDemoCurrentUser();
  const sales = scopedSales(mockDB, current).find((item) => item.id === salesId);
  return wait(sales ? buildSnapshot(mockDB, sales) : undefined);
}

export async function getKpiSummary(user?: User | null) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<{ salesCount: number; riskSales: number; avgScore: number; renewGap: number; trainingCount: number }>('/api/sales-kpi/summary'));
  const snapshots = await getSalesKpiSnapshots(user);
  const riskSales = snapshots.filter((item) => item.riskLevel !== '达标').length;
  const avgScore = snapshots.length ? Math.round(snapshots.reduce((sum, item) => sum + item.totalScore, 0) / snapshots.length) : 0;
  const renewGap = snapshots.reduce((sum, item) => sum + (item.metrics.find((metric) => metric.key === 'renewAmount')?.gap || 0), 0);
  const trainingCount = snapshots.filter((item) => item.suggestedTrainingScenarioIds.length > 0).length;
  return wait({ salesCount: snapshots.length, riskSales, avgScore, renewGap, trainingCount });
}

function buildCustomizedTrainingTasksFromData(mockDB: DemoDB, snapshots: SalesKpiSnapshot[]): CustomizedTrainingTask[] {
  return snapshots.flatMap((snapshot) => {
    const sales = mockDB.users.find((item) => item.id === snapshot.salesId);
    const focusCustomers = snapshot.focusCustomerIds
      .map((id) => mockDB.customers.find((customer) => customer.id === id))
      .filter(Boolean) as Customer[];
    const topGap = snapshot.topGaps[0];
    const scenarioId = snapshot.suggestedTrainingScenarioIds[0] || 'train-renewal-7';
    const scenario = mockDB.trainingScenarios.find((item) => item.id === scenarioId) || mockDB.trainingScenarios[0];
    return focusCustomers.slice(0, 2).map((customer, index) => {
      const task = mockDB.followTasks
        .filter((item) => item.customerId === customer.id && item.assignedSalesId === snapshot.salesId && item.status !== '已完成' && item.status !== '已取消')
        .sort((a, b) => dayjs(a.dueAt).valueOf() - dayjs(b.dueAt).valueOf())[0];
      const node = task ? mockDB.followNodes.find((item) => item.id === task.nodeId) : undefined;
      const favorite = customer.preference.favoriteDishes.slice(0, 2).join('、') || '常点菜品';
      return {
        id: `custom-train-${snapshot.salesId}-${customer.id}-${index}`,
        salesId: snapshot.salesId,
        salesName: snapshot.salesName,
        customerId: customer.id,
        customerName: customer.name,
        taskId: task?.id,
        nodeName: node?.name || scenario.name,
        scenarioId,
        title: `${snapshot.salesName} × ${customer.name} · ${topGap?.label || scenario.category}`,
        customerContext: `${getCustomerValueSummary(customer)}，累计消费${customer.totalSpend.toLocaleString()}元，常点${favorite}，${customer.preference.seatPreference || '无固定座位偏好'}，风险：${customer.riskLevel}。`,
        salesWeakness: topGap ? `${topGap.label}距离目标还差${topGap.gap}${topGap.unit}` : '需要保持稳定执行并复制优秀话术',
        trainingGoal: scenario.target,
        recommendedOpening: `${customer.name}您好，我是${sales?.name || '专属销售'}。想先确认一下您最近一次在老友批萨的用餐体验。`,
        recommendedScript: `${customer.name}您好，我是${sales?.name || '专属销售'}。看到您常点${favorite}，这次主要想跟您确认最近体验，并根据您的${getCustomerValueSummary(customer)}权益帮您提前安排后续用餐服务。`,
        scoreDimensions: scenario.scoreDimensions,
        priority: snapshot.riskLevel === '危险' || customer.riskLevel === '高风险' ? '高' : snapshot.riskLevel === '预警' ? '中' : '低',
        createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
      } satisfies CustomizedTrainingTask;
    });
  });
}

export async function buildCustomizedTrainingTasksFromSnapshots(snapshots: SalesKpiSnapshot[]): Promise<CustomizedTrainingTask[]> {
  const { mockDB } = await getDemoRuntime();
  return buildCustomizedTrainingTasksFromData(mockDB, snapshots);
}

export async function getCustomizedTrainingTasks(user?: User | null) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<CustomizedTrainingTask[]>('/api/sales-kpi/training-tasks'));
  const snapshots = await getSalesKpiSnapshots(user);
  const { mockDB } = await getDemoRuntime();
  return wait(buildCustomizedTrainingTasksFromData(mockDB, snapshots).sort((a, b) => (a.priority === '高' ? -1 : b.priority === '高' ? 1 : 0)));
}

export const salesKpiService = {
  getSalesKpiSnapshots,
  getSalesKpiSnapshot,
  getKpiSummary,
  getCustomizedTrainingTasks
};
