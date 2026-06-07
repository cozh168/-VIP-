import { createHash } from 'node:crypto';
import dayjs from 'dayjs';
import {
  ConversationAnalysisProviderResult,
  ConversationAnalysisResult,
  ConversationAnalysisStatus,
  ConversationSourceType,
  CustomerTag,
  FollowTask,
  KnowledgeItem,
  TicNoteRecord,
  User
} from '../../src/types';
import { createAudit } from '../audit';
import { canAccessCustomer, requireRoles } from '../auth';
import { analyzeConversationExternalProvider } from '../providers/externalProviders';
import { ServerDB } from '../repository';
import { generateSalesActionReviewWorkflow } from './aiCoachDomain';
import { recordProviderRequest } from './integrationDomain';

type ConversationAnalysisErrorCode = 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR' | 'NOT_CONFIGURED' | 'PROVIDER_ERROR';
export type ConversationAnalysisApplyAction = 'task' | 'tag' | 'knowledge' | 'review';

export type ConversationAnalysisWorkflowResult<T> =
  | { ok: true; data: T }
  | { ok: false; httpStatus: number; errorCode: ConversationAnalysisErrorCode; message: string };

function nowText() {
  return dayjs().format('YYYY-MM-DD HH:mm:ss');
}

function shortHash(value: string) {
  return createHash('sha1').update(value).digest('hex').slice(0, 24);
}

function resultId(sourceType: ConversationSourceType, sourceId: string) {
  return `conv-${shortHash(`${sourceType}:${sourceId}`)}`;
}

function normalizeScore(value: unknown, fallback: number) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(0, Math.min(100, Math.round(numeric)));
}

function ensureResults(db: ServerDB) {
  db.conversationAnalysisResults ||= [];
  return db.conversationAnalysisResults;
}

function canViewUnlinkedTicNote(user: User) {
  return ['boss', 'admin', 'system_admin'].includes(user.role);
}

function canUseConversationAnalysis(user: User | null) {
  return requireRoles(user, ['boss', 'admin', 'store_manager', 'sales', 'system_admin']);
}

function canApplyKnowledge(user: User) {
  return ['boss', 'admin', 'store_manager', 'system_admin'].includes(user.role);
}

function canAccessResult(db: ServerDB, user: User, result: ConversationAnalysisResult) {
  if (!result.customerId) return canViewUnlinkedTicNote(user);
  const customer = db.customers.find((item) => item.id === result.customerId);
  return Boolean(customer && canAccessCustomer(user, customer));
}

function canAccessTicNoteRecord(db: ServerDB, user: User, record: TicNoteRecord) {
  if (!record.customerId) return canViewUnlinkedTicNote(user);
  const customer = db.customers.find((item) => item.id === record.customerId);
  return Boolean(customer && canAccessCustomer(user, customer));
}

