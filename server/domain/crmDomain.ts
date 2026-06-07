import dayjs from 'dayjs';
import { CrmMember, User } from '../../src/types';
import { createAudit } from '../audit';
import { canAccessCustomer, requireRoles } from '../auth';
import { ServerDB } from '../repository';

type CrmErrorCode = 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION_ERROR' | 'CONFLICT';

export type CrmWorkflowResult<T> =
  | {
      ok: true;
      data: T;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: CrmErrorCode;
      message: string;
    };

function canMergeCrmMember(user: User | null) {
  return requireRoles(user, ['boss', 'admin', 'store_manager', 'system_admin']);
}

export function mergeCrmMemberToCustomerWorkflow(db: ServerDB, user: User, crmMemberId: string, customerId?: string): CrmWorkflowResult<CrmMember> {
  if (!canMergeCrmMember(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能合并CRM会员' };
  if (!customerId) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '目标客户不能为空' };
  const member = db.crmMembers.find((item) => item.id === crmMemberId);
  const customer = db.customers.find((item) => item.id === customerId);
  if (!member || !customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '会员或客户不存在' };
  if (!canAccessCustomer(user, customer)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权合并该客户CRM会员' };
  if (user.role === 'store_manager' && (customer.storeId !== user.storeId || member.storeId !== user.storeId)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '店长只能合并本店客户和本店CRM会员' };
  }
  if (member.storeId !== customer.storeId) {
    return { ok: false, httpStatus: 409, errorCode: 'CONFLICT', message: 'CRM会员所属门店与客户所属门店不一致，请先处理客户归属' };
  }
  if (member.customerId && member.customerId !== customer.id) {
    return { ok: false, httpStatus: 409, errorCode: 'CONFLICT', message: '该CRM会员已关联其他客户，请先走客户合并或解绑流程' };
  }

  const before = `${member.customerId || '未关联'} / ${customer.crmStatus} / ${customer.memberId || '无会员号'}`;
  member.customerId = customer.id;
  customer.crmStatus = '已同步';
  customer.memberId = customer.memberId || member.memberNo;
  customer.isEnterprise = customer.isEnterprise || member.isEnterprise;
  customer.companyName = customer.companyName || member.companyName;
  customer.profile = {
    ...customer.profile,
    birthday: customer.profile.birthday || member.birthday,
    companyName: customer.profile.companyName || member.companyName
  };
  member.tags.forEach((tag) => {
    if (!customer.tags.includes(tag)) customer.tags.push(tag);
  });
  if (!customer.tags.includes('CRM已合并')) customer.tags.push('CRM已合并');

  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  db.interactions.unshift({
    id: `interaction-srv-crm-merge-${Date.now()}`,
    customerId: customer.id,
    salesId: customer.salesId || user.id,
    channel: '手动记录',
    type: '系统事件',
    summary: `CRM会员${member.memberNo}已合并到客户主档`,
    content: `同步会员等级：${member.memberLevel}；来源：${member.source}；状态：${member.status}`,
    createdAt: now,
    relatedId: member.id
  });

  createAudit(db, user, {
    module: '数据集成',
    action: 'CRM会员合并',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    before,
    after: `${member.customerId} / ${customer.crmStatus} / ${customer.memberId || '无会员号'}`,
    summary: `CRM会员${member.memberNo}已合并到客户${customer.name}`,
    storeId: customer.storeId
  });
  return { ok: true, data: member };
}
