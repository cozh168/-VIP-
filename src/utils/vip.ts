import { Customer, VipLevel } from '../types';

export type SpendingVipLevel = 'VIP-2W' | 'VIP-3W' | 'VIP-5W' | 'VIP-10W' | '非VIP';

type CustomerValueInput = Pick<Customer, 'totalSpend' | 'storedValueBalance' | 'isEnterprise' | 'manualVipLevel' | 'tags'> & {
  vipLevel?: VipLevel;
};

export function calculateVipLevel(customer: Pick<Customer, 'totalSpend' | 'storedValueBalance' | 'isEnterprise' | 'manualVipLevel' | 'tags'>): VipLevel {
  if (customer.manualVipLevel) return customer.manualVipLevel;
  if (customer.tags.includes('老板重点客户')) return '老板重点客户';
  if (customer.isEnterprise) return '企业VIP';
  const amount = Math.max(customer.totalSpend, customer.storedValueBalance);
  if (amount >= 100000) return 'VIP-10W';
  if (amount >= 50000) return 'VIP-5W';
  if (amount >= 30000) return 'VIP-3W';
  if (amount >= 20000) return 'VIP-2W';
  if (customer.tags.includes('CRM重点客户')) return '待确认VIP';
  return '非VIP';
}

export function calculateSpendingVipLevel(customer: Pick<Customer, 'totalSpend' | 'storedValueBalance'>): SpendingVipLevel {
  const amount = Math.max(customer.totalSpend, customer.storedValueBalance);
  if (amount >= 100000) return 'VIP-10W';
  if (amount >= 50000) return 'VIP-5W';
  if (amount >= 30000) return 'VIP-3W';
  if (amount >= 20000) return 'VIP-2W';
  return '非VIP';
}

export function getVipLevelDisplayName(level: VipLevel | SpendingVipLevel) {
  if (level === '企业VIP') return '企业客户';
  if (level === '老板重点客户') return '老板重点';
  return level;
}

export function getCustomerIdentityTags(customer: CustomerValueInput): Array<{ label: string; color: string; reason: string }> {
  const tags: Array<{ label: string; color: string; reason: string }> = [];
  const rawTags = customer.tags || [];
  if (customer.manualVipLevel === '老板重点客户' || customer.vipLevel === '老板重点客户' || rawTags.includes('老板重点客户')) {
    tags.push({ label: '老板重点', color: 'purple', reason: '人工重点关注，不代表消费金额等级' });
  }
  if (customer.isEnterprise || customer.vipLevel === '企业VIP' || rawTags.includes('企业客户')) {
    tags.push({ label: '企业客户', color: 'geekblue', reason: '公司/单位用餐客户，不代表消费金额等级' });
  }
  if (customer.manualVipLevel === '待确认VIP' || customer.vipLevel === '待确认VIP' || rawTags.includes('CRM重点客户')) {
    tags.push({ label: '待确认', color: 'blue', reason: 'CRM或人工标记重点，需店长确认是否进入正式VIP' });
  }
  if (customer.manualVipLevel && !['老板重点客户', '待确认VIP'].includes(customer.manualVipLevel)) {
    tags.push({ label: '手动指定', color: 'cyan', reason: `人工指定为${customer.manualVipLevel}` });
  }
  return tags;
}

export function getCustomerValueSummary(customer: CustomerValueInput) {
  const spendingLevel = calculateSpendingVipLevel(customer);
  const identities = getCustomerIdentityTags(customer);
  const parts = [
    spendingLevel === '非VIP' ? '消费未达2W' : `消费${spendingLevel}`,
    ...identities.map((item) => item.label)
  ];
  return parts.join(' / ');
}
