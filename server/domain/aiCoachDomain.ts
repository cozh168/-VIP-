import dayjs from 'dayjs';
import { CustomerTag, CustomerTagCategory, CustomerTagSource, NodeCompletionMetric, SalesActionReview, User } from '../../src/types';
import { createAudit } from '../audit';
import { canAccessCustomer } from '../auth';
import { ServerDB } from '../repository';

type AiCoachErrorCode = 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR';

type AiCoachResult<T> =
  | {
      ok: true;
      data: T;
      existed?: boolean;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: AiCoachErrorCode;
      message: string;
    };

const tagCategories: CustomerTagCategory[] = ['基本信息', '消费', '外貌识别', '喜好忌口', '身份价值', '服务风险', 'AI建议'];
const tagSources: CustomerTagSource[] = ['POS', 'CRM', '企业微信', 'TicNote', '销售手动', 'AI识别', '店长标记', '系统规则'];

function normalizeString(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function canViewAllAiCoach(user: User) {
  return ['boss', 'admin', 'system_admin'].includes(user.role);
}

function salesInScope(db: ServerDB, user: User) {
  if (canViewAllAiCoach(user)) return db.users.filter((item) => item.role === 'sales');
  if (user.role === 'store_manager') return db.users.filter((item) => item.role === 'sales' && item.storeId === user.storeId);
  if (user.role === 'sales') return db.users.filter((item) => item.id === user.id);
  return [];
}

function scopedCustomers(db: ServerDB, user: User) {
  if (!['boss', 'admin', 'store_manager', 'sales', 'system_admin'].includes(user.role)) return [];
  return db.customers.filter((customer) => canAccessCustomer(user, customer));
}

function scopedTasks(db: ServerDB, user: User) {
  if (canViewAllAiCoach(user)) return db.followTasks;
  if (user.role === 'store_manager') return db.followTasks.filter((task) => task.storeId === user.storeId);
  if (user.role === 'sales') return db.followTasks.filter((task) => task.assignedSalesId === user.id);
  return [];
}

function canMaintainTag(db: ServerDB, user: User, tag: CustomerTag) {
  const customer = db.customers.find((item) => item.id === tag.customerId);
  if (!customer || !canAccessCustomer(user, customer)) return false;
  return ['boss', 'admin', 'store_manager', 'sales', 'system_admin'].includes(user.role);
}

function canReviewSalesActionReview(user: User, review: SalesActionReview) {
  if (['boss', 'admin', 'system_admin'].includes(user.role)) return true;
  return user.role === 'store_manager' && user.storeId === review.storeId;
}

function canAppealSalesActionReview(user: User, review: SalesActionReview) {
  return user.role === 'sales' && user.id === review.salesId;
}

function normalizeReviewScore(value: unknown, fallback: number) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(0, Math.min(100, Math.round(numeric)));
}

function ensureSalesReviewGovernanceFields(review: SalesActionReview) {
  review.reviewStatus ||= '待复核';
  review.rubricVersion ||= 'sales-review-rubric-v1.0';
  review.modelVersion ||= 'rule-ai-coach-review-v1.2';
  review.evidenceTimeRange ||= dayjs(review.createdAt).subtract(14, 'day').format('YYYY-MM-DD') + ' 至 ' + dayjs(review.createdAt).format('YYYY-MM-DD');
  review.confidence = normalizeReviewScore(review.confidence, Math.max(55, Math.min(96, review.score + 5)));
  review.appealStatus ||= '未申诉';
  return review;
}

function normalizeTagPatch(payload: Partial<CustomerTag>) {
  const patch: Partial<CustomerTag> = {};
  if ('category' in payload && tagCategories.includes(payload.category as CustomerTagCategory)) patch.category = payload.category;
  if ('name' in payload) patch.name = normalizeString(payload.name);
  if ('value' in payload) patch.value = normalizeString(payload.value);
  if ('source' in payload && tagSources.includes(payload.source as CustomerTagSource)) patch.source = payload.source;
  if ('confidence' in payload) {
    const numeric = Number(payload.confidence);
    if (Number.isFinite(numeric)) patch.confidence = Math.max(0, Math.min(100, Math.round(numeric)));
  }
  if ('editable' in payload && typeof payload.editable === 'boolean') patch.editable = payload.editable;
  if ('usedByAi' in payload && typeof payload.usedByAi === 'boolean') patch.usedByAi = payload.usedByAi;
  if ('description' in payload) patch.description = normalizeString(payload.description);
  return patch;
}

