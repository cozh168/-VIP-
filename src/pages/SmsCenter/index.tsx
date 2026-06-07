import { MessageOutlined, PlusOutlined, SendOutlined, SyncOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Descriptions, Form, Input, Modal, Select, Space, Table, Tabs, Tag, Typography, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import CustomerValueTags from '../../components/CustomerValueTags';
import MetricCard from '../../components/MetricCard';
import { listCustomersForLookup } from '../../services/lookupService';
import { membershipService } from '../../services/membershipService';
import { paymentService } from '../../services/paymentService';
import { smsService } from '../../services/smsService';
import { storeService } from '../../services/storeService';
import { userService } from '../../services/userService';
import { useAuthStore } from '../../store/authStore';
import { Customer, Membership, PaymentOrder, SmsConfig, SmsConsent, SmsSendRecord, SmsTemplate, Store, User } from '../../types';
import { formatDateTime } from '../../utils/date';
import { canSendCustomerMessage, formatPhoneByRole } from '../../utils/fieldAccess';
import { getSmsConsentRisk } from '../../utils/membership';
import { replaceTemplateVariables } from '../../utils/template';
import { getCustomerValueSummary } from '../../utils/vip';
import './SmsCenter.less';

const smsStatusColor: Record<string, string> = {
  sent: 'blue',
  delivered: 'green',
  failed: 'red',
  rejected: 'orange',
  unsubscribed: 'default',
  blocked: 'red',
  queued: 'processing'
};

export default function SmsCenter() {
  const currentUser = useAuthStore((state) => state.currentUser);
  const [config, setConfig] = useState<SmsConfig | null>(null);
  const [templates, setTemplates] = useState<SmsTemplate[]>([]);
  const [records, setRecords] = useState<SmsSendRecord[]>([]);
  const [consents, setConsents] = useState<SmsConsent[]>([]);
  const [blacklist, setBlacklist] = useState<SmsConsent[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [payments, setPayments] = useState<PaymentOrder[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [batchCustomerIds, setBatchCustomerIds] = useState<React.Key[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>();
  const [form] = Form.useForm();
  const [configForm] = Form.useForm();

  const load = async () => {
    const [cfg, tpl, rec, consentList, black, customerList, membershipList, paymentList, storeList, userList] = await Promise.all([
      smsService.getSmsConfig(),
      smsService.getSmsTemplates(),
      smsService.getSmsSendRecords(),
      smsService.getSmsConsents(),
      smsService.getSmsBlacklist(),
      listCustomersForLookup(),
      membershipService.getMemberships(),
      paymentService.getPaymentRecords(),
      storeService.getStores(),
      userService.getUsers()
    ]);
    const scopedCustomerIds = new Set(customerList.map((customer) => customer.id));
    setConfig({ ...cfg });
    setTemplates([...tpl]);
    setRecords([...rec]);
    setConsents(consentList.filter((item) => scopedCustomerIds.has(item.customerId)));
    setBlacklist(black.filter((item) => scopedCustomerIds.has(item.customerId)));
    setCustomers(customerList);
    setMemberships(membershipList);
    setPayments(paymentList);
    setStores(storeList);
    setUsers(userList);
    configForm.setFieldsValue(cfg);
  };

  useEffect(() => {
    void load();
  }, []);

  const selectedTemplate = templates.find((item) => item.id === selectedTemplateId);
  const canManageSms = Boolean(currentUser && ['boss', 'admin', 'system_admin'].includes(currentUser.role));
  const canTouchCustomer = canSendCustomerMessage(currentUser);
  const canSendSingleCustomer = Boolean(currentUser?.role === 'sales' && canTouchCustomer);
  const scopedCustomerIds = useMemo(() => new Set(customers.map((customer) => customer.id)), [customers]);
  const customerRows = customers.filter((customer) => customer.vipLevel !== '非VIP').slice(0, 24);
  const previewCustomer = customerRows.find((customer) => batchCustomerIds.includes(customer.id)) || customerRows[0];
  const buildSmsContext = (customer?: Customer) => {
    const store = stores.find((item) => item.id === customer?.storeId);
    const sales = users.find((item) => item.id === customer?.salesId);
    const membership = memberships.find((item) => item.customerId === customer?.id);
    const payment = payments.find((item) => item.customerId === customer?.id && ['pending', 'failed'].includes(item.paymentStatus));
    return {
      客户名: customer?.name,
      销售名: sales?.name,
      门店名: store?.name,
      VIP等级: customer ? getCustomerValueSummary(customer) : undefined,
      会员权益名称: membership?.membershipName,
      到期时间: membership?.expireAt,
      剩余天数: membership ? dayjs(membership.expireAt).diff(dayjs(), 'day') : undefined,
      支付链接: payment?.paymentUrl,
      支付截止时间: payment?.expiredAt,
      门店电话: sales?.phone
    };
  };
  const previewContent = selectedTemplate && previewCustomer ? replaceTemplateVariables(selectedTemplate.content, buildSmsContext(previewCustomer)) : '';
  const selectableCustomerIds = useMemo(() => {
    const ids = new Set<string>();
    customerRows.forEach((customer) => {
      const consent = consents.find((item) => item.customerId === customer.id);
      const risk = getSmsConsentRisk(consent, records.filter((item) => item.customerId === customer.id));
      if (risk.allowed) ids.add(customer.id);
    });
    return ids;
  }, [consents, customerRows, records]);

  const todayRecords = records.filter((record) => dayjs(record.createdAt).isSame(dayjs(), 'day'));
  const todayDelivered = todayRecords.filter((record) => record.status === 'delivered' || record.status === 'sent');
  const todayFailed = todayRecords.filter((record) => record.status === 'failed' || record.status === 'rejected');
  const unsubscribed = consents.filter((consent) => consent.unsubscribed && scopedCustomerIds.has(consent.customerId));
  const todayPaymentConverted = todayRecords.filter((record) => {
    const payment = payments.find((order) => order.customerId === record.customerId && order.paymentStatus === 'success');
    return Boolean(scopedCustomerIds.has(record.customerId) && payment && record.sentAt && dayjs(payment.paidAt).isAfter(dayjs(record.sentAt)));
  });
  const smsCandidates = customerRows.map((customer) => {
    const consent = consents.find((item) => item.customerId === customer.id);
    const customerRecords = records.filter((item) => item.customerId === customer.id);
    const risk = getSmsConsentRisk(consent, customerRecords);
    const lastRecord = customerRecords.sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf())[0];
    const pendingPayment = payments.find((order) => order.customerId === customer.id && ['pending', 'failed'].includes(order.paymentStatus));
    const membership = memberships.find((item) => item.customerId === customer.id);
    const daysLeft = membership ? dayjs(membership.expireAt).diff(dayjs(), 'day') : undefined;
    const reason = pendingPayment
      ? pendingPayment.paymentStatus === 'failed' ? '支付失败跟进' : '支付未完成提醒'
      : daysLeft !== undefined && daysLeft <= 7
        ? '会员到期提醒'
        : customer.wecomStatus !== '已绑定'
          ? '未加企微补充触达'
          : '节点补充触达';
    return { customer, risk, lastRecord, reason };
  });
  const selectedCandidateCount = batchCustomerIds.filter((id) => selectableCustomerIds.has(String(id))).length;

  const templateColumns: ColumnsType<SmsTemplate> = [
    { title: '模板名称', dataIndex: 'templateName' },
    { title: '场景', dataIndex: 'scene', render: (value) => <Tag color="blue">{value}</Tag> },
    { title: '服务商编码', dataIndex: 'providerTemplateCode' },
    { title: '签名', dataIndex: 'signName' },
    { title: '审核', dataIndex: 'auditStatus', render: (value) => <Tag color={value === '审核通过' ? 'green' : value === '审核拒绝' ? 'red' : 'orange'}>{value}</Tag> },
    { title: '启用', dataIndex: 'enabled', render: (value) => <Tag color={value ? 'green' : 'default'}>{value ? '启用' : '停用'}</Tag> },
    {
      title: '操作',
      render: (_, record) => (
        <Space>
          <Button size="small" onClick={() => { form.setFieldsValue(record); setModalOpen(true); }}>编辑</Button>
          <Button size="small" danger onClick={async () => { await smsService.disableSmsTemplate(record.id); message.success('短信模板已停用'); await load(); }}>停用</Button>
        </Space>
      )
    }
  ];

  const recordColumns: ColumnsType<SmsSendRecord> = [
    { title: '客户', dataIndex: 'customerId', render: (value) => customers.find((customer) => customer.id === value)?.name },
    { title: '手机号', dataIndex: 'phoneMasked' },
    { title: '发送人', dataIndex: 'senderId', render: (value) => users.find((user) => user.id === value)?.name || value },
    { title: '门店', dataIndex: 'storeId', render: (value) => stores.find((store) => store.id === value)?.name },
    { title: '状态', dataIndex: 'status', render: (value) => <Tag color={smsStatusColor[value]}>{value}</Tag> },
    { title: '失败原因', dataIndex: 'failureReason', ellipsis: true },
    { title: '发送时间', dataIndex: 'sentAt', render: formatDateTime },
    { title: '内容', dataIndex: 'content', ellipsis: true },
    {
      title: '操作',
      render: (_, record) => (
        <Button size="small" onClick={async () => { const status = await smsService.getSmsStatus(record.id); message.info(`当前短信状态：${status?.status}`); }}>
          查状态
        </Button>
      )
    }
  ];

  const saveTemplate = async () => {
    const values = await form.validateFields();
    if (values.id) {
      await smsService.updateSmsTemplate(values.id, values);
    } else {
      await smsService.createSmsTemplate({
        ...values,
        auditStatus: values.auditStatus || '待审核',
        enabled: values.enabled ?? true
      });
    }
    message.success('短信模板已保存');
    setModalOpen(false);
    form.resetFields();
    await load();
  };

  const sendBatch = async () => {
    if (!canSendSingleCustomer) {
      message.warning('短信中心仅用于查看触达证据；销售请在单个客户任务或写跟进中发送短信');
      return;
    }
    if (!selectedTemplateId || !batchCustomerIds.length) {
      message.warning('请选择客户和短信模板');
      return;
    }
    const targets = batchCustomerIds.map(String).filter((id) => selectableCustomerIds.has(id));
    if (!targets.length) {
      message.warning('已选客户均不可发送短信，请检查退订、黑名单或频控');
      return;
    }
    const result = await smsService.batchSendSms(targets, selectedTemplateId, previewCustomer ? buildSmsContext(previewCustomer) : {});
    const success = result.filter((item) => item?.record.status === 'sent').length;
    message.success(`短信发送完成，成功${success}条，失败${result.length - success}条`);
    setBatchCustomerIds([]);
    await load();
  };

  const toggleCustomerSelection = (customerId: string) => {
    if (!canSendSingleCustomer || !selectableCustomerIds.has(customerId)) return;
    setBatchCustomerIds((current) => current.includes(customerId) ? [] : [customerId]);
  };

  const commandPanel = (
    <div className="sms-command-layout">
      <Card title="发送设置" className="sms-send-card">
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          {!canSendSingleCustomer && (
            <Alert
              showIcon
              type="info"
              message="当前角色查看短信证据，不直接发送短信"
              description="短信由专属销售在单个客户任务或写跟进流程中发送；管理角色负责查看效果、退订黑名单和模板状态。"
            />
          )}
          <Select
            placeholder="选择短信模板"
            value={selectedTemplateId}
            onChange={setSelectedTemplateId}
            disabled={!canSendSingleCustomer}
            style={{ width: '100%' }}
            options={templates.filter((template) => template.enabled && template.auditStatus === '审核通过').map((template) => ({ label: `${template.templateName} / ${template.scene}`, value: template.id }))}
          />
          <div className="sms-preview-box">
            <span>短信预览</span>
            <Typography.Paragraph ellipsis={{ rows: 4 }}>
              {previewContent || '选择模板和客户后显示变量替换结果。'}
            </Typography.Paragraph>
          </div>
          <div className="sms-compliance-grid">
            <div><span>可发送客户</span><strong>{selectableCustomerIds.size}</strong></div>
            <div><span>已选客户</span><strong>{selectedCandidateCount}</strong></div>
            <div><span>退订/黑名单</span><strong>{unsubscribed.length + blacklist.length}</strong></div>
            <div><span>今日剩余额度</span><strong>{(config?.dailyLimit || 0) - todayRecords.length}</strong></div>
          </div>
          {canSendSingleCustomer && (
            <Button type="primary" icon={<SendOutlined />} disabled={!selectedTemplateId || !selectedCandidateCount} onClick={sendBatch}>
              发送选中客户
            </Button>
          )}
        </Space>
      </Card>
      <Card title="客户触达队列" extra={<Tag color="blue">{smsCandidates.length} 位VIP</Tag>}>
        <div className="sms-candidate-list">
          {smsCandidates.map(({ customer, risk, lastRecord, reason }) => {
            const selected = batchCustomerIds.includes(customer.id);
            return (
              <button
                className={`sms-candidate-card ${selected ? 'active' : ''} ${risk.allowed ? 'can-send' : 'blocked'}`}
                disabled={!canSendSingleCustomer || !risk.allowed}
                key={customer.id}
                type="button"
                onClick={() => toggleCustomerSelection(customer.id)}
              >
                <div className="sms-candidate-head">
                  <Space wrap size={6}>
                    <strong>{customer.name}</strong>
                    <CustomerValueTags customer={customer} compact />
                    <Tag color={risk.allowed ? 'green' : 'red'}>{risk.reason}</Tag>
                  </Space>
                  {selected ? <Tag color="blue">已选</Tag> : null}
                </div>
                <div className="sms-candidate-main">
                  <span>{reason}</span>
                  <em>{formatPhoneByRole(customer.phone, currentUser)}</em>
                  <small>近30天短信 {records.filter((item) => item.customerId === customer.id && dayjs(item.createdAt).isAfter(dayjs().subtract(30, 'day'))).length} 条</small>
                </div>
                <Typography.Paragraph className="sms-candidate-last" ellipsis={{ rows: 1 }}>
                  {lastRecord ? `${formatDateTime(lastRecord.createdAt)} / ${lastRecord.status} / ${lastRecord.content}` : '暂无短信记录'}
                </Typography.Paragraph>
              </button>
            );
          })}
        </div>
      </Card>
    </div>
  );

  return (
    <div className="page sms-center-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">短信触达</h1>
          <div className="page-subtitle">授权、退订、黑名单、频控。</div>
        </div>
        <Space>
          {canManageSms && (
            <Button icon={<SyncOutlined />} onClick={async () => { const result = await smsService.testSmsConnection(); message[result.ok ? 'success' : 'warning'](result.message); await load(); }}>
              连接校验
            </Button>
          )}
          {canManageSms && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => { form.resetFields(); setModalOpen(true); }}>
              新增模板
            </Button>
          )}
        </Space>
      </div>

      <div className="metric-grid">
        <MetricCard title="今日短信发送" value={todayRecords.length} trend="up" />
        <MetricCard title="今日成功率" value={`${todayRecords.length ? Math.round((todayDelivered.length / todayRecords.length) * 100) : 0}%`} trend="up" />
        <MetricCard title="今日失败数" value={todayFailed.length} trend="down" />
        <MetricCard title="累计退订客户" value={unsubscribed.length} trend="down" />
        <MetricCard title="黑名单客户" value={blacklist.length} trend="down" />
        <MetricCard title="今日剩余额度" value={(config?.dailyLimit || 0) - todayRecords.length} trend="flat" />
        <MetricCard title="今日支付转化" value={todayPaymentConverted.length} trend="up" />
        <MetricCard title="今日成本估算" value={`${(todayRecords.length * 0.045).toFixed(2)}元`} trend="flat" />
      </div>

      <Tabs
        items={[
          { key: 'command', label: '触达作战台', children: commandPanel },
          ...(canManageSms ? [{ key: 'templates', label: '短信模板', children: <Table rowKey="id" columns={templateColumns} dataSource={templates} scroll={{ x: 1200 }} /> }] : []),
          { key: 'records', label: '发送记录', children: <Table rowKey="id" columns={recordColumns} dataSource={records} scroll={{ x: 1300 }} /> },
          ...(canManageSms ? [{
            key: 'config',
            label: '接口配置',
            children: (
              <div className="two-column-grid">
                <Card title="短信接口配置">
                  <Form form={configForm} layout="vertical">
                    <Form.Item name="provider" label="服务商"><Input /></Form.Item>
                    <Form.Item name="signName" label="短信签名"><Input /></Form.Item>
                    <Form.Item name="accessKeyMasked" label="授权标识"><Input disabled /></Form.Item>
                    <Form.Item name="callbackUrl" label="回调地址"><Input /></Form.Item>
                    <Form.Item name="dailyLimit" label="每日总额度"><Input type="number" /></Form.Item>
                    <Form.Item name="singleCustomerDailyLimit" label="单客户每日上限"><Input type="number" /></Form.Item>
                    <Button onClick={async () => { await smsService.saveSmsConfig(await configForm.validateFields()); message.success('短信配置已保存，授权状态已更新'); await load(); }}>
                      保存配置
                    </Button>
                  </Form>
                </Card>
                <Card title="配置状态">
                  <Descriptions size="small" column={1}>
                    <Descriptions.Item label="配置状态"><Tag color={config?.enabled ? 'green' : 'red'}>{config?.status}</Tag></Descriptions.Item>
                    <Descriptions.Item label="服务商">{config?.provider}</Descriptions.Item>
                    <Descriptions.Item label="签名">{config?.signName}</Descriptions.Item>
                    <Descriptions.Item label="最近测试">{formatDateTime(config?.lastTestAt)}</Descriptions.Item>
                    <Descriptions.Item label="今日发送/剩余">{todayRecords.length} / {(config?.dailyLimit || 0) - todayRecords.length}</Descriptions.Item>
                  </Descriptions>
                </Card>
              </div>
            )
          },
          {
            key: 'blacklist',
            label: '黑名单/退订',
            children: (
              <Table
                rowKey="customerId"
                dataSource={consents.filter((item) => scopedCustomerIds.has(item.customerId) && (item.blacklisted || item.unsubscribed))}
                columns={[
                  { title: '客户', dataIndex: 'customerId', render: (value) => customers.find((customer) => customer.id === value)?.name },
                  { title: '手机号', dataIndex: 'phone', render: (value) => formatPhoneByRole(value, currentUser) },
                  { title: '退订', dataIndex: 'unsubscribed', render: (value) => <Tag color={value ? 'orange' : 'default'}>{value ? '是' : '否'}</Tag> },
                  { title: '黑名单', dataIndex: 'blacklisted', render: (value) => <Tag color={value ? 'red' : 'default'}>{value ? '是' : '否'}</Tag> },
                  { title: '原因', dataIndex: 'reason' },
                  {
                    title: '操作',
                    render: (_, record) => record.blacklisted ? <Button size="small" onClick={async () => { await smsService.removeSmsBlacklist(record.customerId); message.success('已移出黑名单'); await load(); }}>移出黑名单</Button> : null
                  }
                ]}
              />
            )
          }] : [])
        ]}
      />

      <Modal title="短信模板" open={modalOpen} onOk={saveTemplate} onCancel={() => setModalOpen(false)} width={760}>
        <Form form={form} layout="vertical" initialValues={{ signName: '老友批萨', auditStatus: '待审核', enabled: true }}>
          <Form.Item name="id" hidden><Input /></Form.Item>
          <Form.Item name="templateName" label="模板名称" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="providerTemplateCode" label="服务商模板编码"><Input /></Form.Item>
          <Form.Item name="scene" label="使用场景" rules={[{ required: true }]}>
            <Select options={Array.from(new Set(templates.map((item) => item.scene))).map((value) => ({ label: value, value }))} />
          </Form.Item>
          <Form.Item name="signName" label="短信签名"><Input /></Form.Item>
          <Form.Item name="content" label="模板内容" rules={[{ required: true }]}><Input.TextArea rows={4} /></Form.Item>
          <Form.Item name="variables" label="变量"><Select mode="tags" options={['客户名', '销售名', '门店名', 'VIP等级', '会员权益名称', '到期时间', '剩余天数', '支付链接', '支付截止时间', '券包名称', '券包到期时间', '生日', '纪念日', '企业名称', '门店电话'].map((value) => ({ label: value, value }))} /></Form.Item>
          <Space wrap>
            <Form.Item name="auditStatus" label="审核状态"><Select options={['待审核', '审核通过', '审核拒绝'].map((value) => ({ label: value, value }))} /></Form.Item>
            <Typography.Text type="secondary"><MessageOutlined /> 营销短信需审核，通过后才可发送。</Typography.Text>
          </Space>
        </Form>
      </Modal>
    </div>
  );
}
