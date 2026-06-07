import { CrownOutlined } from '@ant-design/icons';
import { Space, Tag, Tooltip } from 'antd';
import { Customer } from '../../types';
import { calculateSpendingVipLevel, getCustomerIdentityTags } from '../../utils/vip';

interface CustomerValueTagsProps {
  customer: Pick<Customer, 'totalSpend' | 'storedValueBalance' | 'isEnterprise' | 'manualVipLevel' | 'tags' | 'vipLevel'>;
  showNonVip?: boolean;
  compact?: boolean;
}

const spendingColorMap = {
  'VIP-2W': 'gold',
  'VIP-3W': 'orange',
  'VIP-5W': 'volcano',
  'VIP-10W': 'red',
  非VIP: 'default'
} as const;

export default function CustomerValueTags({ customer, showNonVip = false, compact = false }: CustomerValueTagsProps) {
  const spendingLevel = calculateSpendingVipLevel(customer);
  const identities = getCustomerIdentityTags(customer);
  const shouldShowSpending = spendingLevel !== '非VIP' || showNonVip;

  return (
    <Space wrap size={[4, 4]}>
      {shouldShowSpending && (
        <Tooltip title="按累计消费和储值余额判断的金额等级">
          <Tag color={spendingColorMap[spendingLevel]} icon={spendingLevel !== '非VIP' ? <CrownOutlined /> : undefined}>
            {compact ? spendingLevel : spendingLevel === '非VIP' ? '消费未达2W' : `消费${spendingLevel}`}
          </Tag>
        </Tooltip>
      )}
      {identities.map((item) => (
        <Tooltip title={item.reason} key={item.label}>
          <Tag color={item.color}>{item.label}</Tag>
        </Tooltip>
      ))}
    </Space>
  );
}
