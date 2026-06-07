import dayjs from 'dayjs';
import {
  AssignmentQueueType,
  Customer,
  CustomerAssignmentCandidate,
  CustomerAssignmentDecision,
  CustomerTransferRecord,
  FollowTask,
  SalesAssignmentRecommendation,
  User
} from '../types';
import { generateAiSuggestion } from '../utils/aiSuggestion';
import { validateAssignmentDecision } from '../utils/assignmentStateMachine';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { getDemoCurrentUser, getDemoRuntime, scopeCustomersForUser } from './demoRuntime';
import { wait } from './timing';

const ASSIGNMENT_ROLES = ['boss', 'admin', 'store_manager', 'system_admin'];
const ACTIVE_TASK_STATUS = ['待跟进', '已逾期', '需再跟进', '无回应', '等待客户回复', '等待店长处理'];
const reassignmentQueues: AssignmentQueueType[] = ['高风险重新分配建议', '续费重新分配建议'];
type DemoDB = Awaited<ReturnType<typeof getDemoRuntime>>['mockDB'];

function canManageAssignments(user: User | null | undefined) {
  return Boolean(user && ASSIGNMENT_ROLES.includes(user.role));
}

async function auditAssignmentBlocked(customer: Customer | undefined, summary: string, after?: string) {
  const { createOperationAudit } = await import('./auditService');
  createOperationAudit({
    module: '客户分配',
    action: '分配操作拦截',
    targetType: '客户',
    targetId: customer?.id,
    targetName: customer?.name,
    before: customer?.salesId || '未分配',
    after,
    summary,
    result: '拦截',
    storeId: customer?.storeId
  });
}

function scopedSales(db: DemoDB, user: User | null | undefined) {
  if (!user) return [];
  return db.users
    .filter((item) => item.role === 'sales' && item.status === '在职')
    .filter((item) => user.role !== 'store_manager' || item.storeId === user.storeId);
}

function getSalesWorkload(db: DemoDB, salesId: string) {
  const activeTasks = db.followTasks.filter((task) => task.assignedSalesId === salesId && ACTIVE_TASK_STATUS.includes(task.status));
  const overdueTasks = activeTasks.filter((task) => task.status === '已逾期' || dayjs(task.dueAt).isBefore(dayjs()));
  const customerCount = db.customers.filter((customer) => customer.salesId === salesId).length;
  return {
    customerCount,
    activeTaskCount: activeTasks.length,
    overdueTaskCount: overdueTasks.length,
    workload: Math.round(customerCount + activeTasks.length * 0.6 + overdueTasks.length * 2)
  };
}

function isSalesAcceptanceTask(task: FollowTask, customer: Customer, salesId?: string) {
  return (
    task.customerId === customer.id &&
    task.source === '老板或店长指派' &&
    Boolean(task.lastInteractionSummary?.includes('销售承接')) &&
    (!salesId || task.assignedSalesId === salesId)
  );
}

function hasActiveAcceptanceTask(db: DemoDB, customer: Customer, salesId?: string) {
  return db.followTasks.some(
    (task) =>
      isSalesAcceptanceTask(task, customer, salesId) &&
      !['已完成', '已取消'].includes(task.status)
  );
}

function hasCompletedAcceptanceAfter(db: DemoDB, customer: Customer, since?: string, salesId?: string) {
  if (!since || !dayjs(since).isValid()) return false;
  return db.followTasks.some(
    (task) =>
      isSalesAcceptanceTask(task, customer, salesId) &&
      task.status === '已完成' &&
      Boolean(task.completedAt) &&
      dayjs(task.completedAt).isAfter(dayjs(since).subtract(1, 'minute'))
  );
}

function detectQueueType(db: DemoDB, customer: Customer): AssignmentQueueType | undefined {
  const currentSales = customer.salesId ? db.users.find((user) => user.id === customer.salesId) : undefined;
  const membership = db.memberships
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf())[0];
  const membershipDaysLeft = membership ? dayjs(membership.expireAt).diff(dayjs(), 'day') : undefined;
  const recentTransfer = db.customerTransfers
    .filter((item) => item.customerId === customer.id && dayjs(item.transferredAt).isAfter(dayjs().subtract(7, 'day')))
    .sort((a, b) => dayjs(b.transferredAt).valueOf() - dayjs(a.transferredAt).valueOf())[0];
  const currentProfile = currentSales ? db.salesCapabilityProfiles.find((item) => item.salesId === currentSales.id) : undefined;
  const currentWorkload = currentSales ? getSalesWorkload(db, currentSales.id) : undefined;
  const currentSalesNeedsSupport =
    !currentProfile ||
    currentProfile.totalScore < 74 ||
    (currentWorkload?.overdueTaskCount || 0) >= 5 ||
    (currentWorkload?.workload || 0) >= 28 ||
    currentProfile.weaknesses.some((item) => item.includes('续费') || item.includes('闭环') || item.includes('异议'));

  if (!customer.salesId) return '待分配VIP';
  if (currentSales && currentSales.status !== '在职') return '销售转交承接';
  if (hasActiveAcceptanceTask(db, customer, customer.salesId)) return undefined;
  if (recentTransfer) {
    return hasCompletedAcceptanceAfter(db, customer, recentTransfer.transferredAt, customer.salesId) ? undefined : '销售转交承接';
  }
  if (dayjs(customer.createdAt).isAfter(dayjs().subtract(7, 'day')) && customer.vipLevel !== '非VIP') {
    return hasCompletedAcceptanceAfter(db, customer, customer.createdAt, customer.salesId) ? undefined : '新增VIP待承接';
  }
  if (customer.riskLevel === '高风险' && currentSalesNeedsSupport) return '高风险重新分配建议';
  if (membershipDaysLeft !== undefined && membershipDaysLeft <= 30 && currentSalesNeedsSupport) return '续费重新分配建议';
  return undefined;
}

