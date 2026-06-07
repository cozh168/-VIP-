import { PhoneOutlined, ShopOutlined, UserOutlined } from '@ant-design/icons';
import { Card, Descriptions, Space, Tag, Typography } from 'antd';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore';
import { Customer } from '../../types';
import { formatPhoneByRole } from '../../utils/fieldAccess';
import CustomerValueTags from '../CustomerValueTags';
import StatusBadge from '../StatusBadge';

interface CustomerCardProps {
  customer: Customer;
  storeName?: string;
  salesName?: string;
}

export default function CustomerCard({ customer, storeName, salesName }: CustomerCardProps) {
  const navigate = useNavigate();
  const currentUser = useAuthStore((state) => state.currentUser);
  return (
    <Card hoverable size="small" onClick={() => navigate(`/customers/${customer.id}`)}>
      <Space direction="vertical" size={8} style={{ width: '100%' }}>
        <Space wrap>
          <Typography.Text strong>{customer.name}</Typography.Text>
          <CustomerValueTags customer={customer} compact />
          <StatusBadge status={customer.riskLevel} />
        </Space>
        <Descriptions size="small" column={1}>
          <Descriptions.Item label={<PhoneOutlined />}>{formatPhoneByRole(customer.phone, currentUser)}</Descriptions.Item>
          <Descriptions.Item label={<ShopOutlined />}>{storeName || customer.storeId}</Descriptions.Item>
          <Descriptions.Item label={<UserOutlined />}>{salesName || '未分配销售'}</Descriptions.Item>
        </Descriptions>
        <Space wrap>
          {customer.tags.slice(0, 4).map((tag) => (
            <Tag key={tag}>{tag}</Tag>
          ))}
        </Space>
      </Space>
    </Card>
  );
}
