import dayjs from 'dayjs';
import { Membership, MembershipStatus, User, VipLevel } from '../../src/types';
import { canTransitionMembershipStatus } from '../../src/utils/membershipStateMachine';
import { createAudit } from '../audit';
import { canAccessCustomer } from '../auth';
import { ServerDB } from '../repository';
import { applyMembershipRenewal } from './paymentDomain';

type MembershipErrorCode = 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR' | 'STATE_TRANSITION_DENIED';

export type MembershipWorkflowResult =
  | {
      ok: true;
      membership: Membership;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: MembershipErrorCode;
      message: string;
    };

export interface CreateMembershipPayload {
  customerId?: string;
  membershipType?: Membership['membershipType'];
  membershipName?: string;
  vipLevel?: VipLevel;
  startAt?: string;
  expireAt?: string;
  status?: MembershipStatus;
  benefits?: Membership['benefits'];
  autoRemind?: boolean;
  lastRenewAt?: string;
  assignedSalesId?: string;
  storeId?: string;
}

export type UpdateMembershipPayload = Partial<Omit<Membership, 'id' | 'customerId' | 'storeId' | 'createdAt'>>;

function canMaintainMembership(db: ServerDB, user: User, membership: Membership) {
  const customer = db.customers.find((item) => item.id === membership.customerId);
  if (!customer || !canAccessCustomer(user, customer)) return false;
  return ['boss', 'admin', 'store_manager', 'system_admin'].includes(user.role);
}

function canCreateMembershipForCustomer(db: ServerDB, user: User, customerId: string) {
  const customer = db.customers.find((item) => item.id === customerId);
  if (!customer || !canAccessCustomer(user, customer)) return false;
  return ['boss', 'admin', 'store_manager', 'system_admin'].includes(user.role);
}

function canManuallyRenewMembership(user: User) {
  return ['boss', 'admin', 'finance', 'system_admin'].includes(user.role);
}

function blockedAudit(db: ServerDB, user: User, membership: Membership, action: string, summary: string, before?: string, after?: string) {
  createAudit(db, user, {
    module: '会员续费',
    action,
    targetType: '会员权益',
    targetId: membership.id,
    targetName: membership.membershipName,
    before,
    after,
    summary,
    result: '拦截',
    storeId: membership.storeId
  });
}

export function createMembershipWorkflow(db: ServerDB, user: User, payload: CreateMembershipPayload): MembershipWorkflowResult {
  if (!payload.customerId || !payload.membershipName || !payload.membershipType || !payload.startAt || !payload.expireAt) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '客户、权益类型、权益名称、开始时间和到期时间不能为空' };
  }
  const customer = db.customers.find((item) => item.id === payload.customerId);
  if (!customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在' };
  if (!canCreateMembershipForCustomer(db, user, customer.id)) {
    createAudit(db, user, {
      module: '会员续费',
      action: '新增会员权益拦截',
      targetType: '客户',
      targetId: customer.id,
      targetName: customer.name,
      summary: '当前角色无权新增会员权益',
      result: '拦截',
      storeId: customer.storeId
    });
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权维护该客户会员权益' };
  }
  if (customer.vipLevel === '非VIP') {
    createAudit(db, user, {
      module: '会员续费',
      action: '新增会员权益拦截',
      targetType: '客户',
      targetId: customer.id,
      targetName: customer.name,
      summary: '非VIP客户不能进入专属会员权益续费链路',
      result: '拦截',
      storeId: customer.storeId
    });
    return { ok: false, httpStatus: 409, errorCode: 'STATE_TRANSITION_DENIED', message: '非VIP客户不能进入专属会员权益续费链路' };
  }

  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const membership: Membership = {
    id: `membership-srv-${Date.now()}`,
    customerId: customer.id,
    membershipType: payload.membershipType,
    membershipName: payload.membershipName,
    vipLevel: payload.vipLevel || customer.vipLevel,
    startAt: payload.startAt,
    expireAt: payload.expireAt,
    status: payload.status || 'active',
    benefits: payload.benefits || [],
    autoRemind: payload.autoRemind ?? true,
    lastRenewAt: payload.lastRenewAt,
    assignedSalesId: payload.assignedSalesId || customer.salesId,
    storeId: customer.storeId,
    createdAt: now,
    updatedAt: now
  };
  db.memberships.unshift(membership);
  createAudit(db, user, {
    module: '会员续费',
    action: '新增会员权益',
    targetType: '会员权益',
    targetId: membership.id,
    targetName: membership.membershipName,
    after: membership.status,
    summary: `${membership.membershipName}已建立，权益到期日${membership.expireAt}`,
    storeId: membership.storeId
  });
  return { ok: true, membership };
}

