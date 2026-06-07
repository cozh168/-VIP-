import { SendOutlined, SyncOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Descriptions, Form, Input, Select, Space, Steps, Table, Tag, Typography, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import CustomerValueTags from '../../components/CustomerValueTags';
import { listCustomersForLookup } from '../../services/lookupService';
import { followNodeService } from '../../services/followNodeService';
import { followTaskService } from '../../services/followTaskService';
import { followUpContextService } from '../../services/followUpContextService';
import { scriptTemplateService } from '../../services/scriptTemplateService';
import { userService } from '../../services/userService';
import { wecomService } from '../../services/wecomService';
import { useAuthStore } from '../../store/authStore';
import { Customer, FollowNode, FollowTask, ScriptTemplate, SyncConfig, SyncLog, User, WecomMessage } from '../../types';
import { formatDateTime } from '../../utils/date';
import { canSendCustomerMessage, formatPhoneByRole } from '../../utils/fieldAccess';
import { replaceTemplateVariables } from '../../utils/template';
import { getCustomerValueSummary } from '../../utils/vip';

export default function WecomCenter() {
  const currentUser = useAuthStore((state) => state.currentUser);
  const [config, setConfig] = useState<SyncConfig | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [messages, setMessages] = useState<WecomMessage[]>([]);
  const [templates, setTemplates] = useState<ScriptTemplate[]>([]);
  const [nodes, setNodes] = useState<FollowNode[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [logs, setLogs] = useState<SyncLog[]>([]);
  const [batchStep, setBatchStep] = useState(0);
  const [selectedCustomerIds, setSelectedCustomerIds] = useState<React.Key[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>();
  const [form] = Form.useForm();
  const [sendForm] = Form.useForm();

  async function load() {
    const [cfg, customerList, templateList, messageList, nodeList, userList, logList] = await Promise.all([
      wecomService.getWecomConfig(),
      listCustomersForLookup(),
      scriptTemplateService.getTemplates(),
      wecomService.getWecomMessages(),
      followNodeService.getFollowNodes(),
      userService.getUsers(),
      wecomService.getWecomSyncLogs()
    ]);
    setConfig(cfg);
    setCustomers(customerList);
    setMessages(messageList);
    setTemplates(templateList);
    setNodes(nodeList);
    setUsers(userList);
    setLogs(logList);
  }

  useEffect(() => {
    void load();
  }, []);

  const createFollowTaskFromMessage = async (record: WecomMessage) => {
    const customer = customers.find((item) => item.id === record.customerId);
    const node = nodes.find((item) => item.id === 'node-manual') || nodes[0];
    if (!customer || !node) {
      message.warning('未找到客户或服务节点');
      return;
    }
    const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
    const task: FollowTask = {
      id: `task-wecom-${Date.now()}`,
      customerId: customer.id,
      nodeId: node.id,
      source: '销售手动创建',
      status: '待跟进',
      dueAt: dayjs().add(1, 'day').hour(18).minute(0).second(0).format('YYYY-MM-DD HH:mm:ss'),
      createdAt: now,
      assignedSalesId: customer.salesId || record.salesId,
      storeId: customer.storeId,
      priority: customer.riskLevel === '高风险' ? '高' : '中',
      lastInteractionSummary: record.replyContent || record.content
    };
    const result = await followTaskService.createTask(task);
    message[result ? 'success' : 'warning'](result ? '已生成跟进任务' : '当前角色不可创建该客户任务');
    await load();
  };

  const createTagFromMessage = async (record: WecomMessage) => {
    const customer = customers.find((item) => item.id === record.customerId);
    if (!customer) {
      message.warning('未找到客户');
      return;
    }
    const value = record.replyContent || record.content;
    const result = await followUpContextService.depositFollowMaterial(customer.id, {
      materialId: `comm-wecom-${record.id}`,
      source: '企微',
      communication: value,
      preference: value,
      nextAction: '按企微沟通内容更新下一次跟进'
    });
    message[result ? 'success' : 'warning'](result ? '已沉淀为客户标签，客户详情可查看' : '当前角色不可沉淀该客户互动内容');
    await load();
  };

  const columns: ColumnsType<WecomMessage> = [
    { title: '客户', dataIndex: 'customerId', render: (value) => customers.find((item) => item.id === value)?.name || value },
    { title: '销售', dataIndex: 'salesId', render: (value) => users.find((item) => item.id === value)?.name },
    { title: '发送内容', dataIndex: 'content', ellipsis: true },
    { title: '状态', dataIndex: 'status', render: (value) => <Tag color={value === '失败' ? 'red' : value === '已回复' ? 'green' : 'blue'}>{value}</Tag> },
    { title: '客户回复', dataIndex: 'replyContent', ellipsis: true },
    { title: '失败原因', dataIndex: 'failedReason', ellipsis: true },
    { title: '发送时间', dataIndex: 'sentAt', render: formatDateTime },
    {
      title: '沉淀动作',
      fixed: 'right',
      render: (_, record) => (
        <Space>
          <Button size="small" onClick={() => createFollowTaskFromMessage(record)}>
            转跟进
          </Button>
          <Button size="small" onClick={() => createTagFromMessage(record)}>
            打标签
          </Button>
        </Space>
      )
    }
  ];
  const selectedTemplate = templates.find((item) => item.id === selectedTemplateId);
  const selectedCustomers = customers.filter((item) => selectedCustomerIds.includes(item.id));
  const previewCustomer = selectedCustomers[0];
  const buildWecomContext = (customer?: Customer) => {
    const sales = users.find((item) => item.id === customer?.salesId);
    return {
      客户名: customer?.name,
      销售名: sales?.name,
      门店名: customer?.storeId,
      VIP等级: customer ? getCustomerValueSummary(customer) : undefined,
      累计消费: customer?.totalSpend,
      最近消费菜品: customer?.preference.favoriteDishes[0],
      积分: customer?.points,
      储值余额: customer?.storedValueBalance
    };
  };
  const previewContent = selectedTemplate && previewCustomer ? replaceTemplateVariables(selectedTemplate.content, buildWecomContext(previewCustomer)) : '';
  const canManageIntegration = Boolean(currentUser && ['boss', 'admin', 'system_admin'].includes(currentUser.role));
  const canTouchCustomer = canSendCustomerMessage(currentUser);

  const nextBatchStep = () => {
    if (batchStep === 0 && selectedCustomerIds.length === 0) {
      message.warning('请先选择要触达的客户');
      return;
    }
    if (batchStep === 1 && !selectedTemplateId) {
      message.warning('请先选择话术模板');
      return;
    }
    setBatchStep((step) => Math.min(2, step + 1));
  };

  const sendBatch = async () => {
    if (!selectedTemplate || !selectedCustomers.length) return;
    const results = await Promise.all(
      selectedCustomers.map((customer) =>
        wecomService.sendWecomMessage(customer.id, replaceTemplateVariables(selectedTemplate.content, buildWecomContext(customer)), selectedTemplate.id)
      )
    );
    const successCount = results.filter(Boolean).length;
    message[successCount ? 'success' : 'warning'](successCount ? `已向 ${successCount} 位客户发送企微消息，互动时间线已更新` : '当前角色不可直接触达客户');
    setBatchStep(0);
    setSelectedCustomerIds([]);
    setSelectedTemplateId(undefined);
    await load();
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">企微明细</h1>
          <div className="page-subtitle">好友同步、消息发送、已读回复、失败记录。</div>
        </div>
        {canManageIntegration && (
          <Button icon={<SyncOutlined />} onClick={async () => { await wecomService.syncWecomMessages(); message.success('企微客户和消息已同步'); await load(); }}>
            同步企微
          </Button>
        )}
      </div>
      {!canTouchCustomer && (
        <Alert
          showIcon
          type="info"
          message="当前角色只查看沟通证据，不直接触达客户"
          description="企业微信发送动作由专属销售执行；店长和老板可查看记录、生成任务或进入客户详情督办。"
          style={{ marginBottom: 16 }}
        />
      )}
      {canTouchCustomer && (
      <Card title="单客企微发送向导" extra={<Tag color="blue">选客户 → 选话术 → 确认发送</Tag>}>
        <Steps
          size="small"
          current={batchStep}
          items={[
            { title: '选择客户', description: selectedCustomerIds.length ? '已选择1位' : '未选择' },
            { title: '选择话术', description: selectedTemplate?.name || '未选择' },
            { title: '确认发送', description: '企业微信' }
          ]}
        />
        <div style={{ marginTop: 16 }}>
          {batchStep === 0 && (
            <Table
              size="small"
              rowKey="id"
              pagination={{ pageSize: 5 }}
              rowSelection={{ type: 'radio', selectedRowKeys: selectedCustomerIds, onChange: (keys) => setSelectedCustomerIds(keys.slice(-1)) }}
              dataSource={customers.filter((item) => item.vipLevel !== '非VIP').slice(0, 20)}
              columns={[
                { title: '客户', dataIndex: 'name' },
                { title: '客户价值/身份', dataIndex: 'vipLevel', render: (_, record) => <CustomerValueTags customer={record} compact /> },
                { title: '风险', dataIndex: 'riskLevel', render: (value) => <Tag color={value === '高风险' ? 'red' : value === '中风险' ? 'orange' : 'green'}>{value}</Tag> },
                { title: '销售', dataIndex: 'salesId', render: (value) => users.find((item) => item.id === value)?.name || '-' },
                { title: '常点', render: (_, record) => record.preference.favoriteDishes.slice(0, 2).join('、') }
              ]}
            />
          )}
          {batchStep === 1 && (
            <Space direction="vertical" style={{ width: '100%' }}>
              <Select
                showSearch
                allowClear
                placeholder="选择标准话术模板"
                value={selectedTemplateId}
                onChange={setSelectedTemplateId}
                optionFilterProp="label"
                options={templates
                  .filter((item) => item.enabled)
                  .map((item) => ({ label: `${item.name} / ${item.channel} / 回复率${Math.round(item.replyRate * 100)}%`, value: item.id }))}
                style={{ width: '100%' }}
              />
              <Tag color="blue">发送渠道：企业微信</Tag>
              {previewContent && (
                <Card size="small" title={`变量预览：${previewCustomer?.name}`}>
                  <Typography.Paragraph style={{ marginBottom: 0 }}>{previewContent}</Typography.Paragraph>
                </Card>
              )}
            </Space>
          )}
          {batchStep === 2 && (
            <Space direction="vertical" style={{ width: '100%' }}>
              <Descriptions size="small" bordered column={2}>
                <Descriptions.Item label="客户">{selectedCustomers[0]?.name || '-'}</Descriptions.Item>
                <Descriptions.Item label="渠道">企业微信</Descriptions.Item>
                <Descriptions.Item label="话术">{selectedTemplate?.name}</Descriptions.Item>
                <Descriptions.Item label="风险提醒">{selectedCustomers[0]?.riskLevel || '-'}</Descriptions.Item>
              </Descriptions>
              <Card size="small" title="发送前预览">
                {selectedCustomers.slice(0, 4).map((customer) => (
                  <Typography.Paragraph key={customer.id} ellipsis={{ rows: 2 }}>
                    <Tag>{customer.name}</Tag>
                    {selectedTemplate ? replaceTemplateVariables(selectedTemplate.content, buildWecomContext(customer)) : ''}
                  </Typography.Paragraph>
                ))}
              </Card>
            </Space>
          )}
        </div>
        <Space style={{ marginTop: 12 }}>
          <Button disabled={batchStep === 0} onClick={() => setBatchStep((step) => Math.max(0, step - 1))}>
            上一步
          </Button>
          {batchStep < 2 ? (
            <Button type="primary" onClick={nextBatchStep}>
              下一步
            </Button>
          ) : (
            <Button type="primary" icon={<SendOutlined />} onClick={sendBatch}>
              确认发送
            </Button>
          )}
        </Space>
      </Card>
      )}
      <div className="two-column-grid">
        <Space direction="vertical" size={16}>
          {canTouchCustomer && (
          <Card title="单发企微消息">
            <Form form={sendForm} layout="vertical">
              <Form.Item name="customerId" label="选择客户" rules={[{ required: true }]}>
                <Select showSearch optionFilterProp="label" options={customers.map((item) => ({ label: `${item.name} / ${formatPhoneByRole(item.phone, currentUser)}`, value: item.id }))} />
              </Form.Item>
              <Form.Item name="content" label="消息内容" rules={[{ required: true }]}>
                <Input.TextArea rows={4} placeholder="可粘贴变量替换后的标准话术" />
              </Form.Item>
              <Button
                type="primary"
                icon={<SendOutlined />}
                onClick={async () => {
                  const values = await sendForm.validateFields();
                  const result = await wecomService.sendWecomMessage(values.customerId, values.content);
                  message[result ? 'success' : 'warning'](result ? '企微消息已发送，互动时间线已更新' : '当前角色不可直接触达客户');
                  sendForm.resetFields();
                  await load();
                }}
              >
                发送企微
              </Button>
            </Form>
          </Card>
          )}
          <Table rowKey="id" columns={columns} dataSource={messages} scroll={{ x: 1200 }} />
        </Space>
        <Space direction="vertical" size={16}>
          {canManageIntegration && (
            <Card title="企微配置">
              <Descriptions size="small" column={1}>
                <Descriptions.Item label="配置状态">{config?.configured ? <Tag color="green">已配置</Tag> : <Tag color="red">未配置</Tag>}</Descriptions.Item>
                <Descriptions.Item label="授权状态">{config?.maskedCredential ? '已完成授权校验' : '待授权'}</Descriptions.Item>
                <Descriptions.Item label="同步频率">{config?.syncFrequency}</Descriptions.Item>
                <Descriptions.Item label="最近同步">{formatDateTime(config?.lastSyncAt)}</Descriptions.Item>
              </Descriptions>
              <Form form={form} layout="vertical" initialValues={{ corpId: 'ww****corp', agentId: '1000002', syncFrequency: config?.syncFrequency || '每15分钟' }}>
                <Form.Item name="corpId" label="CorpID"><Input /></Form.Item>
                <Form.Item name="agentId" label="AgentID"><Input /></Form.Item>
                <Form.Item name="secret" label="授权凭证"><Input.Password placeholder="保存后仅显示授权状态" /></Form.Item>
                <Form.Item name="syncFrequency" label="同步频率"><Input /></Form.Item>
                <Button onClick={async () => { await wecomService.saveWecomConfig(await form.validateFields()); message.success('企微配置已保存，授权状态已更新'); await load(); }}>
                  保存配置
                </Button>
              </Form>
            </Card>
          )}
          <Card title="企微同步日志">
            {logs.slice(0, 8).map((log) => (
              <Descriptions key={log.id} size="small" column={1} bordered style={{ marginBottom: 8 }}>
                <Descriptions.Item label="时间">{formatDateTime(log.startedAt)}</Descriptions.Item>
                <Descriptions.Item label="状态">{log.status}</Descriptions.Item>
                <Descriptions.Item label="成功/失败">{log.successCount} / {log.failedCount}</Descriptions.Item>
              </Descriptions>
            ))}
          </Card>
        </Space>
      </div>
    </div>
  );
}
