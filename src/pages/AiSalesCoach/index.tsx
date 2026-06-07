import { Alert, Button, Card, Descriptions, Empty, Input, List, Modal, Progress, Skeleton, Space, Steps, Table, Tabs, Tag, Typography, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import CustomerValueTags from '../../components/CustomerValueTags';
import MetricCard from '../../components/MetricCard';
import PageErrorState from '../../components/PageErrorState';
import StatusBadge from '../../components/StatusBadge';
import { aiCoachService } from '../../services/aiCoachService';
import { communicationService, CommunicationContextData } from '../../services/communicationService';
import { listTasksForLookup } from '../../services/lookupService';
import { scriptTemplateService } from '../../services/scriptTemplateService';
import { useAuthStore } from '../../store/authStore';
import { CustomizedTrainingTask, FollowTask, NodeCompletionMetric, SalesActionReview, SalesCapabilityProfile, ScriptTemplate, TrainingScenario } from '../../types';
import { generateAiSuggestion } from '../../utils/aiSuggestion';
import { formatDateTime } from '../../utils/date';
import { formatMoneyByRole } from '../../utils/fieldAccess';
import { formatPriority } from '../../utils/taskDisplay';
import { getCustomerValueSummary } from '../../utils/vip';
import './AiSalesCoach.less';

type CoachSummary = Awaited<ReturnType<typeof aiCoachService.getCoachSummary>>;

const rhythmColor = {
  正常: 'green',
  偏慢: 'orange',
  偏快: 'blue',
  停滞: 'red'
} as const;

const reviewStatusColor = {
  待复核: 'orange',
  已复核: 'green',
  需申诉处理: 'red',
  已作废: 'default'
} as const;

const appealStatusColor = {
  未申诉: 'default',
  申诉中: 'red',
  申诉通过: 'green',
  申诉驳回: 'orange'
} as const;

interface TrainingSession {
  scenarioId: string;
  draft: string;
  submitted: boolean;
  score?: number;
  feedback?: string[];
}

interface WeeklyTrainingPlanItem {
  id: string;
  salesName: string;
  focus: string;
  action: string;
  scenarioId?: string;
}

const emptyCommunicationContext: CommunicationContextData = {
  customers: [],
  users: [],
  stores: [],
  wecomMessages: [],
  ticNoteRecords: [],
  conversationAnalysisResults: [],
  smsSendRecords: [],
  smsTemplates: [],
  interactions: [],
  posOrders: [],
  knowledgeItems: [],
  memberships: [],
  paymentOrders: [],
  smsConsents: [],
  followNodes: [],
  syncLogs: []
};

export default function AiSalesCoach() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const currentUser = useAuthStore((state) => state.currentUser);
  const currentStoreId = useAuthStore((state) => state.currentStoreId);
  const stores = useAuthStore((state) => state.stores);
  const [reviews, setReviews] = useState<SalesActionReview[]>([]);
  const [profiles, setProfiles] = useState<SalesCapabilityProfile[]>([]);
  const [scenarios, setScenarios] = useState<TrainingScenario[]>([]);
  const [customTrainingTasks, setCustomTrainingTasks] = useState<CustomizedTrainingTask[]>([]);
  const [nodeMetrics, setNodeMetrics] = useState<NodeCompletionMetric[]>([]);
  const [summary, setSummary] = useState<CoachSummary | null>(null);
  const [selectedReviewId, setSelectedReviewId] = useState<string>();
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>();
  const [activeTab, setActiveTab] = useState(() => (searchParams.get('tab') === 'custom' ? 'custom' : 'reviews'));
  const [trainingSession, setTrainingSession] = useState<TrainingSession | null>(null);
  const [completedTrainingCount, setCompletedTrainingCount] = useState(0);
  const [weeklyTrainingPlan, setWeeklyTrainingPlan] = useState<WeeklyTrainingPlanItem[]>([]);
  const [communicationContext, setCommunicationContext] = useState<CommunicationContextData>(emptyCommunicationContext);
  const [tasks, setTasks] = useState<FollowTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setReviews([]);
    setProfiles([]);
    setCustomTrainingTasks([]);
    try {
      const [reviewData, profileData, scenarioData, metricData, summaryData, customTrainingData, communicationData, taskData] = await Promise.all([
        aiCoachService.getSalesActionReviews(),
        aiCoachService.getSalesCapabilityProfiles(),
        aiCoachService.getTrainingScenarios(),
        aiCoachService.getNodeCompletionMetrics(),
        aiCoachService.getCoachSummary(),
        aiCoachService.getCustomizedTrainingTasks(),
        communicationService.getCommunicationContext(),
        listTasksForLookup()
      ]);
      setReviews(reviewData);
      setProfiles(profileData);
      setScenarios(scenarioData);
      setNodeMetrics(metricData);
      setSummary(summaryData);
      setCustomTrainingTasks(customTrainingData);
      setCommunicationContext(communicationData);
      setTasks(taskData);
      setSelectedReviewId((current) => reviewData.some((item) => item.id === current) ? current : reviewData[0]?.id);
      setSelectedScenarioId((current) => scenarioData.some((item) => item.id === current) ? current : scenarioData[0]?.id);
    } catch (error) {
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [currentUser?.id, load]);

  useEffect(() => {
    const tab = searchParams.get('tab');
    if (tab === 'custom' || tab === 'training' || tab === 'reviews') setActiveTab(tab);
  }, [searchParams]);

  const selectedReview = useMemo(
    () => reviews.find((review) => review.id === selectedReviewId) || reviews[0],
    [reviews, selectedReviewId]
  );
  const selectedScenario = useMemo(
    () => scenarios.find((scenario) => scenario.id === selectedScenarioId) || scenarios[0],
    [scenarios, selectedScenarioId]
  );
  const visibleCustomerIds = useMemo(() => new Set(reviews.map((review) => review.customerId)), [reviews]);
  const adviceCustomers = useMemo(
    () =>
      communicationContext.customers
        .filter((customer) => visibleCustomerIds.has(customer.id))
        .slice(0, 6)
        .map((customer) => ({
          customer,
          suggestion: generateAiSuggestion(
            customer,
            communicationContext.posOrders,
            communicationContext.interactions,
            communicationContext.ticNoteRecords,
            communicationContext.knowledgeItems,
            tasks.find((task) => task.customerId === customer.id && task.status !== '已完成' && task.status !== '已取消'),
            communicationContext.memberships,
            communicationContext.paymentOrders,
            communicationContext.smsConsents
          )
        })),
    [communicationContext, tasks, visibleCustomerIds]
  );
  const channelStats = useMemo(() => {
    const total = reviews.length || 1;
    return ['企业微信', '电话', '短信', 'TicNote听记'].map((channel) => {
      const list = reviews.filter((review) => review.channel === channel);
      const avg = list.length ? Math.round(list.reduce((sum, item) => sum + item.score, 0) / list.length) : 0;
      return { channel, count: list.length, percent: Math.round((list.length / total) * 100), avg };
    });
  }, [reviews]);
  const bestChannel = useMemo(() => [...channelStats].sort((a, b) => b.avg - a.avg)[0], [channelStats]);
  const rhythmRows = useMemo(
    () =>
      adviceCustomers.slice(0, 5).map(({ customer, suggestion }) => ({
        customer,
        suggestion,
        task: tasks.find((task) => task.customerId === customer.id && task.status !== '已取消')
      })),
    [adviceCustomers, tasks]
  );
  const highRiskAdvice = useMemo(
    () =>
      adviceCustomers
        .filter(({ customer, suggestion }) => customer.riskLevel !== '低风险' || suggestion.rhythmStatus !== '正常' || suggestion.managerIntervention)
        .slice(0, 4),
    [adviceCustomers]
  );
  const canReviewSelected = Boolean(selectedReview && currentUser && (
    ['boss', 'admin', 'system_admin'].includes(currentUser.role) ||
    (currentUser.role === 'store_manager' && currentUser.storeId === selectedReview.storeId)
  ));
  const canAppealSelected = Boolean(selectedReview && currentUser?.role === 'sales' && currentUser.id === selectedReview.salesId && selectedReview.reviewStatus !== '已作废');

  const reviewColumns: ColumnsType<SalesActionReview> = [
    {
      title: '销售/客户',
      width: 150,
      render: (_, record) => {
        const sales = communicationContext.users.find((item) => item.id === record.salesId);
        const customer = communicationContext.customers.find((item) => item.id === record.customerId);
        return (
          <Space direction="vertical" size={2}>
            <Typography.Text strong>{sales?.name}</Typography.Text>
            <span className="small-text muted">{customer?.name}</span>
          </Space>
        );
      }
    },
    { title: '节点', dataIndex: 'nodeName', ellipsis: true },
    {
      title: '沟通来源',
      width: 120,
      render: (_, record) => <Tag color={record.channel === 'TicNote听记' || record.channel === '电话' ? 'red' : record.channel === '短信' ? 'orange' : 'blue'}>{record.channel}</Tag>
    },
    {
      title: '做了什么',
      dataIndex: 'actionSummary',
      ellipsis: true
    },
    {
      title: '怎么做',
      dataIndex: 'how',
      ellipsis: true
    },
    {
      title: '评分',
      width: 120,
      render: (_, record) => <Progress percent={record.score} size="small" status={record.score < 75 ? 'exception' : 'normal'} />
    },
    {
      title: 'AI结论',
      width: 110,
      render: (_, record) => <Tag color={record.score >= 80 ? 'green' : record.score >= 70 ? 'orange' : 'red'}>{record.score >= 80 ? '可复用' : record.score >= 70 ? '需训练' : '重点辅导'}</Tag>
    },
    {
      title: '复核',
      width: 110,
      render: (_, record) => <Tag color={reviewStatusColor[record.reviewStatus || '待复核']}>{record.reviewStatus || '待复核'}</Tag>
    }
  ];

  const nodeColumns: ColumnsType<NodeCompletionMetric> = [
    { title: '服务节点', dataIndex: 'nodeName', ellipsis: true },
    { title: '类型', dataIndex: 'nodeType', render: (value) => <Tag>{value}</Tag> },
    { title: '应完成', dataIndex: 'dueCount' },
    { title: '已完成', dataIndex: 'completedCount' },
    { title: '逾期', dataIndex: 'overdueCount', render: (value) => <Tag color={value > 0 ? 'red' : 'green'}>{value}</Tag> },
    { title: '完成率', dataIndex: 'completionRate', render: (value) => <Progress percent={value} size="small" /> }
  ];

  const kpis = [
    { title: '已评估跟进', value: summary?.reviewCount || 0 },
    { title: 'AI平均评分', value: summary?.avgScore || 0 },
    { title: '低分需辅导', value: summary?.lowScore || 0 },
    { title: '待训练销售', value: summary?.trainingSalesCount || 0 },
    { title: '训练场景', value: summary?.activeScenarios || 0 }
  ];
  const currentStore = stores.find((store) => store.id === currentStoreId || store.id === currentUser?.storeId);
  const scopeLabel = currentUser?.role === 'sales'
    ? `我的记录 · ${currentUser.name}`
    : currentUser?.role === 'store_manager'
      ? `本店销售 · ${currentStore?.name || '当前门店'}`
      : ['boss', 'admin', 'system_admin'].includes(currentUser?.role || '')
        ? '全集团销售'
        : '当前权限范围';

  const pushReview = () => {
    message.success('复盘已推送给销售');
  };

  const updateTags = () => {
    message.success('客户标签已更新');
  };

  const handleReviewAction = async (decision: 'approve' | 'void' | 'needs_appeal_handling') => {
    if (!selectedReview) return;
    const commentMap = {
      approve: '人工复核通过，可用于销售训练和管理复盘。',
      void: '评估样本证据不足，暂不用于绩效判断。',
      needs_appeal_handling: '评估结论需要补充沟通证据后再处理。'
    };
    try {
      await aiCoachService.reviewSalesActionReview(selectedReview.id, { decision, comment: commentMap[decision] });
      message.success('跟进评估复核状态已更新');
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '跟进评估复核失败');
    }
  };

  const handleAppeal = () => {
    if (!selectedReview) return;
    let reason = '我认为本次跟进评估没有完整参考客户回应、TicNote/企微证据或实际跟进背景，请店长复核。';
    Modal.confirm({
      title: '提交跟进评估申诉',
      content: (
        <Space direction="vertical" style={{ width: '100%' }}>
          <Typography.Text type="secondary">申诉后该报告会进入“需申诉处理”，店长或管理员复核前不建议用于绩效扣分。</Typography.Text>
          <Input.TextArea defaultValue={reason} rows={4} onChange={(event) => { reason = event.target.value; }} />
        </Space>
      ),
      okText: '提交申诉',
      cancelText: '取消',
      onOk: async () => {
        await aiCoachService.appealSalesActionReview(selectedReview.id, reason);
        message.success('申诉已提交');
        await load();
      }
    });
  };

  const handleResolveAppeal = async (decision: 'approve' | 'reject') => {
    if (!selectedReview) return;
    try {
      await aiCoachService.resolveSalesActionReviewAppeal(selectedReview.id, {
        decision,
        comment: decision === 'approve' ? '申诉通过，已按补充证据修正评估结论。' : '申诉驳回，原评估结论维持。'
      });
      message.success('申诉处理完成');
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '申诉处理失败');
    }
  };

  const generateWeeklyTrainingPlan = () => {
    const planFromProfiles = profiles.flatMap((profile, profileIndex) =>
      profile.weaknesses.slice(0, 2).map((weakness, weaknessIndex) => {
        const scenario = scenarios[(profileIndex + weaknessIndex) % Math.max(1, scenarios.length)];
        return {
          id: `weekly-plan-${profile.salesId}-${weaknessIndex}`,
          salesName: profile.salesName,
          focus: weakness,
          action: profile.aiTrainingPlan[weaknessIndex] || '完成一次AI陪练，并将通过话术沉淀为模板草稿',
          scenarioId: scenario?.id
        };
      })
    );
    const plan = planFromProfiles.slice(0, 8);
    setWeeklyTrainingPlan(plan);
    setActiveTab('training');
    message[plan.length ? 'success' : 'warning'](plan.length ? `已生成${plan.length}条本周训练安排` : '当前暂无可生成的训练安排');
  };

  const syncScenarioToTemplate = async () => {
    if (!selectedScenario) return;
    const template: ScriptTemplate = {
      id: `tpl-training-${Date.now()}`,
      name: `训练话术-${selectedScenario.name}`,
      vipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户'],
      channel: '企业微信',
      content: selectedScenario.recommendedScript,
      variables: ['客户名', '销售名', '门店名', 'VIP等级'],
      allowSalesEdit: true,
      needManagerAudit: true,
      enabled: false,
      usageCount: 0,
      replyRate: 0,
      updatedAt: new Date().toISOString().slice(0, 19).replace('T', ' ')
    };
    await scriptTemplateService.createTemplate(template);
    message.success('已创建话术模板草稿，需店长审核后启用');
  };

  const startTraining = () => {
    if (!selectedScenario) {
      message.warning('请先选择训练场景');
      return;
    }
    setTrainingSession({
      scenarioId: selectedScenario.id,
      draft: selectedScenario.recommendedScript,
      submitted: false
    });
  };

  const startCustomTraining = (task: CustomizedTrainingTask) => {
    setSelectedScenarioId(task.scenarioId);
    setTrainingSession({
      scenarioId: task.scenarioId,
      draft: task.recommendedScript,
      submitted: false
    });
    setActiveTab('training');
  };

  const submitTraining = () => {
    if (!trainingSession || !selectedScenario) return;
    if (!trainingSession.draft.trim()) {
      message.warning('请先输入销售回复');
      return;
    }
    const text = trainingSession.draft;
    const score =
      58 +
      (text.includes('体验') || text.includes('用餐') ? 8 : 0) +
      (text.includes('权益') || text.includes('会员') ? 8 : 0) +
      (text.includes('安排') || text.includes('留座') ? 8 : 0) +
      (text.includes('下次') || text.includes('联系') || text.includes('时间') ? 8 : 0) +
      Math.min(10, Math.floor(text.length / 18));
    const feedback = [
      text.includes('体验') || text.includes('用餐') ? '已从客户体验切入，开场较自然。' : '建议先确认最近一次用餐体验，再进入服务动作。',
      text.includes('权益') || text.includes('会员') ? '已提到会员权益，续费价值表达清楚。' : '需要补充客户能得到的具体权益，不要只说到期。',
      text.includes('安排') || text.includes('留座') ? '已给出服务安排，客户下一步更容易回应。' : '建议增加“我帮您提前安排座位/券包/支付链接”的动作。',
      text.includes('优惠') && !text.includes('体验') ? '不建议一开始只强调优惠，容易变成促销。' : '表达节奏可控，没有明显强营销。'
    ];
    setTrainingSession({
      ...trainingSession,
      submitted: true,
      score: Math.min(96, score),
      feedback
    });
  };

  const finishTraining = () => {
    setCompletedTrainingCount((value) => value + 1);
    setTrainingSession(null);
    message.success('训练已完成，结果已计入本周训练记录');
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">AI销售教练</h1>
          <div className="page-subtitle">评估销售做了什么、怎么做、为什么要这样做，并生成训练建议。</div>
          <Space size={8} wrap className="coach-scope-line">
            <Tag color={currentUser?.role === 'sales' ? 'blue' : 'red'}>数据范围：{scopeLabel}</Tag>
            <span>{profiles.length}名销售 / {reviews.length}条跟进评估记录</span>
          </Space>
        </div>
        <Space>
          <Button onClick={pushReview}>推送今日复盘</Button>
          <Button type="primary" onClick={generateWeeklyTrainingPlan}>生成训练计划</Button>
        </Space>
      </div>

      {loading ? (
        <Card>
          <Skeleton active paragraph={{ rows: 10 }} />
        </Card>
      ) : loadError ? (
        <PageErrorState error={loadError} onRetry={() => void load()} />
      ) : (
        <div className="coach-kpi-grid">
          {kpis.map((item) => (
            <MetricCard key={item.title} title={item.title} value={item.value} trend={item.title === '低分需辅导' ? 'down' : 'up'} />
          ))}
          <MetricCard title="本次已训练" value={completedTrainingCount} trend="up" />
        </div>
      )}

      {!loading && !loadError && weeklyTrainingPlan.length > 0 && (
        <Card title="本周训练计划" className="coach-plan-card">
          <List
            size="small"
            dataSource={weeklyTrainingPlan}
            renderItem={(item) => (
              <List.Item
                actions={[
                  <Button
                    key="start"
                    size="small"
                    type="primary"
                    onClick={() => {
                      if (item.scenarioId) setSelectedScenarioId(item.scenarioId);
                      setActiveTab('training');
                    }}
                  >
                    去训练
                  </Button>
                ]}
              >
                <List.Item.Meta
                  title={`${item.salesName}：${item.focus}`}
                  description={item.action}
                />
              </List.Item>
            )}
          />
        </Card>
      )}

      {!loading && !loadError && <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: 'reviews',
            label: '跟进评估',
            children: (
              <div className="coach-main-grid">
                <Card className="coach-table-card" title="销售跟进记录评估" extra={<Tag color="blue">选择记录查看依据</Tag>}>
                  <Table
                    rowKey="id"
                    size="small"
                    columns={reviewColumns}
                    dataSource={reviews}
                    pagination={{ pageSize: 6 }}
                    rowClassName={(record) => (record.id === selectedReview?.id ? 'selected-review-row' : '')}
                    onRow={(record) => ({ onClick: () => setSelectedReviewId(record.id) })}
                    scroll={{ x: 980 }}
                  />
                </Card>

                <Card className="coach-report-card" title="AI跟进评估报告">
                  {selectedReview ? (
                    <Space direction="vertical" size={14} style={{ width: '100%' }}>
                      <div className="coach-review-summary">
                        <div className="coach-score-ring">{selectedReview.score}</div>
                        <Descriptions size="small" column={1}>
                          <Descriptions.Item label="节点">{selectedReview.nodeName}</Descriptions.Item>
                          <Descriptions.Item label="渠道">{selectedReview.channel}</Descriptions.Item>
                          <Descriptions.Item label="动作">{selectedReview.actionType}</Descriptions.Item>
                          <Descriptions.Item label="时间">{formatDateTime(selectedReview.createdAt)}</Descriptions.Item>
                          <Descriptions.Item label="复核状态">
                            <Space wrap>
                              <Tag color={reviewStatusColor[selectedReview.reviewStatus || '待复核']}>{selectedReview.reviewStatus || '待复核'}</Tag>
                              <Tag color={appealStatusColor[selectedReview.appealStatus || '未申诉']}>{selectedReview.appealStatus || '未申诉'}</Tag>
                            </Space>
                          </Descriptions.Item>
                        </Descriptions>
                      </div>
                      <Descriptions className="coach-report-descriptions" size="small" column={2} bordered>
                        <Descriptions.Item label="评分标尺">{selectedReview.rubricVersion}</Descriptions.Item>
                        <Descriptions.Item label="模型版本">{selectedReview.modelVersion}</Descriptions.Item>
                        <Descriptions.Item label="置信度">{selectedReview.confidence}%</Descriptions.Item>
                        <Descriptions.Item label="证据范围">{selectedReview.evidenceTimeRange || '-'}</Descriptions.Item>
                        <Descriptions.Item label="复核说明" span={2}>{selectedReview.reviewComment || '待人工复核后确认是否用于绩效和训练。'}</Descriptions.Item>
                        {selectedReview.appealReason && <Descriptions.Item label="申诉原因" span={2}>{selectedReview.appealReason}</Descriptions.Item>}
                      </Descriptions>
                      <div className="coach-why-box">
                        <Typography.Text strong>为什么AI建议这样做</Typography.Text>
                        <Typography.Paragraph style={{ margin: '8px 0 0' }}>{selectedReview.why}</Typography.Paragraph>
                      </div>
                      <Descriptions className="coach-report-descriptions" size="small" column={1} bordered>
                        <Descriptions.Item label="销售做了什么">{selectedReview.actionSummary}</Descriptions.Item>
                        <Descriptions.Item label="销售怎么做">{selectedReview.how}</Descriptions.Item>
                        <Descriptions.Item label="AI建议">{selectedReview.aiAdvice}</Descriptions.Item>
                      </Descriptions>
                      <div className="coach-evidence-box">
                        <Typography.Text strong>评估证据链</Typography.Text>
                        <div className="coach-evidence-grid">
                          <div>
                            <span>行为证据</span>
                            <p>{selectedReview.actionSummary}</p>
                          </div>
                          <div>
                            <span>问题证据</span>
                            <p>{selectedReview.problems[0]?.evidence || selectedReview.how}</p>
                          </div>
                          <div>
                            <span>训练方向</span>
                            <p>{selectedReview.suggestions[0]?.detail || selectedReview.aiAdvice}</p>
                          </div>
                        </div>
                      </div>
                      <div className="coach-dimension-list">
                        {selectedReview.dimensions.map((dimension) => (
                          <div className="coach-dimension-row" key={dimension.key}>
                            <span>{dimension.label}</span>
                            <Progress percent={dimension.score} size="small" />
                            <b>{dimension.score}</b>
                          </div>
                        ))}
                      </div>
                      {selectedReview.problems.length > 0 && (
                        <Alert
                          type="warning"
                          showIcon
                          message="需要辅导的问题"
                          description={selectedReview.problems.map((item) => `${item.title}：${item.evidence}`).join('；')}
                        />
                      )}
                      <Space wrap>
                        {selectedReview.suggestions.map((item) => <Tag color="red" key={item.title}>{item.title}</Tag>)}
                        {selectedReview.citedKnowledgeIds.map((id) => <Tag key={id}>{id}</Tag>)}
                      </Space>
                      <Space wrap>
                        <Button type="primary" onClick={pushReview}>推送给销售复盘</Button>
                        <Button onClick={updateTags}>更新客户标签</Button>
                        {canReviewSelected && <Button onClick={() => void handleReviewAction('approve')}>复核通过</Button>}
                        {canReviewSelected && <Button danger onClick={() => void handleReviewAction('void')}>标记作废</Button>}
                        {canReviewSelected && selectedReview.appealStatus === '申诉中' && <Button onClick={() => void handleResolveAppeal('approve')}>申诉通过</Button>}
                        {canReviewSelected && selectedReview.appealStatus === '申诉中' && <Button onClick={() => void handleResolveAppeal('reject')}>申诉驳回</Button>}
                        {canAppealSelected && <Button onClick={handleAppeal}>提交申诉</Button>}
                        <Button onClick={() => {
                          setSelectedScenarioId(selectedReview.trainingScenarioId);
                          setTrainingSession(null);
                          setActiveTab('training');
                        }}>安排训练</Button>
                      </Space>
                    </Space>
                  ) : (
                    <Empty description="暂无跟进评估记录" />
                  )}
                </Card>
              </div>
            )
          },
          {
            key: 'advice',
            label: '销售建议看板',
            children: (
              <div className="coach-advice-layout">
                <Card title="沟通方式分析" extra={<Tag color="blue">按跟进评估记录计算</Tag>}>
                  <div className="coach-channel-grid">
                    {channelStats.map((item) => (
                      <div className="coach-channel-card" key={item.channel}>
                        <span>{item.channel}</span>
                        <strong>{item.percent}%</strong>
                        <em>{item.count}条 / AI均分 {item.avg || '-'}</em>
                      </div>
                    ))}
                  </div>
                  <div className="coach-inline-advice">
                    <span>AI建议</span>
                    <strong>
                      {bestChannel?.avg
                        ? `${bestChannel.channel}优先`
                        : '先补齐沟通记录'}
                    </strong>
                    <p>
                      {bestChannel?.avg
                        ? `${bestChannel.channel}当前AI均分最高，可作为意向客户优先渠道；低分渠道需要复盘话术和下一步闭环。`
                        : '暂无足够跟进评估记录，先补齐企微、电话、短信和TicNote记录。'}
                    </p>
                  </div>
                </Card>

                <Card title="跟进节奏分析" extra={<Tag color="orange">节点偏差</Tag>}>
                  <div className="coach-rhythm-list">
                    {rhythmRows.map(({ customer, suggestion, task }) => (
                      <div className="coach-rhythm-row" key={customer.id}>
                        <div>
                          <Typography.Text strong>{customer.name}</Typography.Text>
                          <div className="small-text muted">{task?.source || '客户维护'} / {task ? formatDateTime(task.dueAt) : '无待办'}</div>
                        </div>
                        <Tag color={rhythmColor[suggestion.rhythmStatus]}>{suggestion.rhythmStatus}</Tag>
                        <Typography.Paragraph ellipsis={{ rows: 1 }}>{suggestion.nextAction}</Typography.Paragraph>
                      </div>
                    ))}
                  </div>
                </Card>

                <Card title="客户风险预警" extra={<Tag color="red">需要介入</Tag>}>
                  <div className="coach-risk-grid">
                    {highRiskAdvice.length ? highRiskAdvice.map(({ customer, suggestion }) => (
                      <div className="coach-risk-card" key={customer.id}>
                        <Space wrap>
                          <Typography.Text strong>{customer.name}</Typography.Text>
                          <Tag color={customer.riskLevel === '高风险' ? 'red' : 'orange'}>{customer.riskLevel}</Tag>
                          <CustomerValueTags customer={customer} compact />
                        </Space>
                        <Typography.Paragraph ellipsis={{ rows: 2 }}>{suggestion.riskJudgement}</Typography.Paragraph>
                        <div className="small-text muted">建议：{suggestion.nextAction}</div>
                      </div>
                    )) : <Empty description="当前暂无高风险建议" />}
                  </div>
                </Card>

                <Card title="个性化沟通建议" extra={<Tag color="green">给销售可直接执行</Tag>}>
                  <div className="coach-personal-grid">
                    {adviceCustomers.slice(0, 4).map(({ customer, suggestion }) => (
                      <div className="coach-personal-card" key={customer.id}>
                        <div className="coach-profile-head">
                          <div>
                            <Typography.Text strong>{customer.name}</Typography.Text>
                            <div className="small-text muted">{getCustomerValueSummary(customer)} / 累计{formatMoneyByRole(customer.totalSpend, currentUser)}</div>
                          </div>
                          <Tag color={suggestion.recommendedChannel === '电话' ? 'red' : suggestion.recommendedChannel === '短信' ? 'orange' : 'blue'}>
                            {suggestion.recommendedChannel}
                          </Tag>
                        </div>
                        <Descriptions size="small" column={1}>
                          <Descriptions.Item label="最佳时机">{suggestion.bestContactTime}</Descriptions.Item>
                          <Descriptions.Item label="沟通主题">{suggestion.communicationTopic}</Descriptions.Item>
                          <Descriptions.Item label="目标">{suggestion.conversionGoal}</Descriptions.Item>
                        </Descriptions>
                        <Typography.Paragraph ellipsis={{ rows: 2 }} className="small-text">
                          话术：{suggestion.recommendedScript}
                        </Typography.Paragraph>
                        <Space wrap size={[6, 6]}>
                          {suggestion.attentionPoints.slice(0, 3).map((item) => <Tag color="red" key={item}>{item}</Tag>)}
                        </Space>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
            )
          },
          {
            key: 'capability',
            label: '销售能力画像',
            children: (
              <div className="coach-section-grid">
                {profiles.map((profile) => (
                  <div className="coach-profile-card" key={profile.salesId}>
                    <div className="coach-profile-head">
                      <div>
                        <Typography.Text strong>{profile.salesName}</Typography.Text>
                        <div className="small-text muted">已评估 {profile.reviewCount} 条</div>
                      </div>
                      <StatusBadge status={profile.totalScore >= 80 ? '低风险' : profile.totalScore >= 70 ? '中风险' : '高风险'} />
                    </div>
                    <Progress percent={profile.totalScore} strokeColor={profile.totalScore >= 80 ? '#12b76a' : '#b42318'} />
                    <div className="coach-dimension-list" style={{ marginTop: 12 }}>
                      {profile.dimensions.map((dimension) => (
                        <div className="coach-dimension-row" key={dimension.key}>
                          <span>{dimension.label}</span>
                          <Progress percent={dimension.score} size="small" />
                          <b>{dimension.score}</b>
                        </div>
                      ))}
                    </div>
                    <Space wrap style={{ marginTop: 12 }}>
                      {profile.strengths.map((item) => <Tag color="green" key={item}>{item}</Tag>)}
                      {profile.weaknesses.map((item) => <Tag color="orange" key={item}>{item}</Tag>)}
                    </Space>
                    <List
                      size="small"
                      header={<Typography.Text strong>AI训练建议</Typography.Text>}
                      dataSource={profile.aiTrainingPlan}
                      renderItem={(item) => <List.Item>{item}</List.Item>}
                    />
                  </div>
                ))}
              </div>
            )
          },
          {
            key: 'nodes',
            label: '节点完成率',
            children: (
              <Card title="跟进节点完成率与短板">
                <Table rowKey="nodeId" size="small" columns={nodeColumns} dataSource={nodeMetrics} pagination={{ pageSize: 6 }} />
              </Card>
            )
          },
          {
            key: 'custom',
            label: '定制训练',
            children: (
              <div className="coach-section-grid">
                {customTrainingTasks.map((task) => (
                  <div className="coach-custom-card" key={task.id}>
                    <Space direction="vertical" size={10} style={{ width: '100%' }}>
                      <Space wrap>
                        <Tag color={task.priority === '高' ? 'red' : task.priority === '中' ? 'orange' : 'blue'}>{formatPriority(task.priority)}</Tag>
                        <Typography.Text strong>{task.title}</Typography.Text>
                      </Space>
                      <div className="coach-custom-context">
                        <span>客户画像</span>
                        <p>{task.customerContext}</p>
                      </div>
                      <div className="coach-custom-context">
                        <span>销售短板</span>
                        <p>{task.salesWeakness}</p>
                      </div>
                      <div className="coach-custom-context">
                        <span>训练目标</span>
                        <p>{task.trainingGoal}</p>
                      </div>
                      <Space wrap>
                        {task.scoreDimensions.map((item) => <Tag key={item}>{item}</Tag>)}
                      </Space>
                      <Space>
                        <Button type="primary" onClick={() => startCustomTraining(task)}>开始定制训练</Button>
                        <Button onClick={() => navigate(`/customers/${task.customerId}`)}>客户详情</Button>
                      </Space>
                    </Space>
                  </div>
                ))}
                {!customTrainingTasks.length && <Empty description="暂无定制训练任务" />}
              </div>
            )
          },
          {
            key: 'training',
            label: '训练场景',
            children: (
              <div className="coach-main-grid">
                <Card title="训练场景库">
                  <Space direction="vertical" size={10} style={{ width: '100%' }}>
                    {scenarios.map((scenario) => (
                      <div
                        className={`coach-scenario-card ${scenario.id === selectedScenario?.id ? 'active' : ''}`}
                        key={scenario.id}
                        onClick={() => setSelectedScenarioId(scenario.id)}
                      >
                        <Space wrap>
                          <Typography.Text strong>{scenario.name}</Typography.Text>
                          <Tag>{scenario.category}</Tag>
                          <Tag color={scenario.difficulty === '高级' ? 'red' : scenario.difficulty === '中级' ? 'orange' : 'green'}>{scenario.difficulty}</Tag>
                        </Space>
                        <Typography.Paragraph className="small-text muted" ellipsis={{ rows: 2 }} style={{ margin: '6px 0 0' }}>
                          {scenario.target}
                        </Typography.Paragraph>
                      </div>
                    ))}
                  </Space>
                </Card>
                <Card title="AI助手训练台">
                  {selectedScenario ? (
                    <Space direction="vertical" size={14} style={{ width: '100%' }}>
                      <div className="coach-training-brief">
                        <span>训练开场</span>
                        <strong>{selectedScenario.opening}</strong>
                        <p>{selectedScenario.target}</p>
                      </div>
                      {trainingSession?.scenarioId === selectedScenario.id ? (
                        <div className="coach-training-console">
                          <Steps
                            size="small"
                            current={trainingSession.submitted ? 1 : 0}
                            items={[
                              { title: '销售作答' },
                              { title: 'AI评分' },
                              { title: '沉淀模板' }
                            ]}
                          />
                          <Card size="small" title="销售回复练习">
                            <Input.TextArea
                              rows={6}
                              value={trainingSession.draft}
                              onChange={(event) => setTrainingSession({ ...trainingSession, draft: event.target.value })}
                              placeholder="输入销售准备对客户说的话"
                            />
                          </Card>
                          {trainingSession.submitted && (
                            <div className="coach-training-result">
                              <div className="coach-score-ring small">{trainingSession.score}</div>
                              <div>
                                <Typography.Text strong>AI训练反馈</Typography.Text>
                                <List
                                  size="small"
                                  dataSource={trainingSession.feedback}
                                  renderItem={(item) => <List.Item>{item}</List.Item>}
                                />
                              </div>
                            </div>
                          )}
                          <Space wrap>
                            {!trainingSession.submitted ? (
                              <Button type="primary" onClick={submitTraining}>提交给AI评分</Button>
                            ) : (
                              <Button type="primary" onClick={finishTraining}>完成训练</Button>
                            )}
                            <Button onClick={() => setTrainingSession(null)}>退出训练</Button>
                          </Space>
                        </div>
                      ) : (
                        <>
                          <Descriptions size="small" column={1} bordered>
                            <Descriptions.Item label="推荐开场">{selectedScenario.recommendedScript}</Descriptions.Item>
                            <Descriptions.Item label="训练目标">{selectedScenario.target}</Descriptions.Item>
                            <Descriptions.Item label="评分维度">
                              <Space wrap>{selectedScenario.scoreDimensions.map((item) => <Tag key={item}>{item}</Tag>)}</Space>
                            </Descriptions.Item>
                          </Descriptions>
                          <div className="responsive-grid">
                            <div className="section-card">
                              <Typography.Text type="secondary" className="small-text">AI陪练要点</Typography.Text>
                              <Typography.Paragraph style={{ margin: '8px 0 0' }}>
                                先确认客户最近体验，再引用客户画像，最后给一个低摩擦下一步动作。
                              </Typography.Paragraph>
                            </div>
                            <div className="section-card">
                              <Typography.Text type="secondary" className="small-text">训练后沉淀</Typography.Text>
                              <Space wrap style={{ marginTop: 8 }}>
                                <Tag color="blue">客户标签</Tag>
                                <Tag color="green">话术模板</Tag>
                                <Tag color="purple">SOP知识</Tag>
                              </Space>
                            </div>
                          </div>
                          <Space>
                            <Button type="primary" onClick={startTraining}>开始训练</Button>
                            <Button onClick={syncScenarioToTemplate}>同步到话术模板</Button>
                          </Space>
                        </>
                      )}
                    </Space>
                  ) : (
                    <Empty description="暂无训练场景" />
                  )}
                </Card>
              </div>
            )
          }
        ]}
      />}
    </div>
  );
}
