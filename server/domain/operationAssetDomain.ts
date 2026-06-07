import dayjs from 'dayjs';
import { Channel, KnowledgeCategory, KnowledgeItem, ScriptTemplate, User, VipLevel } from '../../src/types';
import { replaceTemplateVariables, TemplateContext } from '../../src/utils/template';
import { buildCustomerTemplateContext } from '../../src/utils/templateContext';
import { createAudit } from '../audit';
import { canAccessCustomer, requireRoles } from '../auth';
import { ServerDB } from '../repository';

type AssetErrorCode = 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION_ERROR' | 'CONFLICT';

export type AssetWorkflowResult<T> =
  | {
      ok: true;
      data: T;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: AssetErrorCode;
      message: string;
    };

export interface KnowledgeQuery {
  category?: string;
  status?: string;
  keyword?: string;
}

const validChannels: Array<Channel | '企微卡片'> = ['企业微信', '短信', '电话', '到店', 'TicNote听记', '手动记录', '企微卡片'];
const validVipLevels: VipLevel[] = ['非VIP', 'VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户', '待确认VIP'];
const validKnowledgeCategories: KnowledgeCategory[] = [
  '服务规则库',
  '话术模板库',
  '菜品知识库',
  '权益与活动知识库',
  '客户标签规则库',
  '异议处理知识库',
  '销售SOP知识库',
  'TicNote语音摘要知识库'
];
const validKnowledgeSources: KnowledgeItem['source'][] = ['系统内置', '运营录入', 'TicNote沉淀', 'POS数据', 'CRM数据', '企微互动'];
const validKnowledgeStatuses: KnowledgeItem['status'][] = ['待审核', '已启用', '已停用', '审核拒绝'];
const validAuditStatuses: NonNullable<ScriptTemplate['auditStatus']>[] = ['待审核', '审核通过', '审核拒绝'];

function canMaintainAssets(user: User | null) {
  return requireRoles(user, ['boss', 'admin', 'store_manager', 'system_admin']);
}

function canUseAssets(user: User | null) {
  return requireRoles(user, ['boss', 'admin', 'store_manager', 'sales', 'system_admin']);
}

function channelMatchesNode(templateChannel: ScriptTemplate['channel'], nodeChannel?: Channel) {
  if (!nodeChannel) return true;
  if (templateChannel === nodeChannel) return true;
  return nodeChannel === '企业微信' && templateChannel === '企微卡片';
}

function stringArray(value: unknown, maxItems = 20) {
  return Array.isArray(value) ? [...new Set(value.map(String).map((item) => item.trim()).filter(Boolean))].slice(0, maxItems) : undefined;
}

function sanitizeTemplatePatch(payload: Partial<ScriptTemplate> | Record<string, unknown>) {
  const record = payload as Record<string, unknown>;
  const patch: Partial<ScriptTemplate> = {};
  if (typeof record.name === 'string' && record.name.trim()) patch.name = record.name.trim().slice(0, 50);
  if (typeof record.nodeId === 'string') patch.nodeId = record.nodeId.trim() || undefined;
  if (Array.isArray(record.vipLevels)) {
    patch.vipLevels = [...new Set(record.vipLevels.filter((item): item is VipLevel => validVipLevels.includes(item as VipLevel)))];
  }
  if (validChannels.includes(record.channel as ScriptTemplate['channel'])) patch.channel = record.channel as ScriptTemplate['channel'];
  if (typeof record.content === 'string' && record.content.trim()) patch.content = record.content.trim().slice(0, 1200);
  const variables = stringArray(record.variables, 30);
  if (variables) patch.variables = variables;
  if (typeof record.scene === 'string' && record.scene.trim()) patch.scene = record.scene.trim() as ScriptTemplate['scene'];
  if (typeof record.providerTemplateCode === 'string') patch.providerTemplateCode = record.providerTemplateCode.trim() || undefined;
  if (typeof record.signName === 'string') patch.signName = record.signName.trim() || undefined;
  if (validAuditStatuses.includes(record.auditStatus as NonNullable<ScriptTemplate['auditStatus']>)) patch.auditStatus = record.auditStatus as ScriptTemplate['auditStatus'];
  if (typeof record.allowSalesEdit === 'boolean') patch.allowSalesEdit = record.allowSalesEdit;
  if (typeof record.needManagerAudit === 'boolean') patch.needManagerAudit = record.needManagerAudit;
  if (typeof record.enabled === 'boolean') patch.enabled = record.enabled;
  if (typeof record.usageCount === 'number' && Number.isFinite(record.usageCount)) patch.usageCount = Math.max(0, Math.trunc(record.usageCount));
  if (typeof record.replyRate === 'number' && Number.isFinite(record.replyRate)) patch.replyRate = Math.min(100, Math.max(0, Math.round(record.replyRate)));
  return patch;
}

