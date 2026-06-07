import { SearchOutlined } from '@ant-design/icons';
import { Button, Card, Form, Input, Modal, Select, Space, Tabs, Tag, message } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import KnowledgeItemCard from '../../components/KnowledgeItemCard';
import { listCustomersForLookup } from '../../services/lookupService';
import { knowledgeBaseService } from '../../services/knowledgeBaseService';
import { useAuthStore } from '../../store/authStore';
import { Customer, KnowledgeCategory, KnowledgeItem } from '../../types';

const categories: KnowledgeCategory[] = [
  '服务规则库',
  '话术模板库',
  '菜品知识库',
  '权益与活动知识库',
  '客户标签规则库',
  '异议处理知识库',
  '销售SOP知识库',
  'TicNote语音摘要知识库'
];

export default function AiKnowledgeBase() {
  const currentUser = useAuthStore((state) => state.currentUser);
  const [items, setItems] = useState<KnowledgeItem[]>([]);
  const [allItems, setAllItems] = useState<KnowledgeItem[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [keyword, setKeyword] = useState('');
  const [category, setCategory] = useState<KnowledgeCategory>('服务规则库');
  const [retrievalOpen, setRetrievalOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [retrievalResult, setRetrievalResult] = useState<KnowledgeItem[]>([]);
  const [form] = Form.useForm<Partial<KnowledgeItem> & { tags?: string[] }>();

  const load = async (nextCategory = category, nextKeyword = keyword) => {
    const [scopedItems, totalItems] = await Promise.all([
      knowledgeBaseService.getKnowledgeItems({ category: nextCategory, keyword: nextKeyword }),
      knowledgeBaseService.getKnowledgeItems()
    ]);
    setItems(scopedItems);
    setAllItems(totalItems);
  };

  useEffect(() => {
    void load();
    void listCustomersForLookup().then(setCustomers);
  }, []);

  const canMaintain = ['boss', 'admin', 'store_manager', 'system_admin'].includes(currentUser?.role || '');

  const reviewKnowledge = async (knowledge: KnowledgeItem, decision: 'approve' | 'reject') => {
    await knowledgeBaseService.reviewKnowledgeItem(knowledge.id, {
      decision,
      comment: decision === 'approve'
        ? '审核通过，允许AI建议、销售训练和话术生成引用。'
        : '内容证据不足或适用范围不清晰，需补充后重新提交。'
    });
    await load(category, keyword);
    message.success(decision === 'approve' ? '知识已审核通过' : '知识已退回修改');
  };

  const disableKnowledge = async (knowledge: KnowledgeItem) => {
    await knowledgeBaseService.disableKnowledgeItem(knowledge.id);
    await load(category, keyword);
    message.success('知识已停用，AI将不再引用');
  };

  const recordReference = async (knowledge: KnowledgeItem) => {
    await knowledgeBaseService.recordKnowledgeReference(knowledge.id, {
      sourceType: 'AI建议',
      sourceId: `manual-check-${Date.now()}`,
      reason: '运营人员在知识库中心验证该知识可被AI建议引用。'
    });
    await load(category, keyword);
    message.success('已记录一次知识引用');
  };

  function renderKnowledgeCard(knowledge: KnowledgeItem) {
    const actions = canMaintain ? (
      <Space wrap>
        {knowledge.status === '待审核' && <Button size="small" type="primary" onClick={() => void reviewKnowledge(knowledge, 'approve')}>审核通过</Button>}
        {knowledge.status === '待审核' && <Button size="small" danger onClick={() => void reviewKnowledge(knowledge, 'reject')}>退回修改</Button>}
        {knowledge.status === '已启用' && <Button size="small" onClick={() => void recordReference(knowledge)}>记录引用</Button>}
        {knowledge.status === '已启用' && <Button size="small" danger onClick={() => void disableKnowledge(knowledge)}>停用</Button>}
      </Space>
    ) : undefined;
    return <KnowledgeItemCard key={knowledge.id} item={knowledge} actions={actions} />;
  }

  const tabItems = categories.map((item) => ({
    key: item,
    label: item,
    children: (
      <div className="responsive-grid">
        {items.map((knowledge) => (
          renderKnowledgeCard(knowledge)
        ))}
      </div>
    )
  }));

  const saveKnowledge = async () => {
    const values = await form.validateFields();
    const nextCategory = (values.category || category) as KnowledgeCategory;
    const item: KnowledgeItem = {
      id: `knowledge-custom-${Date.now()}`,
      category: nextCategory,
      title: values.title || '新知识',
      content: values.content || '',
      source: '运营录入',
      status: '待审核',
      tags: values.tags || [],
      usageCount: 0,
      updatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
      version: 'v1.0',
      revision: 1,
      referenceCount: 0,
      changeReason: '运营新增知识，等待审核发布'
    };
    await knowledgeBaseService.createKnowledgeItem(item);
    setCategory(nextCategory);
    setCreateOpen(false);
    form.resetFields();
    await load(nextCategory, keyword);
    message.success('知识已提交审核，可在当前分类查看');
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">AI知识库</h1>
          <div className="page-subtitle">规则、话术、菜品、权益、标签、异议处理、SOP。</div>
        </div>
        <Space>
          <Button onClick={() => { form.setFieldsValue({ category, status: '待审核' }); setCreateOpen(true); }}>新增知识</Button>
          <Button type="primary" icon={<SearchOutlined />} onClick={() => setRetrievalOpen(true)}>
            知识检索
          </Button>
        </Space>
      </div>
      <Card>
        <Space wrap className="toolbar">
          <Input.Search
            placeholder="搜索知识标题、内容、标签"
            allowClear
            onSearch={(value) => { setKeyword(value); void load(category, value); }}
            onChange={(event) => setKeyword(event.target.value)}
            style={{ width: 320 }}
          />
          <Select
            value={category}
            style={{ width: 220 }}
            options={categories.map((value) => ({ label: value, value }))}
            onChange={(value) => { setCategory(value); void load(value, keyword); }}
          />
          <Tag color="blue">知识审核</Tag>
          <Tag color="green">启用/停用</Tag>
          <Tag color="purple">AI引用知识</Tag>
          <Tag color="orange">待审核 {allItems.filter((item) => item.status === '待审核').length}</Tag>
          <Tag color="red">退回 {allItems.filter((item) => item.status === '审核拒绝').length}</Tag>
          <Tag color="geekblue">版本化 {allItems.filter((item) => item.version).length}</Tag>
          <Tag color="orange">会员续费知识 {allItems.filter((item) => item.tags.includes('会员续费')).length}</Tag>
          <Tag color="cyan">短信合规知识 {allItems.filter((item) => item.tags.includes('短信合规')).length}</Tag>
          <Tag color="red">支付失败处理 {allItems.filter((item) => item.tags.includes('支付失败')).length}</Tag>
        </Space>
      </Card>
      <Tabs activeKey={category} onChange={(value) => { setCategory(value as KnowledgeCategory); void load(value as KnowledgeCategory, keyword); }} items={tabItems} />
      <Modal title="AI知识检索" open={retrievalOpen} onCancel={() => setRetrievalOpen(false)} footer={null} width={760}>
        <Space direction="vertical" style={{ width: '100%' }}>
          <Space.Compact style={{ width: '100%' }}>
            <Input id="retrieval-query" placeholder="输入：榴莲披萨、服务不满、生日关怀、30天未互动" />
            <Button
              type="primary"
              onClick={async () => {
                const input = document.getElementById('retrieval-query') as HTMLInputElement | null;
                const result = await knowledgeBaseService.simulateKnowledgeRetrieval(input?.value || '生日关怀', customers[0]?.id);
                setRetrievalResult(result);
              }}
            >
              检索
            </Button>
          </Space.Compact>
          <div className="responsive-grid">
            {retrievalResult.map((item) => (
              renderKnowledgeCard(item)
            ))}
          </div>
        </Space>
      </Modal>
      <Modal title="新增知识" open={createOpen} onOk={saveKnowledge} onCancel={() => setCreateOpen(false)} width={720}>
        <Form form={form} layout="vertical" initialValues={{ category, tags: [] }}>
          <Form.Item name="category" label="知识分类" rules={[{ required: true }]}>
            <Select options={categories.map((value) => ({ label: value, value }))} />
          </Form.Item>
          <Form.Item name="title" label="知识标题" rules={[{ required: true, message: '请输入知识标题' }]}>
            <Input placeholder="例如：会员到期前7天续费提醒规则" />
          </Form.Item>
          <Form.Item name="content" label="知识内容" rules={[{ required: true, message: '请输入知识内容' }]}>
            <Input.TextArea rows={5} placeholder="写清适用场景、标准动作、推荐渠道和注意事项" />
          </Form.Item>
          <Form.Item name="tags" label="标签">
            <Select mode="tags" placeholder="例如：会员续费、短信合规、支付失败" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
