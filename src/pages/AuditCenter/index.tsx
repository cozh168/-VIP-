import { useEffect, useMemo, useState } from 'react';
import { DownloadOutlined } from '@ant-design/icons';
import { Button, Card, Col, DatePicker, Empty, Input, Row, Select, Space, Table, Tag, Typography, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { Dayjs } from 'dayjs';
import { ApiRequestError } from '../../services/apiClient';
import { getOperationAudits } from '../../services/auditService';
import { dataGovernanceService } from '../../services/dataGovernanceService';
import { OperationAudit, OperationAuditModule, OperationAuditResult } from '../../types';
import { formatDateTime } from '../../utils/date';
import { downloadTextFile } from '../../utils/download';
import './AuditCenter.less';

const { RangePicker } = DatePicker;

const modules: OperationAuditModule[] = [
  '客户运营',
  '客户分配',
  '跟进任务',
  '会员续费',
  '支付',
  '短信',
  '企业微信',
  'TicNote',
  'AI知识库',
  'AI销售教练',
  '话术模板',
  '服务节点',
  '数据集成',
  '系统配置'
];

const resultColor: Record<OperationAuditResult, string> = {
  成功: 'green',
  失败: 'red',
  拦截: 'orange'
};

const targetTypes: OperationAudit['targetType'][] = ['客户', '任务', '会员权益', '支付订单', '短信', '模板', '知识', '服务节点', '接口', '系统', '客户标签', '跟进评估报告'];

export default function AuditCenter() {
  const [loading, setLoading] = useState(false);
  const [module, setModule] = useState<OperationAuditModule | undefined>();
  const [result, setResult] = useState<OperationAuditResult | undefined>();
  const [targetType, setTargetType] = useState<OperationAudit['targetType'] | undefined>();
  const [keyword, setKeyword] = useState('');
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [audits, setAudits] = useState<OperationAudit[]>([]);
  const [exporting, setExporting] = useState(false);

  const currentQuery = () => ({
    module,
    result,
    targetType,
    keyword: keyword.trim() || undefined,
    from: range?.[0]?.format('YYYY-MM-DD HH:mm:ss'),
    to: range?.[1]?.format('YYYY-MM-DD HH:mm:ss')
  });

  const load = async () => {
    setLoading(true);
    const data = await getOperationAudits(currentQuery());
    setAudits(data);
    setLoading(false);
  };

  const exportAudits = async () => {
    setExporting(true);
    try {
      const result = await dataGovernanceService.exportAuditRecords(currentQuery());
      if (!result?.content) {
        message.warning('当前模式不支持后端审计导出，请切换到联调/正式模式');
        return;
      }
      downloadTextFile(result.content, result.fileName || `audit-records-${Date.now()}.csv`, result.mimeType);
      message.success(`审计记录已导出，并写入审计水印：${result.rowCount}条`);
    } catch (error) {
      if (error instanceof ApiRequestError) message.warning(error.message || '审计导出被权限策略拦截');
      else message.error('审计导出失败');
    } finally {
      setExporting(false);
    }
  };

  useEffect(() => {
    void load();
  }, [module, result, targetType, range]);

  const summary = useMemo(() => {
    const blocked = audits.filter((item) => item.result === '拦截').length;
    const failed = audits.filter((item) => item.result === '失败').length;
    const success = audits.filter((item) => item.result === '成功').length;
    return { blocked, failed, success, total: audits.length };
  }, [audits]);

  const columns: ColumnsType<OperationAudit> = [
    {
      title: '时间',
      dataIndex: 'createdAt',
      width: 170,
      render: (value: string) => formatDateTime(value)
    },
    {
      title: '模块/动作',
      render: (_, record) => (
        <div>
          <Typography.Text strong>{record.module}</Typography.Text>
          <div className="audit-muted">{record.action}</div>
        </div>
      )
    },
    {
      title: '操作人',
      width: 170,
      render: (_, record) => (
        <div>
          <Typography.Text>{record.operatorName}</Typography.Text>
          <div className="audit-muted">{record.operatorRoleName}</div>
        </div>
      )
    },
    {
      title: '对象',
      width: 180,
      render: (_, record) => (
        <div>
          <Typography.Text>{record.targetName || record.targetType}</Typography.Text>
          <div className="audit-muted">{record.targetId || '-'}</div>
        </div>
      )
    },
    {
      title: '状态变化',
      width: 180,
      render: (_, record) => `${record.before || '-'} → ${record.after || '-'}`
    },
    {
      title: '结果',
      dataIndex: 'result',
      width: 100,
      render: (value: OperationAuditResult) => <Tag color={resultColor[value]}>{value}</Tag>
    },
    {
      title: '请求来源',
      width: 180,
      render: (_, record) => (
        <div>
          <Typography.Text>{record.ip || '-'}</Typography.Text>
          <div className="audit-muted audit-device">{record.userAgent || '-'}</div>
        </div>
      )
    },
    {
      title: '说明',
      dataIndex: 'summary'
    }
  ];

  return (
    <div className="audit-center page-shell">
      <div className="page-heading">
        <div>
          <Typography.Title level={2}>审计中心</Typography.Title>
          <Typography.Text type="secondary">追踪客户分配、跟进、支付、短信、知识库和系统配置的关键操作。</Typography.Text>
        </div>
        <Space>
          <Button icon={<DownloadOutlined />} loading={exporting} onClick={exportAudits}>
            导出审计
          </Button>
          <Select
            allowClear
            placeholder="筛选模块"
            value={module}
            style={{ width: 180 }}
            options={modules.map((item) => ({ label: item, value: item }))}
            onChange={setModule}
          />
          <Select
            allowClear
            placeholder="筛选结果"
            value={result}
            style={{ width: 140 }}
            options={['成功', '失败', '拦截'].map((item) => ({ label: item, value: item }))}
            onChange={setResult}
          />
          <Select
            allowClear
            placeholder="对象类型"
            value={targetType}
            style={{ width: 150 }}
            options={targetTypes.map((item) => ({ label: item, value: item }))}
            onChange={setTargetType}
          />
        </Space>
      </div>

      <Card className="audit-filter-card">
        <Space wrap>
          <Input.Search
            allowClear
            placeholder="搜操作人、对象ID、说明或IP"
            value={keyword}
            style={{ width: 280 }}
            onChange={(event) => setKeyword(event.target.value)}
            onSearch={() => void load()}
          />
          <RangePicker showTime value={range} onChange={(value) => setRange(value as [Dayjs, Dayjs] | null)} />
          <Button
            onClick={() => {
              setModule(undefined);
              setResult(undefined);
              setTargetType(undefined);
              setKeyword('');
              setRange(null);
            }}
          >
            重置
          </Button>
        </Space>
      </Card>

      <Row gutter={[16, 16]}>
        <Col xs={24} md={6}>
          <Card className="audit-metric"><span>审计记录</span><strong>{summary.total}</strong></Card>
        </Col>
        <Col xs={24} md={6}>
          <Card className="audit-metric success"><span>成功</span><strong>{summary.success}</strong></Card>
        </Col>
        <Col xs={24} md={6}>
          <Card className="audit-metric blocked"><span>被拦截</span><strong>{summary.blocked}</strong></Card>
        </Col>
        <Col xs={24} md={6}>
          <Card className="audit-metric failed"><span>失败</span><strong>{summary.failed}</strong></Card>
        </Col>
      </Row>

      <Card className="audit-table-card" title="关键操作流水">
        <Table
          rowKey="id"
          loading={loading}
          columns={columns}
          dataSource={audits}
          locale={{ emptyText: <Empty description="暂无审计记录" /> }}
          pagination={{ pageSize: 12 }}
        />
      </Card>
    </div>
  );
}
