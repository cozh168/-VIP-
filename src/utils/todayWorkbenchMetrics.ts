import dayjs from 'dayjs';
import { FollowTask, PaymentOrder } from '../types';

/** 与「销售工作台」今日执行口径一致。 */
export function summarizeTodayTasks(tasks: FollowTask[]) {
  const todayTasks = tasks.filter((task) => dayjs(task.dueAt).isSame(dayjs(), 'day'));
  const todayRequired = todayTasks.filter((task) => task.status !== '已取消');
  const todayCompleted = todayRequired.filter((task) => task.status === '已完成');
  const todayUnfinished = todayRequired.filter((task) => task.status !== '已完成');
  return {
    todayRequired: todayRequired.length,
    todayUnfinished: todayUnfinished.length,
    todayCompleted: todayCompleted.length,
    progressPercent: todayRequired.length ? Math.round((todayCompleted.length / todayRequired.length) * 100) : 0
  };
}

export function summarizePaymentAmounts(payments: PaymentOrder[]) {
  const todayPayments = payments.filter(
    (order) => dayjs(order.createdAt).isSame(dayjs(), 'day') || dayjs(order.paidAt || '').isSame(dayjs(), 'day')
  );
  const todaySuccessAmount = todayPayments
    .filter((order) => order.paymentStatus === 'success')
    .reduce((sum, order) => sum + order.actualAmount, 0);
  const allSuccessAmount = payments
    .filter((order) => order.paymentStatus === 'success')
    .reduce((sum, order) => sum + order.actualAmount, 0);
  return { todaySuccessAmount, allSuccessAmount, todayPayments: todayPayments.length };
}

export const WORKBENCH_METRICS_SOURCE = {
  label: '统计口径',
  detail: '与「销售工作台」一致：今日待办=今天到期且未完成；今日应处理=今天到期且未取消；续费到账=今日支付成功金额'
};
