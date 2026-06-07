import { Tag } from 'antd';
import { FollowTaskStatus, RiskLevel } from '../../types';

const statusColor: Record<FollowTaskStatus, string> = {
  待跟进: 'blue',
  已完成: 'red',
  已逾期: 'error',
  需再跟进: 'orange',
  无回应: 'default',
  客户拒绝: 'volcano',
  已取消: 'default',
  等待客户回复: 'processing',
  等待店长处理: 'purple'
};

const riskColor: Record<RiskLevel, string> = {
  低风险: 'green',
  中风险: 'orange',
  高风险: 'red'
};

export default function StatusBadge({ status }: { status: FollowTaskStatus | RiskLevel | string }) {
  const color = statusColor[status as FollowTaskStatus] || riskColor[status as RiskLevel] || 'default';
  return <Tag color={color}>{status}</Tag>;
}
