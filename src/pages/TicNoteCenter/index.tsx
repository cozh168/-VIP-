import { BookOutlined, FileTextOutlined, FundProjectionScreenOutlined, SyncOutlined } from '@ant-design/icons';
import { Button, Card, Descriptions, Form, Input, Select, Space, Table, Tag, Typography, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useEffect, useState } from 'react';
import { conversationAnalysisService } from '../../services/conversationAnalysisService';
import { listCustomersForLookup } from '../../services/lookupService';
import { ticNoteService } from '../../services/ticNoteService';
import { useAuthStore } from '../../store/authStore';
import { ConversationAnalysisResult, Customer, TicNoteRecord } from '../../types';
import { formatDateTime } from '../../utils/date';
import { formatPhoneByRole } from '../../utils/fieldAccess';

export default function TicNoteCenter() {
  const currentUser = useAuthStore((state) => state.currentUser);
  const [records, setRecords] = useState<TicNoteRecord[]>([]);
  const [analysisResults, setAnalysisResults] = useState<ConversationAnalysisResult[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selected, setSelected] = useState<TicNoteRecord | null>(null);
  const [analyzingId, setAnalyzingId] = useState<string>();
  const [form] = Form.useForm();

  const load = async () => {
    const [list, customerList, analysisList] = await Promise.all([
      ticNoteService.getTicNoteRecords(),
      listCustomersForLookup(),
      conversationAnalysisService.getConversationAnalysisResults({ sourceType: 'TicNote' })
    ]);
    setRecords([...list]);
    setCustomers(customerList);
    setAnalysisResults(analysisList);
    setSelected(list[0] || null);
  };

  useEffect(() => {
    void load();
  }, []);
  const canManageIntegration = Boolean(currentUser && ['boss', 'admin', 'system_admin'].includes(currentUser.role));
  const canManageTicNoteKnowledge = Boolean(currentUser && ['boss', 'admin', 'store_manager', 'system_admin'].includes(currentUser.role));
  const analysisBySourceId = useMemo(() => new Map(analysisResults.map((item) => [item.sourceId, item])), [analysisResults]);
  const selectedAnalysis = selected ? analysisBySourceId.get(selected.id) : undefined;
  const analyzeRecord = async (record: TicNoteRecord) => {
    setAnalyzingId(record.id);
    try {
      await ticNoteService.analyzeTicNoteRecord(record.id);
      message.success('已提交/完成对话分析');
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '对话分析失败');
    } finally {
      setAnalyzingId(undefined);
    }
  };

  const columns: ColumnsType<TicNoteRecord> = [
    { title: 'recordId', dataIndex: 'recordId' },
    { title: '客户', dataIndex: 'customerId', render: (value) => customers.find((item) => item.id === value)?.name || <Tag color="orange">待关联</Tag> },
    { title: '通话时间', dataIndex: 'callTime', render: formatDateTime },
    { title: '时长', dataIndex: 'duration', render: (value) => `${Math.round(Number(value) / 60)} 分钟` },
    { title: '情绪', dataIndex: 'sentiment', render: (value) => <Tag color={value === '消极' ? 'red' : value === '积极' ? 'green' : 'blue'}>{value}</Tag> },
    { title: '关键词', dataIndex: 'keywords', render: (values) => values.map((value: string) => <Tag key={value}>{value}</Tag>) },
    { title: '同步状态', dataIndex: 'syncStatus', render: (value) => <Tag>{value}</Tag> },
    {
      title: '分析状态',
      render: (_, record) => {
        const result = analysisBySourceId.get(record.id);
        if (!result) return <Tag>未分析</Tag>;
        return <Tag color={result.analysisStatus === 'success' ? 'green' : result.analysisStatus === 'pending' ? 'gold' : 'red'}>{result.provider}·{result.analysisStatus}</Tag>;
      }
    },
    {
      title: '操作',
      render: (_, record) => (
        <Space>
          <Button size="small" onClick={() => setSelected(record)}>查看</Button>
          <Button size="small" icon={<FundProjectionScreenOutlined />} loading={analyzingId === record.id} onClick={() => void analyzeRecord(record)}>
            分析
          </Button>
        </Space>
      )
    }
  ];

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">TicNote听记</h1>
          <div className="page-subtitle">同步通话、转写、摘要、情绪、偏好和下次跟进。</div>
        </div>
        {canManageIntegration && (
          <Button icon={<SyncOutlined />} onClick={async () => { await ticNoteService.syncTicNoteRecords(); message.success('TicNote记录已同步'); await load(); }}>
            同步TicNote
          </Button>
        )}
      </div>
      <div className="two-column-grid">
        <Table rowKey="id" columns={columns} dataSource={records} />
        <Space direction="vertical" size={16}>
          {canManageIntegration && (
            <Card title="接口配置">
              <Form form={form} layout="vertical" initialValues={{ projectId: 'laoyou-vip', syncFrequency: '每10分钟' }}>
                <Form.Item name="projectId" label="项目ID"><Input /></Form.Item>
                <Form.Item name="apiKey" label="授权凭证"><Input.Password placeholder="保存后仅显示授权状态" /></Form.Item>
                <Form.Item name="syncFrequency" label="同步频率"><Input /></Form.Item>
                <Button onClick={async () => { await ticNoteService.saveTicNoteConfig(await form.validateFields()); message.success('TicNote配置已保存'); }}>
                  保存配置
                </Button>
              </Form>
            </Card>
          )}
          {selected && (
            <Card title={`听记详情：${selected.recordId}`}>
              <Descriptions size="small" column={1}>
                <Descriptions.Item label="关联客户">{customers.find((item) => item.id === selected.customerId)?.name || '待关联'}</Descriptions.Item>
                <Descriptions.Item label="通话摘要">{selected.summary}</Descriptions.Item>
                <Descriptions.Item label="客户意向">{selected.nextAction}</Descriptions.Item>
                <Descriptions.Item label="下次跟进">{formatDateTime(selected.followUpTime)}</Descriptions.Item>
                <Descriptions.Item label="对话分析">
                  {selectedAnalysis ? `${selectedAnalysis.provider} / ${selectedAnalysis.analysisStatus} / ${selectedAnalysis.customerIntent || '待回调补充'}` : '未分析'}
                </Descriptions.Item>
                {selectedAnalysis && (
                  <Descriptions.Item label="风险与下一步">
                    风险：{selectedAnalysis.riskSignals.join('、') || '无明显风险'}；下一步：{selectedAnalysis.nextActions.join('、') || '待补充'}；质量分：{selectedAnalysis.qualityScore}
                  </Descriptions.Item>
                )}
                <Descriptions.Item label="转写文本"><Typography.Paragraph>{selected.transcript}</Typography.Paragraph></Descriptions.Item>
              </Descriptions>
              <Space wrap>
                <Button icon={<FundProjectionScreenOutlined />} loading={analyzingId === selected.id} onClick={() => void analyzeRecord(selected)}>
                  {selectedAnalysis?.analysisStatus === 'success' ? '重新分析' : '通义听悟/对话分析'}
                </Button>
                <Select
                  placeholder="关联客户"
                  style={{ width: 220 }}
                  options={customers.map((item) => ({ label: `${item.name} / ${formatPhoneByRole(item.phone, currentUser)}`, value: item.id }))}
                  onChange={async (value) => { await ticNoteService.linkTicNoteToCustomer(selected.id, value); message.success('已关联客户'); await load(); }}
                />
                <Button icon={<FileTextOutlined />} disabled={!selected.customerId} onClick={async () => { const result = await ticNoteService.createFollowRecordFromTicNote(selected.id); message[result ? 'success' : 'warning'](result ? '已转成跟进记录并写入时间线' : '请先关联客户，再生成跟进记录'); }}>
                  生成跟进记录
                </Button>
                <Button icon={<BookOutlined />} disabled={!selected.customerId || !canManageTicNoteKnowledge} onClick={async () => { const result = await ticNoteService.addTicNoteToKnowledgeBase(selected.id); message[result ? 'success' : 'warning'](result ? '已加入AI知识库待审核' : '当前角色不可将TicNote加入AI知识库'); }}>
                  加入AI知识库
                </Button>
              </Space>
            </Card>
          )}
          <Card title="处理状态">
            <Space wrap>
              <Tag color="orange">待关联 {records.filter((item) => !item.customerId).length}</Tag>
              <Tag color="green">已同步 {records.filter((item) => item.syncStatus === '已同步').length}</Tag>
              <Tag color="red">消极情绪 {records.filter((item) => item.sentiment === '消极').length}</Tag>
              <Tag color="blue">已分析 {analysisResults.filter((item) => item.analysisStatus === 'success').length}</Tag>
            </Space>
          </Card>
        </Space>
      </div>
    </div>
  );
}
