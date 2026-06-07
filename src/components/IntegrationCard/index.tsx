import { ApiOutlined, CheckCircleOutlined, ClockCircleOutlined, ExclamationCircleOutlined } from '@ant-design/icons';
import { Button, Card, Descriptions, Space, Tag } from 'antd';
import { SyncConfig } from '../../types';
import { formatDateTime } from '../../utils/date';

interface IntegrationCardProps {
  config: SyncConfig;
  onTest?: (config: SyncConfig) => void;
  onSync?: (config: SyncConfig) => void;
  syncDisabled?: boolean;
  syncLabel?: string;
  statusNote?: string;
}

export default function IntegrationCard({ config, onTest, onSync, syncDisabled = false, syncLabel = '手动同步', statusNote }: IntegrationCardProps) {
  return (
    <Card
      title={
        <Space>
          <ApiOutlined />
          {config.provider}
          <Tag color={config.configured ? 'green' : 'red'}>{config.configured ? '已配置' : '未配置'}</Tag>
        </Space>
      }
      extra={<Tag color={config.enabled ? 'processing' : 'default'}>{config.enabled ? '启用' : '停用'}</Tag>}
    >
      <Descriptions size="small" column={1}>
        <Descriptions.Item label="接入状态">{statusNote || (config.configured ? '已完成接口授权' : '待完成接口授权')}</Descriptions.Item>
        <Descriptions.Item label="同步频率">{config.syncFrequency}</Descriptions.Item>
        <Descriptions.Item label="最近同步">{formatDateTime(config.lastSyncAt)}</Descriptions.Item>
        <Descriptions.Item label="授权状态">{config.maskedCredential ? '已完成授权校验' : '待授权'}</Descriptions.Item>
        <Descriptions.Item label="字段映射">{config.fieldMappings.length} 条</Descriptions.Item>
      </Descriptions>
      <Space wrap>
        <Button icon={<CheckCircleOutlined />} onClick={() => onTest?.(config)}>
          连接校验
        </Button>
        <Button type="primary" icon={<ClockCircleOutlined />} disabled={syncDisabled} onClick={() => onSync?.(config)}>
          {syncLabel}
        </Button>
        {!config.configured && <Tag icon={<ExclamationCircleOutlined />} color="warning">待完成授权</Tag>}
      </Space>
    </Card>
  );
}
