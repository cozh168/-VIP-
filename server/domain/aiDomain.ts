import dayjs from 'dayjs';
import { AiAssistantAnswer, AiSuggestion, FollowTask, User } from '../../src/types';
import { generateAiSuggestion } from '../../src/utils/aiSuggestion';
import { summarizePaymentAmounts, summarizeTodayTasks, WORKBENCH_METRICS_SOURCE } from '../../src/utils/todayWorkbenchMetrics';
import { createAudit } from '../audit';
import { canAccessCustomer, canViewAll } from '../auth';
import { completeLlmJson, getLlmProviderStatus } from '../providers/llmProvider';
import { ServerDB } from '../repository';

type AiErrorCode = 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR';

export type AiWorkflowResult<T> =
  | {
      ok: true;
      data: T;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: AiErrorCode;
      message: string;
    };

export interface AiAssistantOverview {
  scopeText: string;
  metrics: {
    todayTodo: number;
    overdue: number;
    riskCustomers: number;
    expiringMemberships: number;
    failedPayments: number;
    offlinePending: number;
    lowReviews: number;
    weakWecom: number;
    smsAbnormal: number;
    ticNotePending: number;
    kpiRiskSales: number;
  };
  insights: Array<{ title: string; severity: '高' | '中' | '低'; content: string; route: string }>;
  recommendedQuestions: string[];
}

function scopeCustomers(db: ServerDB, user: User) {
  if (canViewAll(user)) return db.customers;
  if (user.role === 'store_manager' || user.role === 'frontdesk') return db.customers.filter((customer) => customer.storeId === user.storeId);
  if (user.role === 'sales') return db.customers.filter((customer) => customer.salesId === user.id);
  return [];
}

function scopeTasks(db: ServerDB, user: User) {
  if (canViewAll(user)) return db.followTasks;
  if (user.role === 'store_manager') return db.followTasks.filter((task) => task.storeId === user.storeId);
  if (user.role === 'sales') return db.followTasks.filter((task) => task.assignedSalesId === user.id);
  if (user.role === 'frontdesk') return db.followTasks.filter((task) => task.storeId === user.storeId && task.source === '前台到店通知');
  return [];
}

function scopeText(user: User) {
  if (['boss', 'admin', 'system_admin', 'finance'].includes(user.role)) return '全集团';
  if (user.role === 'store_manager' || user.role === 'frontdesk') return '本门店';
  if (user.role === 'sales') return '本人客户';
  return '当前权限范围';
}

function salesIdsFor(db: ServerDB, user: User) {
  if (['boss', 'admin', 'system_admin'].includes(user.role)) return new Set(db.users.filter((item) => item.role === 'sales').map((item) => item.id));
  if (user.role === 'store_manager') return new Set(db.users.filter((item) => item.role === 'sales' && item.storeId === user.storeId).map((item) => item.id));
  if (user.role === 'sales') return new Set([user.id]);
  return new Set<string>();
}

function detectIntent(question: string) {
  const q = question.replace(/\s/g, '');
  if (/线下支付|待确认/.test(q)) return 'offline_payment';
  if (/支付.*失败|失败.*支付/.test(q)) return 'failed_payment';
  if (/会员|权益|续费|到期|券包/.test(q)) return 'membership_expiry';
  if (/今天.*任务|今日.*任务|我.*任务|今天要做什么|今天要处理什么/.test(q)) return 'my_tasks_today';
  if (/没有跟进|未跟进|没跟进|未完成|没完成|今天.*跟进|销售.*跟进/.test(q)) return 'unfinished_follow';
  if (/店里|门店|店.*情况|今天.*情况|经营情况/.test(q)) return 'store_today';
  if (/AI质检|质检|评分低|低分|训练|销售.*不足/.test(q)) return 'low_ai_review';
  if (/高风险|流失|风险客户/.test(q)) return 'risk_customers';
  if (/企微|企业微信|无回应|已读/.test(q)) return 'wecom_no_reply';
  if (/短信|退订|黑名单|发送失败/.test(q)) return 'sms_status';
  if (/TicNote|tiknote|听记|通话|电话记录/.test(q)) return 'ticnote';
  if (/KPI|cpi|目标|差多少|达成/.test(q)) return 'kpi_gap';
  if (/到店|接待|忌口|座位|停车/.test(q)) return 'reception';
  return 'overview';
}

