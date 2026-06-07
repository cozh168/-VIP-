import { CrmMember, Customer, TicNoteRecord, WecomContact } from '../types';

export interface MergeSourcePos {
  customerId?: string;
  memberId?: string;
  phone?: string;
  name?: string;
}

export interface CustomerMergeResult {
  matched: Array<{ sourceId: string; customerId: string; rule: string }>;
  pending: Array<{ sourceId: string; reason: string }>;
}

export function mergeCustomerData(
  posData: MergeSourcePos[],
  crmData: CrmMember[],
  wecomData: WecomContact[],
  ticNoteData: TicNoteRecord[],
  customers: Customer[] = []
): CustomerMergeResult {
  const matched: CustomerMergeResult['matched'] = [];
  const pending: CustomerMergeResult['pending'] = [];

  const matchOne = (sourceId: string, payload: { memberId?: string; phone?: string; externalUserId?: string; name?: string }) => {
    const byMember = payload.memberId && customers.find((item) => item.memberId === payload.memberId);
    if (byMember) return matched.push({ sourceId, customerId: byMember.id, rule: 'CRM memberId' });
    const byPhone = payload.phone && customers.find((item) => item.phone === payload.phone);
    if (byPhone) return matched.push({ sourceId, customerId: byPhone.id, rule: '手机号' });
    const byWecom = payload.externalUserId && customers.find((item) => item.externalUserId === payload.externalUserId);
    if (byWecom) return matched.push({ sourceId, customerId: byWecom.id, rule: '企业微信external_userid' });
    const tail = payload.phone?.slice(-4);
    const byNameTail = payload.name && tail && customers.find((item) => item.name === payload.name && item.phone.endsWith(tail));
    if (byNameTail) return matched.push({ sourceId, customerId: byNameTail.id, rule: '姓名+手机尾号' });
    return pending.push({ sourceId, reason: '待确认客户池' });
  };

  posData.forEach((item, index) => matchOne(`pos-${index}`, item));
  crmData.forEach((item) => matchOne(item.id, { memberId: item.memberNo, phone: item.phone, name: item.name }));
  wecomData.forEach((item) => matchOne(item.id, { externalUserId: item.externalUserId }));
  ticNoteData.forEach((item) => matchOne(item.recordId, { phone: item.callee }));

  return { matched, pending };
}
