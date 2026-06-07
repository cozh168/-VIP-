import { Channel, FollowNode, NodeType, User } from '../../src/types';
import { createAudit } from '../audit';
import { requireRoles } from '../auth';
import { ServerDB } from '../repository';

type FollowNodeErrorCode = 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION_ERROR' | 'CONFLICT';

export type FollowNodeWorkflowResult<T> =
  | {
      ok: true;
      data: T;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: FollowNodeErrorCode;
      message: string;
    };

const validNodeTypes: NodeType[] = [
  '企微添加',
  'VIP创建',
  '生日',
  '家人生日',
  '结婚纪念日',
  '企业纪念日',
  '节假日',
  '长期未跟进',
  '消费下降',
  '差评回访',
  'TicNote下次跟进',
  '会员到期',
  '权益到期',
  '券包到期',
  '储值维护',
  '支付提醒',
  '短信补充联系',
  '手动任务'
];

const validChannels: Channel[] = ['企业微信', '短信', '电话', '到店', 'TicNote听记', '手动记录'];

function canViewFollowNodes(user: User | null) {
  return requireRoles(user, ['boss', 'admin', 'store_manager', 'system_admin']);
}

function canMaintainFollowNodes(user: User | null) {
  return requireRoles(user, ['boss', 'admin', 'system_admin']);
}

function normalizeTime(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(trimmed) ? trimmed : undefined;
}

function channelMatchesTemplate(channel: Channel, templateChannel?: string) {
  if (!templateChannel) return true;
  if (channel === templateChannel) return true;
  return channel === '企业微信' && templateChannel === '企微卡片';
}

function sanitizeNodePatch(payload: Partial<FollowNode> | Record<string, unknown>) {
  const record = payload as Record<string, unknown>;
  const patch: Partial<FollowNode> = {};
  if (typeof record.name === 'string' && record.name.trim()) patch.name = record.name.trim().slice(0, 40);
  if (validNodeTypes.includes(record.type as NodeType)) patch.type = record.type as NodeType;
  if (typeof record.triggerCondition === 'string' && record.triggerCondition.trim()) patch.triggerCondition = record.triggerCondition.trim().slice(0, 160);
  if (typeof record.triggerDays === 'number' && Number.isFinite(record.triggerDays)) patch.triggerDays = Math.trunc(record.triggerDays);
  if (typeof record.enabled === 'boolean') patch.enabled = record.enabled;
  const remindTime = normalizeTime(record.remindTime);
  if (remindTime) patch.remindTime = remindTime;
  if (validChannels.includes(record.defaultChannel as Channel)) patch.defaultChannel = record.defaultChannel as Channel;
  if (typeof record.scriptTemplateId === 'string') patch.scriptTemplateId = record.scriptTemplateId.trim() || undefined;
  if (typeof record.autoGenerateTask === 'boolean') patch.autoGenerateTask = record.autoGenerateTask;
  if (typeof record.required === 'boolean') patch.required = record.required;
  if (typeof record.allowSkip === 'boolean') patch.allowSkip = record.allowSkip;
  if (typeof record.needManagerAudit === 'boolean') patch.needManagerAudit = record.needManagerAudit;
  if (typeof record.needAiSuggestion === 'boolean') patch.needAiSuggestion = record.needAiSuggestion;
  return patch;
}

function validateNode(db: ServerDB, node: FollowNode): FollowNodeWorkflowResult<FollowNode> | null {
  if (!node.id || !node.name || !node.type || !node.triggerCondition || !node.remindTime || !node.defaultChannel) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '节点ID、名称、类型、触发条件、提醒时间和默认渠道不能为空' };
  }
  if (!validNodeTypes.includes(node.type)) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '节点类型不合法' };
  if (!validChannels.includes(node.defaultChannel)) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '默认触达渠道不合法' };
  if (!normalizeTime(node.remindTime)) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '提醒时间格式必须为HH:mm' };
  if (node.triggerDays !== undefined && (!Number.isFinite(node.triggerDays) || node.triggerDays < -365 || node.triggerDays > 365)) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '触发天数必须在-365到365之间' };
  }
  if (node.scriptTemplateId) {
    const template = db.scriptTemplates.find((item) => item.id === node.scriptTemplateId);
    if (!template) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '绑定话术模板不存在' };
    if (!channelMatchesTemplate(node.defaultChannel, template.channel)) {
      return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '绑定话术模板与默认渠道不匹配' };
    }
  }
  return null;
}

