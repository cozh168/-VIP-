import { ArrowRightOutlined, BookOutlined, BranchesOutlined, MessageOutlined, PhoneOutlined, TagsOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Descriptions, Empty, List, Progress, Segmented, Skeleton, Space, Table, Tabs, Tag, Typography, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import MetricCard from '../../components/MetricCard';
import PageErrorState from '../../components/PageErrorState';
import StatusBadge from '../../components/StatusBadge';
import { communicationService, CommunicationContextData } from '../../services/communicationService';
import { conversationAnalysisService } from '../../services/conversationAnalysisService';
import { followUpContextService } from '../../services/followUpContextService';
import { followTaskService } from '../../services/followTaskService';
import { knowledgeBaseService } from '../../services/knowledgeBaseService';
import { useAuthStore } from '../../store/authStore';
import { ConversationAnalysisResult, FollowTask } from '../../types';
import { generateAiSuggestion } from '../../utils/aiSuggestion';
import { formatDateTime } from '../../utils/date';
import { getCustomerValueSummary } from '../../utils/vip';
import './CommunicationAnalysisCenter.less';

type CommunicationSource = '企业微信' | 'TicNote' | '短信' | '手动跟进';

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

interface CommunicationRecord {
  id: string;
  source: CommunicationSource;
  customerId: string;
  customerName: string;
  salesId: string;
  salesName: string;
  storeName: string;
  occurredAt: string;
  summary: string;
  content: string;
  status: string;
  sentiment: '积极' | '中性' | '消极';
  keywords: string[];
  aiIntent: string;
  aiRisk: string;
  nextAction: string;
  originalId: string;
  analysis?: ConversationAnalysisResult;
}

const sourceColor: Record<CommunicationSource, string> = {
  企业微信: '#2f5bff',
  TicNote: '#b42318',
  短信: '#f79009',
  手动跟进: '#12b76a'
};

const sourceTagColor: Record<CommunicationSource, string> = {
  企业微信: 'blue',
  TicNote: 'red',
  短信: 'orange',
  手动跟进: 'green'
};

function getCommunicationPriority(record: CommunicationRecord) {
  let score = 0;
  if (record.sentiment === '消极') score += 80;
  if (/投诉|不满意|太慢|失败|不可达|退订|黑名单/.test(record.content + record.status + record.aiRisk)) score += 70;
  if (/支付|续费|到期|权益/.test(record.aiIntent + record.content + record.nextAction)) score += 55;
  if (/下次|跟进|店长/.test(record.nextAction)) score += 35;
  if (dayjs(record.occurredAt).isSame(dayjs(), 'day')) score += 20;
  return score;
}

function inferSentiment(status: string, content: string): CommunicationRecord['sentiment'] {
  if (status.includes('失败') || status.includes('failed') || status.includes('blocked') || /不满意|太慢|一般|投诉/.test(content)) return '消极';
  if (status.includes('回复') || status.includes('delivered') || /满意|认可|可以|谢谢/.test(content)) return '积极';
  return '中性';
}

function inferIntent(source: CommunicationSource, status: string, keywords: string[], content: string) {
  if (source === 'TicNote' && keywords.some((item) => ['服务不满', '出餐慢', '店长介入'].includes(item))) return '服务风险，需要店长复盘';
  if (/续费|权益|支付|券包/.test(content)) return '会员权益或支付推进';
  if (status.includes('无回应') || status.includes('已读') || status.includes('failed')) return '客户回应弱，需要换渠道';
  if (keywords.some((item) => /披萨|座位|家庭/.test(item))) return '偏好沉淀，可更新客户标签';
  return '常规服务跟进';
}

function buildCommunicationRecords(context: CommunicationContextData): CommunicationRecord[] {
  const analysisBySource = new Map(context.conversationAnalysisResults.map((item) => [`${item.sourceType}:${item.sourceId}`, item]));

  const fromWecom = context.wecomMessages.flatMap((record): CommunicationRecord[] => {
    const customer = context.customers.find((item) => item.id === record.customerId);
    if (!customer) return [];
    const sales = context.users.find((item) => item.id === record.salesId);
    const store = context.stores.find((item) => item.id === customer.storeId);
    const keywords = customer.preference.favoriteDishes.slice(0, 2);
    const content = [record.content, record.replyContent, record.failedReason].filter(Boolean).join('；');
    return [{
      id: `comm-wecom-${record.id}`,
      source: '企业微信',
      customerId: customer.id,
      customerName: customer.name,
      salesId: record.salesId,
      salesName: sales?.name || '未分配',
      storeName: store?.name || '-',
      occurredAt: record.repliedAt || record.readAt || record.sentAt,
      summary: record.replyContent ? `客户回复：${record.replyContent}` : `企微消息：${record.status}`,
      content,
      status: record.status,
      sentiment: inferSentiment(record.status, content),
      keywords,
      aiIntent: inferIntent('企业微信', record.status, keywords, content),
      aiRisk: record.status === '已读' || record.status === '失败' ? '企微回应弱' : customer.riskLevel,
      nextAction: record.status === '已读' || record.status === '失败' ? '建议短信或电话补充联系' : '继续按节点维护',
      originalId: record.id
    }];
  });

  const fromTicNote = context.ticNoteRecords.map((record): CommunicationRecord => {
    const customer = record.customerId ? context.customers.find((item) => item.id === record.customerId) : undefined;
    const sales = context.users.find((item) => item.id === record.caller);
    const store = customer ? context.stores.find((item) => item.id === customer.storeId) : undefined;
    const content = `${record.summary}；${record.transcript}`;
    const analysis = analysisBySource.get(`TicNote:${record.id}`);
    return {
      id: `comm-ticnote-${record.id}`,
      source: 'TicNote',
      customerId: customer?.id || '',
      customerName: customer?.name || '待关联客户',
      salesId: record.caller,
      salesName: sales?.name || record.caller,
      storeName: store?.name || '-',
      occurredAt: record.callTime,
      summary: record.summary,
      content,
      status: record.syncStatus,
      sentiment: analysis?.emotion || record.sentiment,
      keywords: analysis?.suggestedTags.length ? analysis.suggestedTags : record.keywords,
      aiIntent: analysis?.customerIntent || inferIntent('TicNote', record.syncStatus, record.keywords, content),
      aiRisk: analysis?.riskSignals.length ? analysis.riskSignals.join('、') : record.sentiment === '消极' ? '通话情绪消极' : customer?.riskLevel || '待识别',
      nextAction: analysis?.nextActions[0] || record.nextAction,
      originalId: record.id,
      analysis
    };
  });

  const fromSms = context.smsSendRecords.flatMap((record): CommunicationRecord[] => {
    const customer = context.customers.find((item) => item.id === record.customerId);
    if (!customer) return [];
    const sales = context.users.find((item) => item.id === record.senderId);
    const store = context.stores.find((item) => item.id === record.storeId);
    const keywords = [context.smsTemplates.find((item) => item.id === record.templateId)?.scene || '短信触达'];
    return [{
      id: `comm-sms-${record.id}`,
      source: '短信',
      customerId: customer.id,
      customerName: customer.name,
      salesId: record.senderId,
      salesName: sales?.name || '系统',
      storeName: store?.name || '-',
      occurredAt: record.deliveredAt || record.sentAt || record.createdAt,
      summary: `短信触达：${record.status}`,
      content: [record.content, record.failureReason].filter(Boolean).join('；'),
      status: record.status,
      sentiment: inferSentiment(record.status, record.content + (record.failureReason || '')),
      keywords,
      aiIntent: inferIntent('短信', record.status, keywords, record.content),
      aiRisk: ['failed', 'blocked', 'unsubscribed'].includes(record.status) ? '短信不可达或合规拦截' : customer.riskLevel,
      nextAction: ['failed', 'blocked', 'unsubscribed'].includes(record.status) ? '停止短信，改由电话或店长介入' : '等待客户反馈或支付状态回传',
      originalId: record.id
    }];
  });

  const fromInteractions = context.interactions
    .filter((record) => !['企微消息', '短信记录'].includes(record.type))
    .flatMap((record): CommunicationRecord[] => {
      const customer = context.customers.find((item) => item.id === record.customerId);
      if (!customer) return [];
      const sales = context.users.find((item) => item.id === record.salesId);
      const store = context.stores.find((item) => item.id === customer.storeId);
      const source: CommunicationSource = record.channel === 'TicNote听记' ? 'TicNote' : '手动跟进';
      const keywords = customer.preference.favoriteDishes.slice(0, 2);
      return [{
        id: `comm-interaction-${record.id}`,
        source,
        customerId: customer.id,
        customerName: customer.name,
        salesId: record.salesId,
        salesName: sales?.name || '未分配',
        storeName: store?.name || '-',
        occurredAt: record.createdAt,
        summary: record.summary,
        content: record.content,
        status: record.result || record.type,
        sentiment: inferSentiment(record.result || record.type, record.content),
        keywords,
        aiIntent: inferIntent(source, record.result || record.type, keywords, record.content),
        aiRisk: record.result === '需要店长处理' ? '需要店长介入' : customer.riskLevel,
        nextAction: record.result === '需再跟进' || record.result === '无回应' ? '生成下次跟进任务' : '沉淀客户画像并继续维护',
        originalId: record.id
      }];
    });

  return [...fromWecom, ...fromTicNote, ...fromSms, ...fromInteractions]
    .filter((record) => record.customerId || record.source === 'TicNote')
    .sort((a, b) => dayjs(b.occurredAt).valueOf() - dayjs(a.occurredAt).valueOf());
}

export default function CommunicationAnalysisCenter() {
  const navigate = useNavigate();
  const currentUser = useAuthStore((state) => state.currentUser);
  const canOpenIntegrationConfig = Boolean(currentUser && ['boss', 'admin', 'system_admin'].includes(currentUser.role));
  const [sourceFilter, setSourceFilter] = useState<CommunicationSource | '全部'>('全部');
  const [context, setContext] = useState<CommunicationContextData>(emptyCommunicationContext);
  const [records, setRecords] = useState<CommunicationRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [processedIds, setProcessedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);

  const loadCommunicationContext = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await communicationService.getCommunicationContext();
      setContext(data);
      setRecords(buildCommunicationRecords(data));
      setSelectedId(undefined);
      return true;
    } catch (error) {
      setLoadError(error);
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCommunicationContext();
  }, [currentUser?.id, currentUser?.role, loadCommunicationContext]);

  const scopedRecords = records;

  const filteredRecords = useMemo(
    () => (sourceFilter === '全部' ? scopedRecords : scopedRecords.filter((record) => record.source === sourceFilter)),
    [scopedRecords, sourceFilter]
  );
  const selectedRecord = useMemo(() => filteredRecords.find((record) => record.id === selectedId) || filteredRecords[0], [filteredRecords, selectedId]);
  const selectedCustomer = selectedRecord?.customerId ? context.customers.find((item) => item.id === selectedRecord.customerId) : undefined;
  const selectedSuggestion = selectedCustomer
    ? generateAiSuggestion(selectedCustomer, context.posOrders, context.interactions, context.ticNoteRecords, context.knowledgeItems, undefined, context.memberships, context.paymentOrders, context.smsConsents)
    : undefined;
  const todayCount = scopedRecords.filter((record) => dayjs(record.occurredAt).isSame(dayjs(), 'day')).length;
  const canManageKnowledge = Boolean(currentUser && ['boss', 'admin', 'store_manager', 'system_admin'].includes(currentUser.role));
  const canCreateDerivedTask = (record?: CommunicationRecord) =>
    Boolean(
      record &&
        currentUser &&
        (['boss', 'admin', 'store_manager', 'system_admin'].includes(currentUser.role) ||
          (currentUser.role === 'sales' && record.salesId === currentUser.id))
    );
  const negativeCount = scopedRecords.filter((record) => record.sentiment === '消极').length;
  const weakResponseCount = scopedRecords.filter((record) => /回应弱|无回应|不可达|失败|已读/.test(record.aiRisk + record.status)).length;
  const analyzedCount = scopedRecords.filter((record) => record.analysis?.analysisStatus === 'success').length;
  const pendingAnalysisCount = scopedRecords.filter((record) => record.analysis?.analysisStatus === 'pending').length;
  const actionCandidateRecords = useMemo(
    () =>
      scopedRecords
        .filter((record) => getCommunicationPriority(record) >= 55 || /偏好|座位|家庭|披萨|权益/.test(record.keywords.join('、') + record.content))
        .sort((a, b) => getCommunicationPriority(b) - getCommunicationPriority(a)),
    [scopedRecords]
  );
  const highPriorityRecords = useMemo(() => {
    const seen = new Set<string>();
    return actionCandidateRecords.filter((record) => {
      const key = `${record.customerId || record.originalId}-${record.aiIntent}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 8);
  }, [actionCandidateRecords]);
  const tagCandidateCount = highPriorityRecords.filter((record) => /偏好|座位|家庭|披萨|权益/.test(record.keywords.join('、') + record.content)).length;
  const sourceStats = (['企业微信', 'TicNote', '短信', '手动跟进'] as CommunicationSource[]).map((source) => ({
    source,
    count: scopedRecords.filter((record) => record.source === source).length,
    negative: scopedRecords.filter((record) => record.source === source && record.sentiment === '消极').length
  }));
  const maxSourceCount = Math.max(1, ...sourceStats.map((item) => item.count));
  const aiInsightCards = [
    { title: '客户有风险', value: negativeCount + weakResponseCount, desc: '消极情绪、失败、无回应、不可达', color: 'red' },
    { title: '真实分析完成', value: analyzedCount, desc: pendingAnalysisCount ? `${pendingAnalysisCount} 条分析中` : '通义听悟/对话分析结果', color: 'purple' },
    { title: '建议沉淀标签', value: tagCandidateCount, desc: '已按客户和意图去重', color: 'blue' },
    { title: '建议生成任务', value: highPriorityRecords.filter((record) => /下次|跟进|店长|支付|续费/.test(record.nextAction + record.aiIntent)).length, desc: '只保留高优先级候选', color: 'orange' }
  ];

  const createTagFromRecord = async (record: CommunicationRecord) => {
    if (record.analysis?.analysisStatus === 'success') {
      await conversationAnalysisService.applyConversationAnalysisResult(record.analysis.id, 'tag');
      setProcessedIds((ids) => Array.from(new Set([...ids, `tag-${record.id}`])));
      message.success('已根据对话分析结果生成客户标签候选');
      await loadCommunicationContext();
      return;
    }
    const customer = context.customers.find((item) => item.id === record.customerId);
    if (!customer) {
      message.warning('该记录还未关联客户，先完成客户匹配');
      return;
    }
    await followUpContextService.depositFollowMaterial(customer.id, {
      materialId: record.id,
      source: record.source === 'TicNote' ? 'TicNote' : record.source === '短信' ? '短信' : record.source === '手动跟进' ? '手动' : '企微',
      communication: record.content || record.summary,
      preference: record.keywords.join('、') || record.summary,
      nextAction: record.nextAction
    });
    setProcessedIds((ids) => Array.from(new Set([...ids, `tag-${record.id}`])));
    message.success('已生成客户标签候选，并写入客户画像');
  };

  const createTaskFromRecord = async (record: CommunicationRecord) => {
    if (record.analysis?.analysisStatus === 'success') {
      await conversationAnalysisService.applyConversationAnalysisResult(record.analysis.id, 'task');
      setProcessedIds((ids) => Array.from(new Set([...ids, `task-${record.id}`])));
      message.success('已根据对话分析结果生成跟进任务');
      await loadCommunicationContext();
      return;
    }
    if (!canCreateDerivedTask(record)) {
      message.warning('当前角色不可根据该互动记录生成任务');
      return;
    }
    const customer = context.customers.find((item) => item.id === record.customerId);
    if (!customer || !customer.salesId) {
      message.warning('该记录缺少客户或专属销售，无法生成任务');
      return;
    }
    const nodeId = record.source === 'TicNote' ? 'node-ticnote-next' : record.source === '短信' || record.aiIntent.includes('回应弱') || record.aiRisk.includes('回应弱') ? 'node-sms-no-reply' : 'node-manual';
    const node = context.followNodes.find((item) => item.id === nodeId) || context.followNodes[0];
    if (!node) {
      message.warning('缺少服务节点配置，无法生成任务');
      return;
    }
    const task: FollowTask = {
      id: `task-comm-${Date.now()}`,
      customerId: customer.id,
      nodeId: node.id,
      source: record.source === 'TicNote' ? 'TicNote提取' : nodeId === 'node-sms-no-reply' ? '短信补充联系触发' : '销售手动创建',
      status: record.sentiment === '消极' ? '等待店长处理' : '待跟进',
      dueAt: dayjs().add(record.sentiment === '消极' ? 0 : 1, 'day').hour(18).minute(0).second(0).format('YYYY-MM-DD HH:mm:ss'),
      createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
      assignedSalesId: customer.salesId,
      storeId: customer.storeId,
      priority: record.sentiment === '消极' || customer.riskLevel === '高风险' ? '高' : '中',
      lastInteractionSummary: record.summary,
      recommendedScriptId: node.scriptTemplateId,
      aiSuggestion: generateAiSuggestion(customer, context.posOrders, context.interactions, context.ticNoteRecords, context.knowledgeItems, undefined, context.memberships, context.paymentOrders, context.smsConsents)
    };
    const created = await followTaskService.createTask(task);
    setProcessedIds((ids) => Array.from(new Set([...ids, `task-${record.id}`])));
    message.success(created.id === task.id ? '已根据互动记录生成下一步跟进任务' : '已有同类未完成任务，已复用现有任务');
  };

  const addToKnowledge = async (record: CommunicationRecord) => {
    if (record.analysis?.analysisStatus === 'success') {
      await conversationAnalysisService.applyConversationAnalysisResult(record.analysis.id, 'knowledge');
      setProcessedIds((ids) => Array.from(new Set([...ids, `knowledge-${record.id}`])));
      message.success('已根据对话分析结果加入AI知识库待审核');
      await loadCommunicationContext();
      return;
    }
    if (!canManageKnowledge) {
      message.warning('只有店长、管理员或系统管理员可以将沟通内容加入AI知识库');
      return;
    }
    const exists = context.knowledgeItems.some((item) => item.id === `knowledge-from-${record.id}`);
    if (!exists) {
      await knowledgeBaseService.createKnowledgeItem({
        id: `knowledge-from-${record.id}`,
        category: record.sentiment === '消极' ? '异议处理知识库' : record.source === 'TicNote' ? 'TicNote语音摘要知识库' : '客户标签规则库',
        title: `${record.source}高价值沟通沉淀-${record.customerName}`,
        content: `${record.summary}。AI意图：${record.aiIntent}。下一步：${record.nextAction}`,
        source: record.source === 'TicNote' ? 'TicNote沉淀' : record.source === '企业微信' ? '企微互动' : '运营录入',
        status: '待审核',
        applicableNode: record.source === 'TicNote' ? 'node-ticnote-next' : undefined,
        tags: [record.source, record.sentiment, ...record.keywords.slice(0, 2)],
        usageCount: 0,
        updatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
        version: 'v1.0',
        revision: 1,
        referenceCount: 0,
        changeReason: '沟通证据沉淀为知识候选，等待审核',
        meta: { fromCommunicationId: record.id }
      });
    }
    setProcessedIds((ids) => Array.from(new Set([...ids, `knowledge-${record.id}`])));
    message.success('已加入AI知识库待审核');
  };

  const createReviewFromRecord = async (record: CommunicationRecord) => {
    if (!record.analysis || record.analysis.analysisStatus !== 'success') {
      message.warning('请先完成通义听悟/对话分析，再生成销售复盘');
      return;
    }
    await conversationAnalysisService.applyConversationAnalysisResult(record.analysis.id, 'review');
    setProcessedIds((ids) => Array.from(new Set([...ids, `review-${record.id}`])));
    message.success('已根据对话分析结果生成AI销售复盘');
    await loadCommunicationContext();
  };

  const columns: ColumnsType<CommunicationRecord> = [
    {
      title: '来源',
      dataIndex: 'source',
      width: 110,
      render: (value: CommunicationSource) => <Tag color={sourceTagColor[value]}>{value}</Tag>
    },
    {
      title: '客户/销售',
      width: 150,
      render: (_, record) => (
        <Space direction="vertical" size={2}>
          <Typography.Text strong>{record.customerName}</Typography.Text>
          <span className="small-text muted">{record.salesName} / {record.storeName}</span>
        </Space>
      )
    },
    { title: 'AI识别意图', dataIndex: 'aiIntent', ellipsis: true },
    {
      title: '风险',
      dataIndex: 'aiRisk',
      width: 150,
      render: (value, record) => record.sentiment === '消极' ? <Tag color="red">{value}</Tag> : <Tag color={/弱|不可达|失败/.test(value) ? 'orange' : 'green'}>{value}</Tag>
    },
    {
      title: '分析状态',
      width: 120,
      render: (_, record) => record.analysis
        ? <Tag color={record.analysis.analysisStatus === 'success' ? 'green' : record.analysis.analysisStatus === 'pending' ? 'gold' : 'red'}>{record.analysis.provider}·{record.analysis.analysisStatus}</Tag>
        : <Tag>规则兜底</Tag>
    },
    { title: '摘要', dataIndex: 'summary', ellipsis: true },
    { title: '时间', dataIndex: 'occurredAt', width: 150, render: formatDateTime },
    {
      title: '闭环动作',
      fixed: 'right',
      width: 230,
      render: (_, record) => (
        <Space>
          <Button size="small" icon={<TagsOutlined />} disabled={processedIds.includes(`tag-${record.id}`)} onClick={() => void createTagFromRecord(record)}>
            标签
          </Button>
          <Button size="small" disabled={processedIds.includes(`task-${record.id}`) || !canCreateDerivedTask(record)} onClick={() => void createTaskFromRecord(record)}>
            任务
          </Button>
          <Button size="small" icon={<BookOutlined />} disabled={processedIds.includes(`knowledge-${record.id}`) || !canManageKnowledge} onClick={() => void addToKnowledge(record)}>
            知识
          </Button>
          <Button size="small" disabled={!record.analysis || record.analysis.analysisStatus !== 'success' || processedIds.includes(`review-${record.id}`)} onClick={() => void createReviewFromRecord(record)}>
            复盘
          </Button>
        </Space>
      )
    }
  ];

  const renderPageHeader = () => (
    <div className="page-header">
      <div>
        <h1 className="page-title">客户沟通证据链</h1>
        <div className="page-subtitle">汇总企微、短信、电话、TicNote和手动跟进，沉淀客户说了什么、系统识别什么、下一步做什么。</div>
      </div>
      <Space>
        <Button
          loading={loading}
          onClick={async () => {
            const ok = await loadCommunicationContext();
            if (ok) message.success('互动记录已更新');
          }}
        >
          刷新记录
        </Button>
        <Button
          loading={analyzing}
          onClick={async () => {
            setAnalyzing(true);
            try {
              const list = await conversationAnalysisService.batchAnalyzeConversations(20);
              message.success(`已提交/完成 ${list.length} 条TicNote对话分析`);
              await loadCommunicationContext();
            } catch (error) {
              message.error(error instanceof Error ? error.message : '对话分析提交失败');
            } finally {
              setAnalyzing(false);
            }
          }}
        >
          批量分析TicNote
        </Button>
        <Button type="primary" onClick={() => navigate('/ai-coach')}>AI销售教练</Button>
      </Space>
    </div>
  );

  if (loading && !records.length) {
    return (
      <div className="page">
        {renderPageHeader()}
        <Card>
          <Skeleton active paragraph={{ rows: 10 }} />
        </Card>
      </div>
    );
  }

  if (loadError && !records.length) {
    return (
      <div className="page">
        {renderPageHeader()}
        <PageErrorState error={loadError} onRetry={() => void loadCommunicationContext()} />
      </div>
    );
  }

  return (
    <div className="page">
      {renderPageHeader()}

      {Boolean(loadError) && (
        <Alert
          showIcon
          type="warning"
          message="沟通数据刷新失败"
          description="当前保留上一次已加载的数据，请稍后重试或联系系统管理员查看接口日志。"
        />
      )}

      <Card>
        <div className="communication-flow">
          <div className="communication-flow-card">
            <strong>待处理沟通</strong>
            <span className="small-text muted">企微、电话、短信、跟进记录</span>
          </div>
          <div className="communication-flow-arrow"><ArrowRightOutlined /></div>
          <div className="communication-flow-card">
            <strong>风险与意向</strong>
            <span className="small-text muted">情绪、回应、偏好、权益、支付</span>
          </div>
          <div className="communication-flow-arrow"><ArrowRightOutlined /></div>
          <div className="communication-flow-card">
            <strong>标签与知识</strong>
            <span className="small-text muted">客户标签、知识库、话术样本</span>
          </div>
          <div className="communication-flow-arrow"><ArrowRightOutlined /></div>
          <div className="communication-flow-card">
            <strong>待办闭环</strong>
            <span className="small-text muted">跟进任务、店长介入、训练复盘</span>
          </div>
        </div>
      </Card>

      <div className="metric-grid">
        <MetricCard title="互动记录总数" value={scopedRecords.length} trend="up" icon={<MessageOutlined />} />
        <MetricCard title="今日新增互动" value={todayCount} trend="up" icon={<BranchesOutlined />} />
        <MetricCard title="消极/投诉信号" value={negativeCount} trend="down" icon={<PhoneOutlined />} />
        <MetricCard title="弱回应/不可达" value={weakResponseCount} trend="down" icon={<MessageOutlined />} />
        <MetricCard title="建议沉淀" value={tagCandidateCount} trend="up" icon={<TagsOutlined />} />
        <MetricCard title="待关联听记" value={scopedRecords.filter((record) => !record.customerId).length} trend="down" />
      </div>

      <Tabs
        items={[
          {
            key: 'overview',
            label: '证据总览',
            children: (
              <Space direction="vertical" size={16} style={{ width: '100%' }}>
                <div className="communication-visual-grid">
                  <Card title="互动来源分布">
                    <div className="channel-bar-list">
                      {sourceStats.map((item) => (
                        <div className="channel-bar-row" key={item.source}>
                          <span>{item.source}</span>
                          <div className="channel-bar-track"><span style={{ width: `${Math.max(8, (item.count / maxSourceCount) * 100)}%`, background: sourceColor[item.source] }} /></div>
                          <strong>{item.count}</strong>
                        </div>
                      ))}
                    </div>
                  </Card>
                  <Card title="AI识别重点">
                    <div className="ai-insight-grid">
                      {aiInsightCards.map((item) => (
                        <div className="ai-insight-card" key={item.title}>
                          <Typography.Text type="secondary" className="small-text">{item.title}</Typography.Text>
                          <div style={{ fontSize: 28, fontWeight: 760, marginTop: 4 }}>{item.value}</div>
                          <Tag color={item.color}>{item.desc}</Tag>
                        </div>
                      ))}
                    </div>
                  </Card>
                </div>
                <Card
                  title="客户互动证据流"
                  extra={
                    <Segmented
                      value={sourceFilter}
                      onChange={(value) => setSourceFilter(value as CommunicationSource | '全部')}
                      options={['全部', '企业微信', 'TicNote', '短信', '手动跟进']}
                    />
                  }
                >
                  <div className="communication-evidence-layout">
                    <div className="communication-record-stream">
                      {filteredRecords.slice(0, 12).map((record) => {
                        const priority = getCommunicationPriority(record);
                        const selected = selectedRecord?.id === record.id;
                        return (
                          <button
                            type="button"
                            key={record.id}
                            className={`communication-record-item ${selected ? 'active' : ''}`}
                            onClick={() => setSelectedId(record.id)}
                          >
                            <div className="record-source-line">
                              <span style={{ background: sourceColor[record.source] }} />
                              <Tag color={sourceTagColor[record.source]}>{record.source}</Tag>
                              <Tag color={record.sentiment === '消极' ? 'red' : record.sentiment === '积极' ? 'green' : 'blue'}>{record.sentiment}</Tag>
                              {record.analysis ? <Tag color={record.analysis.analysisStatus === 'success' ? 'green' : 'gold'}>{record.analysis.provider}</Tag> : <Tag>规则兜底</Tag>}
                              {priority >= 70 && <Tag color="red">优先处理</Tag>}
                            </div>
                            <div className="record-title-line">
                              <strong>{record.customerName}</strong>
                              <em>{record.salesName} / {record.storeName}</em>
                            </div>
                            <Typography.Paragraph className="record-summary" ellipsis={{ rows: 2 }}>
                              {record.summary}
                            </Typography.Paragraph>
                            <div className="record-foot-line">
                              <span>{dayjs(record.occurredAt).format('MM-DD HH:mm')}</span>
                              <span>{record.aiIntent}</span>
                            </div>
                          </button>
                        );
                      })}
                      {!filteredRecords.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无互动记录" />}
                    </div>

                    <div className="communication-record-detail">
                      {selectedRecord ? (
                        <Space direction="vertical" size={14} style={{ width: '100%' }}>
                          <div className="detail-headline">
                            <div>
                              <Space wrap>
                                <Tag color={sourceTagColor[selectedRecord.source]}>{selectedRecord.source}</Tag>
                                <Typography.Title level={4} style={{ margin: 0 }}>{selectedRecord.customerName}</Typography.Title>
                              </Space>
                              <span className="small-text muted">{formatDateTime(selectedRecord.occurredAt)} / {selectedRecord.salesName}</span>
                            </div>
                            <Button disabled={!selectedRecord.customerId} onClick={() => selectedRecord.customerId && navigate(`/customers/${selectedRecord.customerId}`)}>
                              客户作战页
                            </Button>
                          </div>

                          <Alert
                            type={selectedRecord.sentiment === '消极' ? 'warning' : 'info'}
                            showIcon
                            message={selectedRecord.aiIntent}
                            description={`${selectedRecord.nextAction}${selectedRecord.analysis ? ` / ${selectedRecord.analysis.provider}：${selectedRecord.analysis.analysisStatus} / 置信度${selectedRecord.analysis.confidence}` : ' / 当前为页面规则兜底'}`}
                          />

                          <div className="detail-evidence-grid">
                            <div>
                              <span>风险判断</span>
                              <strong>{selectedRecord.aiRisk}</strong>
                            </div>
                            <div>
                              <span>沟通状态</span>
                              <strong>{selectedRecord.status}</strong>
                            </div>
                            <div>
                              <span>推荐渠道</span>
                              <strong>{selectedSuggestion?.recommendedChannel || selectedRecord.source}</strong>
                            </div>
                            <div>
                              <span>质量分</span>
                              <strong>{selectedRecord.analysis ? `${selectedRecord.analysis.qualityScore}分` : '待分析'}</strong>
                            </div>
                          </div>

                          {selectedRecord.analysis && (
                            <Card size="small" title="通义听悟 / 对话分析结果">
                              <Descriptions size="small" column={1}>
                                <Descriptions.Item label="风险点">{selectedRecord.analysis.riskSignals.join('、') || '无明显风险'}</Descriptions.Item>
                                <Descriptions.Item label="客户异议">{selectedRecord.analysis.objections.join('、') || '无'}</Descriptions.Item>
                                <Descriptions.Item label="偏好">{selectedRecord.analysis.preferences.join('、') || '待沉淀'}</Descriptions.Item>
                                <Descriptions.Item label="质检维度">
                                  <Space wrap>
                                    {selectedRecord.analysis.qualityDimensions.map((item) => <Tag key={item.key}>{item.label} {item.score}</Tag>)}
                                    {!selectedRecord.analysis.qualityDimensions.length && <Tag>待回调补充</Tag>}
                                  </Space>
                                </Descriptions.Item>
                              </Descriptions>
                            </Card>
                          )}

                          <div className="record-content-box">
                            <span>原始内容</span>
                            <Typography.Paragraph ellipsis={{ rows: 4 }}>{selectedRecord.content || selectedRecord.summary}</Typography.Paragraph>
                          </div>

                          <Space wrap>
                            {selectedRecord.keywords.map((keyword) => <Tag key={keyword}>{keyword}</Tag>)}
                          </Space>

                          <Space wrap>
                            <Button type="primary" disabled={processedIds.includes(`task-${selectedRecord.id}`) || !canCreateDerivedTask(selectedRecord)} onClick={() => void createTaskFromRecord(selectedRecord)}>
                              生成任务
                            </Button>
                            <Button disabled={processedIds.includes(`tag-${selectedRecord.id}`)} onClick={() => void createTagFromRecord(selectedRecord)}>
                              沉淀标签
                            </Button>
                            <Button disabled={processedIds.includes(`knowledge-${selectedRecord.id}`) || !canManageKnowledge} onClick={() => void addToKnowledge(selectedRecord)}>
                              加入知识库
                            </Button>
                            <Button disabled={!selectedRecord.analysis || selectedRecord.analysis.analysisStatus !== 'success' || processedIds.includes(`review-${selectedRecord.id}`)} onClick={() => void createReviewFromRecord(selectedRecord)}>
                              生成复盘
                            </Button>
                          </Space>
                        </Space>
                      ) : (
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="请选择一条互动记录" />
                      )}
                    </div>
                  </div>
                </Card>
              </Space>
            )
          },
          {
            key: 'wecom',
            label: '企业微信',
            children: (
              <Card title="企业微信互动记录" extra={<Tag color="blue">消息、已读、回复、失败</Tag>}>
                <Table
                  rowKey="id"
                  size="small"
                  columns={columns}
                  dataSource={scopedRecords.filter((record) => record.source === '企业微信')}
                  pagination={{ pageSize: 6 }}
                  scroll={{ x: 1280 }}
                />
              </Card>
            )
          },
          {
            key: 'ticnote',
            label: '电话 / TicNote',
            children: (
              <Card title="电话与TicNote听记" extra={<Tag color="red">转写、摘要、情绪、待办</Tag>}>
                <Table
                  rowKey="id"
                  size="small"
                  columns={columns}
                  dataSource={scopedRecords.filter((record) => record.source === 'TicNote' || record.source === '手动跟进')}
                  pagination={{ pageSize: 6 }}
                  scroll={{ x: 1280 }}
                />
              </Card>
            )
          },
          {
            key: 'sms',
            label: '短信',
            children: (
              <Card title="短信触达记录" extra={<Tag color="orange">状态、失败、退订、频控</Tag>}>
                <Table
                  rowKey="id"
                  size="small"
                  columns={columns}
                  dataSource={scopedRecords.filter((record) => record.source === '短信')}
                  pagination={{ pageSize: 6 }}
                  scroll={{ x: 1280 }}
                />
              </Card>
            )
          },
          {
            key: 'ai',
            label: 'AI提取结果',
            children: selectedRecord ? (
              <div className="communication-visual-grid">
                <Card title="当前互动记录">
                  <Space direction="vertical" size={14} style={{ width: '100%' }}>
                    <Descriptions size="small" column={1} bordered>
                      <Descriptions.Item label="来源"><Tag color={sourceTagColor[selectedRecord.source]}>{selectedRecord.source}</Tag></Descriptions.Item>
                      <Descriptions.Item label="客户">{selectedRecord.customerName}</Descriptions.Item>
                      <Descriptions.Item label="销售">{selectedRecord.salesName}</Descriptions.Item>
                      <Descriptions.Item label="时间">{formatDateTime(selectedRecord.occurredAt)}</Descriptions.Item>
                      <Descriptions.Item label="摘要">{selectedRecord.summary}</Descriptions.Item>
                      <Descriptions.Item label="原始内容">{selectedRecord.content}</Descriptions.Item>
                      <Descriptions.Item label="关键词">
                        <Space wrap>{selectedRecord.keywords.map((item) => <Tag key={item}>{item}</Tag>)}</Space>
                      </Descriptions.Item>
                    </Descriptions>
                    <Space>
                      <Button type="primary" disabled={!canCreateDerivedTask(selectedRecord)} onClick={() => void createTaskFromRecord(selectedRecord)}>生成下一步任务</Button>
                      <Button onClick={() => void createTagFromRecord(selectedRecord)}>沉淀客户标签</Button>
                      <Button disabled={!canManageKnowledge} onClick={() => void addToKnowledge(selectedRecord)}>加入知识库</Button>
                    </Space>
                  </Space>
                </Card>
                <Card title="处理建议">
                  <Space direction="vertical" size={14} style={{ width: '100%' }}>
                    <Alert
                      type={selectedRecord.sentiment === '消极' ? 'warning' : 'info'}
                      showIcon
                      message={selectedRecord.aiIntent}
                      description={selectedRecord.nextAction}
                    />
                    <Descriptions size="small" column={1} bordered>
                      <Descriptions.Item label="情绪">{selectedRecord.sentiment}</Descriptions.Item>
                      <Descriptions.Item label="风险">{selectedRecord.aiRisk}</Descriptions.Item>
                      <Descriptions.Item label="推荐渠道">{selectedSuggestion?.recommendedChannel || '-'}</Descriptions.Item>
                      <Descriptions.Item label="推荐话术">{selectedSuggestion?.recommendedScript || '先补齐客户和沟通上下文'}</Descriptions.Item>
                      <Descriptions.Item label="依据">
                        {selectedCustomer
                          ? `客户当前为${getCustomerValueSummary(selectedCustomer)}，风险为${selectedCustomer.riskLevel}，结合${selectedRecord.source}内容判断需要${selectedRecord.nextAction}。`
                          : '该听记尚未关联客户，需先完成客户匹配。'}
                      </Descriptions.Item>
                    </Descriptions>
                    {selectedCustomer ? <StatusBadge status={selectedCustomer.riskLevel} /> : <Tag color="orange">待关联客户</Tag>}
                  </Space>
                </Card>
              </div>
            ) : (
              <Empty description="暂无互动记录" />
            )
          },
          {
            key: 'assets',
            label: '待沉淀资产',
            children: (
              <div className="communication-visual-grid">
                <Card title="高价值沟通候选">
                  <List
                    dataSource={highPriorityRecords.slice(0, 6)}
                    renderItem={(record) => (
                      <List.Item
                        actions={[
                          <Button size="small" key="tag" onClick={() => void createTagFromRecord(record)}>标签</Button>,
                          <Button size="small" key="task" onClick={() => createTaskFromRecord(record)}>任务</Button>,
                          <Button size="small" key="knowledge" onClick={() => addToKnowledge(record)}>知识</Button>
                        ]}
                      >
                        <List.Item.Meta
                          title={<Space><Tag color={sourceTagColor[record.source]}>{record.source}</Tag><span>{record.customerName}</span></Space>}
                          description={`${record.aiIntent} / ${record.summary}`}
                        />
                      </List.Item>
                    )}
                  />
                </Card>
                <Card title="已处理动作">
                  {processedIds.length ? (
                    <Space wrap>
                      {processedIds.map((id) => <Tag color="green" key={id}>{id}</Tag>)}
                    </Space>
                  ) : (
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="本次暂无新沉淀动作" />
                  )}
                </Card>
              </div>
            )
          },
          {
            key: 'sources',
            label: '渠道明细',
            children: (
              <div className="source-card-grid">
                <div className="source-card">
                  <div className="source-card-head">
                    <Typography.Text strong>企业微信聊天</Typography.Text>
                    <Tag color="blue">{context.wecomMessages.length}条</Tag>
                  </div>
                  <p className="small-text muted">聊天、已读、回复、失败、话术发送状态。</p>
                  <Button onClick={() => navigate('/wecom')}>查看企微明细</Button>
                </div>
                <div className="source-card">
                  <div className="source-card-head">
                    <Typography.Text strong>TicNote电话听记</Typography.Text>
                    <Tag color="red">{context.ticNoteRecords.length}条</Tag>
                  </div>
                  <p className="small-text muted">转写、摘要、情绪、关键词、下次跟进时间。</p>
                  <Button onClick={() => navigate('/ticnote')}>查看TicNote明细</Button>
                </div>
                <div className="source-card">
                  <div className="source-card-head">
                    <Typography.Text strong>短信补充联系</Typography.Text>
                    <Tag color="orange">{context.smsSendRecords.length}条</Tag>
                  </div>
                  <p className="small-text muted">模板、状态、失败原因、退订与黑名单。</p>
                  <Button onClick={() => navigate('/sms')}>查看短信明细</Button>
                </div>
              </div>
            )
          },
          {
            key: 'logs',
            label: '同步日志',
            children: (
              <Card title="沟通接口同步日志" extra={canOpenIntegrationConfig ? <Button onClick={() => navigate('/integrations')}>接口配置</Button> : <Tag>仅查看日志</Tag>}>
                <Table
                  rowKey="id"
                  size="small"
                  pagination={{ pageSize: 6 }}
                  dataSource={context.syncLogs}
                  columns={[
                    { title: '接口', dataIndex: 'provider', render: (value) => <Tag>{value}</Tag> },
                    { title: '开始时间', dataIndex: 'startedAt', render: formatDateTime },
                    { title: '状态', dataIndex: 'status', render: (value) => <Tag color={value === '成功' ? 'green' : value === '失败' ? 'red' : 'orange'}>{value}</Tag> },
                    { title: '成功', dataIndex: 'successCount' },
                    { title: '失败', dataIndex: 'failedCount' },
                    { title: '错误信息', dataIndex: 'errorMessage', ellipsis: true }
                  ]}
                />
              </Card>
            )
          }
        ]}
      />
    </div>
  );
}
