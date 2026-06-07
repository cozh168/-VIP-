import { Role, User } from '../types';

export interface FieldPermissionMatrixRow {
  role: Role;
  roleName: string;
  dataScope: string;
  customerPhone: '完整' | '脱敏' | '不可见';
  consumptionAmount: '完整' | '按权限隐藏';
  storedValueAndPoints: '完整' | '按权限隐藏';
  paymentLink: '可查看复制' | '不可查看';
  messageAction: '可触达' | '不可触达';
  exportData: '可导出' | '不可导出' | '仅本店导出';
  configAction: '可配置' | '不可配置';
  note: string;
}

export const fieldPermissionMatrix: FieldPermissionMatrixRow[] = [
  {
    role: 'boss',
    roleName: '老板',
    dataScope: '全集团',
    customerPhone: '完整',
    consumptionAmount: '完整',
    storedValueAndPoints: '完整',
    paymentLink: '不可查看',
    messageAction: '不可触达',
    exportData: '可导出',
    configAction: '可配置',
    note: '看经营和监督，不直接代替销售触达客户'
  },
  {
    role: 'admin',
    roleName: '管理员',
    dataScope: '全集团',
    customerPhone: '完整',
    consumptionAmount: '完整',
    storedValueAndPoints: '完整',
    paymentLink: '不可查看',
    messageAction: '不可触达',
    exportData: '可导出',
    configAction: '可配置',
    note: '负责规则、知识库和接口配置'
  },
  {
    role: 'store_manager',
    roleName: '店长',
    dataScope: '本门店',
    customerPhone: '完整',
    consumptionAmount: '完整',
    storedValueAndPoints: '完整',
    paymentLink: '不可查看',
    messageAction: '不可触达',
    exportData: '仅本店导出',
    configAction: '不可配置',
    note: '督办销售、分配客户、处理异常'
  },
  {
    role: 'sales',
    roleName: '销售',
    dataScope: '本人客户',
    customerPhone: '完整',
    consumptionAmount: '完整',
    storedValueAndPoints: '完整',
    paymentLink: '可查看复制',
    messageAction: '可触达',
    exportData: '不可导出',
    configAction: '不可配置',
    note: '只能服务自己的客户和任务'
  },
  {
    role: 'finance',
    roleName: '财务',
    dataScope: '全集团财务数据',
    customerPhone: '脱敏',
    consumptionAmount: '完整',
    storedValueAndPoints: '完整',
    paymentLink: '不可查看',
    messageAction: '不可触达',
    exportData: '可导出',
    configAction: '不可配置',
    note: '核对订单、储值、积分、支付和退款'
  },
  {
    role: 'frontdesk',
    roleName: '前台',
    dataScope: '本门店到店客户',
    customerPhone: '脱敏',
    consumptionAmount: '按权限隐藏',
    storedValueAndPoints: '按权限隐藏',
    paymentLink: '不可查看',
    messageAction: '不可触达',
    exportData: '不可导出',
    configAction: '不可配置',
    note: '只看接待提醒、忌口、座位、停车和专属销售'
  },
  {
    role: 'system_admin',
    roleName: '系统管理员',
    dataScope: '全集团',
    customerPhone: '完整',
    consumptionAmount: '完整',
    storedValueAndPoints: '完整',
    paymentLink: '不可查看',
    messageAction: '不可触达',
    exportData: '可导出',
    configAction: '可配置',
    note: '负责账号、角色、权限和接口安全'
  }
];

export function getFieldPermission(role?: Role) {
  return fieldPermissionMatrix.find((item) => item.role === role);
}

export function updateFieldPermission(role: Role, patch: Partial<FieldPermissionMatrixRow>) {
  const target = fieldPermissionMatrix.find((item) => item.role === role);
  if (target) Object.assign(target, patch);
  return target;
}

export function maskPhone(phone?: string) {
  if (!phone) return '-';
  if (phone.length < 7) return phone;
  return `${phone.slice(0, 3)}****${phone.slice(-4)}`;
}

export function canViewFullContact(user?: User | null) {
  return getFieldPermission(user?.role)?.customerPhone === '完整';
}

export function canViewFinancialField(user?: User | null) {
  return getFieldPermission(user?.role)?.consumptionAmount === '完整';
}

export function canViewStoredValueAndPoints(user?: User | null) {
  return getFieldPermission(user?.role)?.storedValueAndPoints === '完整';
}

export function canViewPaymentLink(user?: User | null) {
  return getFieldPermission(user?.role)?.paymentLink === '可查看复制';
}

export function canSendCustomerMessage(user?: User | null) {
  return getFieldPermission(user?.role)?.messageAction === '可触达';
}

export function canExportData(user?: User | null) {
  const permission = getFieldPermission(user?.role);
  return Boolean(permission && permission.exportData !== '不可导出');
}

export function formatPhoneByRole(phone?: string, user?: User | null) {
  return canViewFullContact(user) ? phone || '-' : maskPhone(phone);
}

export function formatMoneyByRole(value?: number, user?: User | null, hiddenText = '按权限隐藏') {
  if (!canViewFinancialField(user)) return hiddenText;
  return `${Number(value || 0).toLocaleString()} 元`;
}

export function formatStoredValueByRole(value?: number, user?: User | null, hiddenText = '按权限隐藏') {
  if (!canViewStoredValueAndPoints(user)) return hiddenText;
  return `${Number(value || 0).toLocaleString()} 元`;
}

export function formatCountByFinanceRole(value?: number, user?: User | null, unit = '', hiddenText = '按权限隐藏') {
  if (!canViewFinancialField(user)) return hiddenText;
  return `${Number(value || 0).toLocaleString()}${unit}`;
}

export function formatStoredCountByRole(value?: number, user?: User | null, unit = '', hiddenText = '按权限隐藏') {
  if (!canViewStoredValueAndPoints(user)) return hiddenText;
  return `${Number(value || 0).toLocaleString()}${unit}`;
}

export function formatPaymentLinkByRole(link?: string, user?: User | null) {
  if (!link) return '-';
  return canViewPaymentLink(user) ? link : '按权限隐藏';
}