function blockedAudit(db: ServerDB, user: User, action: string, summary: string, target?: FollowNode | { id: string; name?: string }, before?: string, after?: string) {
  createAudit(db, user, {
    module: '服务节点',
    action,
    targetType: '服务节点',
    targetId: target?.id,
    targetName: target?.name,
    before,
    after,
    summary,
    result: '拦截'
  });
}

export function getFollowNodesWorkflow(db: ServerDB, user: User): FollowNodeWorkflowResult<FollowNode[]> {
  if (!canViewFollowNodes(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看服务节点配置' };
  return { ok: true, data: db.followNodes };
}

export function createFollowNodeWorkflow(db: ServerDB, user: User, payload: Partial<FollowNode> | Record<string, unknown>): FollowNodeWorkflowResult<FollowNode> {
  if (!canMaintainFollowNodes(user)) {
    blockedAudit(db, user, '新增服务节点拦截', '当前角色不能新增服务节点');
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能新增服务节点' };
  }
  const raw = payload as Partial<FollowNode>;
  const node: FollowNode = {
    id: String(raw.id || '').trim(),
    name: '',
    type: '手动任务',
    triggerCondition: '',
    enabled: true,
    remindTime: '18:00',
    defaultChannel: '企业微信',
    autoGenerateTask: false,
    required: false,
    allowSkip: true,
    needManagerAudit: false,
    needAiSuggestion: true,
    ...sanitizeNodePatch(payload)
  };
  if (db.followNodes.some((item) => item.id === node.id)) {
    blockedAudit(db, user, '新增服务节点拦截', '服务节点ID已存在', node);
    return { ok: false, httpStatus: 409, errorCode: 'CONFLICT', message: '服务节点ID已存在' };
  }
  const validation = validateNode(db, node);
  if (validation) return validation;
  db.followNodes.unshift(node);
  createAudit(db, user, {
    module: '服务节点',
    action: '新增服务节点',
    targetType: '服务节点',
    targetId: node.id,
    targetName: node.name,
    after: node.enabled ? '启用' : '停用',
    summary: `新增服务节点：${node.name}`
  });
  return { ok: true, data: node };
}

export function updateFollowNodeWorkflow(db: ServerDB, user: User, nodeId: string, payload: Partial<FollowNode> | Record<string, unknown>): FollowNodeWorkflowResult<FollowNode> {
  if (!canMaintainFollowNodes(user)) {
    blockedAudit(db, user, '更新服务节点拦截', '当前角色不能修改服务节点', { id: nodeId });
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能修改服务节点' };
  }
  const node = db.followNodes.find((item) => item.id === nodeId);
  if (!node) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '服务节点不存在' };
  const patch = sanitizeNodePatch(payload);
  if (Object.keys(patch).length === 0) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '没有可更新的服务节点字段' };
  const nextNode: FollowNode = { ...node, ...patch, id: node.id };
  const validation = validateNode(db, nextNode);
  if (validation) return validation;
  const before = JSON.stringify({
    name: node.name,
    type: node.type,
    triggerDays: node.triggerDays,
    enabled: node.enabled,
    defaultChannel: node.defaultChannel,
    scriptTemplateId: node.scriptTemplateId
  });
  Object.assign(node, nextNode);
  createAudit(db, user, {
    module: '服务节点',
    action: '更新服务节点',
    targetType: '服务节点',
    targetId: node.id,
    targetName: node.name,
    before,
    after: JSON.stringify({
      name: node.name,
      type: node.type,
      triggerDays: node.triggerDays,
      enabled: node.enabled,
      defaultChannel: node.defaultChannel,
      scriptTemplateId: node.scriptTemplateId
    }),
    summary: `服务节点已更新：${node.name}`
  });
  return { ok: true, data: node };
}
