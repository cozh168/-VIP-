import { CustomerTag, NodeCompletionMetric, SalesActionReview, SalesCapabilityProfile, TrainingScenario, User } from '../types';
import { getCustomizedTrainingTasks } from './salesKpiService';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { getDemoRuntime, scopeCustomersForUser } from './demoRuntime';
import { wait } from './timing';

type DemoDB = Awaited<ReturnType<typeof getDemoRuntime>>['mockDB'];

const scopedSalesIds = (mockDB: DemoDB, user: User | null) => {
  if (!user) return [];
  if (['boss', 'admin', 'system_admin'].includes(user.role)) return mockDB.users.filter((item) => item.role === 'sales').map((item) => item.id);
  if (user.role === 'store_manager' && user.storeId) return mockDB.users.filter((item) => item.role === 'sales' && item.storeId === user.storeId).map((item) => item.id);
  if (user.role === 'sales') return [user.id];
  return [];
};

const scopeReviews = (mockDB: DemoDB, reviews: SalesActionReview[], user: User | null) => {
  const salesIds = scopedSalesIds(mockDB, user);
  return reviews.filter((review) => salesIds.includes(review.salesId));
};

export async function getSalesActionReviews() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SalesActionReview[]>('/api/ai-coach/reviews'));
  const { mockDB, mockSession } = await getDemoRuntime();
  return wait(scopeReviews(mockDB, mockDB.salesActionReviews, mockSession.currentUser));
}

export async function getSalesActionReview(id: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SalesActionReview | undefined>(`/api/ai-coach/reviews/${id}`));
  const { mockDB, mockSession } = await getDemoRuntime();
  return wait(scopeReviews(mockDB, mockDB.salesActionReviews, mockSession.currentUser).find((review) => review.id === id));
}

export async function getSalesCapabilityProfiles() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SalesCapabilityProfile[]>('/api/ai-coach/profiles'));
  const { mockDB, mockSession } = await getDemoRuntime();
  const salesIds = scopedSalesIds(mockDB, mockSession.currentUser);
  return wait(mockDB.salesCapabilityProfiles.filter((profile) => salesIds.includes(profile.salesId)));
}

export async function getTrainingScenarios() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<TrainingScenario[]>('/api/ai-coach/scenarios'));
  const { mockDB } = await getDemoRuntime();
  return wait(mockDB.trainingScenarios.filter((item) => item.enabled));
}

export async function getCustomerTags(customerId?: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<CustomerTag[]>('/api/ai-coach/customer-tags', { query: { customerId } }));
  const { mockDB, mockSession } = await getDemoRuntime();
  const scopedCustomerIds = scopeCustomersForUser(mockDB.customers, mockSession.currentUser).map((customer) => customer.id);
  const tags = mockDB.customerTags.filter((tag) => scopedCustomerIds.includes(tag.customerId));
  return wait(customerId ? tags.filter((tag) => tag.customerId === customerId) : tags);
}

export async function updateCustomerTag(tag: CustomerTag) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<CustomerTag>(`/api/ai-coach/customer-tags/${tag.id}`, { method: 'PUT', body: tag }));
  const { mockDB } = await getDemoRuntime();
  const index = mockDB.customerTags.findIndex((item) => item.id === tag.id);
  if (index >= 0) mockDB.customerTags[index] = tag;
  return wait(tag);
}