function roleBlockedAnswer(intent: string, user: User): AiAssistantAnswer | null {
  if (user.role === 'finance' && ['unfinished_follow', 'risk_customers', 'wecom_no_reply', 'ticnote', 'low_ai_review', 'kpi_gap', 'communication', 'store_today'].includes(intent)) {
    return {
      intent,
      title: '当前角色仅回答财务相关问题',
      content: '财务视角只提供续费金额、支付状态、线下确认、POS核对、储值积分券包等信息；销售跟进、客户风险、企微/TicNote沟通和AI训练由销售、店长或老板查看。',
      highlights: ['可查询：线下支付待确认、支付失败、本月续费金额、POS导入异常', '不可查询：销售私聊、客户风险画像、AI质检训练明细'],
      sources: [{ label: '字段权限矩阵', detail: '财务不可触达客户，不查看销售沟通证据' }],
      actions: [{ label: '查看财务报表', route: '/reports' }, { label: '查看会员续费', route: '/membership-payments' }, { label: '查看POS导入', route: '/pos-sync' }]
    };
  }
  if (user.role === 'frontdesk' && !['reception', 'overview'].includes(intent)) {
    return {
      intent,
      title: '当前角色仅回答接待相关问题',
      content: '前台视角只提供本店到店接待、忌口、座位、停车需求和专属销售通知；销售跟进、支付、AI质检和完整客户画像不在前台权限范围内。',
      highlights: ['可查询：到店客户接待提醒、忌口过敏、座位停车、专属销售', '不可查询：完整消费、支付记录、销售质检、客户风险画像'],
      sources: [{ label: '字段权限矩阵', detail: '前台只看接待必要信息' }],
      actions: [{ label: '进入到店识别', route: '/frontdesk' }]
    };
  }
  return null;
}

function truncateQuestion(question: string) {
  const normalized = question.trim() || '概览';
  return normalized.length > 80 ? `${normalized.slice(0, 80)}...` : normalized;
}

function addScopeEvidence(answer: AiAssistantAnswer, user: User, evidence?: { customers?: number; tasks?: number; memberships?: number; payments?: number }) {
  const scope = scopeText(user);
  const detail = evidence
    ? `当前答案已按${scope}过滤：客户${evidence.customers ?? 0}个、任务${evidence.tasks ?? 0}个、会员权益${evidence.memberships ?? 0}条、支付订单${evidence.payments ?? 0}条`
    : `当前答案按${scope}权限生成，未返回越权明细`;
  const sources = answer.sources.some((source) => source.label === '数据范围')
    ? answer.sources
    : [{ label: '数据范围', detail }, ...answer.sources];
  return { ...answer, sources };
}

function clampPercent(value: unknown, fallback: number) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(45, Math.min(98, Math.round(number)));
}

function compactList(value: unknown, fallback: string[], max = 6) {
  if (!Array.isArray(value)) return fallback;
  const list = value.map((item) => String(item || '').trim()).filter(Boolean);
  return list.length ? list.slice(0, max) : fallback;
}

function compactString(value: unknown, fallback: string, max = 360) {
  const text = typeof value === 'string' ? value.trim() : '';
  return text ? text.slice(0, max) : fallback;
}

function safeChannel(value: unknown, fallback: AiSuggestion['recommendedChannel']): AiSuggestion['recommendedChannel'] {
  const channels: AiSuggestion['recommendedChannel'][] = ['企业微信', '短信', '电话', '到店', 'TicNote听记', '手动记录'];
  return channels.includes(value as AiSuggestion['recommendedChannel']) ? value as AiSuggestion['recommendedChannel'] : fallback;
}

function canUseLlmForAssistantAnswer(answer: AiAssistantAnswer) {
  if (['overview', 'unfinished_follow', 'my_tasks_today', 'store_today'].includes(answer.intent)) return false;
  return !/^当前角色/.test(answer.title);
}