function normalizeProviderResult(
  existing: ConversationAnalysisResult | undefined,
  record: TicNoteRecord,
  providerResult: ConversationAnalysisProviderResult
): ConversationAnalysisResult {
  const now = nowText();
  const sourceText = [record.summary, record.transcript].filter(Boolean).join('；');
  const fallbackRisk = record.sentiment === '消极' ? ['通话情绪消极'] : [];
  const fallbackAction = record.nextAction ? [record.nextAction] : ['继续按服务节点维护'];
  const analysisStatus: ConversationAnalysisStatus = providerResult.analysisStatus || 'failed';
  return {
    id: existing?.id || resultId('TicNote', record.id),
    sourceType: 'TicNote',
    sourceId: record.id,
    customerId: record.customerId,
    salesId: record.caller,
    storeId: existing?.storeId,
    provider: providerResult.provider || (record.audioUrl ? '通义听悟' : '对话分析'),
    analysisStatus,
    providerTaskId: providerResult.taskId || existing?.providerTaskId,
    customerIntent: providerResult.customerIntent || existing?.customerIntent || (record.sentiment === '消极' ? '服务风险，需要店长复盘' : '常规服务跟进'),
    emotion: providerResult.emotion || existing?.emotion || record.sentiment || '中性',
    riskSignals: providerResult.riskSignals || existing?.riskSignals || fallbackRisk,
    objections: providerResult.objections || existing?.objections || [],
    preferences: providerResult.preferences || existing?.preferences || record.keywords,
    nextActions: providerResult.nextActions || existing?.nextActions || fallbackAction,
    qualityScore: normalizeScore(providerResult.qualityScore, existing?.qualityScore || (analysisStatus === 'success' ? 76 : 0)),
    qualityDimensions: providerResult.qualityDimensions || existing?.qualityDimensions || [],
    suggestedTags: providerResult.suggestedTags || existing?.suggestedTags || record.keywords,
    suggestedTask: providerResult.suggestedTask || existing?.suggestedTask,
    suggestedKnowledge: providerResult.suggestedKnowledge || existing?.suggestedKnowledge,
    confidence: normalizeScore(providerResult.confidence, existing?.confidence || (analysisStatus === 'success' ? 70 : 0)),
    modelVersion: providerResult.modelVersion || existing?.modelVersion || 'conversation-analysis-provider-v1',
    rawResultMasked: providerResult.rawResultMasked || existing?.rawResultMasked,
    failureReason: providerResult.failureReason || existing?.failureReason,
    appliedTaskId: existing?.appliedTaskId,
    appliedKnowledgeId: existing?.appliedKnowledgeId,
    appliedReviewId: existing?.appliedReviewId,
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };
}

function normalizeCallbackResult(
  existing: ConversationAnalysisResult | undefined,
  payload: Partial<ConversationAnalysisProviderResult> & {
    sourceType?: ConversationSourceType;
    sourceId?: string;
    customerId?: string;
    salesId?: string;
    storeId?: string;
  }
): ConversationAnalysisResult {
  const now = nowText();
  const sourceType = payload.sourceType || existing?.sourceType || 'TicNote';
  const sourceId = payload.sourceId || existing?.sourceId || payload.taskId || `callback-${Date.now()}`;
  return {
    id: existing?.id || resultId(sourceType, sourceId),
    sourceType,
    sourceId,
    customerId: payload.customerId || existing?.customerId,
    salesId: payload.salesId || existing?.salesId,
    storeId: payload.storeId || existing?.storeId,
    provider: payload.provider || existing?.provider || '对话分析',
    analysisStatus: payload.analysisStatus || existing?.analysisStatus || 'pending',
    providerTaskId: payload.taskId || existing?.providerTaskId,
    customerIntent: payload.customerIntent || existing?.customerIntent || '',
    emotion: payload.emotion || existing?.emotion || '中性',
    riskSignals: payload.riskSignals || existing?.riskSignals || [],
    objections: payload.objections || existing?.objections || [],
    preferences: payload.preferences || existing?.preferences || [],
    nextActions: payload.nextActions || existing?.nextActions || [],
    qualityScore: normalizeScore(payload.qualityScore, existing?.qualityScore || 0),
    qualityDimensions: payload.qualityDimensions || existing?.qualityDimensions || [],
    suggestedTags: payload.suggestedTags || existing?.suggestedTags || [],
    suggestedTask: payload.suggestedTask || existing?.suggestedTask,
    suggestedKnowledge: payload.suggestedKnowledge || existing?.suggestedKnowledge,
    confidence: normalizeScore(payload.confidence, existing?.confidence || 0),
    modelVersion: payload.modelVersion || existing?.modelVersion || 'conversation-analysis-provider-v1',
    rawResultMasked: payload.rawResultMasked || existing?.rawResultMasked,
    failureReason: payload.failureReason || existing?.failureReason,
    appliedTaskId: existing?.appliedTaskId,
    appliedKnowledgeId: existing?.appliedKnowledgeId,
    appliedReviewId: existing?.appliedReviewId,
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };
}

