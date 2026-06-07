import { ArrowDownOutlined, ArrowUpOutlined } from '@ant-design/icons';
import { Card, Statistic, Typography } from 'antd';
import { ReactNode } from 'react';
import './MetricCard.less';

interface MetricCardProps {
  title: string;
  value: string | number;
  suffix?: string;
  trend?: 'up' | 'down' | 'flat';
  description?: string;
  icon?: ReactNode;
}

export default function MetricCard({ title, value, suffix, trend, description, icon }: MetricCardProps) {
  return (
    <Card size="small">
      <div className="metric-card">
        <div>
          <Statistic
            title={title}
            value={value}
            suffix={suffix}
            valueStyle={{ fontSize: 24, color: trend === 'down' ? '#b42318' : '#101828' }}
          />
          {description && (
            <Typography.Text type="secondary" className="small-text">
              {trend === 'up' && <ArrowUpOutlined className="success-text" />} {trend === 'down' && <ArrowDownOutlined className="danger-text" />} {description}
            </Typography.Text>
          )}
        </div>
        {icon && <div className="metric-icon">{icon}</div>}
      </div>
    </Card>
  );
}