function buildTodayWorkloadAnswer(intent: string, scope: string, customerCount: number, tasks: FollowTask[], payments: ServerDB['paymentOrders']): AiAssistantAnswer {
  const taskMetrics = summarizeTodayTasks(tasks);
  const paymentMetrics = summarizePaymentAmounts(payments);
  return {
    intent,
    title: intent === 'my_tasks_today' ? '今日任务与待办' : '运营概览',
    content: `${scope}你有${customerCount}个客户，今日待办${taskMetrics.todayUnfinished}项，今日应处理${taskMetrics.todayRequired}项，已完成${taskMetrics.todayCompleted}项；今日续费到账${paymentMetrics.todaySuccessAmount.toLocaleString()}元。`,
    highlights: [
      `客户数：${customerCount}`,
      `今日待办：${taskMetrics.todayUnfinished}项`,
      `今日应处理：${taskMetrics.todayRequired}项`,
      `完成率：${taskMetrics.progressPercent}%`,
      `今日续费到账：${paymentMetrics.todaySuccessAmount.toLocaleString()}元`
    ],
    sources: [
      WORKBENCH_METRICS_SOURCE,
      { label: '跟进任务', detail: `${tasks.length}条任务（权限范围内）` },
      { label: '客户主档案', detail: `${customerCount}个客户` }
    ],
    actions: [
      { label: '打开今日工作台', route: '/workbench' },
      { label: '查看跟进任务', route: '/tasks' }
    ]
  };
}

function latestCustomerEvidence(db: ServerDB, customerId: string) {
  return {
    orders: db.posOrders
      .filter((item) => item.customerId === customerId)
      .sort((a, b) => dayjs(b.consumedAt).valueOf() - dayjs(a.consumedAt).valueOf())
      .slice(0, 3)
      .map((order) => ({
        consumedAt: order.consumedAt,
        amount: order.amount,
        dishes: order.dishes.map((dish) => dish.name).slice(0, 4)
      })),
    interactions: db.interactions
      .filter((item) => item.customerId === customerId)
      .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf())
      .slice(0, 5)
      .map((item) => ({
        channel: item.channel,
        type: item.type,
        result: item.result,
        summary: item.summary,
        createdAt: item.createdAt
      })),
    ticNotes: db.ticNoteRecords
      .filter((item) => item.customerId === customerId)
      .sort((a, b) => dayjs(b.callTime).valueOf() - dayjs(a.callTime).valueOf())
      .slice(0, 3)
      .map((item) => ({
        callTime: item.callTime,
        sentiment: item.sentiment,
        summary: item.summary,
        keywords: item.keywords,
        nextAction: item.nextAction
      })),
    memberships: db.memberships
      .filter((item) => item.customerId === customerId)
      .map((item) => ({
        membershipName: item.membershipName,
        status: item.status,
        expireAt: item.expireAt,
        benefits: item.benefits.map((benefit) => benefit.name).slice(0, 4)
      })),
    payments: db.paymentOrders
      .filter((item) => item.customerId === customerId)
      .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf())
      .slice(0, 3)
      .map((item) => ({
        productName: item.productName,
        actualAmount: item.actualAmount,
        paymentStatus: item.paymentStatus,
        createdAt: item.createdAt
      }))
  };
}

type LlmSuggestionPatch = Partial<Pick<
  AiSuggestion,
  | 'riskJudgement'
  | 'recommendedChannel'
  | 'channelReason'
  | 'bestContactTime'
  | 'communicationTopic'
  | 'decisionReason'
  | 'conversionGoal'
  | 'actionChecklist'
  | 'attentionPoints'
  | 'recommendedScript'
  | 'avoidExpressions'
  | 'nextAction'
  | 'renewalSuggestion'
  | 'smsSuggestion'
  | 'paymentSuggestion'
  | 'confidence'
>>;