function upsertResult(db: ServerDB, result: ConversationAnalysisResult) {
  const list = ensureResults(db);
  const index = list.findIndex((item) => item.id === result.id || (item.sourceType === result.sourceType && item.sourceId === result.sourceId));
  if (index >= 0) list[index] = result;
  else list.unshift(result);
  return result;
}

function buildCustomerContext(db: ServerDB, record: TicNoteRecord) {
  const customer = record.customerId ? db.customers.find((item) => item.id === record.customerId) : undefined;
  if (!customer) return undefined;
  return {
    customerId: customer.id,
    vipLevel: customer.vipLevel,
    riskLevel: customer.riskLevel,
    tags: customer.tags,
    favoriteDishes: customer.preference.favoriteDishes,
    seatPreference: customer.preference.seatPreference,
    isEnterprise: customer.isEnterprise,
    totalSpend: customer.totalSpend,
    consumeCount: customer.consumeCount
  };
}

function callbackUrl() {
  const baseUrl = (process.env.PUBLIC_API_BASE_URL || process.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
  return baseUrl ? `${baseUrl}/api/conversation-analysis/callback` : undefined;
}

export async function analyzeTicNoteRecordWorkflow(db: ServerDB, user: User, recordId: string): Promise<ConversationAnalysisWorkflowResult<ConversationAnalysisResult>> {
  if (!canUseConversationAnalysis(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能使用对话分析' };
  const record = db.ticNoteRecords.find((item) => item.id === recordId);
  if (!record) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: 'TicNote记录不存在' };
  if (!canAccessTicNoteRecord(db, user, record)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权分析该TicNote记录' };
  const existing = ensureResults(db).find((item) => item.sourceType === 'TicNote' && item.sourceId === record.id);
  if (existing?.analysisStatus === 'pending') return { ok: true, data: existing };

  const startedAt = Date.now();
  const input = {
    sourceType: 'TicNote' as const,
    sourceId: record.id,
    customerId: record.customerId,
    salesId: record.caller,
    storeId: record.customerId ? db.customers.find((item) => item.id === record.customerId)?.storeId : undefined,
    audioUrl: record.audioUrl,
    transcript: record.audioUrl ? undefined : record.transcript,
    summary: record.summary,
    customerContext: buildCustomerContext(db, record),
    callbackUrl: callbackUrl(),
    idempotencyKey: `TicNote:${record.recordId}:${record.audioUrl ? 'audio' : 'transcript'}`
  };
  const providerResult = await analyzeConversationExternalProvider(input);
  recordProviderRequest(db, {
    provider: 'TicNote',
    direction: 'outbound',
    operation: '对话分析',
    endpoint: '/conversation/analyze',
    method: 'POST',
    status: providerResult.analysisStatus === 'failed' ? (providerResult.errorCode === 'NOT_CONFIGURED' ? 'blocked' : 'failed') : providerResult.analysisStatus === 'pending' ? 'pending' : 'success',
    httpStatus: providerResult.errorCode === 'NOT_CONFIGURED' ? 503 : providerResult.analysisStatus === 'failed' ? 502 : providerResult.analysisStatus === 'pending' ? 202 : 200,
    requestId: providerResult.taskId || input.idempotencyKey,
    durationMs: Date.now() - startedAt,
    requestSummary: `${record.audioUrl ? 'audioUrl' : 'transcript'}优先分析 ${record.recordId}`,
    responseSummary: providerResult.customerIntent || providerResult.failureReason || providerResult.analysisStatus,
    errorMessage: providerResult.failureReason
  });

  if (providerResult.errorCode === 'NOT_CONFIGURED') {
    return { ok: false, httpStatus: 409, errorCode: 'NOT_CONFIGURED', message: providerResult.failureReason || '通义听悟/对话分析Provider未配置' };
  }

  const result = upsertResult(db, {
    ...normalizeProviderResult(existing, record, providerResult),
    storeId: input.storeId || existing?.storeId
  });
  const customer = result.customerId ? db.customers.find((item) => item.id === result.customerId) : undefined;
  createAudit(db, user, {
    module: '对话分析',
    action: '分析TicNote听记',
    targetType: customer ? '客户' : '系统',
    targetId: customer?.id || record.id,
    targetName: customer?.name || record.recordId,
    after: `${result.analysisStatus} / ${result.provider}`,
    summary: `已提交${record.recordId}进行${result.provider}分析`,
    result: result.analysisStatus === 'failed' ? '失败' : '成功',
    storeId: customer?.storeId
  });
  return { ok: true, data: result };
}

export async function batchAnalyzeConversationWorkflow(db: ServerDB, user: User, limit = 20): Promise<ConversationAnalysisWorkflowResult<ConversationAnalysisResult[]>> {
  if (!canUseConversationAnalysis(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能批量使用对话分析' };
  const cappedLimit = Math.max(1, Math.min(50, Math.floor(Number(limit) || 20)));
  const existingKeys = new Set(ensureResults(db).filter((item) => ['success', 'pending'].includes(item.analysisStatus)).map((item) => `${item.sourceType}:${item.sourceId}`));
  const records = db.ticNoteRecords
    .filter((record) => !existingKeys.has(`TicNote:${record.id}`) && canAccessTicNoteRecord(db, user, record))
    .slice(0, cappedLimit);
  const results: ConversationAnalysisResult[] = [];
  for (const record of records) {
    const result = await analyzeTicNoteRecordWorkflow(db, user, record.id);
    if (result.ok) results.push(result.data);
  }
  return { ok: true, data: results };
}

export function handleConversationAnalysisCallbackWorkflow(
  db: ServerDB,
  payload: Partial<ConversationAnalysisProviderResult> & { sourceType?: ConversationSourceType; sourceId?: string; customerId?: string; salesId?: string; storeId?: string }
): ConversationAnalysisWorkflowResult<ConversationAnalysisResult> {
  const sourceType = payload.sourceType || 'TicNote';
  const sourceId = payload.sourceId || '';
  if (!sourceId && !payload.taskId) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '回调缺少sourceId或taskId' };
  const existing = ensureResults(db).find((item) => (sourceId && item.sourceType === sourceType && item.sourceId === sourceId) || (payload.taskId && item.providerTaskId === payload.taskId));
  const result = upsertResult(db, normalizeCallbackResult(existing, payload));
  return { ok: true, data: result };
}

export function getConversationAnalysisResultsWorkflow(
  db: ServerDB,
  user: User,
  query: { sourceType?: ConversationSourceType | string; customerId?: string; status?: ConversationAnalysisStatus | string } = {}
): ConversationAnalysisWorkflowResult<ConversationAnalysisResult[]> {
  if (!canUseConversationAnalysis(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看对话分析结果' };
  let list = ensureResults(db).filter((result) => canAccessResult(db, user, result));
  if (query.sourceType) list = list.filter((result) => result.sourceType === query.sourceType);
  if (query.customerId) list = list.filter((result) => result.customerId === query.customerId);
  if (query.status) list = list.filter((result) => result.analysisStatus === query.status);
  return { ok: true, data: list.sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf()) };
}

function createTaskFromAnalysis(db: ServerDB, user: User, result: ConversationAnalysisResult): ConversationAnalysisWorkflowResult<FollowTask> {
  if (result.appliedTaskId) {
    const existed = db.followTasks.find((item) => item.id === result.appliedTaskId);
    if (existed) return { ok: true, data: existed };
  }
  if (!result.customerId) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '分析结果未关联客户，不能生成任务' };
  const customer = db.customers.find((item) => item.id === result.customerId);
  if (!customer || !canAccessCustomer(user, customer)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权为该客户生成任务' };
  const nodeId = result.suggestedTask?.nodeId || (result.riskSignals.length ? 'node-bad-review' : 'node-ticnote-next');
  const node = db.followNodes.find((item) => item.id === nodeId) || db.followNodes.find((item) => item.id === 'node-ticnote-next') || db.followNodes[0];
  if (!node || !customer.salesId) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '缺少服务节点或专属销售，不能生成任务' };
  const taskId = `task-${result.id}`;
  const existed = db.followTasks.find((item) => item.id === taskId);
  if (existed) {
    result.appliedTaskId = existed.id;
    result.updatedAt = nowText();
    return { ok: true, data: existed };
  }
  const task: FollowTask = {
    id: taskId,
    customerId: customer.id,
    nodeId: node.id,
    source: 'TicNote提取',
    status: result.emotion === '消极' || result.riskSignals.length ? '等待店长处理' : '待跟进',
    dueAt: result.suggestedTask?.dueAt || dayjs().add(result.emotion === '消极' ? 0 : 1, 'day').hour(18).minute(0).second(0).format('YYYY-MM-DD HH:mm:ss'),
    createdAt: nowText(),
    assignedSalesId: result.suggestedTask?.assigneeId || customer.salesId,
    storeId: customer.storeId,
    priority: result.suggestedTask?.priority || (result.emotion === '消极' || result.riskSignals.length ? '高' : '中'),
    lastInteractionSummary: `${result.customerIntent}；${result.nextActions[0] || '待跟进'}`,
    recommendedScriptId: node.scriptTemplateId
  };
  db.followTasks.unshift(task);
  result.appliedTaskId = task.id;
  result.updatedAt = nowText();
  createAudit(db, user, {
    module: '对话分析',
    action: '分析结果生成任务',
    targetType: '任务',
    targetId: task.id,
    targetName: task.source,
    after: task.status,
    summary: `已根据${result.provider}分析结果为${customer.name}生成任务`,
    storeId: customer.storeId
  });
  return { ok: true, data: task };
}

function applyTagsFromAnalysis(db: ServerDB, user: User, result: ConversationAnalysisResult): ConversationAnalysisWorkflowResult<CustomerTag[]> {
  if (!result.customerId) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '分析结果未关联客户，不能生成标签' };
  const customer = db.customers.find((item) => item.id === result.customerId);
  if (!customer || !canAccessCustomer(user, customer)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权维护该客户标签' };
  const names = Array.from(new Set([...result.suggestedTags, ...result.preferences].filter(Boolean))).slice(0, 5);
  if (!names.length) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '分析结果没有可沉淀的标签' };
  db.customerTags ||= [];
  const tags = names.map((name) => {
    const id = `tag-${result.id}-${shortHash(name).slice(0, 8)}`;
    const existed = db.customerTags.find((item) => item.id === id);
    if (existed) return existed;
    const tag: CustomerTag = {
      id,
      customerId: customer.id,
      category: result.riskSignals.length ? '服务风险' : '喜好忌口',
      name,
      value: name,
      source: '对话分析',
      confidence: Math.max(50, result.confidence),
      editable: true,
      usedByAi: true,
      updatedAt: nowText(),
      description: `${result.provider}识别：${result.customerIntent}`
    };
    db.customerTags.unshift(tag);
    return tag;
  });
  result.updatedAt = nowText();
  createAudit(db, user, {
    module: '对话分析',
    action: '分析结果生成标签',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    after: tags.map((item) => item.name).join('、'),
    summary: `已根据对话分析为${customer.name}沉淀客户标签`,
    storeId: customer.storeId
  });
  return { ok: true, data: tags };
}

function createKnowledgeFromAnalysis(db: ServerDB, user: User, result: ConversationAnalysisResult): ConversationAnalysisWorkflowResult<KnowledgeItem> {
  if (!canApplyKnowledge(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能沉淀AI知识库' };
  if (result.appliedKnowledgeId) {
    const existed = db.knowledgeItems.find((item) => item.id === result.appliedKnowledgeId);
    if (existed) return { ok: true, data: existed };
  }
  const knowledgeId = `knowledge-${result.id}`;
  const existed = db.knowledgeItems.find((item) => item.id === knowledgeId);
  if (existed) {
    result.appliedKnowledgeId = existed.id;
    result.updatedAt = nowText();
    return { ok: true, data: existed };
  }
  const suggested = result.suggestedKnowledge;
  const item: KnowledgeItem = {
    id: knowledgeId,
    category: suggested?.category || (result.riskSignals.length ? '异议处理知识库' : 'TicNote语音摘要知识库'),
    title: suggested?.title || `对话分析沉淀：${result.customerIntent || result.sourceId}`,
    content: suggested?.content || `客户意图：${result.customerIntent}\n风险点：${result.riskSignals.join('、') || '无'}\n下一步：${result.nextActions.join('、') || '待补充'}`,
    source: '对话分析',
    status: '待审核',
    applicableNode: result.suggestedTask?.nodeId,
    tags: Array.from(new Set(['对话分析', result.provider, ...result.suggestedTags, ...result.riskSignals])).slice(0, 8),
    usageCount: 0,
    updatedAt: nowText(),
    version: 'v1.0',
    revision: 1,
    referenceCount: 0,
    changeReason: '对话分析结果沉淀为知识候选，等待审核',
    meta: {
      analysisResultId: result.id,
      sourceType: result.sourceType,
      sourceId: result.sourceId,
      confidence: result.confidence
    }
  };
  db.knowledgeItems.unshift(item);
  result.appliedKnowledgeId = item.id;
  result.updatedAt = nowText();
  createAudit(db, user, {
    module: '对话分析',
    action: '分析结果加入知识库',
    targetType: '知识',
    targetId: item.id,
    targetName: item.title,
    after: item.status,
    summary: '已将对话分析结果沉淀为AI知识库候选',
    storeId: result.storeId
  });
  return { ok: true, data: item };
}

export function applyConversationAnalysisResultWorkflow(
  db: ServerDB,
  user: User,
  resultIdValue: string,
  action: ConversationAnalysisApplyAction
): ConversationAnalysisWorkflowResult<unknown> {
  if (!canUseConversationAnalysis(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能应用对话分析结果' };
  const result = ensureResults(db).find((item) => item.id === resultIdValue);
  if (!result) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '对话分析结果不存在' };
  if (!canAccessResult(db, user, result)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权应用该分析结果' };
  if (result.analysisStatus !== 'success') return { ok: false, httpStatus: 409, errorCode: 'PROVIDER_ERROR', message: '只有分析成功的结果可以应用' };
  if (action === 'task') return createTaskFromAnalysis(db, user, result);
  if (action === 'tag') return applyTagsFromAnalysis(db, user, result);
  if (action === 'knowledge') return createKnowledgeFromAnalysis(db, user, result);
  if (action === 'review') {
    const taskResult = createTaskFromAnalysis(db, user, result);
    if (!taskResult.ok) return taskResult;
    const reviewResult = generateSalesActionReviewWorkflow(db, user, taskResult.data.id);
    if (!reviewResult.ok) return reviewResult;
    result.appliedReviewId = reviewResult.data.id;
    result.updatedAt = nowText();
    createAudit(db, user, {
      module: '对话分析',
      action: '分析结果生成销售复盘',
      targetType: '质检报告',
      targetId: reviewResult.data.id,
      targetName: reviewResult.data.nodeName,
      after: String(reviewResult.data.score),
      summary: '已根据对话分析结果生成AI销售复盘',
      storeId: result.storeId
    });
    return { ok: true, data: reviewResult.data };
  }
  return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '不支持的应用动作' };
}
