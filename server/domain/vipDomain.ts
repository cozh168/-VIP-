import dayjs from 'dayjs';
import { Customer, CustomerTransferRecord, FollowTask, InteractionRecord, User, VipLevel } from '../../src/types';
import { calculateVipLevel as calculateVipLevelUtil } from '../../src/utils/vip';
import { createAudit } from '../audit';
import { canAccessCustomer, canViewAll, isManagerRole } from '../auth';
import { ServerDB } from '../repository';
import { assignCustomerToSales } from './assignmentDomain';

type VipErrorCode = 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION_ERROR' | 'CONFLICT';

export type VipWorkflowResult<T> =
  | {
      ok: true;
      data: T;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: VipErrorCode;
      message: string;
    };

const assignableVipLevels: Exclude<VipLevel, '非VIP'>[] = ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户', '待确认VIP'];

export interface BatchAssignVipResult {
  success: boolean;
  successCount: number;
  failedCount: number;
  skippedCustomerIds: string[];
  assignedCustomers: Customer[];
  followTasks: FollowTask[];
  customerTransfers: CustomerTransferRecord[];
  interactions: InteractionRecord[];
}

function scopedCustomers(db: ServerDB, user: User) {
  if (canViewAll(user)) return db.customers;
  if (user.role === 'store_manager' || user.role === 'frontdesk') return db.customers.filter((customer) => customer.storeId === user.storeId);
  if (user.role === 'sales') return db.customers.filter((customer) => customer.salesId === user.id);
  return [];
}

function validManualVipLevel(value?: string): Exclude<VipLevel, '非VIP'> | undefined {
  return assignableVipLevels.includes(value as Exclude<VipLevel, '非VIP'>) ? (value as Exclude<VipLevel, '非VIP'>) : undefined;
}

function canManageVipCustomer(user: User, customer: Customer) {
  if (!isManagerRole(user)) return false;
  if (user.role === 'store_manager') return customer.storeId === user.storeId;
  return true;
}

export function getVipCustomersWorkflow(db: ServerDB, user: User): VipWorkflowResult<Customer[]> {
  return { ok: true, data: scopedCustomers(db, user).filter((item) => item.vipLevel !== '非VIP') };
}

export function manualMarkVipWorkflow(db: ServerDB, user: User, customerId: string, vipLevelValue?: string): VipWorkflowResult<Customer> {
  const customer = db.customers.find((item) => item.id === customerId);
  if (!customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在' };
  if (!canManageVipCustomer(user, customer)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能标记该客户VIP等级' };
  const vipLevel = validManualVipLevel(vipLevelValue);
  if (!vipLevel) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: 'VIP等级不合法' };

  const before = customer.vipLevel;
  customer.manualVipLevel = vipLevel;
  customer.vipLevel = vipLevel;
  if (!customer.tags.includes('手动指定VIP')) customer.tags.push('手动指定VIP');
  if (!customer.tags.includes('待分配专属销售') && !customer.salesId) customer.tags.push('待分配专属销售');

  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  db.interactions.unshift({
    id: `interaction-srv-vip-${Date.now()}`,
    customerId: customer.id,
    salesId: customer.salesId || user.id,
    channel: '手动记录',
    type: '系统事件',
    summary: `${customer.name}已标记为${vipLevel}${customer.salesId ? '，保留现有专属销售' : '，进入待分配专属销售池'}`,
    content: `由${user.name}手动标记VIP等级`,
    createdAt: now
  });
  createAudit(db, user, {
    module: '客户运营',
    action: '手动标记VIP',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    before,
    after: customer.vipLevel,
    summary: `${customer.name}被手动标记为${customer.vipLevel}${customer.salesId ? '' : '，需分配专属销售'}`,
    storeId: customer.storeId
  });
  return { ok: true, data: customer };
}

export function batchAssignVipWorkflow(db: ServerDB, user: User, customerIds?: string[], salesId?: string): VipWorkflowResult<BatchAssignVipResult> {
  if (!isManagerRole(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能批量分配VIP' };
  const ids = Array.isArray(customerIds) ? [...new Set(customerIds.filter(Boolean))].slice(0, 100) : [];
  if (!ids.length || !salesId) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '客户和目标销售不能为空' };
  const sales = db.users.find((item) => item.id === salesId && item.role === 'sales' && item.status === '在职');
  if (!sales) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '目标销售不存在' };
  if (user.role === 'store_manager' && sales.storeId !== user.storeId) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '店长只能分配给本店在职销售' };
  }

  let successCount = 0;
  const skippedCustomerIds: string[] = [];
  const assignedCustomers: Customer[] = [];
  const followTasks: FollowTask[] = [];
  const customerTransfers: CustomerTransferRecord[] = [];
  const interactions: InteractionRecord[] = [];
  ids.forEach((customerId) => {
    const customer = db.customers.find((item) => item.id === customerId);
    if (!customer || customer.vipLevel === '非VIP' || !canAccessCustomer(user, customer)) {
      skippedCustomerIds.push(customerId);
      return;
    }
    const result = assignCustomerToSales(db, user, {
      customerId,
      salesId,
      source: '批量分配',
      reason: '从VIP客户池批量分配专属销售，确保VIP客户有人承接跟进'
    });
    if (result.ok) {
      successCount += 1;
      assignedCustomers.push(result.customer);
      if (result.task) followTasks.push(result.task);
      if (result.transfer) customerTransfers.push(result.transfer);
      interactions.push(result.interaction);
    } else skippedCustomerIds.push(customerId);
  });

  createAudit(db, user, {
    module: '客户分配',
    action: '批量分配VIP',
    targetType: '客户',
    targetName: sales.name,
    after: `${successCount}个成功 / ${skippedCustomerIds.length}个跳过`,
    summary: `批量分配${successCount}个VIP客户给${sales.name}`,
    storeId: sales.storeId
  });

  return {
    ok: true,
    data: {
      success: successCount > 0,
      successCount,
      failedCount: skippedCustomerIds.length,
      skippedCustomerIds,
      assignedCustomers,
      followTasks,
      customerTransfers,
      interactions
    }
  };
}

export function calculateCustomerVipLevelWorkflow(db: ServerDB, user: User, customerId: string): VipWorkflowResult<VipLevel> {
  const customer = db.customers.find((item) => item.id === customerId);
  if (!customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在' };
  if (!canAccessCustomer(user, customer)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权计算该客户VIP等级' };
  return { ok: true, data: calculateVipLevelUtil(customer) };
}
