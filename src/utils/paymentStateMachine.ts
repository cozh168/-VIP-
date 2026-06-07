import { PaymentStatus } from '../types';

export type PaymentTransitionSource = 'operator' | 'finance_confirm' | 'backend_callback' | 'demo_simulation';

export const terminalPaymentStatuses: PaymentStatus[] = ['success', 'cancelled', 'closed', 'refunded', 'partial_refunded'];

export const allowedPaymentTransitions: Record<PaymentStatus, PaymentStatus[]> = {
  pending: ['processing', 'success', 'failed', 'cancelled', 'closed'],
  processing: ['success', 'failed', 'closed'],
  success: ['refunded', 'partial_refunded'],
  failed: ['pending', 'cancelled', 'closed'],
  cancelled: [],
  closed: [],
  refunded: [],
  partial_refunded: [],
  offline_pending_confirm: ['success', 'failed', 'cancelled']
};

export function canTransitionPaymentStatus(from: PaymentStatus, to: PaymentStatus) {
  if (from === to) return true;
  return allowedPaymentTransitions[from]?.includes(to) ?? false;
}

export function validatePaymentTransition(
  from: PaymentStatus,
  to: PaymentStatus,
  options: { production: boolean; source: PaymentTransitionSource }
) {
  if (!canTransitionPaymentStatus(from, to)) {
    return { ok: false, reason: `不允许从“${from}”流转到“${to}”` };
  }
  if (options.production && options.source === 'demo_simulation') {
    return { ok: false, reason: '正式模式禁止前端模拟支付回调' };
  }
  if (to === 'success' && options.production && !['backend_callback', 'finance_confirm'].includes(options.source)) {
    return { ok: false, reason: '正式模式下支付成功只能来自后端回调或财务确认' };
  }
  if (options.source === 'finance_confirm' && from !== 'offline_pending_confirm') {
    return { ok: false, reason: '只有线下待确认订单允许财务确认成功' };
  }
  return { ok: true };
}