export async function getNodeCompletionMetrics(): Promise<NodeCompletionMetric[]> {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<NodeCompletionMetric[]>('/api/ai-coach/node-metrics'));
  const { mockDB, mockSession } = await getDemoRuntime();
  const user = mockSession.currentUser;
  const tasks = !user
    ? []
    : ['boss', 'admin', 'system_admin', 'finance'].includes(user.role)
      ? mockDB.followTasks
      : user.role === 'store_manager'
        ? mockDB.followTasks.filter((task) => task.storeId === user.storeId)
        : user.role === 'sales'
          ? mockDB.followTasks.filter((task) => task.assignedSalesId === user.id)
          : mockDB.followTasks.filter((task) => task.storeId === user.storeId);
  const nodeMetrics = mockDB.followNodes.map((node) => {
    const nodeTasks = tasks.filter((task) => task.nodeId === node.id);
    const completedCount = nodeTasks.filter((task) => task.status === '已完成').length;
    return {
      nodeId: node.id,
      nodeName: node.name,
      nodeType: node.type,
      dueCount: nodeTasks.length,
      completedCount,
      overdueCount: nodeTasks.filter((task) => task.status === '已逾期').length,
      completionRate: nodeTasks.length ? Math.round((completedCount / nodeTasks.length) * 100) : 0
    } satisfies NodeCompletionMetric;
  });
  return wait(nodeMetrics.filter((item) => item.dueCount > 0));
}

export async function generateReviewFromTask(taskId: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SalesActionReview | undefined>('/api/ai-coach/reviews/generate', { method: 'POST', body: { taskId } }));
  const { mockDB } = await getDemoRuntime();
  const existing = mockDB.salesActionReviews.find((review) => review.taskId === taskId);
  if (existing) return wait(existing);
  const task = mockDB.followTasks.find((item) => item.id === taskId);
  if (!task) return wait(undefined);
  const customer = mockDB.customers.find((item) => item.id === task.customerId);
  const node = mockDB.followNodes.find((item) => item.id === task.nodeId);
  const review: SalesActionReview = {
    id: `review-new-${Date.now()}`,
    taskId,
    customerId: task.customerId,
    salesId: task.assignedSalesId,
    storeId: task.storeId,
    actionType: '跟进执行',
    channel: node?.defaultChannel || '企业微信',
    nodeName: node?.name || task.source,
    actionSummary: `系统根据${node?.name || '当前任务'}生成待复盘记录`,
    how: `销售需要先引用${customer?.preference.favoriteDishes[0] || '客户偏好'}，再说明本次服务动作。`,
    why: '该节点会影响客户服务连续性和后续复购，需要形成可追踪闭环。',
    aiAdvice: '建议补充客户画像、互动结果和下次跟进时间，再由AI进行完整跟进评估。',
    score: 70,
    dimensions: [
      { key: 'profile', label: '客户画像引用', score: 68, comment: '待补充画像引用' },
      { key: 'node', label: '节点动作完整', score: 72, comment: '基本符合节点要求' },
      { key: 'script', label: '话术质量', score: 70, comment: '可使用标准话术优化' },
      { key: 'close', label: '下一步闭环', score: 66, comment: '需要明确下一步时间' }
    ],
    problems: [{ title: '记录信息不足', severity: '中', evidence: '缺少完整沟通内容和客户回应' }],
    suggestions: [{ title: '完善跟进记录', detail: '补齐沟通渠道、客户反馈、偏好更新和下次动作。' }],
    citedKnowledgeIds: mockDB.knowledgeItems.slice(0, 2).map((item) => item.id),
    createdAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
    reviewStatus: '待复核',
    rubricVersion: 'sales-review-rubric-v1.0',
    modelVersion: 'rule-ai-coach-review-v1.2',
    evidenceTimeRange: `${task.createdAt.slice(0, 10)} 至 ${new Date().toISOString().slice(0, 10)}`,
    confidence: 68,
    appealStatus: '未申诉'
  };
  mockDB.salesActionReviews.unshift(review);
  return wait(review);
}

