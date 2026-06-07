import { Role, Store, User } from '../../src/types';
import { maskPhone } from '../../src/utils/fieldAccess';
import { createAudit } from '../audit';
import { canViewAll, requireRoles, setUserPassword, validatePasswordPolicy } from '../auth';
import { ServerDB } from '../repository';

type StoreUserErrorCode = 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION_ERROR' | 'STATE_TRANSITION_DENIED';

export type StoreUserWorkflowResult<T> =
  | {
      ok: true;
      data: T;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: StoreUserErrorCode;
      message: string;
    };

const allRoles: Role[] = ['boss', 'admin', 'store_manager', 'sales', 'finance', 'frontdesk', 'system_admin'];
const storeBoundRoles: Role[] = ['store_manager', 'sales', 'frontdesk'];

function parseRole(value?: string | null): Role | undefined {
  return allRoles.includes(value as Role) ? (value as Role) : undefined;
}

function canMaintainOrg(user: User | null) {
  return requireRoles(user, ['boss', 'admin', 'system_admin']);
}

function canViewUserPhone(viewer: User, target: User) {
  if (viewer.id === target.id) return true;
  if (['boss', 'admin', 'system_admin'].includes(viewer.role)) return true;
  if (viewer.role === 'store_manager' && target.storeId === viewer.storeId) return true;
  return false;
}

function sanitizeUserForRole(viewer: User, target: User): User {
  const { passwordHash: _passwordHash, ...safeTarget } = target as User & { passwordHash?: string };
  return {
    ...safeTarget,
    phone: canViewUserPhone(viewer, target) ? target.phone : maskPhone(target.phone)
  };
}

function blockedAudit(db: ServerDB, user: User, action: string, summary: string, target?: Pick<User | Store, 'id' | 'name'>, before?: string, after?: string) {
  createAudit(db, user, {
    module: '系统配置',
    action,
    targetType: '系统',
    targetId: target?.id,
    targetName: target?.name,
    before,
    after,
    summary,
    result: '拦截'
  });
}

function sanitizeStorePatch(db: ServerDB, patch: Partial<Store> | Record<string, unknown>): Partial<Store> {
  const record = patch as Record<string, unknown>;
  const sanitized: Partial<Store> = {};
  if (typeof record.name === 'string' && record.name.trim()) sanitized.name = record.name.trim().slice(0, 40);
  if (typeof record.city === 'string' && record.city.trim()) sanitized.city = record.city.trim().slice(0, 40);
  if (typeof record.address === 'string' && record.address.trim()) sanitized.address = record.address.trim().slice(0, 120);
  if (record.status === '营业中' || record.status === '暂停营业') sanitized.status = record.status;
  if (typeof record.managerId === 'string') {
    const manager = db.users.find((item) => item.id === record.managerId && item.role === 'store_manager' && item.status === '在职');
    if (manager) sanitized.managerId = manager.id;
  }
  return sanitized;
}

function sanitizeUserPatch(patch: Partial<User> | Record<string, unknown>): Partial<User> {
  const record = patch as Record<string, unknown>;
  const sanitized: Partial<User> = {};
  if (typeof record.name === 'string' && record.name.trim()) sanitized.name = record.name.trim().slice(0, 30);
  const role = parseRole(typeof record.role === 'string' ? record.role : undefined);
  if (role) sanitized.role = role;
  if (typeof record.roleName === 'string' && record.roleName.trim()) sanitized.roleName = record.roleName.trim().slice(0, 20);
  if (typeof record.storeId === 'string') sanitized.storeId = record.storeId.trim() || undefined;
  if (typeof record.phone === 'string' && record.phone.trim()) sanitized.phone = record.phone.trim();
  if (typeof record.avatar === 'string') sanitized.avatar = record.avatar.trim() || undefined;
  if (record.status === '在职' || record.status === '停用') sanitized.status = record.status;
  return sanitized;
}

function remainingActiveSystemAdmins(db: ServerDB, exceptUserId: string) {
  return db.users.filter((user) => user.id !== exceptUserId && user.role === 'system_admin' && user.status === '在职').length;
}

export function getStoresWorkflow(db: ServerDB, user: User): StoreUserWorkflowResult<Store[]> {
  if (canViewAll(user)) return { ok: true, data: db.stores };
  if (user.storeId) return { ok: true, data: db.stores.filter((store) => store.id === user.storeId) };
  return { ok: true, data: [] };
}

export function updateStoreWorkflow(db: ServerDB, user: User, storeId: string, patch: Partial<Store> | Record<string, unknown>): StoreUserWorkflowResult<Store> {
  if (!canMaintainOrg(user)) {
    blockedAudit(db, user, '更新门店信息拦截', '当前角色不能修改门店', { id: storeId, name: storeId });
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能修改门店' };
  }
  const store = db.stores.find((item) => item.id === storeId);
  if (!store) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '门店不存在' };
  const sanitized = sanitizeStorePatch(db, patch);
  if (Object.keys(sanitized).length === 0) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '没有可更新的门店字段' };
  if (sanitized.managerId) {
    const manager = db.users.find((item) => item.id === sanitized.managerId);
    if (!manager || manager.storeId !== store.id) {
      blockedAudit(db, user, '更新门店信息拦截', '门店负责人必须是在职且属于该门店的店长', store, store.managerId, sanitized.managerId);
      return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '门店负责人必须是在职且属于该门店的店长' };
    }
  }
  const before = `${store.name} / ${store.status} / ${store.managerId || '未设置'}`;
  Object.assign(store, sanitized, { id: store.id });
  createAudit(db, user, {
    module: '系统配置',
    action: '更新门店信息',
    targetType: '系统',
    targetId: store.id,
    targetName: store.name,
    before,
    after: `${store.name} / ${store.status} / ${store.managerId || '未设置'}`,
    summary: `${store.name}门店信息已更新`,
    storeId: store.id
  });
  return { ok: true, data: store };
}