function buildAssignmentReason(db: DemoDB, customer: Customer, queueType: AssignmentQueueType) {
  const membership = db.memberships
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf())[0];
  const membershipDaysLeft = membership ? dayjs(membership.expireAt).diff(dayjs(), 'day') : undefined;
  const currentSales = customer.salesId ? db.users.find((user) => user.id === customer.salesId) : undefined;
  const reasonMap: Record<AssignmentQueueType, string> = {
    待分配VIP: '客户已进入VIP运营池，但还没有专属销售。必须先分配销售，再生成后续跟进任务。',
    新增VIP待承接: '客户近期进入VIP运营范围，需要销售在24小时内完成首次画像查看和服务承接。',
    高风险重新分配建议: '客户已有销售，但当前风险较高且原销售存在负荷或能力短板，建议店长评估是否换人接管。',
    续费重新分配建议:
      membershipDaysLeft !== undefined && membershipDaysLeft < 0
        ? `${membership?.membershipName || '会员权益'}已到期${Math.abs(membershipDaysLeft)}天，且当前承接条件不理想，建议评估是否换人挽回。`
        : `${membership?.membershipName || '会员权益'}将在${membershipDaysLeft ?? '-'}天后到期，且当前承接条件不理想，建议评估是否换人推进续费。`,
    销售转交承接: currentSales?.status === '停用' ? '原销售已停用，需要重新分配并保留历史服务记录。' : '客户近期发生销售转交，需要确认新销售已承接。'
  };
  return reasonMap[queueType];
}

function buildRiskFlags(db: DemoDB, customer: Customer) {
  const flags = new Set<string>();
  const interactions = db.interactions
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf());
  const membership = db.memberships
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf())[0];
  const payment = db.paymentOrders
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf())[0];
  const daysNoFollow = interactions[0] ? dayjs().diff(dayjs(interactions[0].createdAt), 'day') : undefined;
  const membershipDaysLeft = membership ? dayjs(membership.expireAt).diff(dayjs(), 'day') : undefined;

  if (customer.riskLevel === '高风险') flags.add('高风险客户');
  if (customer.totalSpend >= 50000) flags.add('高价值客户');
  if (customer.isEnterprise) flags.add('企业客户');
  if (daysNoFollow === undefined || daysNoFollow > 30) flags.add('长期未跟进');
  if (membershipDaysLeft !== undefined && membershipDaysLeft <= 30) flags.add(membershipDaysLeft < 0 ? '会员已到期' : '会员即将到期');
  if (payment?.paymentStatus === 'failed') flags.add('支付失败待处理');
  if (payment?.paymentStatus === 'offline_pending_confirm') flags.add('线下支付待确认');
  return Array.from(flags).slice(0, 5);
}