function validateTemplate(db: ServerDB, template: ScriptTemplate): AssetWorkflowResult<ScriptTemplate> | null {
  if (!template.id || !template.name || !template.channel || !template.content) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '模板ID、名称、渠道和内容不能为空' };
  }
  if (!validChannels.includes(template.channel)) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '话术渠道不合法' };
  if (template.nodeId) {
    const node = db.followNodes.find((item) => item.id === template.nodeId);
    if (!node) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '绑定服务节点不存在' };
    if (!channelMatchesNode(template.channel, node.defaultChannel)) {
      return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '话术渠道与服务节点默认渠道不匹配' };
    }
  }
  if (template.channel === '短信' && template.content.length > 300) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '短信模板内容不能超过300字' };
  }
  return null;
}

function sanitizeKnowledgePatch(payload: Partial<KnowledgeItem> | Record<string, unknown>) {
  const record = payload as Record<string, unknown>;
  const patch: Partial<KnowledgeItem> = {};
  if (validKnowledgeCategories.includes(record.category as KnowledgeCategory)) patch.category = record.category as KnowledgeCategory;
  if (typeof record.title === 'string' && record.title.trim()) patch.title = record.title.trim().slice(0, 60);
  if (typeof record.content === 'string' && record.content.trim()) patch.content = record.content.trim().slice(0, 3000);
  if (validKnowledgeSources.includes(record.source as KnowledgeItem['source'])) patch.source = record.source as KnowledgeItem['source'];
  if (validKnowledgeStatuses.includes(record.status as KnowledgeItem['status'])) patch.status = record.status as KnowledgeItem['status'];
  if (typeof record.applicableNode === 'string') patch.applicableNode = record.applicableNode.trim() || undefined;
  if (Array.isArray(record.applicableVipLevels)) {
    patch.applicableVipLevels = [...new Set(record.applicableVipLevels.filter((item): item is VipLevel => validVipLevels.includes(item as VipLevel)))];
  }
  const stores = stringArray(record.applicableStores, 20);
  if (stores) patch.applicableStores = stores;
  const tags = stringArray(record.tags, 30);
  if (tags) patch.tags = tags;
  if (typeof record.usageCount === 'number' && Number.isFinite(record.usageCount)) patch.usageCount = Math.max(0, Math.trunc(record.usageCount));
  if (typeof record.version === 'string' && record.version.trim()) patch.version = record.version.trim().slice(0, 30);
  if (typeof record.revision === 'number' && Number.isFinite(record.revision)) patch.revision = Math.max(1, Math.trunc(record.revision));
  if (typeof record.reviewComment === 'string') patch.reviewComment = record.reviewComment.trim().slice(0, 500) || undefined;
  if (typeof record.changeReason === 'string') patch.changeReason = record.changeReason.trim().slice(0, 500) || undefined;
  if (record.meta && typeof record.meta === 'object' && !Array.isArray(record.meta)) patch.meta = record.meta as KnowledgeItem['meta'];
  return patch;
}

function normalizeKnowledgeGovernanceFields(item: KnowledgeItem) {
  item.version ||= 'v1.0';
  item.revision ||= 1;
  item.referenceCount ||= item.usageCount || 0;
  return item;
}

function nextKnowledgeVersion(version?: string) {
  const match = /^v?(\d+)\.(\d+)$/.exec(version || '');
  if (!match) return 'v1.1';
  return `v${Number(match[1])}.${Number(match[2]) + 1}`;
}

function knowledgeContentChanged(patch: Partial<KnowledgeItem>) {
  return ['category', 'title', 'content', 'source', 'applicableNode', 'applicableVipLevels', 'applicableStores', 'tags', 'meta'].some((field) => field in patch);
}

