import dayjs from 'dayjs';
import { Customer, Membership, PaymentOrder, PosOrder, Store, User } from '../types';
import { TemplateContext } from './template';
import { getCustomerValueSummary } from './vip';

interface TemplateContextData {
  customers: Customer[];
  stores: Store[];
  users: User[];
  posOrders: PosOrder[];
  memberships?: Membership[];
  paymentOrders?: PaymentOrder[];
}

interface TemplateContextOptions {
  storePhoneFallback?: string;
}

function sortMembershipsForTemplate(a: Membership, b: Membership) {
  const activeWeight = (item: Membership) => (['active', 'expiring', 'renewed', 'pending_renewal'].includes(item.status) ? 0 : 1);
  const futureWeight = (item: Membership) => (dayjs(item.expireAt).isAfter(dayjs()) ? 0 : 1);
  return activeWeight(a) - activeWeight(b) || futureWeight(a) - futureWeight(b) || dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf();
}

function templateDate(value?: string) {
  return value || '以系统记录为准';
}

export function buildCustomerTemplateContext(
  data: TemplateContextData,
  customerId: string,
  extra: TemplateContext = {},
  options: TemplateContextOptions = {}
): TemplateContext {
  const customer = data.customers.find((item) => item.id === customerId);
  const store = customer ? data.stores.find((item) => item.id === customer.storeId) : undefined;
  const sales = customer?.salesId ? data.users.find((item) => item.id === customer.salesId) : undefined;
  const latestOrder = data.posOrders
    .filter((order) => order.customerId === customerId)
    .sort((a, b) => dayjs(b.consumedAt).valueOf() - dayjs(a.consumedAt).valueOf())[0];
  const membership = (data.memberships || [])
    .filter((item) => item.customerId === customerId)
    .sort(sortMembershipsForTemplate)[0];
  const paymentOrder = (data.paymentOrders || [])
    .filter((item) => item.customerId === customerId && ['pending', 'processing', 'offline_pending_confirm'].includes(item.paymentStatus))
    .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf())[0];
  const couponBenefit = membership?.benefits.find((item) => item.benefitType === '券包');
  const managerPhone = store?.managerId ? data.users.find((item) => item.id === store.managerId)?.phone : undefined;
  const membershipDaysLeft = membership ? Math.max(0, Math.ceil((dayjs(membership.expireAt).valueOf() - Date.now()) / 86400000)) : undefined;

  return {
    客户名: customer?.name || '客户',
    销售名: sales?.name || '专属销售',
    门店名: store?.name || '老友批萨',
    VIP等级: customer ? getCustomerValueSummary(customer) : '会员客户',
    累计消费: customer?.totalSpend ?? 0,
    最近消费菜品: latestOrder?.dishes.map((dish) => dish.name).join('、') || customer?.preference.favoriteDishes.join('、') || '常点菜品',
    最近消费时间: latestOrder?.consumedAt || customer?.recentConsumeAt || '最近到店',
    生日: customer?.profile.birthday || '生日',
    纪念日: customer?.profile.weddingAnniversary || customer?.profile.companyAnniversary || '纪念日',
    企业名称: customer?.companyName || customer?.profile.companyName || '贵公司',
    剩余券数: customer?.couponCount ?? 0,
    积分: customer?.points ?? 0,
    储值余额: customer?.storedValueBalance ?? 0,
    会员权益名称: membership?.membershipName || '专属会员权益',
    权益名称: membership?.membershipName || '专属会员权益',
    到期时间: templateDate(membership?.expireAt),
    剩余天数: membershipDaysLeft ?? '待确认',
    支付链接: paymentOrder?.paymentUrl || '请联系专属销售获取',
    支付截止时间: templateDate(paymentOrder?.expiredAt),
    新的到期时间: templateDate(membership?.expireAt),
    券包名称: couponBenefit?.name || '专属券包',
    券包到期时间: templateDate(couponBenefit?.validTo || membership?.expireAt),
    门店电话: managerPhone || options.storePhoneFallback || '门店电话',
    ...extra
  };
}
