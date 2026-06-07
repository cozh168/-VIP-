import { AsyncLocalStorage } from 'node:async_hooks';
import dayjs from 'dayjs';
import { OperationAudit, OperationAuditModule, OperationAuditResult, Role, User } from '../src/types';
import { ServerDB } from './repository';

export interface AuditPayload {
  module: OperationAuditModule;
  action: string;
  targetType: OperationAudit['targetType'];
  targetId?: string;
  targetName?: string;
  before?: string;
  after?: string;
  summary: string;
  result?: OperationAuditResult;
  storeId?: string;
}

export interface AuditRequestContext {
  ip?: string;
  userAgent?: string;
}

const auditRequestContext = new AsyncLocalStorage<AuditRequestContext>();

export function withAuditRequestContext<T>(context: AuditRequestContext, handler: () => T): T {
  return auditRequestContext.run(context, handler);
}

export function createAudit(db: ServerDB, operator: User | null, payload: AuditPayload) {
  const requestContext = auditRequestContext.getStore();
  const audit: OperationAudit = {
    id: `audit-srv-${Date.now()}-${db.operationAudits.length + 1}`,
    module: payload.module,
    action: payload.action,
    operatorId: operator?.id || 'system',
    operatorName: operator?.name || '系统',
    operatorRole: operator?.role || ('system_admin' as Role),
    operatorRoleName: operator?.roleName || '系统',
    storeId: payload.storeId || operator?.storeId,
    targetType: payload.targetType,
    targetId: payload.targetId,
    targetName: payload.targetName,
    before: payload.before,
    after: payload.after,
    summary: payload.summary,
    result: payload.result || '成功',
    ip: requestContext?.ip,
    userAgent: requestContext?.userAgent,
    createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
  };
  db.operationAudits.unshift(audit);
  return audit;
}
