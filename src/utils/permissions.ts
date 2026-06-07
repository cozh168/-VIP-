import { Role, User } from '../types';

export type PermissionKey =
  | 'view_all'
  | 'view_store'
  | 'view_own'
  | 'send_message'
  | 'write_follow'
  | 'manage_config'
  | 'manage_knowledge'
  | 'view_finance'
  | 'assign_sales'
  | 'frontdesk_receive';

const permissionMap: Record<Role, PermissionKey[]> = {
  boss: ['view_all', 'manage_config', 'manage_knowledge', 'view_finance', 'assign_sales'],
  admin: ['view_all', 'manage_config', 'manage_knowledge', 'view_finance', 'assign_sales'],
  store_manager: ['view_store', 'manage_knowledge', 'assign_sales'],
  sales: ['view_own', 'send_message', 'write_follow'],
  finance: ['view_all', 'view_finance'],
  frontdesk: ['view_store', 'frontdesk_receive'],
  system_admin: ['view_all', 'manage_config', 'manage_knowledge', 'assign_sales']
};

export function hasPermission(user: User | null | undefined, permission: PermissionKey) {
  if (!user) return false;
  return permissionMap[user.role].includes(permission);
}

export function canAccessRoute(user: User | null | undefined, roles?: Role[]) {
  if (!user) return false;
  if (!roles || roles.length === 0) return true;
  return roles.includes(user.role);
}
