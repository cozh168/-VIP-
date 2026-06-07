import dayjs from 'dayjs';
import { Customer, InteractionRecord, PosOrder, RiskLevel } from '../types';

export function calculateRiskLevel(
  customer: Customer,
  interactions: InteractionRecord[] = [],
  orders: PosOrder[] = []
): RiskLevel {
  const customerInteractions = interactions
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf());
  const customerOrders = orders
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(b.consumedAt).valueOf() - dayjs(a.consumedAt).valueOf());

  const lastInteractionDays = customerInteractions[0] ? dayjs().diff(dayjs(customerInteractions[0].createdAt), 'day') : 999;
  const noReplyCount = customerInteractions.filter((item) => item.result === '无回应').length;
  const complaint = customer.tags.includes('服务风险') || customer.tags.includes('差评回访');
  const lastTwo = customerOrders.slice(0, 2);
  const amountDrop =
    lastTwo.length === 2 && lastTwo.every((order) => order.amount < Math.max(customer.avgOrderAmount * 0.7, 100));

  if (complaint || lastInteractionDays > 45 || noReplyCount >= 3 || amountDrop) return '高风险';
  if (lastInteractionDays > 30 || customer.tags.includes('跟进风险') || customer.tags.includes('流失风险')) return '中风险';
  return '低风险';
}