export function getSalesActionReviewsWorkflow(db: ServerDB, user: User): AiCoachResult<SalesActionReview[]> {
  const salesIds = new Set(salesInScope(db, user).map((item) => item.id));
  if (!salesIds.size) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看销售质检记录' };
  return { ok: true, data: db.salesActionReviews.filter((review) => salesIds.has(review.salesId)).map(ensureSalesReviewGovernanceFields) };
}

export function getSalesActionReviewWorkflow(db: ServerDB, user: User, reviewId: string): AiCoachResult<SalesActionReview> {
  const list = getSalesActionReviewsWorkflow(db, user);
  if (!list.ok) return list;
  const review = list.data.find((item) => item.id === reviewId);
  if (!review) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '质检记录不存在' };
  return { ok: true, data: review };
}

export function getCustomerTagsWorkflow(db: ServerDB, user: User, customerId?: string): AiCoachResult<CustomerTag[]> {
  const customerIds = new Set(scopedCustomers(db, user).map((customer) => customer.id));
  if (!customerIds.size && !canViewAllAiCoach(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看客户标签' };
  let tags = db.customerTags.filter((tag) => customerIds.has(tag.customerId));
  if (customerId) tags = tags.filter((tag) => tag.customerId === customerId);
  return { ok: true, data: tags };
}

export function updateCustomerTagWorkflow(db: ServerDB, user: User, tagId: string, payload: Partial<CustomerTag>): AiCoachResult<CustomerTag> {
  const tag = db.customerTags.find((item) => item.id === tagId);
  if (!tag) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户标签不存在' };
  if (!canMaintainTag(db, user, tag)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权维护该客户标签' };
  if (!tag.editable && user.role === 'sales') {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '系统或AI识别标签不能由销售直接修改' };
  }
  const before = `${tag.category}:${tag.name}=${tag.value}`;
  const patch = normalizeTagPatch(payload);
  if (patch.name === '' || patch.value === '') return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '标签名称和值不能为空' };
  Object.assign(tag, patch, { id: tag.id, customerId: tag.customerId, updatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss') });
  const customer = db.customers.find((item) => item.id === tag.customerId);
  createAudit(db, user, {
    module: 'AI教练',
    action: '更新客户标签',
    targetType: '客户标签',
    targetId: tag.id,
    targetName: tag.name,
    before,
    after: `${tag.category}:${tag.name}=${tag.value}`,
    summary: `${customer?.name || '客户'}标签已更新：${tag.name}`,
    storeId: customer?.storeId
  });
  return { ok: true, data: tag };
}

export function getNodeMetricsWorkflow(db: ServerDB, user: User): AiCoachResult<NodeCompletionMetric[]> {
  const tasks = scopedTasks(db, user);
  if (!tasks.length && !['boss', 'admin', 'store_manager', 'sales', 'system_admin'].includes(user.role)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看节点完成率' };
  }
  const metrics = db.followNodes.map((node) => {
    const nodeTasks = tasks.filter((task) => task.nodeId === node.id);
    return {
      nodeId: node.id,
      nodeName: node.name,
      nodeType: node.type,
      dueCount: nodeTasks.length,
      completedCount: nodeTasks.filter((task) => task.status === '已完成').length,
      overdueCount: nodeTasks.filter((task) => task.status === '已逾期').length,
      completionRate: nodeTasks.length ? Math.round((nodeTasks.filter((task) => task.status === '已完成').length / nodeTasks.length) * 100) : 0
    };
  }).filter((item) => item.dueCount > 0);
  return { ok: true, data: metrics };
}

export function generateSalesActionReviewWorkflow(db: ServerDB, user: User, taskId?: string): AiCoachResult<SalesActionReview> {
  const task = taskId ? db.followTasks.find((item) => item.id === taskId) : undefined;
  if (!task) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '任务不存在' };
  if (!scopedTasks(db, user).some((item) => item.id === task.id)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权生成该任务质检' };
  }
  const existed = db.salesActionReviews.find((review) => review.taskId === task.id);
  if (existed) return { ok: true, data: existed, existed: true };
  const customer = db.customers.find((item) => item.id === task.customerId);
  const node = db.followNodes.find((item) => item.id === task.nodeId);
  const relatedInteractions = db.interactions.filter((item) => item.taskId === task.id || item.customerId === task.customerId).slice(0, 3);
  const latestConversationAnalysis = (db.conversationAnalysisResults || [])
    .filter((item) => item.customerId === task.customerId && item.analysisStatus === 'success')
    .sort((a, b) => dayjs(b.updatedAt).valueOf() - dayjs(a.updatedAt).valueOf())[0];
  const hasClosedLoop = Boolean(task.completedAt || relatedInteractions.some((item) => item.result === '成功跟进'));
  const profileEvidence = latestConversationAnalysis?.customerIntent || customer?.preference.favoriteDishes[0] || customer?.preference.seatPreference || '客户画像';
  const analysisRisk = latestConversationAnalysis?.riskSignals.join('、');
  const analysisNextAction = latestConversationAnalysis?.nextActions[0];
  const review: SalesActionReview = {
    id: `review-srv-${Date.now()}`,
    taskId: task.id,
    customerId: task.customerId,
    salesId: task.assignedSalesId,
    storeId: task.storeId,
    actionType: task.paymentOrderId || task.membershipId ? '续费推进' : '跟进执行',
    channel: node?.defaultChannel || '企业微信',
    nodeName: node?.name || task.source,
    actionSummary: latestConversationAnalysis ? `已结合${latestConversationAnalysis.provider}对话分析生成跟进质检` : hasClosedLoop ? `已根据${node?.name || '当前任务'}生成跟进质检` : `系统根据${node?.name || '当前任务'}生成待复盘记录`,
    how: `销售需要先引用${profileEvidence}，再说明本次服务动作，并记录客户回应。`,
    why: analysisRisk ? `对话分析识别到${analysisRisk}，该节点需要形成可追踪闭环。` : '该节点会影响客户服务连续性、续费转化和后续复购，需要形成可追踪闭环。',
    aiAdvice: latestConversationAnalysis ? `优先处理：${analysisNextAction || '补充客户回应和下次动作'}。` : hasClosedLoop ? '建议继续补充客户回应和下次动作，用于训练同类客户跟进话术。' : '建议补充客户画像、沟通结果和下次跟进时间，再由AI进行完整质检。',
    score: latestConversationAnalysis ? Math.max(55, Math.min(95, latestConversationAnalysis.qualityScore)) : hasClosedLoop ? 78 : 70,
    dimensions: [
      { key: 'profile', label: '客户画像引用', score: latestConversationAnalysis ? Math.max(60, latestConversationAnalysis.confidence) : hasClosedLoop ? 76 : 68, comment: latestConversationAnalysis ? `已引用对话分析：${latestConversationAnalysis.customerIntent}` : hasClosedLoop ? '已引用部分客户证据' : '待补充画像引用' },
      { key: 'node', label: '节点动作完整', score: hasClosedLoop ? 80 : 72, comment: '基本符合节点要求' },
      { key: 'script', label: '话术质量', score: latestConversationAnalysis?.qualityDimensions.find((item) => item.key === 'script')?.score || (hasClosedLoop ? 78 : 70), comment: '可使用标准话术优化' },
      { key: 'close', label: '下一步闭环', score: latestConversationAnalysis?.qualityDimensions.find((item) => item.key === 'close')?.score || (hasClosedLoop ? 76 : 66), comment: analysisNextAction || (hasClosedLoop ? '已有闭环记录，仍可明确下次时间' : '需要明确下一步时间') }
    ],
    problems: hasClosedLoop
      ? [{ title: latestConversationAnalysis?.objections[0] || '客户回应记录不够结构化', severity: latestConversationAnalysis?.riskSignals.length ? '中' : '低', evidence: latestConversationAnalysis?.riskSignals.join('、') || relatedInteractions[0]?.summary || '已有跟进记录但证据仍可更清晰' }]
      : [{ title: latestConversationAnalysis?.riskSignals[0] || '记录信息不足', severity: latestConversationAnalysis?.riskSignals.length ? '高' : '中', evidence: latestConversationAnalysis?.customerIntent || '缺少完整沟通内容和客户回应' }],
    suggestions: [{ title: '完善跟进记录', detail: analysisNextAction || '补齐沟通渠道、客户反馈、偏好更新和下次动作。' }],
    citedKnowledgeIds: db.knowledgeItems.slice(0, 2).map((item) => item.id),
    createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    reviewStatus: '待复核',
    rubricVersion: 'sales-review-rubric-v1.0',
    modelVersion: latestConversationAnalysis ? `${latestConversationAnalysis.modelVersion}+ai-coach-review-v1.2` : 'rule-ai-coach-review-v1.2',
    evidenceTimeRange: `${dayjs(task.createdAt).subtract(14, 'day').format('YYYY-MM-DD')} 至 ${dayjs().format('YYYY-MM-DD')}`,
    confidence: latestConversationAnalysis ? Math.max(60, latestConversationAnalysis.confidence) : hasClosedLoop ? 84 : 68,
    appealStatus: '未申诉'
  };
  db.salesActionReviews.unshift(review);
  createAudit(db, user, {
    module: 'AI教练',
    action: '生成销售质检',
    targetType: '质检报告',
    targetId: review.id,
    targetName: review.nodeName,
    after: String(review.score),
    summary: `已为${customer?.name || '客户'}的${review.nodeName}生成AI质检`,
    storeId: task.storeId
  });
  return { ok: true, data: review };
}

export function reviewSalesActionReviewWorkflow(
  db: ServerDB,
  user: User,
  reviewId: string,
  payload: { decision?: 'approve' | 'void' | 'needs_appeal_handling'; comment?: string; score?: number }
): AiCoachResult<SalesActionReview> {
  const review = db.salesActionReviews.find((item) => item.id === reviewId);
  if (!review) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '质检记录不存在' };
  ensureSalesReviewGovernanceFields(review);
  if (!canReviewSalesActionReview(user, review)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权复核该销售质检' };
  }
  const decision = payload.decision || 'approve';
  const comment = normalizeString(payload.comment);
  if (decision !== 'approve' && !comment) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '作废或转申诉处理必须填写复核说明' };
  }
  const before = `${review.reviewStatus}/${review.score}/${review.appealStatus}`;
  if (payload.score !== undefined) review.score = normalizeReviewScore(payload.score, review.score);
  review.reviewStatus = decision === 'approve' ? '已复核' : decision === 'void' ? '已作废' : '需申诉处理';
  review.reviewComment = comment || '人工复核通过';
  review.reviewerId = user.id;
  review.reviewedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  if (decision === 'needs_appeal_handling' && review.appealStatus === '未申诉') review.appealStatus = '申诉中';
  createAudit(db, user, {
    module: 'AI教练',
    action: '复核销售质检',
    targetType: '质检报告',
    targetId: review.id,
    targetName: review.nodeName,
    before,
    after: `${review.reviewStatus}/${review.score}/${review.appealStatus}`,
    summary: `已复核${review.nodeName}质检：${review.reviewStatus}`,
    storeId: review.storeId
  });
  return { ok: true, data: review };
}