async function enhanceSuggestionWithLlm(db: ServerDB, user: User, customerId: string, taskId: string | undefined, base: AiSuggestion): Promise<AiSuggestion> {
  const customer = db.customers.find((item) => item.id === customerId);
  if (!customer) return base;
  const task = taskId ? db.followTasks.find((item) => item.id === taskId) : db.followTasks.find((item) => item.customerId === customer.id && !['已完成', '已取消'].includes(item.status));
  const provider = getLlmProviderStatus();
  if (!provider.runtimeReady) return base;

  const evidence = latestCustomerEvidence(db, customer.id);
  const result = await completeLlmJson<LlmSuggestionPatch>('sales_suggestion', [
    {
      role: 'system',
      content: [
        '你是老友批萨集团VIP销售运营AI助手，只能基于输入的系统数据给出销售下一步动作。',
        '不要编造系统外事实，不输出手机号、密钥、支付链接或隐私字段。',
        '必须只返回JSON对象，字段可包含：riskJudgement,recommendedChannel,channelReason,bestContactTime,communicationTopic,decisionReason,conversionGoal,actionChecklist,attentionPoints,recommendedScript,avoidExpressions,nextAction,renewalSuggestion,smsSuggestion,paymentSuggestion,confidence。',
        'recommendedChannel只能是：企业微信、短信、电话、到店、TicNote听记、手动记录。'
      ].join('\n')
    },
    {
      role: 'user',
      content: JSON.stringify({
        customer: {
          name: customer.name,
          vipLevel: customer.vipLevel,
          totalSpend: customer.totalSpend,
          consumeCount: customer.consumeCount,
          avgOrderAmount: customer.avgOrderAmount,
          storedValueBalance: customer.storedValueBalance,
          couponCount: customer.couponCount,
          riskLevel: customer.riskLevel,
          tags: customer.tags,
          isEnterprise: customer.isEnterprise,
          preference: {
            taste: customer.preference.taste,
            allergies: customer.preference.allergies,
            avoidFood: customer.preference.avoidFood,
            seatPreference: customer.preference.seatPreference,
            favoriteDishes: customer.preference.favoriteDishes
          }
        },
        task: task ? {
          source: task.source,
          status: task.status,
          dueAt: task.dueAt,
          nodeId: task.nodeId,
          lastInteractionSummary: task.lastInteractionSummary,
          recommendedRenewalPlan: task.recommendedRenewalPlan
        } : undefined,
        evidence,
        ruleSuggestion: {
          riskJudgement: base.riskJudgement,
          recommendedChannel: base.recommendedChannel,
          channelReason: base.channelReason,
          communicationTopic: base.communicationTopic,
          decisionReason: base.decisionReason,
          nextAction: base.nextAction,
          actionChecklist: base.actionChecklist,
          attentionPoints: base.attentionPoints,
          recommendedScript: base.recommendedScript
        }
      })
    }
  ], { maxTokens: 1200 });

  if (!result.ok || !result.data) {
    createAudit(db, user, {
      module: 'AI销售教练',
      action: '调用大模型生成销售建议失败',
      targetType: '客户',
      targetId: customer.id,
      targetName: customer.name,
      after: JSON.stringify({ provider: provider.provider, model: provider.model, reason: result.errorMessage }),
      summary: `${customer.name}的大模型建议调用失败，已使用规则引擎兜底`,
      result: '失败',
      storeId: customer.storeId
    });
    return base;
  }

  const patch = result.data;
  const enhanced: AiSuggestion = {
    ...base,
    modelVersion: `bailian:${result.provider.model}`,
    confidence: clampPercent(patch.confidence, Math.max(base.confidence, 82)),
    riskJudgement: compactString(patch.riskJudgement, base.riskJudgement, 260),
    recommendedChannel: safeChannel(patch.recommendedChannel, base.recommendedChannel),
    channelReason: compactString(patch.channelReason, base.channelReason, 220),
    bestContactTime: compactString(patch.bestContactTime, base.bestContactTime, 120),
    communicationTopic: compactString(patch.communicationTopic, base.communicationTopic, 160),
    decisionReason: compactString(patch.decisionReason, base.decisionReason, 360),
    conversionGoal: compactString(patch.conversionGoal, base.conversionGoal, 160),
    actionChecklist: compactList(patch.actionChecklist, base.actionChecklist, 6),
    attentionPoints: compactList(patch.attentionPoints, base.attentionPoints, 6),
    recommendedScript: compactString(patch.recommendedScript, base.recommendedScript, 420),
    avoidExpressions: compactList(patch.avoidExpressions, base.avoidExpressions, 5),
    nextAction: compactString(patch.nextAction, base.nextAction, 220),
    renewalSuggestion: compactString(patch.renewalSuggestion, base.renewalSuggestion || '', 220) || base.renewalSuggestion,
    smsSuggestion: compactString(patch.smsSuggestion, base.smsSuggestion || '', 220) || base.smsSuggestion,
    paymentSuggestion: compactString(patch.paymentSuggestion, base.paymentSuggestion || '', 220) || base.paymentSuggestion
  };

  createAudit(db, user, {
    module: 'AI销售教练',
    action: '调用大模型生成销售建议',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    after: JSON.stringify({ provider: result.provider.provider, model: result.provider.model, durationMs: result.durationMs, confidence: enhanced.confidence }),
    summary: `已使用阿里云百炼生成${customer.name}的销售建议`,
    storeId: customer.storeId
  });
  return enhanced;
}

