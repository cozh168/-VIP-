import { Customer, User } from '../types';

export const allowedAssignmentDecisionRules = [
  '只有老板、管理员、店长和系统管理员可以执行分配',
  '非VIP客户不能进入专属销售分配流程',
  '只能分配给在职销售',
  '分配或转交必须填写明确原因',
  '店长只能分配本店客户给本店在职销售'
];

export function validateAssignmentDecision(options: { customer?: Customer; sales?: User; operator?: User | null; reason: string }) {
  const { customer, sales, operator, reason } = options;
  if (!operator || !['boss', 'admin', 'store_manager', 'system_admin'].includes(operator.role)) {
    return { ok: false, reason: '当前角色没有客户分配权限' };
  }
  if (!customer || !sales) return { ok: false, reason: '客户不存在或目标销售不可承接' };
  if (customer.vipLevel === '非VIP') return { ok: false, reason: '非VIP客户不能进入专属销售分配流程' };
  if (sales.role !== 'sales' || sales.status !== '在职') return { ok: false, reason: '只能分配给在职销售' };
  if (reason.trim().length < 8) return { ok: false, reason: '分配或转交必须填写明确原因，便于后续追责和复盘' };
  if (operator.role === 'store_manager' && (customer.storeId !== operator.storeId || sales.storeId !== operator.storeId)) {
    return { ok: false, reason: '店长只能分配本店客户给本店在职销售' };
  }
  return { ok: true };
}
