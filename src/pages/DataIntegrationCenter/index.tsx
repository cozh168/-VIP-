import { DownloadOutlined } from '@ant-design/icons';
import { Button, Card, Descriptions, Skeleton, Space, Table, Tabs, Tag, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import IntegrationCard from '../../components/IntegrationCard';
import PageErrorState from '../../components/PageErrorState';
import { ApiRequestError } from '../../services/apiClient';
import { dataGovernanceService } from '../../services/dataGovernanceService';
import { integrationService } from '../../services/integrationService';
import { paymentService } from '../../services/paymentService';
import { smsService } from '../../services/smsService';
import { getSystemStatus, type SystemStatus } from '../../services/systemConfigService';
import {
  DataMappingVersion,
  PaymentOrder,
  ProviderCallbackEvent,
  ProviderContract,
  ProviderRequestLog,
  SmsConfig,
  SmsConsent,
  SmsSendRecord,
  SyncConfig,
  SyncLog
} from '../../types';
import { formatDateTime } from '../../utils/date';
import { downloadTextFile } from '../../utils/download';
import './DataIntegrationCenter.less';

export default function DataIntegrationCenter() {
  const navigate = useNavigate();
  const [configs, setConfigs] = useState<SyncConfig[]>([]);
  const [logs, setLogs] = useState<SyncLog[]>([]);
  const [providerRequestLogs, setProviderRequestLogs] = useState<ProviderRequestLog[]>([]);
  const [callbackEvents, setCallbackEvents] = useState<ProviderCallbackEvent[]>([]);
  const [mappingVersions, setMappingVersions] = useState<DataMappingVersion[]>([]);
  const [providerContracts, setProviderContracts] = useState<ProviderContract[]>([]);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [smsConfig, setSmsConfig] = useState<SmsConfig | null>(null);
  const [smsRecords, setSmsRecords] = useState<SmsSendRecord[]>([]);
  const [smsBlacklist, setSmsBlacklist] = useState<SmsConsent[]>([]);
  const [payments, setPayments] = useState<PaymentOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [exportingLogs, setExportingLogs] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [status, cfgs, contracts, syncLogs, requestLogs, callbacks, versions, smsCfg, records, blacklist, paymentRecords] = await Promise.all([
        getSystemStatus(),
        integrationService.getIntegrationStatus(),
        integrationService.getProviderContracts(),
        integrationService.getSyncLogs(),
        integrationService.getProviderRequestLogs(),
        integrationService.getProviderCallbackEvents(),
        integrationService.getDataMappingVersions(),
        smsService.getSmsConfig(),
        smsService.getSmsSendRecords(),
        smsService.getSmsBlacklist(),
        paymentService.getPaymentRecords()
      ]);
      setSystemStatus(status);
      setConfigs([...cfgs]);
      setProviderContracts([...contracts]);
      setLogs([...syncLogs]);
      setProviderRequestLogs([...requestLogs]);
      setCallbackEvents([...callbacks]);
      setMappingVersions([...versions]);
      setSmsConfig(smsCfg);
      setSmsRecords(records);
      setSmsBlacklist(blacklist);
      setPayments(paymentRecords);
      return true;
    } catch (error) {
      setLoadError(error);
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const logColumns: ColumnsType<SyncLog> = [
    { title: '接口', dataIndex: 'provider' },
    { title: '开始时间', dataIndex: 'startedAt', render: formatDateTime },
    { title: '结束时间', dataIndex: 'finishedAt', render: formatDateTime },
    { title: '状态', dataIndex: 'status' },
    { title: '成功数量', dataIndex: 'successCount' },
    { title: '失败数量', dataIndex: 'failedCount' },
    { title: '错误日志', dataIndex: 'errorMessage', ellipsis: true }
  ];
  const requestLogColumns: ColumnsType<ProviderRequestLog> = [
    { title: '接口', dataIndex: 'provider', width: 100 },
    { title: '方向', dataIndex: 'direction', width: 90, render: (value) => value === 'outbound' ? '出站' : '入站' },
    { title: '动作', dataIndex: 'operation', width: 120 },
    { title: '状态', dataIndex: 'status', width: 100 },
    { title: '耗时', dataIndex: 'durationMs', width: 90, render: (value) => `${value}ms` },
    { title: '请求摘要', dataIndex: 'requestSummary', ellipsis: true },
    { title: '响应摘要', dataIndex: 'responseSummary', ellipsis: true },
    { title: '时间', dataIndex: 'createdAt', width: 160, render: formatDateTime }
  ];
  const callbackColumns: ColumnsType<ProviderCallbackEvent> = [
    { title: '接口', dataIndex: 'provider', width: 100 },
    { title: '事件', dataIndex: 'eventType', width: 130 },
    { title: '关联单号', dataIndex: 'relatedId', width: 160 },
    { title: '验签', dataIndex: 'signatureStatus', width: 100 },
    { title: '状态', dataIndex: 'status', width: 100 },
    { title: '脱敏报文', dataIndex: 'rawPayloadMasked', ellipsis: true },
    { title: '处理时间', dataIndex: 'processedAt', width: 160, render: formatDateTime }
  ];
  const contractColumns: ColumnsType<ProviderContract> = [
    { title: '接口', dataIndex: 'provider', width: 100 },
    {
      title: '交付层级',
      dataIndex: 'tier',
      width: 100,
      render: (value) => <Tag color={value === 'core' ? 'blue' : 'default'}>{value === 'core' ? '核心' : '预留'}</Tag>
    },
    { title: '运行开关', dataIndex: 'envKey', width: 210 },
    {
      title: '必需能力',
      dataIndex: 'requiredCapabilities',
      render: (items: string[]) => items.map((item) => <Tag key={item}>{item}</Tag>)
    },
    { title: '幂等键', dataIndex: 'idempotencyKey', ellipsis: true },
    { title: '未配置行为', dataIndex: 'notConfiguredBehavior', ellipsis: true }
  ];
  const todaySmsCount = smsRecords.filter((item) => dayjs(item.createdAt).isSame(dayjs(), 'day')).length;
  const smsRemaining = Math.max(0, (smsConfig?.dailyLimit || 0) - todaySmsCount);

  const exportLogs = async () => {
    setExportingLogs(true);
    try {
      const result = await dataGovernanceService.exportIntegrationLogs();
      if (!result?.content) {
        message.warning('当前模式不支持后端接口日志导出，请切换到联调/正式模式');
        return;
      }
      downloadTextFile(result.content, result.fileName || `integration-logs-${Date.now()}.csv`, result.mimeType);
      message.success(`接口同步日志已导出，并写入审计水印：${result.rowCount}条`);
    } catch (error) {
      if (error instanceof ApiRequestError) message.warning(error.message || '接口日志导出被权限策略拦截');
      else message.error('接口日志导出失败');
    } finally {
      setExportingLogs(false);
    }
  };

  const renderHeader = () => (
    <div className="page-header">
      <div>
        <h1 className="page-title">数据集成</h1>
        <div className="page-subtitle">POS、CRM、企业微信、TicNote、短信、支付为核心接口；评价为预留接口。</div>
      </div>
      <Button icon={<DownloadOutlined />} loading={exportingLogs} onClick={exportLogs}>
        导出接口日志
      </Button>
    </div>
  );

  if (loading && !configs.length) {
    return (
      <div className="page">
        {renderHeader()}
        <Card>
          <Skeleton active paragraph={{ rows: 10 }} />
        </Card>
      </div>
    );
  }

  if (loadError && !configs.length) {
    return (
      <div className="page">
        {renderHeader()}
        <PageErrorState error={loadError} onRetry={() => void load()} />
      </div>
    );
  }

  return (
    <div className="page">
      {renderHeader()}
      <div className="responsive-grid">
        {configs.map((config) => (
          (() => {
            const manualReserved = systemStatus?.dataIngestMode === 'manual' && ['POS', 'CRM'].includes(config.provider);
            return (
              <IntegrationCard
                key={config.id}
                config={config}
                syncDisabled={manualReserved}
                syncLabel={manualReserved ? '接口预留' : '手动同步'}
                statusNote={manualReserved ? '接口预留，待授权参数；当前使用CSV/手工录入' : undefined}
                onTest={async (item) => {
                  const result = await integrationService.testConnection(item.provider);
                  message[result.ok ? 'success' : 'warning'](result.message);
                }}
                onSync={async (item) => {
                  if (manualReserved) {
                    message.info('CRM/POS 当前为手工/CSV数据模式，请到对应导入页处理数据');
                    return;
                  }
                  await integrationService.runManualSync(item.provider);
                  message.success(`${item.provider} 已完成手动同步`);
                  await load();
                }}
              />
            );
          })()
        ))}
      </div>
      <div className="responsive-grid">
        <Card title="短信接口运营状态">
          <Descriptions size="small" column={1}>
            <Descriptions.Item label="服务商">{smsConfig?.provider || '-'}</Descriptions.Item>
            <Descriptions.Item label="短信签名">{smsConfig?.signName || '-'}</Descriptions.Item>
            <Descriptions.Item label="最近测试">{formatDateTime(smsConfig?.lastTestAt)}</Descriptions.Item>
            <Descriptions.Item label="今日发送/剩余额度">
              {todaySmsCount} / {smsRemaining}
            </Descriptions.Item>
            <Descriptions.Item label="失败/黑名单">
              {smsRecords.filter((item) => ['failed', 'rejected'].includes(item.status)).length} / {smsBlacklist.length}
            </Descriptions.Item>
          </Descriptions>
          <Space>
            <Button onClick={() => navigate('/sms')}>进入短信</Button>
            <Button onClick={async () => {
              const result = await integrationService.testConnection('短信');
              message[result.ok ? 'success' : 'warning'](result.message);
            }}>连接校验</Button>
          </Space>
        </Card>
        <Card title="支付接口运营状态">
          <Descriptions size="small" column={1}>
            <Descriptions.Item label="支付代理">微信支付 / 支付宝 / 线下确认</Descriptions.Item>
            <Descriptions.Item label="成功金额">{payments.filter((item) => item.paymentStatus === 'success').reduce((sum, item) => sum + item.actualAmount, 0).toLocaleString()} 元</Descriptions.Item>
            <Descriptions.Item label="待支付/失败">
              {payments.filter((item) => item.paymentStatus === 'pending').length} / {payments.filter((item) => item.paymentStatus === 'failed').length}
            </Descriptions.Item>
            <Descriptions.Item label="线下待确认">{payments.filter((item) => item.paymentStatus === 'offline_pending_confirm').length}</Descriptions.Item>
          </Descriptions>
          <Space>
            <Button onClick={() => navigate('/membership-payments')}>进入续费</Button>
            <Button onClick={async () => {
              const result = await integrationService.testConnection('支付');
              message[result.ok ? 'success' : 'warning'](result.message);
            }}>连接校验</Button>
          </Space>
        </Card>
      </div>
      <Tabs
        defaultActiveKey="mapping"
        items={[
          {
            key: 'mapping',
            label: '字段映射',
            children: (
              <div className="integration-mapping-grid">
                {configs.map((config) => (
                  <Card key={config.id} className="integration-mapping-card">
                    <div className="integration-mapping-head">
                      <div>
                        <strong>{config.provider}</strong>
                        <span>{config.endpoint}</span>
                      </div>
                      <Space wrap>
                        <Tag color="blue">{config.fieldMappings.length} 个字段</Tag>
                        <Tag color="orange">{config.fieldMappings.filter((rule) => rule.required).length} 个必填</Tag>
                      </Space>
                    </div>
                    <div className="integration-rule-list">
                      {config.fieldMappings.length ? config.fieldMappings.map((rule) => (
                        <div key={rule.id} className="integration-rule-row">
                          <div>
                            <span>源字段</span>
                            <strong>{rule.sourceField}</strong>
                          </div>
                          <div>
                            <span>目标字段</span>
                            <strong>{rule.targetField}</strong>
                          </div>
                          <Tag color={rule.required ? 'red' : 'default'}>{rule.required ? '必填' : '可选'}</Tag>
                          <code>{rule.example || '-'}</code>
                        </div>
                      )) : <div className="integration-empty-rule">暂未配置字段映射</div>}
                    </div>
                  </Card>
                ))}
              </div>
            )
          },
          {
            key: 'mappingVersions',
            label: '映射版本',
            children: (
              <Table
                rowKey="id"
                dataSource={mappingVersions}
                columns={[
                  { title: '接口', dataIndex: 'provider', width: 100 },
                  { title: '版本', dataIndex: 'version', width: 80, render: (value) => `v${value}` },
                  { title: '状态', dataIndex: 'active', width: 90, render: (active) => <Tag color={active ? 'green' : 'default'}>{active ? '当前' : '历史'}</Tag> },
                  { title: '字段数', dataIndex: 'mappingRules', width: 90, render: (rules) => rules.length },
                  { title: '变更说明', dataIndex: 'changeSummary', ellipsis: true },
                  { title: '创建人', dataIndex: 'createdBy', width: 120 },
                  { title: '创建时间', dataIndex: 'createdAt', width: 160, render: formatDateTime }
                ]}
              />
            )
          },
          {
            key: 'contracts',
            label: '接口契约',
            children: (
              <Table
                rowKey="provider"
                columns={contractColumns}
                dataSource={providerContracts}
                pagination={false}
                expandable={{
                  expandedRowRender: (record) => (
                    <Descriptions size="small" column={2}>
                      <Descriptions.Item label="配置清单">{record.configChecklist.join('、')}</Descriptions.Item>
                      <Descriptions.Item label="入站对象">{record.inboundObjects.join('、') || '-'}</Descriptions.Item>
                      <Descriptions.Item label="出站动作">{record.outboundOperations.join('、') || '-'}</Descriptions.Item>
                      <Descriptions.Item label="证据表">{record.evidenceTables.join('、')}</Descriptions.Item>
                    </Descriptions>
                  )
                }}
              />
            )
          },
          { key: 'requests', label: '请求日志', children: <Table rowKey="id" columns={requestLogColumns} dataSource={providerRequestLogs} /> },
          { key: 'callbacks', label: '回调事件', children: <Table rowKey="id" columns={callbackColumns} dataSource={callbackEvents} /> },
          { key: 'logs', label: '同步日志', children: <Table rowKey="id" columns={logColumns} dataSource={logs} /> }
        ]}
      />
    </div>
  );
}