function validateKnowledge(db: ServerDB, item: KnowledgeItem): AssetWorkflowResult<KnowledgeItem> | null {
  if (!item.id || !item.category || !item.title || !item.content || !item.source || !item.status) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '知识ID、分类、标题、内容、来源和状态不能为空' };
  }
  if (!validKnowledgeCategories.includes(item.category)) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '知识分类不合法' };
  if (!validKnowledgeSources.includes(item.source)) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '知识来源不合法' };
  if (!validKnowledgeStatuses.includes(item.status)) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '知识状态不合法' };
  if (item.applicableNode && !db.followNodes.some((node) => node.id === item.applicableNode)) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '适用服务节点不存在' };
  }
  if (item.applicableStores?.some((storeId) => !db.stores.some((store) => store.id === storeId))) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '适用门店不存在' };
  }
  return null;
}

function buildTemplateContext(db: ServerDB, customerId: string, extra: TemplateContext = {}) {
  return buildCustomerTemplateContext(db, customerId, extra);
}

export function getScriptTemplatesWorkflow(db: ServerDB, user: User): AssetWorkflowResult<ScriptTemplate[]> {
  if (!canUseAssets(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看话术模板' };
  const list = canMaintainAssets(user) ? db.scriptTemplates : db.scriptTemplates.filter((item) => item.enabled);
  return { ok: true, data: list };
}

export function createScriptTemplateWorkflow(db: ServerDB, user: User, payload: Partial<ScriptTemplate> | Record<string, unknown>): AssetWorkflowResult<ScriptTemplate> {
  if (!canMaintainAssets(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能新增话术模板' };
  const raw = payload as Partial<ScriptTemplate>;
  const template: ScriptTemplate = {
    id: String(raw.id || '').trim(),
    name: '',
    vipLevels: [],
    channel: '企业微信',
    content: '',
    variables: [],
    allowSalesEdit: true,
    needManagerAudit: false,
    enabled: false,
    usageCount: 0,
    replyRate: 0,
    updatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    ...sanitizeTemplatePatch(payload)
  };
  if (db.scriptTemplates.some((item) => item.id === template.id)) return { ok: false, httpStatus: 409, errorCode: 'CONFLICT', message: '话术模板ID已存在' };
  const validation = validateTemplate(db, template);
  if (validation) return validation;
  db.scriptTemplates.unshift(template);
  createAudit(db, user, {
    module: '话术模板',
    action: '新增话术模板',
    targetType: '模板',
    targetId: template.id,
    targetName: template.name,
    after: template.enabled ? '启用' : '待审核/停用',
    summary: `新增${template.channel}话术模板：${template.name}`
  });
  return { ok: true, data: template };
}

export function updateScriptTemplateWorkflow(db: ServerDB, user: User, templateId: string, payload: Partial<ScriptTemplate> | Record<string, unknown>): AssetWorkflowResult<ScriptTemplate> {
  if (!canMaintainAssets(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能修改话术模板' };
  const template = db.scriptTemplates.find((item) => item.id === templateId);
  if (!template) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '话术模板不存在' };
  const patch = sanitizeTemplatePatch(payload);
  if (Object.keys(patch).length === 0) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '没有可更新的话术模板字段' };
  const nextTemplate = { ...template, ...patch, id: template.id, updatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss') };
  const validation = validateTemplate(db, nextTemplate);
  if (validation) return validation;
  const before = template.enabled ? '启用' : '停用';
  Object.assign(template, nextTemplate);
  createAudit(db, user, {
    module: '话术模板',
    action: '更新话术模板',
    targetType: '模板',
    targetId: template.id,
    targetName: template.name,
    before,
    after: template.enabled ? '启用' : '停用',
    summary: `更新话术模板：${template.name}`
  });
  return { ok: true, data: template };
}

export function disableScriptTemplateWorkflow(db: ServerDB, user: User, templateId: string): AssetWorkflowResult<ScriptTemplate> {
  return updateScriptTemplateWorkflow(db, user, templateId, { enabled: false });
}

export function previewScriptTemplateWorkflow(db: ServerDB, user: User, templateId: string, customerId: string): AssetWorkflowResult<string> {
  if (!canUseAssets(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能预览话术模板' };
  const template = db.scriptTemplates.find((item) => item.id === templateId);
  if (!template) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '话术模板不存在' };
  if (customerId) {
    const customer = db.customers.find((item) => item.id === customerId);
    if (!customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在' };
    if (!canAccessCustomer(user, customer)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权使用该客户上下文预览话术' };
  }
  return { ok: true, data: replaceTemplateVariables(template.content, buildTemplateContext(db, customerId)) };
}

export function getKnowledgeItemsWorkflow(db: ServerDB, user: User, query: KnowledgeQuery): AssetWorkflowResult<KnowledgeItem[]> {
  if (!canUseAssets(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看AI知识库' };
  let list = db.knowledgeItems.map(normalizeKnowledgeGovernanceFields);
  if (query.category) list = list.filter((item) => item.category === query.category);
  if (query.status) list = list.filter((item) => item.status === query.status);
  if (query.keyword) {
    const keyword = query.keyword.trim();
    list = list.filter((item) => item.title.includes(keyword) || item.content.includes(keyword) || item.tags.some((tag) => tag.includes(keyword)));
  }
  if (!canMaintainAssets(user)) list = list.filter((item) => item.status === '已启用');
  return { ok: true, data: list };
}

export function createKnowledgeItemWorkflow(db: ServerDB, user: User, payload: Partial<KnowledgeItem> | Record<string, unknown>): AssetWorkflowResult<KnowledgeItem> {
  if (!canMaintainAssets(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能新增知识' };
  const raw = payload as Partial<KnowledgeItem>;
  const item: KnowledgeItem = {
    id: String(raw.id || '').trim(),
    category: '服务规则库',
    title: '',
    content: '',
    source: '运营录入',
    status: '待审核',
    tags: [],
    usageCount: 0,
    version: 'v1.0',
    revision: 1,
    referenceCount: 0,
    updatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    ...sanitizeKnowledgePatch(payload)
  };
  normalizeKnowledgeGovernanceFields(item);
  if (item.source !== '系统内置') item.status = '待审核';
  if (db.knowledgeItems.some((knowledge) => knowledge.id === item.id)) return { ok: false, httpStatus: 409, errorCode: 'CONFLICT', message: '知识ID已存在' };
  const validation = validateKnowledge(db, item);
  if (validation) return validation;
  db.knowledgeItems.unshift(item);
  createAudit(db, user, {
    module: 'AI知识库',
    action: '新增知识',
    targetType: '知识',
    targetId: item.id,
    targetName: item.title,
    after: item.status,
    summary: `新增${item.category}知识：${item.title}（${item.version}）`
  });
  return { ok: true, data: item };
}

export function updateKnowledgeItemWorkflow(db: ServerDB, user: User, itemId: string, payload: Partial<KnowledgeItem> | Record<string, unknown>): AssetWorkflowResult<KnowledgeItem> {
  if (!canMaintainAssets(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能修改知识库' };
  const item = db.knowledgeItems.find((knowledge) => knowledge.id === itemId);
  if (!item) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '知识不存在' };
  normalizeKnowledgeGovernanceFields(item);
  const patch = sanitizeKnowledgePatch(payload);
  if (Object.keys(patch).length === 0) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '没有可更新的知识字段' };
  if (patch.status === '已启用' && item.status !== '已启用') {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '知识启用必须通过审核接口完成' };
  }
  const shouldReviewAgain = item.status === '已启用' && knowledgeContentChanged(patch);
  const nextItem = {
    ...item,
    ...patch,
    id: item.id,
    status: shouldReviewAgain ? '待审核' as KnowledgeItem['status'] : (patch.status || item.status),
    version: shouldReviewAgain && !patch.version ? nextKnowledgeVersion(item.version) : (patch.version || item.version),
    revision: (item.revision || 1) + 1,
    updatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
  };
  const validation = validateKnowledge(db, nextItem);
  if (validation) return validation;
  const before = item.status;
  Object.assign(item, nextItem);
  createAudit(db, user, {
    module: 'AI知识库',
    action: '更新知识',
    targetType: '知识',
    targetId: item.id,
    targetName: item.title,
    before,
    after: item.status,
    summary: `更新知识：${item.title}（${item.version}，修订${item.revision}）`
  });
  return { ok: true, data: item };
}

export function disableKnowledgeItemWorkflow(db: ServerDB, user: User, itemId: string): AssetWorkflowResult<KnowledgeItem> {
  const result = updateKnowledgeItemWorkflow(db, user, itemId, {
    status: '已停用',
    disabledById: user.id,
    disabledAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
  } as Partial<KnowledgeItem>);
  if (result.ok) {
    result.data.disabledById = user.id;
    result.data.disabledAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  }
  return result;
}

export function reviewKnowledgeItemWorkflow(
  db: ServerDB,
  user: User,
  itemId: string,
  payload: { decision?: 'approve' | 'reject'; comment?: string }
): AssetWorkflowResult<KnowledgeItem> {
  if (!canMaintainAssets(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能审核知识库' };
  const item = db.knowledgeItems.find((knowledge) => knowledge.id === itemId);
  if (!item) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '知识不存在' };
  normalizeKnowledgeGovernanceFields(item);
  const decision = payload.decision || 'approve';
  const comment = typeof payload.comment === 'string' ? payload.comment.trim().slice(0, 500) : '';
  if (decision === 'reject' && !comment) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '审核拒绝必须填写原因' };
  const before = `${item.status}/${item.version}`;
  item.status = decision === 'approve' ? '已启用' : '审核拒绝';
  item.reviewerId = user.id;
  item.reviewedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  item.reviewComment = comment || '审核通过，允许AI建议和销售训练引用。';
  item.updatedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  if (decision === 'approve') {
    item.publisherId = user.id;
    item.publishedAt = item.reviewedAt;
  }
  createAudit(db, user, {
    module: 'AI知识库',
    action: decision === 'approve' ? '审核通过知识' : '审核拒绝知识',
    targetType: '知识',
    targetId: item.id,
    targetName: item.title,
    before,
    after: `${item.status}/${item.version}`,
    summary: `${decision === 'approve' ? '审核通过' : '审核拒绝'}知识：${item.title}（${item.version}）`
  });
  return { ok: true, data: item };
}

export function recordKnowledgeReferenceWorkflow(
  db: ServerDB,
  user: User,
  itemId: string,
  payload: { sourceType?: string; sourceId?: string; reason?: string }
): AssetWorkflowResult<KnowledgeItem> {
  if (!canUseAssets(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能记录知识引用' };
  const item = db.knowledgeItems.find((knowledge) => knowledge.id === itemId);
  if (!item) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '知识不存在' };
  normalizeKnowledgeGovernanceFields(item);
  if (item.status !== '已启用') return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '只有已启用知识可以被AI建议或训练引用' };
  const sourceType = String(payload.sourceType || 'AI建议').trim().slice(0, 40);
  const sourceId = String(payload.sourceId || '').trim().slice(0, 80);
  const reason = String(payload.reason || 'AI建议引用知识').trim().slice(0, 300);
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  item.usageCount += 1;
  item.referenceCount = (item.referenceCount || 0) + 1;
  item.lastReferencedAt = now;
  item.lastReferencedBy = user.id;
  item.lastReferenceSource = sourceType;
  item.updatedAt = now;
  const recentReferences = Array.isArray(item.meta?.recentReferences) ? item.meta?.recentReferences : [];
  item.meta = {
    ...(item.meta || {}),
    recentReferences: [
      `${now} / ${sourceType}${sourceId ? ` / ${sourceId}` : ''} / ${reason}`,
      ...recentReferences.map(String)
    ].slice(0, 20)
  };
  createAudit(db, user, {
    module: 'AI知识库',
    action: '记录知识引用',
    targetType: '知识',
    targetId: item.id,
    targetName: item.title,
    after: `${sourceType}/${item.referenceCount}`,
    summary: `${sourceType}引用知识：${item.title}；原因：${reason}`
  });
  return { ok: true, data: item };
}

export function retrieveKnowledgeWorkflow(db: ServerDB, user: User, query: string, customerId?: string): AssetWorkflowResult<KnowledgeItem[]> {
  if (!canUseAssets(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能检索AI知识库' };
  const customer = customerId ? db.customers.find((item) => item.id === customerId) : undefined;
  if (customerId && !customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在' };
  if (customer && !canAccessCustomer(user, customer)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权使用该客户上下文检索知识' };
  const keywords = new Set([query, ...(customer?.tags || []), ...(customer?.preference.favoriteDishes || [])].map((item) => item.trim()).filter(Boolean));
  const results = db.knowledgeItems
    .filter((item) => item.status === '已启用')
    .map((item) => ({
      item,
      score:
        item.tags.filter((tag) => Array.from(keywords).some((keyword) => tag.includes(keyword) || keyword.includes(tag))).length +
        (query && (item.title.includes(query) || item.content.includes(query)) ? 2 : 0)
    }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((row) => row.item);
  return { ok: true, data: results };
}
