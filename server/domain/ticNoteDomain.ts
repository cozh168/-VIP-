import { InteractionRecord, KnowledgeItem, TicNoteRecord, User } from '../../src/types';
import { createInteractionFromTicNote, createKnowledgeFromTicNote } from '../../src/utils/ticNote';
import { createAudit } from '../audit';
import { canAccessCustomer } from '../auth';
import { ServerDB } from '../repository';

export type TicNoteWorkflowResult<T> =
  | {
      ok: true;
      data: T;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR';
      message: string;
    };

function canViewUnlinkedTicNote(user: User) {
  return ['boss', 'admin', 'system_admin'].includes(user.role);
}

function canLinkTicNote(user: User) {
  return ['boss', 'admin', 'store_manager', 'system_admin'].includes(user.role);
}

function canDepositTicNoteKnowledge(user: User) {
  return ['boss', 'admin', 'store_manager', 'system_admin'].includes(user.role);
}

function canAccessTicNoteRecord(db: ServerDB, user: User, record: TicNoteRecord) {
  if (!record.customerId) return canViewUnlinkedTicNote(user);
  const customer = db.customers.find((item) => item.id === record.customerId);
  return Boolean(customer && canAccessCustomer(user, customer));
}

export function linkTicNoteRecordToCustomer(db: ServerDB, user: User, recordId: string, customerId?: string): TicNoteWorkflowResult<TicNoteRecord> {
  if (!canLinkTicNote(user)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能关联TicNote' };
  }
  if (!customerId) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '客户不能为空' };
  const record = db.ticNoteRecords.find((item) => item.id === recordId);
  const customer = db.customers.find((item) => item.id === customerId);
  if (!record || !customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '听记或客户不存在' };
  if (record.customerId && !canAccessTicNoteRecord(db, user, record)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权处理该TicNote记录' };
  }
  if (!canAccessCustomer(user, customer)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权将该TicNote关联到此客户' };
  }
  const before = record.customerId || '未关联';
  record.customerId = customer.id;
  record.syncStatus = '已同步';
  createAudit(db, user, {
    module: 'TicNote',
    action: '关联客户',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    before,
    after: customer.id,
    summary: `TicNote听记${record.recordId}已关联到客户${customer.name}`,
    storeId: customer.storeId
  });
  return { ok: true, data: record };
}

export function createFollowRecordFromTicNoteRecord(db: ServerDB, user: User, recordId: string): TicNoteWorkflowResult<InteractionRecord> {
  const record = db.ticNoteRecords.find((item) => item.id === recordId);
  if (!record || !record.customerId) {
    return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: 'TicNote记录未关联客户' };
  }
  if (!canAccessTicNoteRecord(db, user, record)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权处理该TicNote记录' };
  }
  const existed = db.interactions.find((item) => item.relatedId === record.id && item.type === 'TicNote摘要');
  if (existed) return { ok: true, data: existed };
  const interaction = createInteractionFromTicNote(record);
  db.interactions.unshift(interaction);
  const customer = db.customers.find((item) => item.id === record.customerId);
  createAudit(db, user, {
    module: 'TicNote',
    action: '听记转跟进记录',
    targetType: '客户',
    targetId: record.customerId,
    targetName: customer?.name || record.recordId,
    after: '已写入客户时间线',
    summary: `TicNote听记${record.recordId}已转为客户跟进记录`,
    storeId: customer?.storeId
  });
  return { ok: true, data: interaction };
}

export function depositTicNoteRecordToKnowledgeBase(db: ServerDB, user: User, recordId: string): TicNoteWorkflowResult<KnowledgeItem> {
  if (!canDepositTicNoteKnowledge(user)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能沉淀知识' };
  }
  const record = db.ticNoteRecords.find((item) => item.id === recordId);
  if (!record || !record.customerId) {
    return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: 'TicNote记录未关联客户' };
  }
  if (!canAccessTicNoteRecord(db, user, record)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权处理该TicNote记录' };
  }
  const knowledge = createKnowledgeFromTicNote(record);
  const existed = db.knowledgeItems.find((item) => item.id === knowledge.id);
  if (existed) return { ok: true, data: existed };
  db.knowledgeItems.unshift(knowledge);
  const customer = db.customers.find((item) => item.id === record.customerId);
  createAudit(db, user, {
    module: 'TicNote',
    action: '听记加入知识库',
    targetType: '知识',
    targetId: knowledge.id,
    targetName: knowledge.title,
    after: knowledge.status,
    summary: `TicNote听记${record.recordId}已沉淀为AI知识库待审核内容`,
    storeId: customer?.storeId
  });
  return { ok: true, data: knowledge };
}
