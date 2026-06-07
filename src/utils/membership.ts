import dayjs from 'dayjs';
import { Membership, MembershipStatus, PaymentStatus, SmsConsent, SmsSendRecord } from '../types';

export function getMembershipDaysLeft(membership?: Membership | null) {
  if (!membership) return undefined;
  return dayjs(membership.expireAt).diff(dayjs(), 'day');
}

export function getMembershipStatusText(status: MembershipStatus) {
  const map: Record<MembershipStatus, string> = {
    active: '生效中',
    expiring: '即将到期',
    expired: '已到期',
    pending_renewal: '待续费',
    renewed: '已续费',
    cancelled: '已取消',
    frozen: '已冻结'
  };
  return map[status];
}

export function getPaymentStatusText(status: PaymentStatus) {
  const map: Record<PaymentStatus, string> = {
    pending: '待支付',
    processing: '处理中',
    success: '支付成功',
    failed: '支付失败',
    cancelled: '已取消',
    closed: '已关闭',
    refunded: '已退款',
    partial_refunded: '部分退款',
    offline_pending_confirm: '线下待确认'
  };
  return map[status];
}

export function getSmsConsentRisk(consent?: SmsConsent, records: SmsSendRecord[] = []) {
  const todayCount = records.filter((record) => dayjs(record.createdAt).isSame(dayjs(), 'day')).length;
  if (!consent) return { allowed: true, reason: '客户未显式退订，仍需遵守频控', todayCount };
  if (consent.blacklisted) return { allowed: false, reason: '客户在短信黑名单中', todayCount };
  if (consent.unsubscribed || !consent.smsAllowed) return { allowed: false, reason: '客户已退订短信', todayCount };
  if (todayCount >= 2) return { allowed: false, reason: '单客户今日短信次数已达上限', todayCount };
  return { allowed: true, reason: todayCount > 0 ? '今日已发送过短信，建议谨慎补充联系' : '短信授权有效', todayCount };
}