export function getUsersWorkflow(db: ServerDB, user: User, query: URLSearchParams): StoreUserWorkflowResult<User[]> {
  const role = parseRole(query.get('role'));
  let list = db.users;
  if (role) list = list.filter((item) => item.role === role);
  if (user.role === 'store_manager') list = list.filter((item) => item.storeId === user.storeId || item.id === user.id);
  else if (user.role === 'sales') list = list.filter((item) => item.id === user.id);
  else if (user.role === 'frontdesk') list = list.filter((item) => item.storeId === user.storeId || item.id === user.id);
  else if (user.role === 'finance') list = list.filter((item) => item.status === '在职');
  return { ok: true, data: list.map((item) => sanitizeUserForRole(user, item)) };
}

export function updateUserWorkflow(db: ServerDB, user: User, userId: string, patch: Partial<User> | Record<string, unknown>): StoreUserWorkflowResult<User> {
  const target = db.users.find((item) => item.id === userId);
  if (!target) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '员工不存在' };
  if (!canMaintainOrg(user)) {
    blockedAudit(db, user, '更新员工信息拦截', '当前角色不能修改员工组织信息', target);
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能修改员工组织信息' };
  }

  const sanitized = sanitizeUserPatch(patch);
  if (Object.keys(sanitized).length === 0) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '没有可更新的员工字段' };
  const next: User = { ...target, ...sanitized, id: target.id };
  if (storeBoundRoles.includes(next.role) && !next.storeId) {
    blockedAudit(db, user, '更新员工信息拦截', '门店角色必须绑定门店', target, target.storeId || '未绑定', '未绑定');
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '门店角色必须绑定门店' };
  }
  if (next.storeId && !db.stores.some((store) => store.id === next.storeId)) {
    blockedAudit(db, user, '更新员工信息拦截', '员工绑定的门店不存在', target, target.storeId, next.storeId);
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '员工绑定的门店不存在' };
  }
  if (target.role === 'system_admin' && (next.role !== 'system_admin' || next.status !== '在职') && remainingActiveSystemAdmins(db, target.id) === 0) {
    blockedAudit(db, user, '更新员工信息拦截', '不能停用或降级最后一个在职系统管理员', target, `${target.role} / ${target.status}`, `${next.role} / ${next.status}`);
    return { ok: false, httpStatus: 409, errorCode: 'STATE_TRANSITION_DENIED', message: '不能停用或降级最后一个在职系统管理员' };
  }

  const before = `${target.role} / ${target.storeId || '未绑定'} / ${target.status}`;
  Object.assign(target, next);
  createAudit(db, user, {
    module: '系统配置',
    action: '更新员工信息',
    targetType: '系统',
    targetId: target.id,
    targetName: target.name,
    before,
    after: `${target.role} / ${target.storeId || '未绑定'} / ${target.status}`,
    summary: `${target.name}员工信息已更新`,
    storeId: target.storeId
  });
  return { ok: true, data: sanitizeUserForRole(user, target) };
}

export function resetUserPasswordWorkflow(
  db: ServerDB,
  user: User,
  userId: string,
  payload: { newPassword?: string; mustChangePassword?: boolean } | Record<string, unknown>
): StoreUserWorkflowResult<User> {
  const target = db.users.find((item) => item.id === userId);
  if (!target) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '员工不存在' };
  if (!canMaintainOrg(user)) {
    blockedAudit(db, user, '重置员工密码拦截', '当前角色不能重置员工密码', target);
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能重置员工密码' };
  }
  const password = typeof payload.newPassword === 'string' ? payload.newPassword : '';
  const policy = validatePasswordPolicy(password);
  if (!policy.ok) {
    blockedAudit(db, user, '重置员工密码拦截', policy.reason, target);
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: policy.reason };
  }
  if (target.status !== '在职') {
    blockedAudit(db, user, '重置员工密码拦截', '停用员工不能重置密码', target);
    return { ok: false, httpStatus: 409, errorCode: 'STATE_TRANSITION_DENIED', message: '停用员工不能重置密码' };
  }

  const before = `${target.failedLoginCount || 0}次失败 / ${target.lockedUntil || '未锁定'} / ${target.mustChangePassword ? '需改密' : '无需改密'}`;
  setUserPassword(target, password, { mustChangePassword: payload.mustChangePassword !== false });
  createAudit(db, user, {
    module: '系统配置',
    action: '重置员工密码',
    targetType: '系统',
    targetId: target.id,
    targetName: target.name,
    before,
    after: `失败次数已清零 / 未锁定 / ${target.mustChangePassword ? '首次登录需改密' : '无需改密'}`,
    summary: `${target.name}账号密码已重置`,
    storeId: target.storeId
  });
  return { ok: true, data: sanitizeUserForRole(user, target) };
}