type LlmAssistantPatch = Partial<Pick<AiAssistantAnswer, 'title' | 'content' | 'highlights'>>;

async function enhanceAssistantAnswerWithLlm(db: ServerDB, user: User, question: string, base: AiAssistantAnswer): Promise<AiAssistantAnswer> {
  const provider = getLlmProviderStatus();
  if (!provider.runtimeReady || !canUseLlmForAssistantAnswer(base)) return base;

  const result = await completeLlmJson<LlmAssistantPatch>('assistant_answer', [
    {
      role: 'system',
      content: [
        '你是老友批萨集团VIP运营后台的AI数据助手。',
        '你只能改写和强化给定答案，不能新增不存在的数据，不能越权，不能编造客户名单。',
        '回答要短、可执行，适合老板、店长或销售直接看。',
        '必须只返回JSON对象，字段为 title, content, highlights。'
      ].join('\n')
    },
    {
      role: 'user',
      content: JSON.stringify({
        question,
        role: user.roleName,
        baseAnswer: base
      })
    }
  ], { maxTokens: 900 });

  if (!result.ok || !result.data) {
    createAudit(db, user, {
      module: 'AI销售教练',
      action: 'AI助手大模型问答失败',
      targetType: '系统',
      before: truncateQuestion(question),
      after: JSON.stringify({ provider: provider.provider, model: provider.model, reason: result.errorMessage }),
      summary: `AI助手大模型问答失败，已使用规则回答：${truncateQuestion(question)}`,
      result: '失败',
      storeId: user.storeId
    });
    return base;
  }

  const enhanced: AiAssistantAnswer = {
    ...base,
    title: compactString(result.data.title, base.title, 60),
    content: compactString(result.data.content, base.content, 300),
    highlights: compactList(result.data.highlights, base.highlights, 6),
    sources: [
      ...base.sources,
      { label: '大模型', detail: `阿里云百炼 ${result.provider.model}，基于已授权系统数据改写` }
    ]
  };

  createAudit(db, user, {
    module: 'AI销售教练',
    action: 'AI助手大模型问答',
    targetType: '系统',
    before: truncateQuestion(question),
    after: JSON.stringify({ provider: result.provider.provider, model: result.provider.model, durationMs: result.durationMs }),
    summary: `AI助手已调用阿里云百炼回答：${truncateQuestion(question)}`,
    storeId: user.storeId
  });
  return enhanced;
}

function activeTaskFor(db: ServerDB, user: User, customerId: string, taskId?: string): FollowTask | undefined | null {
  if (!taskId) return scopeTasks(db, user).find((task) => task.customerId === customerId && !['已完成', '已取消'].includes(task.status));
  const task = db.followTasks.find((item) => item.id === taskId);
  if (!task) return null;
  if (task.customerId !== customerId) return null;
  if (!scopeTasks(db, user).some((item) => item.id === task.id)) return null;
  return task;
}