export function updateMembershipWorkflow(db: ServerDB, user: User, membershipId: string, patch: UpdateMembershipPayload): MembershipWorkflowResult {
  const membership = db.memberships.find((item) => item.id === membershipId);
  if (!membership) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '会员权益不存在' };
  if (!canMaintainMembership(db, user, membership)) {
    blockedAudit(db, user, membership, '更新会员权益拦截', '当前角色无权维护该会员权益');
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权维护该会员权益' };
  }

  const previousStatus = membership.status;
  if (patch.status && !canTransitionMembershipStatus(membership.status, patch.status)) {
    blockedAudit(db, user, membership, '会员权益状态流转拦截', `不允许从${membership.status}流转到${patch.status}`, membership.status, patch.status);
    return { ok: false, httpStatus: 409, errorCode: 'STATE_TRANSITION_DENIED', message: '会员权益状态流转不合法' };
  }

  const sanitizedPatch: UpdateMembershipPayload = { ...patch };
  delete (sanitizedPatch as Partial<Membership>).id;
  delete (sanitizedPatch as Partial<Membership>).customerId;
  delete (sanitizedPatch as Partial<Membership>).storeId;
  delete (sanitizedPatch as Partial<Membership>).createdAt;
  Object.assign(membership, sanitizedPatch, { updatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss') });
  createAudit(db, user, {
    module: '会员续费',
    action: '更新会员权益',
    targetType: '会员权益',
    targetId: membership.id,
    targetName: membership.membershipName,
    before: previousStatus,
    after: membership.status,
    summary: `${membership.membershipName}已更新`,
    storeId: membership.storeId
  });
  return { ok: true, membership };
}

export function manualRenewMembershipWorkflow(db: ServerDB, user: User, membershipId: string, months = 12): MembershipWorkflowResult {
  const membership = db.memberships.find((item) => item.id === membershipId);
  if (!membership) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '会员权益不存在' };
  const customer = db.customers.find((item) => item.id === membership.customerId);
  if (!customer || !canAccessCustomer(user, customer)) {
    blockedAudit(db, user, membership, '手动登记会员续费拦截', '当前角色无权查看该客户会员权益');
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权续费该会员权益' };
  }
  if (!canManuallyRenewMembership(user)) {
    blockedAudit(db, user, membership, '手动登记会员续费拦截', '销售或店长不能绕过支付订单直接延期会员权益');
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '销售或店长不能绕过支付订单直接延期会员权益' };
  }
  if (!Number.isFinite(months) || months <= 0 || months > 36) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '续费月数必须在1到36个月之间' };
  }

  const before = membership.expireAt;
  const renewed = applyMembershipRenewal(db, membership, Math.floor(months), user);
  createAudit(db, user, {
    module: '会员续费',
    action: '管理员手动登记会员续费',
    targetType: '会员权益',
    targetId: renewed.id,
    targetName: renewed.membershipName,
    before,
    after: renewed.expireAt,
    summary: `${renewed.membershipName}由${user.name}手动续费至${renewed.expireAt}`,
    storeId: renewed.storeId
  });
  return { ok: true, membership: renewed };
}
