import { CrownOutlined } from '@ant-design/icons';
import { Tag } from 'antd';
import { VipLevel } from '../../types';
import { getVipLevelDisplayName } from '../../utils/vip';

const colorMap: Record<VipLevel, string> = {
  'VIP-2W': 'gold',
  'VIP-3W': 'orange',
  'VIP-5W': 'volcano',
  'VIP-10W': 'red',
  企业VIP: 'geekblue',
  老板重点客户: 'purple',
  待确认VIP: 'blue',
  非VIP: 'default'
};

export default function VipLevelTag({ level }: { level: VipLevel }) {
  return (
    <Tag color={colorMap[level]} icon={level !== '非VIP' ? <CrownOutlined /> : undefined}>
      {getVipLevelDisplayName(level)}
    </Tag>
  );
}
