import { PlusOutlined } from '@ant-design/icons';
import { Button, Card, Form, Input, Modal, Progress, Select, Space, Switch, Table, Tabs, Tag, Typography, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import TemplatePreview from '../../components/TemplatePreview';
import { followNodeService } from '../../services/followNodeService';
import { scriptTemplateService } from '../../services/scriptTemplateService';
import { FollowNode, ScriptTemplate } from '../../types';
import { getVipLevelDisplayName } from '../../utils/vip';
import './ScriptTemplateCenter.less';

export default function ScriptTemplateCenter() {
  const [templates, setTemplates] = useState<ScriptTemplate[]>([]);
  const [followNodes, setFollowNodes] = useState<FollowNode[]>([]);
  const [editing, setEditing] = useState<ScriptTemplate | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [form] = Form.useForm();

  const load = async () => {
    const [templateList, nodeList] = await Promise.all([scriptTemplateService.getTemplates(), followNodeService.getFollowNodes()]);
    setTemplates(templateList);
    setFollowNodes(nodeList);
  };
  useEffect(() => {
    void load();
  }, []);
  const channelStats = ['企业微信', '短信', '电话', '企微卡片'].map((channel) => {
    const list = templates.filter((item) => item.channel === channel);
    const avgReplyRate = list.length ? Math.round((list.reduce((sum, item) => sum + item.replyRate, 0) / list.length) * 100) : 0;
    return { channel, count: list.length, avgReplyRate };
  });
  const bestTemplates = [...templates].sort((a, b) => b.replyRate - a.replyRate).slice(0, 5);
  const pendingReviewTemplates = templates.filter((template) => template.auditStatus === '待审核' || template.needManagerAudit);
  const lowReplyTemplates = templates
    .filter((template) => template.enabled && template.usageCount > 10 && template.replyRate < 0.35)
    .sort((a, b) => a.replyRate - b.replyRate)
    .slice(0, 5);
  const renewalTemplates = templates
    .filter((template) => /会员|权益|券包|支付|续费/.test(`${template.name}${template.scene || ''}`))
    .sort((a, b) => b.usageCount - a.usageCount)
    .slice(0, 6);

  const columns: ColumnsType<ScriptTemplate> = [
    { title: '模板名称', dataIndex: 'name' },
    { title: '适用节点', dataIndex: 'nodeId', render: (value) => followNodes.find((node) => node.id === value)?.name || '-' },
    { title: '渠道', dataIndex: 'channel', render: (value) => <Tag>{value}</Tag> },
    { title: '场景', dataIndex: 'scene', render: (value) => value ? <Tag color="purple">{value}</Tag> : '-' },
    { title: '短信编码', dataIndex: 'providerTemplateCode', render: (value) => value || '-' },
    { title: '审核', dataIndex: 'auditStatus', render: (value) => value ? <Tag color={value === '审核通过' ? 'green' : value === '审核拒绝' ? 'red' : 'orange'}>{value}</Tag> : '-' },
    { title: '适用VIP', dataIndex: 'vipLevels', render: (values) => values.slice(0, 3).map((value: string) => <Tag key={value}>{value}</Tag>) },
    { title: '允许销售修改', dataIndex: 'allowSalesEdit', render: (value) => <Switch checked={value} disabled /> },
    { title: '店长审核', dataIndex: 'needManagerAudit', render: (value) => <Switch checked={value} disabled /> },
    { title: '启用', dataIndex: 'enabled', render: (value, record) => <Switch checked={value} onChange={async () => { await scriptTemplateService.updateTemplate(record.id, { enabled: !value }); await load(); }} /> },
    { title: '使用/回复率', render: (_, record) => `${record.usageCount}次 / ${Math.round(record.replyRate * 100)}%` },
    {
      title: '操作',
      render: (_, record) => (
        <Space>
          <Button size="small" onClick={() => { setEditing(record); form.setFieldsValue(record); setModalOpen(true); }}>
            编辑
          </Button>
          <Button size="small" danger onClick={async () => { await scriptTemplateService.disableTemplate(record.id); message.success('已停用'); await load(); }}>
            停用
          </Button>
        </Space>
      )
    }
  ];

  const save = async () => {
    const values = await form.validateFields();
    if (editing) {
      await scriptTemplateService.updateTemplate(editing.id, values);
    } else {
      await scriptTemplateService.createTemplate({
        id: `tpl-new-${Date.now()}`,
        ...values,
        usageCount: 0,
        replyRate: 0,
        updatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
      });
    }
    message.success('话术模板已保存');
    setEditing(null);
    setModalOpen(false);
    form.resetFields();
    await load();
  };
  const editTemplate = (template: ScriptTemplate) => {
    setEditing(template);
    form.setFieldsValue(template);
    setModalOpen(true);
  };

  const templateCard = (template: ScriptTemplate, tone: 'good' | 'review' | 'risk' | 'normal' = 'normal') => (
    <div className={`template-operation-card tone-${tone}`} key={template.id}>
      <div className="template-operation-head">
        <Space wrap size={6}>
          <Tag color={template.channel === '短信' ? 'orange' : template.channel === '电话' ? 'green' : 'blue'}>{template.channel}</Tag>
          <Tag color={template.enabled ? 'green' : 'default'}>{template.enabled ? '启用' : '停用'}</Tag>
          {template.auditStatus && <Tag color={template.auditStatus === '审核通过' ? 'green' : template.auditStatus === '审核拒绝' ? 'red' : 'orange'}>{template.auditStatus}</Tag>}
        </Space>
        <strong>{Math.round(template.replyRate * 100)}%</strong>
      </div>
      <Typography.Text strong>{template.name}</Typography.Text>
      <Typography.Paragraph className="small-text muted" ellipsis={{ rows: 2 }}>
        {template.content}
      </Typography.Paragraph>
      <div className="template-operation-foot">
        <span>使用 {template.usageCount} 次</span>
        <Button size="small" onClick={() => editTemplate(template)}>编辑</Button>
      </div>
    </div>
  );

  const operationPanel = (
    <div className="template-operation-layout">
      <Card title="渠道效果">
        <div className="template-channel-grid">
          {channelStats.map((item) => (
            <div className="template-channel-card" key={item.channel}>
              <Progress type="dashboard" size={70} percent={item.avgReplyRate} strokeColor="#b42318" />
              <div>
                <strong>{item.channel}</strong>
                <span>{item.count} 个模板 / 平均回复率 {item.avgReplyRate}%</span>
              </div>
            </div>
          ))}
        </div>
      </Card>
      <Card title="运营待处理">
        <div className="template-kpi-grid">
          <div><span>模板总数</span><strong>{templates.length}</strong></div>
          <div><span>待审核</span><strong>{pendingReviewTemplates.length}</strong></div>
          <div><span>低回复</span><strong>{lowReplyTemplates.length}</strong></div>
          <div><span>续费支付类</span><strong>{renewalTemplates.length}</strong></div>
        </div>
      </Card>
      <Card title="高回复话术" className="template-wide-card">
        <div className="template-card-grid">
          {bestTemplates.map((template) => templateCard(template, 'good'))}
        </div>
      </Card>
      <Card title="待审核与需店长确认">
        <div className="template-stack-list">
          {pendingReviewTemplates.slice(0, 5).map((template) => templateCard(template, 'review'))}
        </div>
      </Card>
      <Card title="低回复待优化">
        <div className="template-stack-list">
          {lowReplyTemplates.length ? lowReplyTemplates.map((template) => templateCard(template, 'risk')) : <Typography.Text type="secondary">当前没有明显低回复模板</Typography.Text>}
        </div>
      </Card>
      <Card title="续费与支付话术" className="template-wide-card">
        <div className="template-card-grid">
          {renewalTemplates.map((template) => templateCard(template, 'normal'))}
        </div>
      </Card>
    </div>
  );

  return (
    <div className="page script-template-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">话术模板</h1>
          <div className="page-subtitle">企微、短信、电话话术，变量预览、效果统计。</div>
        </div>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => { setEditing(null); form.resetFields(); setModalOpen(true); }}>
          新增话术
        </Button>
      </div>
      <Tabs
        items={[
          { key: 'operation', label: '话术运营台', children: operationPanel },
          { key: 'library', label: '模板明细', children: <Table rowKey="id" columns={columns} dataSource={templates} scroll={{ x: 1300 }} /> },
          {
            key: 'preview',
            label: '变量预览',
            children: (
              <Card>
                <TemplatePreview
                  template={templates[0]?.content || ''}
                  context={{
                    客户名: '客户姓名',
                    销售名: '销售姓名',
                    门店名: '门店名称',
                    VIP等级: 'VIP-10W',
                    最近消费菜品: '常点菜品',
                    积分: 2380
                  }}
                />
              </Card>
            )
          }
        ]}
      />
      <Modal title={editing ? '编辑话术模板' : '新增话术模板'} open={modalOpen} onOk={save} onCancel={() => { setEditing(null); setModalOpen(false); form.resetFields(); }} width={760}>
        <Form form={form} layout="vertical" initialValues={{ channel: '企业微信', allowSalesEdit: true, needManagerAudit: false, enabled: true, vipLevels: ['VIP-2W'] }}>
          <Form.Item name="name" label="模板名称" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="nodeId" label="适用节点"><Select options={followNodes.map((node) => ({ label: node.name, value: node.id }))} /></Form.Item>
          <Form.Item name="vipLevels" label="适用客户价值/身份"><Select mode="multiple" options={['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户', '待确认VIP'].map((value) => ({ label: getVipLevelDisplayName(value as ScriptTemplate['vipLevels'][number]), value }))} /></Form.Item>
          <Form.Item name="channel" label="适用渠道"><Select options={['企业微信', '短信', '电话', '企微卡片'].map((value) => ({ label: value, value }))} /></Form.Item>
          <Form.Item name="scene" label="使用场景">
            <Select
              allowClear
              options={[
                '会员到期提醒',
                '权益到期提醒',
                '券包过期提醒',
                '储值客户关怀',
                '续费成功感谢',
                '支付未完成提醒',
                '支付失败提醒',
                '到期未续费挽回',
                '企业客户续费提醒'
              ].map((value) => ({ label: value, value }))}
            />
          </Form.Item>
          <Space style={{ width: '100%' }} align="start">
            <Form.Item name="providerTemplateCode" label="短信服务商模板编码"><Input placeholder="短信模板填 SMS_xxx" /></Form.Item>
            <Form.Item name="signName" label="短信签名"><Input placeholder="老友批萨" /></Form.Item>
            <Form.Item name="auditStatus" label="审核状态"><Select allowClear options={['待审核', '审核通过', '审核拒绝'].map((value) => ({ label: value, value }))} /></Form.Item>
          </Space>
          <Form.Item name="content" label="模板内容" rules={[{ required: true }]}><Input.TextArea rows={5} /></Form.Item>
          <Form.Item name="variables" label="变量"><Select mode="tags" options={['客户名', '销售名', '门店名', 'VIP等级', '累计消费', '最近消费菜品', '生日', '积分', '会员权益名称', '到期时间', '剩余天数', '支付链接', '支付截止时间', '新的到期时间', '券包名称', '券包到期时间', '门店电话'].map((value) => ({ label: value, value }))} /></Form.Item>
          <Space>
            <Form.Item name="allowSalesEdit" label="允许销售修改" valuePropName="checked"><Switch /></Form.Item>
            <Form.Item name="needManagerAudit" label="需要店长审核" valuePropName="checked"><Switch /></Form.Item>
            <Form.Item name="enabled" label="启用状态" valuePropName="checked"><Switch /></Form.Item>
          </Space>
        </Form>
      </Modal>
    </div>
  );
}