export function appealSalesActionReviewWorkflow(
  db: ServerDB,
  user: User,
  reviewId: string,
  payload: { reason?: string }
): AiCoachResult<SalesActionReview> {
  const review = db.salesActionReviews.find((item) => item.id === reviewId);
  if (!review) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '质检记录不存在' };
  ensureSalesReviewGovernanceFields(review);
  if (!canAppealSalesActionReview(user, review)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '只有该记录所属销售可以提交质检申诉' };
  }
  const reason = normalizeString(payload.reason);
  if (!reason) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '提交申诉必须填写原因' };
  const before = `${review.reviewStatus}/${review.appealStatus}`;
  review.reviewStatus = '需申诉处理';
  review.appealStatus = '申诉中';
  review.appealReason = reason;
  review.appealedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  createAudit(db, user, {
    module: 'AI教练',
    action: '提交质检申诉',
    targetType: '质检报告',
    targetId: review.id,
    targetName: review.nodeName,
    before,
    after: `${review.reviewStatus}/${review.appealStatus}`,
    summary: `销售对${review.nodeName}质检提交申诉`,
    storeId: review.storeId
  });
  return { ok: true, data: review };
}

export function resolveSalesActionReviewAppealWorkflow(
  db: ServerDB,
  user: User,
  reviewId: string,
  payload: { decision?: 'approve' | 'reject'; comment?: string; score?: number }
): AiCoachResult<SalesActionReview> {
  const review = db.salesActionReviews.find((item) => item.id === reviewId);
  if (!review) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '质检记录不存在' };
  ensureSalesReviewGovernanceFields(review);
  if (!canReviewSalesActionReview(user, review)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权处理该质检申诉' };
  }
  if (review.appealStatus !== '申诉中') {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '当前质检没有待处理申诉' };
  }
  const decision = payload.decision || 'reject';
  const comment = normalizeString(payload.comment);
  if (!comment) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '处理申诉必须填写说明' };
  const before = `${review.reviewStatus}/${review.score}/${review.appealStatus}`;
  if (payload.score !== undefined) review.score = normalizeReviewScore(payload.score, review.score);
  review.appealStatus = decision === 'approve' ? '申诉通过' : '申诉驳回';
  review.reviewStatus = '已复核';
  review.reviewerId = user.id;
  review.reviewedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  review.reviewComment = comment;
  review.appealHandledAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  createAudit(db, user, {
    module: 'AI教练',
    action: '处理质检申诉',
    targetType: '质检报告',
    targetId: review.id,
    targetName: review.nodeName,
    before,
    after: `${review.reviewStatus}/${review.score}/${review.appealStatus}`,
    summary: `已处理${review.nodeName}质检申诉：${review.appealStatus}`,
    storeId: review.storeId
  });
  return { ok: true, data: review };
}
