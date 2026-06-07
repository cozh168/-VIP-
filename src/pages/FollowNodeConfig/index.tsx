import { Button, Card, Empty, Input, InputNumber, Progress, Select, Space, Switch, Tag, Typography, message } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { createOperationAudit } from '../../services/auditService';
import { followNodeService } from '../../services/followNodeService';
import { listTasksForLookup } from '../../services/lookupService';
import { scriptTemplateService } from '../../services/scriptTemplateService';
import { Channel, FollowNode, FollowTask, NodeType, ScriptTemplate } from '../../types';
import './FollowNodeConfig.less';

const channelOptions: Channel[] = ['企业微信', '短信', '电话', '到店', 'TicNote听记', '手动记录'];

function getNodeRisk(node: FollowNode) {
  if (!node.enabled) return { label: '已停用', color: 'default' };
  if (node.required && node.needManagerAudit) return { label: '强管控', color: 'red' };
  if (node.autoGenerateTask && node.needAiSuggestion) return { label: '自动执行', color: 'green' };
  if (node.defaultChannel === '短信') return { label: '短信触达', color: 'orange' };
  return { label: '人工维护', color: 'blue' };
}

export default function FollowNodeConfig() {
  const [nodes, setNodes] = useState<FollowNode[]>([]);
  const [tasks, setTasks] = useState<FollowTask[]>([]);
  const [templates, setTemplates] = useState<ScriptTemplate[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [typeFilter, setTypeFilter] = useState<NodeType | '全部'>('全部');
  const [keyword, setKeyword] = useState('');
  const [lastSavedAt, setLastSavedAt] = useState<string>();

  const loadNodes = async () => {
    const [list, taskList, templateList] = await Promise.all([
      followNodeService.getFollowNodes(),
      listTasksForLookup(),
      scriptTemplateService.getTemplates()
    ]);
    setNodes([...list]);
    setTasks(taskList);
    setTemplates(templateList);
    setSelectedId((current) => current && list.some((node) => node.id === current) ? current : list[0]?.id);
  };

  useEffect(() => {
    void loadNodes();
  }, []);

  const selectedNode = nodes.find((node) => node.id === selectedId) || nodes[0];
  const nodeTypes = useMemo(() => Array.from(new Set(nodes.map((node) => node.type))), [nodes]);
  const filteredNodes = nodes.filter((node) => {
    const matchType = typeFilter === '全部' || node.type === typeFilter;
    const matchKeyword = !keyword || `${node.name}${node.triggerCondition}${node.type}`.includes(keyword);
    return matchType && matchKeyword;
  });

  const summary = {
    total: nodes.length,
    enabled: nodes.filter((node) => node.enabled).length,
    auto: nodes.filter((node) => node.enabled && node.autoGenerateTask).length,
    required: nodes.filter((node) => node.enabled && node.required).length,
    audit: nodes.filter((node) => node.enabled && node.needManagerAudit).length
  };

  const updateNode = async (id: string, patch: Partial<FollowNode>) => {
    const target = await followNodeService.updateFollowNode(id, patch);
    if (target) {
      setNodes((list) => list.map((node) => (node.id === id ? target : node)));
    }
  };

  const addNode = async () => {
    const node: FollowNode = {
      id: `node-custom-${Date.now()}`,
      name: '新服务节点',
      type: '手动任务',
      triggerCondition: '手动创建后按提醒时间生成任务',
      triggerDays: 0,
      enabled: true,
      remindTime: '18:00',
      defaultChannel: '企业微信',
      autoGenerateTask: false,
      required: false,
      allowSkip: true,
      needManagerAudit: false,
      needAiSuggestion: true
    };
    const created = await followNodeService.createFollowNode(node);
    setNodes((list) => [created, ...list]);
    setSelectedId(node.id);
    setTypeFilter('全部');
    message.success('服务节点已新增');
  };

  const saveConfig = () => {
    setNodes([...nodes]);
    setLastSavedAt(new Date().toLocaleString('zh-CN', { hour12: false }));
    createOperationAudit({
      module: '服务节点',
      action: '保存服务节点规则',
      targetType: '服务节点',
      after: `${nodes.length}个节点`,
      summary: '服务节点规则已保存，后续任务生成将按当前配置执行'
    });
    message.success('服务节点规则已保存，后续任务生成将按当前配置执行');
  };

  const relatedTaskCount = selectedNode ? tasks.filter((task) => task.nodeId === selectedNode.id && task.status !== '已取消').length : 0;
  const completedTaskCount = selectedNode ? tasks.filter((task) => task.nodeId === selectedNode.id && task.status === '已完成').length : 0;
  const completionRate = relatedTaskCount ? Math.round((completedTaskCount / relatedTaskCount) * 100) : 0;
  const selectedRisk = selectedNode ? getNodeRisk(selectedNode) : undefined;
  const scriptOptions = templates
    .filter((template) => template.channel === selectedNode?.defaultChannel || selectedNode?.defaultChannel !== '短信')
    .map((template) => ({ label: `${template.name} / ${template.channel}`, value: template.id }));

  return (
    <div className="page node-config-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">服务节点配置</h1>
          <div className="page-subtitle">维护自动生成跟进任务的规则，变更后影响后续任务生成。</div>
        </div>
        <Space wrap>
          {lastSavedAt && <Tag color="green">最近保存：{lastSavedAt}</Tag>}
          <Button onClick={saveConfig}>保存配置</Button>
          <Button type="primary" onClick={addNode}>新增节点</Button>
        </Space>
      </div>

      <div className="node-summary-grid">
        <Card>
          <span>服务节点</span>
          <strong>{summary.total}</strong>
          <em>全部规则</em>
        </Card>
        <Card>
          <span>已启用</span>
          <strong>{summary.enabled}</strong>
          <em>{summary.total ? Math.round((summary.enabled / summary.total) * 100) : 0}% 生效</em>
        </Card>
        <Card>
          <span>自动生成任务</span>
          <strong>{summary.auto}</strong>
          <em>无需人工创建</em>
        </Card>
        <Card>
          <span>必须完成</span>
          <strong>{summary.required}</strong>
          <em>影响完成率</em>
        </Card>
        <Card>
          <span>需店长审核</span>
          <strong>{summary.audit}</strong>
          <em>投诉、转交、特殊服务</em>
        </Card>
      </div>

      <div className="node-config-layout">
        <Card
          title="节点清单"
          extra={
            <Space wrap>
              <Select
                value={typeFilter}
                style={{ width: 160 }}
                options={[{ label: '全部类型', value: '全部' }, ...nodeTypes.map((type) => ({ label: type, value: type }))]}
                onChange={setTypeFilter}
              />
              <Input.Search allowClear placeholder="搜索节点" style={{ width: 180 }} onSearch={setKeyword} onChange={(event) => setKeyword(event.target.value)} />
            </Space>
          }
        >
          <div className="node-list">
            {filteredNodes.map((node) => {
              const risk = getNodeRisk(node);
              const taskCount = tasks.filter((task) => task.nodeId === node.id && task.status !== '已取消').length;
              return (
                <button
                  key={node.id}
                  className={`node-list-item ${selectedNode?.id === node.id ? 'active' : ''} ${node.enabled ? '' : 'disabled'}`}
                  onClick={() => setSelectedId(node.id)}
                  type="button"
                >
                  <div>
                    <Typography.Text strong>{node.name}</Typography.Text>
                    <span>{node.type} · {node.defaultChannel}</span>
                  </div>
                  <Space size={6} wrap>
                    <Tag color={risk.color}>{risk.label}</Tag>
                    {taskCount > 0 && <Tag>{taskCount}任务</Tag>}
                  </Space>
                </button>
              );
            })}
            {!filteredNodes.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配的服务节点" />}
          </div>
        </Card>

        <Card
          title={selectedNode ? selectedNode.name : '节点详情'}
          extra={selectedRisk && <Tag color={selectedRisk.color}>{selectedRisk.label}</Tag>}
        >
          {selectedNode ? (
            <div className="node-detail-panel">
              <div className="node-edit-grid">
                <label>
                  <span>节点名称</span>
                  <Input value={selectedNode.name} onChange={(event) => updateNode(selectedNode.id, { name: event.target.value })} />
                </label>
                <label>
                  <span>节点类型</span>
                  <Select
                    value={selectedNode.type}
                    options={nodeTypes.map((type) => ({ label: type, value: type }))}
                    onChange={(type) => updateNode(selectedNode.id, { type })}
                  />
                </label>
                <label className="wide">
                  <span>触发条件</span>
                  <Input.TextArea value={selectedNode.triggerCondition} autoSize={{ minRows: 2, maxRows: 3 }} onChange={(event) => updateNode(selectedNode.id, { triggerCondition: event.target.value })} />
                </label>
                <label>
                  <span>触发天数</span>
                  <InputNumber value={selectedNode.triggerDays || 0} style={{ width: '100%' }} onChange={(value) => updateNode(selectedNode.id, { triggerDays: Number(value || 0) })} />
                </label>
                <label>
                  <span>提醒时间</span>
                  <Input value={selectedNode.remindTime} onChange={(event) => updateNode(selectedNode.id, { remindTime: event.target.value })} />
                </label>
                <label>
                  <span>默认渠道</span>
                  <Select
                    value={selectedNode.defaultChannel}
                    options={channelOptions.map((channel) => ({ label: channel, value: channel }))}
                    onChange={(defaultChannel) => updateNode(selectedNode.id, { defaultChannel })}
                  />
                </label>
                <label>
                  <span>绑定话术</span>
                  <Select
                    allowClear
                    value={selectedNode.scriptTemplateId}
                    options={scriptOptions}
                    placeholder="选择模板"
                    onChange={(scriptTemplateId) => updateNode(selectedNode.id, { scriptTemplateId })}
                  />
                </label>
              </div>

              <div className="node-switch-grid">
                {[
                  { key: 'enabled', label: '启用节点', desc: '关闭后不再进入新任务生成' },
                  { key: 'autoGenerateTask', label: '自动生成任务', desc: '按触发条件自动进入销售待办' },
                  { key: 'required', label: '必须完成', desc: '计入节点完成率和逾期督办' },
                  { key: 'allowSkip', label: '允许销售跳过', desc: '跳过时仍需留下原因' },
                  { key: 'needManagerAudit', label: '店长审核', desc: '完成或跳过需要店长确认' },
                  { key: 'needAiSuggestion', label: '生成AI建议', desc: '任务卡展示行动建议和依据' }
                ].map((item) => (
                  <div className="node-switch-item" key={item.key}>
                    <div>
                      <strong>{item.label}</strong>
                      <span>{item.desc}</span>
                    </div>
                    <Switch checked={Boolean(selectedNode[item.key as keyof FollowNode])} onChange={(checked) => updateNode(selectedNode.id, { [item.key]: checked } as Partial<FollowNode>)} />
                  </div>
                ))}
              </div>

              <div className="node-impact-card">
                <div>
                  <Typography.Text type="secondary">当前任务影响</Typography.Text>
                  <Typography.Title level={4}>{relatedTaskCount} 个任务</Typography.Title>
                  <span className="small-text muted">已完成 {completedTaskCount} 个，完成率 {completionRate}%</span>
                </div>
                <Progress type="circle" percent={completionRate} size={82} strokeColor="#b42318" />
              </div>
            </div>
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="请选择一个服务节点" />
          )}
        </Card>
      </div>
    </div>
  );
}