export function getAiSuggestionWorkflow(db: ServerDB, user: User, customerId: string, taskId?: string): AiWorkflowResult<AiSuggestion> {
  if (!customerId) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: 'customerId不能为空' };
  if (user.role === 'finance' || user.role === 'frontdesk') {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能生成客户跟进AI建议' };
  }
  const customer = db.customers.find((item) => item.id === customerId);
  if (!customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在' };
  if (!canAccessCustomer(user, customer)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权生成该客户AI建议' };
  const task = activeTaskFor(db, user, customer.id, taskId);
  if (taskId && !task) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权使用该任务生成客户AI建议' };
  const suggestion = generateAiSuggestion(customer, db.posOrders, db.interactions, db.ticNoteRecords, db.knowledgeItems, task || undefined, db.memberships, db.paymentOrders, db.smsConsents);
  createAudit(db, user, {
    module: 'AI销售教练',
    action: '生成AI销售建议',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    summary: `生成${customer.name}的AI跟进建议`,
    storeId: customer.storeId
  });
  return { ok: true, data: suggestion };
}

export async function getAiSuggestionWorkflowAsync(db: ServerDB, user: User, customerId: string, taskId?: string): Promise<AiWorkflowResult<AiSuggestion>> {
  const base = getAiSuggestionWorkflow(db, user, customerId, taskId);
  if (!base.ok) return base;
  const enhanced = await enhanceSuggestionWithLlm(db, user, customerId, taskId, base.data);
  return { ok: true, data: enhanced };
}

export function getAiAssistantOverviewWorkflow(db: ServerDB, user: User): AiWorkflowResult<AiAssistantOverview> {
  const customers = scopeCustomers(db, user);
  const customerIds = new Set(customers.map((customer) => customer.id));
  const scopedSalesIds = salesIdsFor(db, user);
  const tasks = scopeTasks(db, user).filter((task) => customerIds.has(task.customerId));
  const payments = db.paymentOrders.filter((order) => customerIds.has(order.customerId));
  const memberships = db.memberships.filter((membership) => customerIds.has(membership.customerId));
  const reviews = db.salesActionReviews.filter((review) => customerIds.has(review.customerId) && (scopedSalesIds.size ? scopedSalesIds.has(review.salesId) : false));
  const wecom = db.wecomMessages.filter((message) => customerIds.has(message.customerId) && (scopedSalesIds.size ? scopedSalesIds.has(message.salesId) : false));
  const sms = db.smsSendRecords.filter((record) => customerIds.has(record.customerId));
  const ticNotes = db.ticNoteRecords.filter((record) => record.customerId && customerIds.has(record.customerId));
  const taskMetrics = summarizeTodayTasks(tasks);
  const expiringMemberships = memberships.filter((membership) => {
    const left = dayjs(membership.expireAt).diff(dayjs(), 'day');
    return left >= 0 && left <= 30 && membership.status !== 'renewed';
  });
  const failedPayments = payments.filter((order) => order.paymentStatus === 'failed');
  const offlinePending = payments.filter((order) => order.paymentStatus === 'offline_pending_confirm');
  const lowReviews = reviews.filter((review) => review.score < 75);
  const weakWecom = wecom.filter((message) => ['已读', '失败'].includes(message.status));
  const smsAbnormal = sms.filter((record) => ['failed', 'blocked', 'unsubscribed', 'rejected'].includes(record.status));
  const ticNotePending = ticNotes.filter((record) => record.nextAction || record.sentiment === '消极');
  const canSeeCustomerRisk = !['finance', 'frontdesk'].includes(user.role);

  return {
    ok: true,
    data: {
      scopeText: scopeText(user),
      metrics: {
        todayTodo: taskMetrics.todayUnfinished,
        overdue: tasks.filter((task) => task.status === '已逾期').length,
        riskCustomers: canSeeCustomerRisk ? customers.filter((customer) => customer.riskLevel !== '低风险').length : 0,
        expiringMemberships: expiringMemberships.length,
        failedPayments: failedPayments.length,
        offlinePending: offlinePending.length,
        lowReviews: user.role === 'finance' || user.role === 'frontdesk' ? 0 : lowReviews.length,
        weakWecom: user.role === 'finance' || user.role === 'frontdesk' ? 0 : weakWecom.length,
        smsAbnormal: smsAbnormal.length,
        ticNotePending: user.role === 'finance' || user.role === 'frontdesk' ? 0 : ticNotePending.length,
        kpiRiskSales: new Set(lowReviews.map((review) => review.salesId)).size
      },
      insights: [
        {
          title: '销售执行异常',
          severity: tasks.some((task) => task.status === '已逾期') ? '高' : '中',
          content: `今日待办${taskMetrics.todayUnfinished}项，今日应处理${taskMetrics.todayRequired}项，逾期${tasks.filter((task) => task.status === '已逾期').length}个。`,
          route: '/tasks'
        },
        {
          title: '会员续费异常',
          severity: expiringMemberships.length > 5 ? '高' : '中',
          content: `30天内到期${expiringMemberships.length}个，支付失败${failedPayments.length}个，线下待确认${offlinePending.length}个。`,
          route: '/membership-payments'
        },
        {
          title: '沟通触达异常',
          severity: weakWecom.length + smsAbnormal.length > 5 ? '高' : '中',
          content: `企微弱回应${user.role === 'finance' || user.role === 'frontdesk' ? 0 : weakWecom.length}条，短信异常${smsAbnormal.length}条，TicNote待处理${user.role === 'finance' || user.role === 'frontdesk' ? 0 : ticNotePending.length}条。`,
          route: '/communications'
        },
        {
          title: '销售能力异常',
          severity: lowReviews.length > 3 ? '高' : '中',
          content: `AI质检低分${user.role === 'finance' || user.role === 'frontdesk' ? 0 : lowReviews.length}条。`,
          route: '/ai-coach'
        }
      ],
      recommendedQuestions: [
        '我今天有什么任务？',
        '今天哪些销售没有完成跟进？',
        '今天店里的情况怎么样？',
        '哪些会员即将到期还没续费？',
        '今天有哪些支付失败？',
        '哪些客户企微无回应？',
        '哪些销售AI质检分低？'
      ]
    }
  };
}

export function askAiAssistantWorkflow(db: ServerDB, user: User, question = ''): AiWorkflowResult<AiAssistantAnswer> {
  const intent = detectIntent(question);
  const blocked = roleBlockedAnswer(intent, user);
  if (blocked) {
    const scopedBlocked = addScopeEvidence(blocked, user);
    createAudit(db, user, {
      module: 'AI销售教练',
      action: 'AI助手越权拦截',
      targetType: '系统',
      before: truncateQuestion(question),
      after: JSON.stringify({ intent, scope: scopeText(user), returnedSources: scopedBlocked.sources.length }),
      summary: `AI助手按角色权限拦截问题：${truncateQuestion(question)}`,
      result: '拦截',
      storeId: user.storeId
    });
    return { ok: true, data: scopedBlocked };
  }
  const customers = scopeCustomers(db, user);
  const customerIds = new Set(customers.map((customer) => customer.id));
  const scopedSalesIds = salesIdsFor(db, user);
  const tasks = scopeTasks(db, user).filter((task) => customerIds.has(task.customerId));
  const payments = db.paymentOrders.filter((order) => customerIds.has(order.customerId));
  const memberships = db.memberships.filter((membership) => customerIds.has(membership.customerId));
  const reviews = db.salesActionReviews.filter((review) => customerIds.has(review.customerId) && scopedSalesIds.has(review.salesId));
  const wecom = db.wecomMessages.filter((message) => customerIds.has(message.customerId) && scopedSalesIds.has(message.salesId));
  const sms = db.smsSendRecords.filter((record) => customerIds.has(record.customerId));
  const ticNotes = db.ticNoteRecords.filter((record) => record.customerId && customerIds.has(record.customerId));
  const text = scopeText(user);
  let answer: AiAssistantAnswer;

  if (intent === 'my_tasks_today') {
    answer = buildTodayWorkloadAnswer(intent, text, customers.length, tasks, payments);
  } else if (intent === 'unfinished_follow') {
    const taskMetrics = summarizeTodayTasks(tasks);
    const overdue = tasks.filter((task) => task.status === '已逾期');
    answer = {
      intent,
      title: '今日未完成跟进',
      content: `${text}今日待办${taskMetrics.todayUnfinished}项，今日应处理${taskMetrics.todayRequired}项，另有${overdue.length}个逾期任务。`,
      highlights: [
        `今日待办：${taskMetrics.todayUnfinished}项`,
        `今日应处理：${taskMetrics.todayRequired}项`,
        `逾期：${overdue.length}个`
      ],
      sources: [WORKBENCH_METRICS_SOURCE, { label: '跟进任务', detail: `${tasks.length}条任务，按角色权限过滤` }],
      actions: [{ label: '查看跟进任务', route: '/tasks' }, { label: '打开今日工作台', route: '/workbench' }]
    };
  } else if (intent === 'membership_expiry') {
    const expiring = memberships.filter((item) => {
      const left = dayjs(item.expireAt).diff(dayjs(), 'day');
      return left >= 0 && left <= 30 && item.status !== 'renewed';
    });
    const expired = memberships.filter((item) => dayjs(item.expireAt).isBefore(dayjs()) && item.status !== 'renewed');
    answer = {
      intent,
      title: '会员权益与续费提醒',
      content: `${text}有${expiring.length}个会员权益30天内到期，其中${expired.length}个已到期未续费。`,
      highlights: [`30天内到期：${expiring.length}个`, `已到期：${expired.length}个`, `权益总数：${memberships.length}条`],
      sources: [{ label: '会员权益', detail: `${memberships.length}条权益记录` }],
      actions: [{ label: '查看会员续费', route: '/membership-payments' }, { label: '查看跟进任务', route: '/tasks' }]
    };
  } else if (intent === 'failed_payment' || intent === 'offline_payment') {
    const target = payments.filter((order) => (intent === 'failed_payment' ? order.paymentStatus === 'failed' : order.paymentStatus === 'offline_pending_confirm'));
    answer = {
      intent,
      title: intent === 'failed_payment' ? '支付失败客户' : '线下支付待确认',
      content: `${text}${intent === 'failed_payment' ? '支付失败' : '线下支付待确认'}订单有${target.length}条。`,
      highlights: target.slice(0, 5).map((order) => `${customers.find((customer) => customer.id === order.customerId)?.name || order.customerId}：${order.productName} ${order.actualAmount}元`),
      sources: [{ label: '支付订单', detail: `${payments.length}条订单` }],
      actions: [{ label: '查看会员续费', route: '/membership-payments' }]
    };
  } else if (intent === 'risk_customers') {
    const risks = customers.filter((customer) => customer.riskLevel !== '低风险').sort((a, b) => b.totalSpend - a.totalSpend);
    answer = {
      intent,
      title: '风险客户',
      content: `${text}当前有${risks.length}个中高风险客户，建议优先处理高消费且长期未互动客户。`,
      highlights: risks.slice(0, 5).map((customer) => `${customer.name}：${customer.vipLevel}，累计${customer.totalSpend.toLocaleString()}元，${customer.riskLevel}`),
      sources: [{ label: '客户风险标签', detail: `${customers.length}个客户` }],
      actions: [{ label: '查看VIP客户池', route: '/vip-customers' }, { label: '查看今日工作台', route: '/workbench' }]
    };
  } else if (intent === 'wecom_no_reply' || intent === 'sms_status' || intent === 'ticnote') {
    const weak = wecom.filter((message) => ['已读', '失败'].includes(message.status));
    const smsAbnormal = sms.filter((record) => ['failed', 'blocked', 'unsubscribed', 'rejected'].includes(record.status));
    const ticNotePending = ticNotes.filter((record) => record.nextAction || record.sentiment === '消极');
    answer = {
      intent,
      title: '沟通证据概览',
      content: `${text}企微弱回应${weak.length}条、短信异常${smsAbnormal.length}条、TicNote待处理${ticNotePending.length}条。`,
      highlights: [`企微弱回应：${weak.length}`, `短信异常：${smsAbnormal.length}`, `TicNote待处理：${ticNotePending.length}`],
      sources: [{ label: '沟通数据中心', detail: '企微、短信、TicNote统一作为客户沟通证据' }],
      actions: [{ label: '查看沟通数据', route: '/communications' }]
    };
  } else if (intent === 'low_ai_review' || intent === 'kpi_gap') {
    const low = reviews.filter((review) => review.score < 75).sort((a, b) => a.score - b.score);
    answer = {
      intent,
      title: 'AI质检低分与训练建议',
      content: `${text}AI质检低于75分的跟进记录有${low.length}条，建议优先安排画像引用、异议处理和下一步闭环训练。`,
      highlights: low.slice(0, 5).map((review) => `${db.users.find((item) => item.id === review.salesId)?.name || '-'}：${review.score}分，${review.problems[0]?.title || review.aiAdvice}`),
      sources: [{ label: 'AI质检记录', detail: `${reviews.length}条记录` }],
      actions: [{ label: '查看AI销售教练', route: '/ai-coach' }, { label: '查看销售KPI', route: '/sales-kpi' }]
    };
  } else {
    answer = buildTodayWorkloadAnswer(intent, text, customers.length, tasks, payments);
  }

  answer = addScopeEvidence(answer, user, {
    customers: customers.length,
    tasks: tasks.length,
    memberships: memberships.length,
    payments: payments.length
  });

  createAudit(db, user, {
    module: 'AI销售教练',
    action: 'AI助手问答',
    targetType: '系统',
    before: truncateQuestion(question),
    after: JSON.stringify({ intent, scope: text, returnedSources: answer.sources.length, returnedActions: answer.actions.length }),
    summary: `AI助手回答问题：${truncateQuestion(question)}`,
    storeId: user.storeId
  });
  return { ok: true, data: answer };
}

export async function askAiAssistantWorkflowAsync(db: ServerDB, user: User, question = ''): Promise<AiWorkflowResult<AiAssistantAnswer>> {
  const base = askAiAssistantWorkflow(db, user, question);
  if (!base.ok) return base;
  const enhanced = await enhanceAssistantAnswerWithLlm(db, user, question, base.data);
  return { ok: true, data: enhanced };
}
