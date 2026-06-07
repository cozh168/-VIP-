import dayjs from 'dayjs';
import { CrmMember, Customer, CustomerTransferRecord, FollowTask, InteractionRecord, Membership, PaymentOrder, PosOrder, ReportData, ScriptTemplate, SmsSendRecord, Store, User } from '../types';
import { calculateTodayGrowthMetrics } from './growthMetrics';
import { calculateSpendingVipLevel } from './vip';

export function twentyFiveGenerateReportMetrics(data: {
  customers: Customer[];
  tasks: FollowTask[];
  interactions: InteractionRecord[];
  orders: PosOrder[];
  templates: ScriptTemplate[];
  memberships?: Membership[];
  payments?: PaymentOrder[];
  smsRecords?: SmsSendRecord[];
  crmMembers?: CrmMember[];
  transfers?: CustomerTransferRecord[];
  stores: Store[];
  users: User[];
}): ReportData {
  const { customers, tasks, interactions, orders, templates, stores, users } = data;
  const memberships = data.memberships || [];
  const payments = data.payments || [];
  const smsRecords = data.smsRecords || [];
  const growthMetrics = calculateTodayGrowthMetrics({
    customers,
    crmMembers: data.crmMembers || [],
    transfers: data.transfers || []
  });
  const todayTasks = tasks.filter((task) => dayjs(task.dueAt).isSame(dayjs(), 'day') && task.status !== '已取消');
  const completed = tasks.filter((task) => task.status === '已完成');
  const overdue = tasks.filter((task) => task.status === '已逾期');
  const wecomMessages = interactions.filter((item) => item.channel === '企业微信');
  const phoneRecords = interactions.filter((item) => item.channel === '电话' || item.channel === 'TicNote听记');
  const repurchase = customers.filter((customer) => {
    const customerOrders = orders
      .filter((order) => order.customerId === customer.id)
      .sort((a, b) => dayjs(b.consumedAt).valueOf() - dayjs(a.consumedAt).valueOf());
    return customerOrders.length >= 2 && dayjs().diff(dayjs(customerOrders[0]?.consumedAt), 'day') <= 30;
  });
  const successPayments = payments.filter((item) => item.paymentStatus === 'success');
  const activePayments = payments.filter((item) => ['success', 'failed', 'pending', 'offline_pending_confirm', 'processing'].includes(item.paymentStatus));
  const successMembershipIds = new Set(successPayments.filter((item) => item.membershipId).map((item) => item.membershipId));
  const failedPayments = payments.filter((item) => item.paymentStatus === 'failed');
  const pendingPayments = payments.filter((item) => item.paymentStatus === 'offline_pending_confirm');
  const deliveredSms = smsRecords.filter((item) => item.status === 'sent' || item.status === 'delivered');
  const failedSms = smsRecords.filter((item) => ['failed', 'rejected', 'blocked', 'unsubscribed'].includes(item.status));
  const repliedWecomMessages = wecomMessages.filter((item) => item.result === '成功跟进' || item.result === '等待客户回复' || Boolean(item.content && item.result && item.result !== '无回应'));
  const repliedSalesInteractions = (salesId: string) => interactions.filter((item) => item.salesId === salesId && (item.result === '成功跟进' || item.result === '等待客户回复'));
  const expiringCouponCustomers = new Set(
    memberships.flatMap((membership) =>
      membership.benefits
        .filter((benefit) => benefit.benefitType === '券包' && benefit.status !== 'expired' && dayjs(benefit.validTo).diff(dayjs(), 'day') >= 0 && dayjs(benefit.validTo).diff(dayjs(), 'day') <= 7)
        .map(() => membership.customerId)
    )
  );
  const smsConvertedPayments = successPayments.filter((payment) =>
    smsRecords.some((record) => record.customerId === payment.customerId && record.sentAt && payment.paidAt && dayjs(payment.paidAt).isAfter(dayjs(record.sentAt)))
  );
  const monthExpiringMemberships = memberships.filter((item) => {
    const expireAt = dayjs(item.expireAt);
    return expireAt.isSame(dayjs(), 'month') && !expireAt.isBefore(dayjs(), 'day') && item.status !== 'renewed';
  });
  const monthExpiredMemberships = memberships.filter((item) => dayjs(item.expireAt).isSame(dayjs(), 'month') && dayjs(item.expireAt).isBefore(dayjs(), 'day') && item.status !== 'renewed');
  const monthSuccessPayments = successPayments.filter((item) => item.paidAt && dayjs(item.paidAt).isSame(dayjs(), 'month'));

  return {
    metrics: [
      { key: 'todayNewCustomers', label: '今日新增客户档案', value: growthMetrics.todayNewCustomers, trend: 'up' },
      { key: 'todayNewMembers', label: '今日新增CRM会员', value: growthMetrics.todayNewMembers, trend: 'up' },
      { key: 'todayNewVip', label: '今日新增VIP客户', value: growthMetrics.todayNewVip, trend: 'up' },
      { key: 'todayAssignedVip', label: '今日新分配VIP客户', value: growthMetrics.todayAssignedVip, trend: 'up' },
      { key: 'vipTotal', label: 'VIP客户总数', value: customers.filter((item) => item.vipLevel !== '非VIP').length, trend: 'up' },
      { key: 'todayDue', label: '今日应跟进任务', value: todayTasks.length, trend: 'flat' },
      { key: 'todayCompleted', label: '今日已完成任务', value: todayTasks.filter((task) => task.status === '已完成').length, trend: 'up' },
      { key: 'overdue', label: '逾期任务数', value: overdue.length, trend: 'down' },
      {
        key: 'completionRate',
        label: '任务完成率',
        value: tasks.length ? `${Math.round((completed.length / tasks.length) * 100)}%` : '0%',
        trend: 'up'
      },
      {
        key: 'replyRate',
        label: '客户回复率',
        value: wecomMessages.length ? `${Math.round((repliedWecomMessages.length / wecomMessages.length) * 100)}%` : '0%',
        trend: 'up'
      },
      { key: 'wecomRate', label: '企微触达数', value: wecomMessages.length, trend: 'up' },
      { key: 'phoneRate', label: '电话/TicNote跟进', value: phoneRecords.length, trend: 'up' },
      { key: 'repurchase', label: '近30天复购客户', value: repurchase.length, trend: 'up' },
      { key: 'highRisk', label: '高风险客户', value: customers.filter((item) => item.riskLevel === '高风险').length, trend: 'down' },
      { key: 'renewAmount', label: '续费成功金额', value: `${successPayments.reduce((sum, item) => sum + item.actualAmount, 0).toLocaleString()}元`, trend: 'up' },
      { key: 'renewRate', label: '续费率', value: memberships.length ? `${Math.round((successMembershipIds.size / memberships.length) * 100)}%` : '0%', trend: 'up' },
      { key: 'paymentSuccess', label: '支付成功率', value: activePayments.length ? `${Math.round((successPayments.length / activePayments.length) * 100)}%` : '0%', trend: 'up' },
      { key: 'smsConversion', label: '短信续费转化', value: smsRecords.length ? `${Math.round((smsConvertedPayments.length / smsRecords.length) * 100)}%` : '0%', trend: 'up' }
    ],
    vipLevelDistribution: Object.entries(
      customers.reduce<Record<string, number>>((result, customer) => {
        const level = calculateSpendingVipLevel(customer);
        result[level] = (result[level] || 0) + 1;
        return result;
      }, {})
    ).map(([level, count]) => ({ level, count })),
    storeComparison: stores.map((store) => {
      const storeTasks = tasks.filter((task) => task.storeId === store.id);
      return {
        store: store.name,
        vipCount: customers.filter((item) => item.storeId === store.id && item.vipLevel !== '非VIP').length,
        completionRate: storeTasks.length ? Math.round((storeTasks.filter((task) => task.status === '已完成').length / storeTasks.length) * 100) : 0,
        overdueCount: storeTasks.filter((task) => task.status === '已逾期').length
      };
    }),
    salesRanking: users
      .filter((user) => user.role === 'sales')
      .map((user) => {
        const userTasks = tasks.filter((task) => task.assignedSalesId === user.id);
        const userInteractions = interactions.filter((item) => item.salesId === user.id);
        const repliedInteractions = repliedSalesInteractions(user.id);
        const userPayments = payments.filter((item) => item.operatorId === user.id);
        const successUserPayments = userPayments.filter((item) => item.paymentStatus === 'success');
        const completionRate = userTasks.length ? Math.round((userTasks.filter((task) => task.status === '已完成').length / userTasks.length) * 100) : 0;
        const qualityScore = completionRate * 0.45 + (userInteractions.length ? (repliedInteractions.length / userInteractions.length) * 100 : 0) * 0.25 + (userPayments.length ? (successUserPayments.length / userPayments.length) * 100 : 0) * 0.2 - userTasks.filter((task) => task.status === '已逾期').length * 3;
        return {
          salesId: user.id,
          salesName: user.name,
          completed: userTasks.filter((task) => task.status === '已完成').length,
          overdue: userTasks.filter((task) => task.status === '已逾期').length,
          replyRate: userInteractions.length ? Math.round((repliedInteractions.length / userInteractions.length) * 100) : 0,
          renewalRate: userPayments.length ? Math.round((successUserPayments.length / userPayments.length) * 100) : 0,
          qualityScore: Math.max(0, Math.round(qualityScore))
        };
      })
      .sort((a, b) => b.qualityScore - a.qualityScore),
    riskCustomers: customers.filter((item) => item.riskLevel !== '低风险').slice(0, 12),
    consumptionTrend: Array.from({ length: 14 }).map((_, index) => {
      const date = dayjs().subtract(13 - index, 'day');
      const dayOrders = orders.filter((order) => dayjs(order.consumedAt).isSame(date, 'day'));
      return {
        date: date.format('MM-DD'),
        amount: dayOrders.reduce((sum, order) => sum + order.amount, 0),
        orders: dayOrders.length
      };
    }),
    dishPreference: Object.entries(
      orders.flatMap((order) => order.dishes).reduce<Record<string, number>>((result, dish) => {
        result[dish.name] = (result[dish.name] || 0) + dish.quantity;
        return result;
      }, {})
    )
      .map(([dish, count]) => ({ dish, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
    templateEffect: templates.slice(0, 8).map((template) => ({
      template: template.name,
      usage: template.usageCount,
      replyRate: Math.round(template.replyRate * 100)
    })),
    renewalMetrics: [
      { label: '本月即将到期会员数', value: monthExpiringMemberships.length },
      { label: '本月已到期会员数', value: monthExpiredMemberships.length },
      { label: '本月已续费会员数', value: monthSuccessPayments.length },
      { label: '本月续费金额', value: `${monthSuccessPayments.reduce((sum, item) => sum + item.actualAmount, 0).toLocaleString()}元` },
      { label: '支付失败订单数', value: failedPayments.length },
      { label: '线下待确认订单数', value: pendingPayments.length },
      { label: '券包即将过期客户数', value: expiringCouponCustomers.size },
      { label: '高储值未消费客户数', value: customers.filter((item) => item.storedValueBalance > 10000 && dayjs().diff(dayjs(item.recentConsumeAt), 'day') > 30).length }
    ],
    paymentChannelDistribution: Object.entries(
      payments.reduce<Record<string, { count: number; amount: number }>>((acc, item) => {
        acc[item.paymentChannel] = acc[item.paymentChannel] || { count: 0, amount: 0 };
        acc[item.paymentChannel].count += 1;
        acc[item.paymentChannel].amount += item.actualAmount;
        return acc;
      }, {})
    ).map(([channel, value]) => ({ channel, ...value })),
    smsMetrics: [
      { label: '短信发送总数', value: smsRecords.length },
      { label: '短信发送成功率', value: smsRecords.length ? `${Math.round((deliveredSms.length / smsRecords.length) * 100)}%` : '0%' },
      { label: '短信失败数', value: failedSms.length },
      { label: '短信触达客户数', value: new Set(smsRecords.map((item) => item.customerId)).size },
      { label: '短信成本估算', value: `${(smsRecords.length * 0.045).toFixed(2)}元` },
      { label: '短信带来的支付完成数', value: smsConvertedPayments.length }
    ]
  };
}
