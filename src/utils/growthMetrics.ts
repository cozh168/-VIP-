import dayjs from 'dayjs';
import { CrmMember, Customer, CustomerTransferRecord } from '../types';

interface GrowthMetricInput {
  customers: Customer[];
  crmMembers: CrmMember[];
  transfers?: CustomerTransferRecord[];
}

export function calculateTodayGrowthMetrics({ customers, crmMembers, transfers = [] }: GrowthMetricInput) {
  const customerIds = new Set(customers.map((customer) => customer.id));
  const todayNewCustomers = customers.filter((customer) => dayjs(customer.createdAt).isSame(dayjs(), 'day'));
  const todayNewMembers = crmMembers.filter(
    (member) => dayjs(member.registeredAt).isSame(dayjs(), 'day') && (!member.customerId || customerIds.has(member.customerId))
  );
  const todayNewVip = todayNewCustomers.filter((customer) => customer.vipLevel !== '非VIP');
  const todayTransferVipIds = transfers
    .filter((record) => dayjs(record.transferredAt).isSame(dayjs(), 'day') && customerIds.has(record.customerId))
    .map((record) => record.customerId);
  const todayAssignedVipIds = new Set([
    ...todayNewVip.filter((customer) => Boolean(customer.salesId)).map((customer) => customer.id),
    ...todayTransferVipIds
  ]);

  return {
    todayNewCustomers: todayNewCustomers.length,
    todayNewMembers: todayNewMembers.length,
    todayNewVip: todayNewVip.length,
    todayAssignedVip: todayAssignedVipIds.size
  };
}
