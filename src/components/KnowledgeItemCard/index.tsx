import { Card, Space, Tag, Typography } from 'antd';
import type { ReactNode } from 'react';
import { KnowledgeItem } from '../../types';

const statusColor = {
  待审核: 'orange',
  已启用: 'green',
  已停用: 'default',
  审核拒绝: 'red'
} as const;

export default function KnowledgeItemCard({ item, actions }: { item: KnowledgeItem; actions?: ReactNode }) {
  return (
    <Card size="small" title={item.title} extra={<Tag color={statusColor[item.status]}>{item.status}</Tag>}>
      <Space direction="vertical" size={8} style={{ width: '100%' }}>
        <Typography.Paragraph ellipsis={{ rows: 3 }} style={{ marginBottom: 0 }}>
          {item.content}
        </Typography.Paragraph>
        <Space wrap>
          <Tag color="blue">{item.category}</Tag>
          <Tag>{item.source}</Tag>
          <Tag color="purple">{item.version || 'v1.0'} / 修订{item.revision || 1}</Tag>
          {item.tags.slice(0, 4).map((tag) => (
            <Tag key={tag}>{tag}</Tag>
          ))}
        </Space>
        <Typography.Text type="secondary" className="small-text">
          引用 {item.referenceCount ?? item.usageCount} 次 / 更新于 {item.updatedAt}
          {item.reviewedAt ? ` / 审核于 ${item.reviewedAt}` : ''}
        </Typography.Text>
        {item.reviewComment && (
          <Typography.Text type="secondary" className="small-text">
            审核说明：{item.reviewComment}
          </Typography.Text>
        )}
        {actions}
      </Space>
    </Card>
  );
}