function recommendSalesForCustomer(db: DemoDB, customer: Customer, salesList: User[]): SalesAssignmentRecommendation[] {
  return salesList
    .map((sales) => {
      const profile = db.salesCapabilityProfiles.find((item) => item.salesId === sales.id);
      const workload = getSalesWorkload(db, sales.id);
      const sameStore = sales.storeId === customer.storeId;
      const scoreFromCapability = profile ? Math.round((profile.totalScore - 60) * 0.55) : 4;
      const workloadBonus = workload.workload <= 10 ? 12 : workload.workload <= 18 ? 5 : workload.workload <= 28 ? -4 : -12;
      const enterpriseBonus = customer.isEnterprise && profile?.strengths.some((item) => item.includes('企业') || item.includes('TicNote')) ? 8 : 0;
      const riskBonus = customer.riskLevel === '高风险' && (profile?.totalScore || 0) >= 78 ? 7 : 0;
      const overduePenalty = Math.min(18, workload.overdueTaskCount * 3);
      const rawScore = 48 + (sameStore ? 24 : -8) + scoreFromCapability + workloadBonus + enterpriseBonus + riskBonus - overduePenalty;
      const matchScore = Math.max(35, Math.min(98, rawScore));
      const reasons = [
        sameStore ? '同门店销售，便于到店服务和店长监督' : '跨门店销售，需要店长确认是否适合承接',
        `当前维护${workload.customerCount}个客户，待处理${workload.activeTaskCount}个任务`,
        profile ? `AI跟进评估均分${profile.totalScore}分` : '暂无完整跟进画像，按基础负荷推荐'
      ];
      if (customer.isEnterprise) reasons.push('客户为企业客户，需要更强的项目跟进能力');
      if (customer.riskLevel === '高风险') reasons.push('客户风险较高，优先匹配跟进评估分和闭环能力较好的销售');
      if (customer.storedValueBalance >= 5000) reasons.push('客户储值余额较高，需要持续唤醒消费');

      const warnings = [];
      if (!sameStore) warnings.push('非同门店销售，可能影响现场承接效率');
      if (workload.overdueTaskCount >= 5) warnings.push('该销售逾期任务偏多，不建议继续加压');
      if (workload.customerCount >= 12) warnings.push('该销售客户池较满，承接后需店长关注');
      if (profile?.weaknesses.some((item) => item.includes('续费')) && buildRiskFlags(db, customer).includes('会员即将到期')) warnings.push('该销售续费推进偏弱，需AI教练辅助');

      return {
        salesId: sales.id,
        salesName: sales.name,
        storeId: sales.storeId,
        matchScore,
        workload: workload.workload,
        activeTaskCount: workload.activeTaskCount,
        overdueTaskCount: workload.overdueTaskCount,
        customerCount: workload.customerCount,
        strengths: profile?.strengths || ['客户互动基础稳定'],
        weaknesses: profile?.weaknesses || ['暂无足够跟进评估样本'],
        reasons,
        warnings
      };
    })
    .sort((a, b) => b.matchScore - a.matchScore)
    .slice(0, 3);
}

function buildCandidate(db: DemoDB, customer: Customer, queueType: AssignmentQueueType, salesList: User[]): CustomerAssignmentCandidate {
  const currentSales = customer.salesId ? db.users.find((user) => user.id === customer.salesId) : undefined;
  const recommendations = recommendSalesForCustomer(db, customer, salesList);
  const best = recommendations[0];
  const flags = buildRiskFlags(db, customer);
  return {
    id: `candidate-${customer.id}`,
    customerId: customer.id,
    queueType,
    customerName: customer.name,
    storeId: customer.storeId,
    vipLevel: customer.vipLevel,
    riskLevel: customer.riskLevel,
    currentSalesId: currentSales?.id,
    currentSalesName: currentSales?.name,
    currentSalesStatus: currentSales?.status,
    customerValue: customer.totalSpend,
    assignmentReason: buildAssignmentReason(db, customer, queueType),
    riskFlags: flags,
    recommendedSalesId: best?.salesId,
    recommendations,
    aiSummary: best
      ? `${reassignmentQueues.includes(queueType) ? '建议评估是否调整给' : '建议分配/确认承接给'}${best.salesName}：匹配度${best.matchScore}分，${best.reasons.slice(0, 2).join('；')}。确认后系统会自动生成24小时承接任务。`
      : '当前没有可用销售，请先检查门店人员状态。'
  };
}

export async function getAssignmentCandidates() {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<CustomerAssignmentCandidate[]>('/api/assignments/candidates'));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  if (!canManageAssignments(user)) return wait<CustomerAssignmentCandidate[]>([]);
  const salesList = scopedSales(mockDB, user);
  const scopedCustomers = scopeCustomersForUser(mockDB.customers, user).filter((customer) => customer.vipLevel !== '非VIP');
  const candidates = scopedCustomers
    .map((customer) => {
      const queueType = detectQueueType(mockDB, customer);
      if (!queueType) return undefined;
      const candidate = buildCandidate(mockDB, customer, queueType, salesList);
      if (reassignmentQueues.includes(queueType) && candidate.recommendedSalesId === candidate.currentSalesId) return undefined;
      return candidate;
    })
    .filter(Boolean) as CustomerAssignmentCandidate[];
  const queueRank: Record<AssignmentQueueType, number> = {
    待分配VIP: 5,
    新增VIP待承接: 4,
    销售转交承接: 3,
    高风险重新分配建议: 2,
    续费重新分配建议: 1
  };
  return wait(candidates.sort((a, b) => queueRank[b.queueType] - queueRank[a.queueType] || b.customerValue - a.customerValue));
}