export async function reviewSalesActionReview(
  id: string,
  payload: { decision?: 'approve' | 'void' | 'needs_appeal_handling'; comment?: string; score?: number }
) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SalesActionReview>(`/api/ai-coach/reviews/${id}/review`, { method: 'POST', body: payload }));
  const { mockDB, mockSession } = await getDemoRuntime();
  const review = mockDB.salesActionReviews.find((item) => item.id === id);
  if (!review) throw new Error('跟进评估记录不存在');
  const user = mockSession.currentUser;
  const canReview = user && (['boss', 'admin', 'system_admin'].includes(user.role) || (user.role === 'store_manager' && user.storeId === review.storeId));
  if (!canReview) throw new Error('无权复核该销售跟进评估');
  const decision = payload.decision || 'approve';
  review.reviewStatus = decision === 'approve' ? '已复核' : decision === 'void' ? '已作废' : '需申诉处理';
  review.reviewComment = payload.comment || '人工复核通过';
  review.reviewerId = user?.id;
  review.reviewedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
  if (typeof payload.score === 'number') review.score = Math.max(0, Math.min(100, Math.round(payload.score)));
  if (decision === 'needs_appeal_handling' && review.appealStatus === '未申诉') review.appealStatus = '申诉中';
  return wait(review);
}

export async function appealSalesActionReview(id: string, reason: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SalesActionReview>(`/api/ai-coach/reviews/${id}/appeal`, { method: 'POST', body: { reason } }));
  const { mockDB, mockSession } = await getDemoRuntime();
  const review = mockDB.salesActionReviews.find((item) => item.id === id);
  if (!review) throw new Error('跟进评估记录不存在');
  if (mockSession.currentUser?.role !== 'sales' || mockSession.currentUser.id !== review.salesId) throw new Error('只有该记录所属销售可以申诉');
  review.reviewStatus = '需申诉处理';
  review.appealStatus = '申诉中';
  review.appealReason = reason;
  review.appealedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
  return wait(review);
}

export async function resolveSalesActionReviewAppeal(
  id: string,
  payload: { decision?: 'approve' | 'reject'; comment?: string; score?: number }
) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SalesActionReview>(`/api/ai-coach/reviews/${id}/appeal/resolve`, { method: 'POST', body: payload }));
  const { mockDB, mockSession } = await getDemoRuntime();
  const review = mockDB.salesActionReviews.find((item) => item.id === id);
  if (!review) throw new Error('跟进评估记录不存在');
  const user = mockSession.currentUser;
  const canReview = user && (['boss', 'admin', 'system_admin'].includes(user.role) || (user.role === 'store_manager' && user.storeId === review.storeId));
  if (!canReview) throw new Error('无权处理该跟进评估申诉');
  review.reviewStatus = '已复核';
  review.appealStatus = payload.decision === 'approve' ? '申诉通过' : '申诉驳回';
  review.reviewComment = payload.comment || '申诉已处理';
  review.reviewerId = user?.id;
  review.reviewedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
  review.appealHandledAt = review.reviewedAt;
  if (typeof payload.score === 'number') review.score = Math.max(0, Math.min(100, Math.round(payload.score)));
  return wait(review);
}

export async function getCoachSummary() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<{ reviewCount: number; avgScore: number; lowScore: number; trainingSalesCount: number; activeScenarios: number }>('/api/ai-coach/summary'));
  const { mockDB, mockSession } = await getDemoRuntime();
  const reviews = scopeReviews(mockDB, mockDB.salesActionReviews, mockSession.currentUser);
  const profiles = await getSalesCapabilityProfiles();
  const lowScore = reviews.filter((review) => review.score < 75).length;
  const avgScore = reviews.length ? Math.round(reviews.reduce((sum, item) => sum + item.score, 0) / reviews.length) : 0;
  return wait({
    reviewCount: reviews.length,
    avgScore,
    lowScore,
    trainingSalesCount: profiles.filter((profile: SalesCapabilityProfile) => profile.weaknesses.length > 0).length,
    activeScenarios: mockDB.trainingScenarios.filter((item: TrainingScenario) => item.enabled).length
  });
}

export const aiCoachService = {
  getSalesActionReviews,
  getSalesActionReview,
  getSalesCapabilityProfiles,
  getTrainingScenarios,
  getCustomerTags,
  updateCustomerTag,
  getNodeCompletionMetrics,
  generateReviewFromTask,
  reviewSalesActionReview,
  appealSalesActionReview,
  resolveSalesActionReviewAppeal,
  getCoachSummary,
  getCustomizedTrainingTasks
};
