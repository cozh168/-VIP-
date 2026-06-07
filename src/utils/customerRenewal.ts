import dayjs from 'dayjs';
import { Membership, PaymentOrder } from '../types';

export type RenewalState = 'renewed' | 'urgent' | 'expired' | 'normal' | 'none';

export interface CustomerRenewalView {
  activeMembership?: Membership;
  daysLeft?: number;
  latestSuccessPayment?: PaymentOrder;
  state: RenewalState;
  /** 顶部预警条 / 客户作战摘要 / 续费支付信号面板统一使用的一句话结论 */
  headline: string;
  /** 是否仍需催续费（true 才显示"发支付链接 / 催续费"类动作） */
  needsRenewalPush: boolean;
  /** 是否近期已成功续费（用于 AI 与各卡片统一判断，避免对已续费客户重复催续费） */
  renewedRecently: boolean;
}

const RENEWAL_ORDER_TYPES: PaymentOrder['orderType'][] = ['会员续费', '权益包续费'];

/**
 * 统一的"挑选当前会员卡"规则：优先生效中/未过期，再按最早到期。
 * 顶部、AI、面板必须共用同一规则，避免出现"5天 / 7天"两个口径。
 */
export function pickActiveMembership(memberships: Membership[] = []): Membership | undefined {
  return [...memberships].sort((a, b) => {
    const activeWeight = (m: Membership) => (['active', 'expiring', 'renewed', 'pending_renewal'].includes(m.status) ? 0 : 1);
    const futureWeight = (m: Membership) => (dayjs(m.expireAt).isAfter(dayjs()) ? 0 : 1);
    return activeWeight(a) - activeWeight(b) || futureWeight(a) - futureWeight(b) || dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf();
  })[0];
}

/**
 * 判断某会员卡是否"近期已续费"：会员状态已是 renewed，或存在一笔在会员开始日之后成功的续费单。
 * 这样即使数据层尚未把到期日往后滚动，UI 与 AI 也不会对"已支付成功"的客户继续催续费。
 */
export function isMembershipRenewedRecently(membership: Membership | undefined, payments: PaymentOrder[] = []) {
  if (!membership) return false;
  if (membership.status === 'renewed') return true;
  const latestSuccess = payments
    .filter((p) => p.customerId === membership.customerId && p.paymentStatus === 'success' && RENEWAL_ORDER_TYPES.includes(p.orderType))
    .sort((a, b) => dayjs(b.paidAt || b.createdAt).valueOf() - dayjs(a.paidAt || a.createdAt).valueOf())[0];
  return Boolean(latestSuccess && dayjs(latestSuccess.paidAt || latestSuccess.createdAt).isAfter(dayjs(membership.startAt)));
}

export function deriveRenewalView(memberships: Membership[] = [], payments: PaymentOrder[] = []): CustomerRenewalView {
  const activeMembership = pickActiveMembership(memberships);
  const daysLeft = activeMembership ? dayjs(activeMembership.expireAt).diff(dayjs(), 'day') : undefined;
  const latestSuccessPayment = payments
    .filter((p) => p.paymentStatus === 'success' && RENEWAL_ORDER_TYPES.includes(p.orderType))
    .sort((a, b) => dayjs(b.paidAt || b.createdAt).valueOf() - dayjs(a.paidAt || a.createdAt).valueOf())[0];
  const renewedRecently = isMembershipRenewedRecently(activeMembership, payments);

  let state: RenewalState;
  if (!activeMembership) state = 'none';
  else if (renewedRecently) state = 'renewed';
  else if (daysLeft !== undefined && daysLeft < 0) state = 'expired';
  else if (daysLeft !== undefined && daysLeft <= 30) state = 'urgent';
  else state = 'normal';

  const needsRenewalPush = state === 'urgent' || state === 'expired';
  const expireText = activeMembership ? dayjs(activeMembership.expireAt).format('YYYY-MM-DD') : '';
  const headline =
    state === 'renewed'
      ? `已续费成功，权益有效至 ${expireText}，可发送感谢与权益生效提醒。`
      : state === 'expired'
        ? `会员已到期 ${Math.abs(daysLeft as number)} 天，建议尽快挽回续费。`
        : state === 'urgent'
          ? `会员将在 ${daysLeft} 天后到期，建议跟进续费。`
          : state === 'normal'
            ? `会员权益正常（剩余 ${daysLeft} 天），按服务节点维护即可。`
            : '该客户暂无会员权益记录。';

  return { activeMembership, daysLeft, latestSuccessPayment, state, headline, needsRenewalPush, renewedRecently };
}