export async function confirmAssignment(decision: CustomerAssignmentDecision) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<{ customer: Customer; sales: User; transfer?: CustomerTransferRecord; task?: FollowTask } | null>('/api/assignments/confirm', { method: 'POST', body: decision }));
  }
  const { mockDB } = await getDemoRuntime();
  const operator = await getDemoCurrentUser();
  if (!canManageAssignments(operator)) return wait(null);
  const customer = mockDB.customers.find((item) => item.id === decision.customerId);
  const sales = mockDB.users.find((item) => item.id === decision.salesId && item.role === 'sales' && item.status === '在职');
  const normalizedReason = decision.reason.trim();
  const validation = validateAssignmentDecision({ customer, sales, operator, reason: normalizedReason });
  if (!validation.ok) {
    await auditAssignmentBlocked(customer, validation.reason || '客户分配状态机校验未通过', sales?.id || decision.salesId);
    return wait(null);
  }
  if (!customer || !sales) return wait(null);

  const fromSalesId = customer.salesId;
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  customer.salesId = sales.id;
  mockDB.followTasks.forEach((task) => {
    if (task.customerId === customer.id && !['已完成', '已取消'].includes(task.status)) task.assignedSalesId = sales.id;
  });
  mockDB.memberships.forEach((membership) => {
    if (membership.customerId === customer.id) membership.assignedSalesId = sales.id;
  });

  const transfer: CustomerTransferRecord | undefined =
    fromSalesId === sales.id
      ? undefined
      : {
          id: `transfer-${Date.now()}`,
          customerId: customer.id,
          fromSalesId: fromSalesId || 'unassigned',
          toSalesId: sales.id,
          reason: `${decision.source}：${normalizedReason}`,
          transferredAt: now,
          approvedBy: operator?.id || 'system'
        };
  if (transfer) mockDB.customerTransfers.unshift(transfer);

  const node = mockDB.followNodes.find((item) => item.id === 'node-manual') || mockDB.followNodes[0];
  const existedAcceptanceTask = mockDB.followTasks.some(
    (task) =>
      task.customerId === customer.id &&
      task.assignedSalesId === sales.id &&
      task.source === '老板或店长指派' &&
      !['已完成', '已取消'].includes(task.status) &&
      task.lastInteractionSummary?.includes('销售承接')
  );
  const task: FollowTask | undefined = existedAcceptanceTask
    ? undefined
    : {
        id: `task-assign-${Date.now()}`,
        customerId: customer.id,
        nodeId: node.id,
        source: '老板或店长指派',
        status: '待跟进',
        dueAt: dayjs().add(1, 'day').hour(18).minute(0).second(0).format('YYYY-MM-DD HH:mm:ss'),
        createdAt: now,
        assignedSalesId: sales.id,
        storeId: customer.storeId,
        priority: customer.riskLevel === '高风险' || customer.totalSpend >= 50000 ? '高' : '中',
        lastInteractionSummary: '新客户销售承接：查看客户画像、历史互动和会员权益，24小时内完成首次触达。',
        recommendedScriptId: node.scriptTemplateId,
        aiSuggestion: generateAiSuggestion(
          customer,
          mockDB.posOrders,
          mockDB.interactions,
          mockDB.ticNoteRecords,
          mockDB.knowledgeItems,
          undefined,
          mockDB.memberships,
          mockDB.paymentOrders,
          mockDB.smsConsents
        )
      };
  if (task) mockDB.followTasks.unshift(task);

  mockDB.interactions.unshift({
    id: `interaction-assignment-${Date.now()}`,
    customerId: customer.id,
    taskId: task?.id,
    salesId: sales.id,
    channel: '手动记录',
    type: '系统事件',
    summary: `客户已分配给${sales.name}，${task ? '已生成销售承接任务' : '已有未完成承接任务'}`,
    content: normalizedReason,
    createdAt: now,
    relatedId: transfer?.id
  });

  const { createOperationAudit } = await import('./auditService');
  createOperationAudit({
    module: '客户分配',
    action: fromSalesId === sales.id ? '确认销售承接' : '分配专属销售',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    before: fromSalesId || '未分配',
    after: sales.id,
    summary: `客户${customer.name}已分配给${sales.name}，${task ? '已生成承接任务' : '复用已有承接任务'}`,
    storeId: customer.storeId
  });

  return wait({ customer, sales, transfer, task });
}

export async function batchConfirmAssignments(decisions: CustomerAssignmentDecision[]) {
  if (isBackendApiEnabled()) {
    const results = [];
    for (const decision of decisions) {
      const result = await confirmAssignment(decision);
      if (result) results.push(result);
    }
    return results;
  }
  const results = [];
  for (const decision of decisions) {
    const result = await confirmAssignment(decision);
    if (result) results.push(result);
  }
  return wait(results);
}

export const assignmentService = {
  getAssignmentCandidates,
  confirmAssignment,
  batchConfirmAssignments
};
