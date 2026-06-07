import dayjs from 'dayjs';
import { AiAssistantAnswer, User } from '../types';
import { getCustomerValueSummary } from '../utils/vip';
import { summarizePaymentAmounts, summarizeTodayTasks, WORKBENCH_METRICS_SOURCE } from '../utils/todayWorkbenchMetrics';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { getDemoRuntime, scopeCustomersForUser } from './demoRuntime';
import { wait } from './timing';

const isToday = (value?: string) => Boolean(value && dayjs(value).isSame(dayjs(), 'day'));

type DemoDB = Awaited<ReturnType<typeof getDemoRuntime>>['mockDB'];

function customerIdsFor(db: DemoDB, user: User | null) {
  return new Set(scopeCustomersForUser(db.customers, user).map((customer) => customer.id));
}

function salesIdsFor(db: DemoDB, user: User | null) {
  if (!user) return new Set<string>();
  if (['boss', 'admin', 'system_admin'].includes(user.role)) return new Set(db.users.filter((item) => item.role === 'sales').map((item) => item.id));
  if (user.role === 'store_manager') return new Set(db.users.filter((item) => item.role === 'sales' && item.storeId === user.storeId).map((item) => item.id));
  if (user.role === 'sales') return new Set([user.id]);
  return new Set<string>();
}

function scopeTasksForUser(db: DemoDB, user: User | null) {
  if (!user) return [];
  if (['boss', 'admin', 'system_admin', 'finance'].includes(user.role)) return db.followTasks;
  if (user.role === 'store_manager') return db.followTasks.filter((task) => task.storeId === user.storeId);
  if (user.role === 'sales') return db.followTasks.filter((task) => task.assignedSalesId === user.id);
  return db.followTasks.filter((task) => task.storeId === user.storeId);
}

function roleScopeText(user: User | null) {
  if (!user) return '未登录';
  if (['boss', 'admin', 'system_admin', 'finance'].includes(user.role)) return '全集团';
  if (user.role === 'store_manager' || user.role === 'frontdesk') return '本门店';
  if (user.role === 'sales') return '本人客户';
  return '当前权限范围';
}

function canViewUnlinkedTicNotes(user: User | null) {
  return Boolean(user && ['boss', 'admin', 'system_admin'].includes(user.role));
}

function buildAnswer(answer: AiAssistantAnswer): AiAssistantAnswer {
  return answer;
}

function roleBlockedAnswer(intent: string, user: User): AiAssistantAnswer | null {
  if (user.role === 'finance' && ['unfinished_follow', 'risk_customers', 'wecom_no_reply', 'ticnote', 'low_ai_review', 'kpi_gap'].includes(intent)) {
    return buildAnswer({
      intent,
      title: '当前角色仅回答财务相关问题',
      content: '财务视角只提供续费金额、支付状态、线下确认、POS核对、储值积分券包等信息；销售跟进、客户风险、企微/TicNote互动和AI销售教练数据由销售、店长或老板查看。',
      highlights: ['可查询：线下支付待确认、支付失败、本月续费金额、POS导入异常', '不可查询：销售私聊、客户风险画像、AI销售教练训练明细'],
      sources: [{ label: '字段权限矩阵', detail: '财务不可触达客户，不查看销售沟通证据' }],
      actions: [{ label: '查看财务报表', route: '/reports' }, { label: '查看会员续费', route: '/membership-payments' }, { label: '查看POS导入', route: '/pos-sync' }]
    });
  }

  if (user.role === 'frontdesk' && ['unfinished_follow', 'risk_customers', 'wecom_no_reply', 'ticnote', 'low_ai_review', 'kpi_gap', 'failed_payment', 'offline_payment', 'membership_expiry', 'sms_status'].includes(intent)) {
    return buildAnswer({
      intent,
      title: '当前角色仅回答接待相关问题',
      content: '前台视角只提供本店到店接待、忌口、座位、停车需求和专属销售通知；销售跟进、支付、AI销售教练和完整客户画像不在前台权限范围内。',
      highlights: ['可查询：到店客户接待提醒、忌口过敏、座位停车、专属销售', '不可查询：完整消费、支付记录、销售跟进评估、客户风险画像'],
      sources: [{ label: '字段权限矩阵', detail: '前台只看接待必要信息' }],
      actions: [{ label: '进入到店识别', route: '/frontdesk' }]
    });
  }

  return null;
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
  return 'overview';
}

export async function askAiAssistant(question: string, user: User | null): Promise<AiAssistantAnswer> {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<AiAssistantAnswer>('/api/ai/assistant', { method: 'POST', body: { question } }));
  }
  const intent = detectIntent(question);
  const blocked = user ? roleBlockedAnswer(intent, user) : null;
  if (blocked) return wait(blocked);
  const { mockDB } = await getDemoRuntime();
  const customers = scopeCustomersForUser(mockDB.customers, user);
  const customerIds = customerIdsFor(mockDB, user);
  const salesIds = salesIdsFor(mockDB, user);
  const tasks = scopeTasksForUser(mockDB, user).filter((task) => customerIds.has(task.customerId));
  const payments = mockDB.paymentOrders.filter((order) => customerIds.has(order.customerId));
  const memberships = mockDB.memberships.filter((membership) => customerIds.has(membership.customerId));
  const reviews = mockDB.salesActionReviews.filter((review) => salesIds.has(review.salesId) && customerIds.has(review.customerId));
  const wecom = mockDB.wecomMessages.filter((message) => salesIds.has(message.salesId) && customerIds.has(message.customerId));
  const sms = mockDB.smsSendRecords.filter((record) => customerIds.has(record.customerId));
  const ticNotes = mockDB.ticNoteRecords.filter((record) => (record.customerId ? customerIds.has(record.customerId) : canViewUnlinkedTicNotes(user)));
  const scopeText = roleScopeText(user);
  const taskRoute = user?.role === 'finance' ? '/membership-payments' : user?.role === 'frontdesk' ? '/frontdesk' : '/tasks';
  const communicationRoute =
    user?.role === 'sales'
      ? '/tasks'
      : user?.role === 'finance'
        ? '/reports'
        : user?.role === 'frontdesk'
          ? '/frontdesk'
          : '/communications';
  const membershipRoute = user?.role === 'sales' ? '/tasks' : user?.role === 'frontdesk' ? '/frontdesk' : '/membership-payments';
  const coachRoute =
    user?.role === 'sales'
      ? '/sales-kpi'
      : user?.role === 'finance'
        ? '/reports'
        : user?.role === 'frontdesk'
          ? '/frontdesk'
          : '/ai-coach';

  if (intent === 'my_tasks_today') {
    const taskMetrics = summarizeTodayTasks(tasks);
    const paymentMetrics = summarizePaymentAmounts(payments);
    return wait(buildAnswer({
      intent,
      title: '今日任务与待办',
      content: `${scopeText}你有${customers.length}个客户，今日待办${taskMetrics.todayUnfinished}项，今日应处理${taskMetrics.todayRequired}项，已完成${taskMetrics.todayCompleted}项；今日续费到账${paymentMetrics.todaySuccessAmount.toLocaleString()}元。`,
      highlights: [
        `客户数：${customers.length}`,
        `今日待办：${taskMetrics.todayUnfinished}项`,
        `今日应处理：${taskMetrics.todayRequired}项`,
        `完成率：${taskMetrics.progressPercent}%`,
        `今日续费到账：${paymentMetrics.todaySuccessAmount.toLocaleString()}元`
      ],
      sources: [WORKBENCH_METRICS_SOURCE, { label: '跟进任务', detail: `${tasks.length}条任务（权限范围内）` }],
      actions: [{ label: '打开今日工作台', route: '/workbench' }, { label: '查看跟进任务', route: '/tasks' }]
    }));
  }

  if (intent === 'unfinished_follow') {
    const taskMetrics = summarizeTodayTasks(tasks);
    const overdue = tasks.filter((task) => task.status === '已逾期');
    const openTodayTasks = tasks.filter((task) => isToday(task.dueAt) && !['已完成', '已取消'].includes(task.status));
    const salesCount = new Map<string, number>();
    [...openTodayTasks, ...overdue].forEach((task) => salesCount.set(task.assignedSalesId, (salesCount.get(task.assignedSalesId) || 0) + 1));
    const topSales = [...salesCount.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([salesId, count]) => `${mockDB.users.find((item) => item.id === salesId)?.name || salesId} ${count}个`);
    return wait(buildAnswer({
      intent,
      title: '今日未完成跟进',
      content: `${scopeText}今日待办${taskMetrics.todayUnfinished}项，今日应处理${taskMetrics.todayRequired}项，另有${overdue.length}个逾期任务。`,
      highlights: [
        `今日待办：${taskMetrics.todayUnfinished}项`,
        `今日应处理：${taskMetrics.todayRequired}项`,
        `逾期：${overdue.length}个`,
        topSales.length ? `重点销售：${topSales.join('、')}` : '暂无销售积压'
      ],
      sources: [
        { label: '跟进任务', detail: `${tasks.length}条任务，按当前角色权限过滤` },
        { label: '客户主档案', detail: `${customers.length}个客户` }
      ],
      actions: [{ label: '查看跟进任务', route: '/tasks' }, { label: '打开今日工作台', route: '/workbench' }]
    }));
  }

  if (intent === 'store_today') {
    const taskMetrics = summarizeTodayTasks(tasks);
    const todayPayments = payments.filter((order) => isToday(order.createdAt) || isToday(order.paidAt));
    const successAmount = todayPayments.filter((order) => order.paymentStatus === 'success').reduce((sum, order) => sum + order.actualAmount, 0);
    const risks = customers.filter((customer) => customer.riskLevel !== '低风险');
    if (user?.role === 'finance') {
      const failed = todayPayments.filter((order) => order.paymentStatus === 'failed').length;
      const offline = todayPayments.filter((order) => order.paymentStatus === 'offline_pending_confirm').length;
      return wait(buildAnswer({
        intent,
        title: '今日财务处理情况',
        content: `全集团今日支付相关订单${todayPayments.length}条，支付成功金额${successAmount.toLocaleString()}元，线下待确认${offline}条，支付失败${failed}条。`,
        highlights: [
          `支付成功金额：${successAmount.toLocaleString()}元`,
          `线下待确认：${offline}条`,
          `支付失败：${failed}条`
        ],
        sources: [
          { label: '支付订单', detail: `${todayPayments.length}条今日相关订单` },
          { label: '字段权限', detail: '财务视角不展示销售沟通与客户作战细节' }
        ],
        actions: [
          { label: '核对续费支付', route: '/membership-payments' },
          { label: '查看财务报表', route: '/reports' },
          { label: '核对POS导入', route: '/pos-sync' }
        ]
      }));
    }
    if (user?.role === 'frontdesk') {
      const todayCustomers = customers.filter((customer) => isToday(customer.createdAt));
      return wait(buildAnswer({
        intent,
        title: '今日接待准备',
        content: `本门店今日新增客户档案${todayCustomers.length}个，可在到店识别中查看忌口、座位、停车和专属销售通知。`,
        highlights: [
          `今日新增档案：${todayCustomers.length}个`,
          '前台只处理接待提醒，不查看支付和销售跟进',
          '客户到店后优先通知专属销售'
        ],
        sources: [
          { label: '客户接待权限', detail: '仅包含到店接待必要字段' },
          { label: '客户主档案', detail: `${customers.length}个本门店客户` }
        ],
        actions: [{ label: '进入到店识别', route: '/frontdesk' }]
      }));
    }
    return wait(buildAnswer({
      intent,
      title: '今日门店/集团运营情况',
      content: `${scopeText}今日待办${taskMetrics.todayUnfinished}项，今日应处理${taskMetrics.todayRequired}项，已完成${taskMetrics.todayCompleted}项，今日支付成功${successAmount.toLocaleString()}元，高风险/中风险客户${risks.length}个。`,
      highlights: [
        `今日待办：${taskMetrics.todayUnfinished}项`,
        `完成率：${taskMetrics.progressPercent}%`,
        `今日续费到账：${successAmount.toLocaleString()}元`,
        `风险客户：${risks.length}个`
      ],
      sources: [
        WORKBENCH_METRICS_SOURCE,
        { label: '跟进任务', detail: `${taskMetrics.todayRequired}项今日应处理` },
        { label: '支付订单', detail: `${todayPayments.length}条今日相关订单` },
        { label: '客户风险', detail: `${risks.length}个非低风险客户` }
      ],
      actions: [
        { label: '查看今日工作台', route: '/workbench' },
        user?.role === 'sales'
          ? { label: '查看我的KPI', route: '/sales-kpi' }
          : { label: '查看报表中心', route: '/reports' }
      ]
    }));
  }

  if (intent === 'membership_expiry') {
    const expiring = memberships.filter((item) => {
      const left = dayjs(item.expireAt).diff(dayjs(), 'day');
      return left >= 0 && left <= 30 && item.status !== 'renewed';
    });
    const expired = memberships.filter((item) => dayjs(item.expireAt).isBefore(dayjs()) && item.status !== 'renewed');
    const highValue = expiring
      .map((item) => customers.find((customer) => customer.id === item.customerId))
      .filter((customer) => customer && customer.totalSpend >= 30000)
      .slice(0, 5)
      .map((customer) => `${customer!.name}(${getCustomerValueSummary(customer!)})`);
    return wait(buildAnswer({
      intent,
      title: '会员权益与续费提醒',
      content: `${scopeText}有${expiring.length}个会员权益30天内到期，其中${expired.length}个已到期未续费。`,
      highlights: [
        `30天内到期：${expiring.length}个`,
        `已到期：${expired.length}个`,
        highValue.length ? `高价值优先：${highValue.join('、')}` : '暂无高价值到期客户'
      ],
      sources: [
        { label: '会员权益', detail: `${memberships.length}条权益记录` },
        { label: '客户消费', detail: '按累计消费识别高价值客户' }
      ],
      actions: [
        { label: user?.role === 'sales' ? '查看我的任务' : '查看会员续费', route: membershipRoute },
        { label: user?.role === 'finance' ? '查看支付续费' : '查看跟进任务', route: taskRoute }
      ]
    }));
  }

  if (intent === 'failed_payment' || intent === 'offline_payment') {
    const failed = payments.filter((order) => order.paymentStatus === 'failed');
    const offline = payments.filter((order) => order.paymentStatus === 'offline_pending_confirm');
    const target = intent === 'failed_payment' ? failed : offline;
    return wait(buildAnswer({
      intent,
      title: intent === 'failed_payment' ? '支付失败客户' : '线下支付待确认',
      content: `${scopeText}${intent === 'failed_payment' ? '支付失败' : '线下支付待确认'}订单有${target.length}条。`,
      highlights: target.slice(0, 5).map((order) => {
        const customer = customers.find((item) => item.id === order.customerId);
        return `${customer?.name || order.customerId}：${order.productName} ${order.actualAmount}元`;
      }),
      sources: [{ label: '支付订单', detail: `${payments.length}条订单` }],
      actions: [{ label: user?.role === 'sales' ? '查看我的任务' : '查看会员续费', route: membershipRoute }]
    }));
  }

  if (intent === 'low_ai_review') {
    const low = reviews.filter((review) => review.score < 75).sort((a, b) => a.score - b.score);
    return wait(buildAnswer({
      intent,
      title: 'AI销售教练预警与训练建议',
      content: `${scopeText}AI跟进评估低于75分的记录有${low.length}条，建议优先安排画像引用、异议处理和下一步闭环训练。`,
      highlights: low.slice(0, 5).map((review) => {
        const sales = mockDB.users.find((item) => item.id === review.salesId);
        const customer = customers.find((item) => item.id === review.customerId);
        return `${sales?.name || '-'} / ${customer?.name || '-'}：${review.score}分，${review.problems[0]?.title || review.aiAdvice}`;
      }),
      sources: [{ label: 'AI跟进评估记录', detail: `${reviews.length}条记录` }],
      actions: [{ label: user?.role === 'sales' ? '查看我的KPI' : '查看AI销售教练', route: coachRoute }, { label: '查看销售KPI', route: '/sales-kpi' }]
    }));
  }

  if (intent === 'risk_customers') {
    const risks = customers.filter((customer) => customer.riskLevel !== '低风险').sort((a, b) => b.totalSpend - a.totalSpend);
    return wait(buildAnswer({
      intent,
      title: '风险客户',
      content: `${scopeText}当前有${risks.length}个中高风险客户，建议优先处理高消费且长期未互动客户。`,
      highlights: risks.slice(0, 6).map((customer) => `${customer.name}：${getCustomerValueSummary(customer)}，累计${customer.totalSpend.toLocaleString()}元，${customer.riskLevel}`),
      sources: [{ label: '客户风险标签', detail: `${customers.length}个客户` }, { label: '互动时间线', detail: '结合最近互动和消费变化判断' }],
      actions: [{ label: '查看VIP客户池', route: '/vip-customers' }, { label: '查看今日工作台', route: '/workbench' }]
    }));
  }

  if (intent === 'wecom_no_reply') {
    const weak = wecom.filter((message) => ['已读', '失败'].includes(message.status));
    return wait(buildAnswer({
      intent,
      title: '企微弱回应客户',
      content: `${scopeText}企微已读未回复或发送失败记录有${weak.length}条，建议用短信或电话补充联系。`,
      highlights: weak.slice(0, 5).map((message) => {
        const customer = customers.find((item) => item.id === message.customerId);
        return `${customer?.name || message.customerId}：${message.status}`;
      }),
      sources: [{ label: '企业微信消息', detail: `${wecom.length}条消息` }],
      actions: [{ label: user?.role === 'sales' ? '查看我的任务' : '查看沟通证据链', route: communicationRoute }]
    }));
  }

  if (intent === 'sms_status') {
    const failed = sms.filter((record) => ['failed', 'blocked', 'unsubscribed', 'rejected'].includes(record.status));
    return wait(buildAnswer({
      intent,
      title: '短信触达状态',
      content: `${scopeText}短信异常记录${failed.length}条，需关注退订、黑名单、失败原因和频控。`,
      highlights: failed.slice(0, 5).map((record) => {
        const customer = customers.find((item) => item.id === record.customerId);
        return `${customer?.name || record.customerId}：${record.status}${record.failureReason ? `，${record.failureReason}` : ''}`;
      }),
      sources: [{ label: '短信发送记录', detail: `${sms.length}条记录` }, { label: '短信授权', detail: `${mockDB.smsConsents.filter((item) => customerIds.has(item.customerId)).length}条授权记录` }],
      actions: [{ label: user?.role === 'sales' ? '查看我的任务' : '查看沟通证据链', route: communicationRoute }]
    }));
  }

  if (intent === 'ticnote') {
    const pending = ticNotes.filter((record) => !record.customerId || record.nextAction || record.sentiment === '消极');
    return wait(buildAnswer({
      intent,
      title: 'TicNote通话待处理',
      content: `${scopeText}有${pending.length}条TicNote记录需要关注，包括待关联客户、消极情绪和下次跟进。`,
      highlights: pending.slice(0, 5).map((record) => `${record.customerId ? customers.find((item) => item.id === record.customerId)?.name || record.customerId : '待关联'}：${record.summary}`),
      sources: [{ label: 'TicNote听记', detail: `${ticNotes.length}条记录` }],
      actions: [{ label: user?.role === 'sales' ? '查看我的任务' : '查看沟通证据链', route: communicationRoute }]
    }));
  }

  if (intent === 'kpi_gap') {
    const { salesKpiService } = await import('./salesKpiService');
    const snapshots = await salesKpiService.getSalesKpiSnapshots(user);
    const worst = snapshots[0];
    return wait(buildAnswer({
      intent,
      title: '销售KPI目标差距',
      content: `${scopeText}当前纳入KPI统计的销售${snapshots.length}名，${snapshots.filter((item) => item.riskLevel !== '达标').length}名存在预警或危险。`,
      highlights: worst
        ? [
            `${worst.salesName} 当前${worst.totalScore}分，状态${worst.riskLevel}`,
            ...worst.topGaps.slice(0, 3).map((metric) => `${metric.label}差${metric.gap}${metric.unit}`)
          ]
        : ['暂无KPI数据'],
      sources: [{ label: '销售KPI', detail: `${snapshots.length}名销售` }, { label: 'AI销售教练与任务', detail: '结合任务、支付、互动和跟进评估记录计算' }],
      actions: [{ label: '查看销售KPI', route: '/sales-kpi' }, { label: user?.role === 'sales' ? '查看我的KPI' : '进入AI销售教练', route: coachRoute }]
    }));
  }

  return wait(buildAnswer({
    intent,
    title: '可以查询的系统数据',
    content: `我会按你的角色权限查询${scopeText}数据。你可以问今日跟进、门店情况、会员到期、支付失败、企微无回应、短信异常、TicNote待处理、AI销售教练预警、销售KPI差距等问题。`,
    highlights: [
      `客户：${customers.length}个`,
      `任务：${tasks.length}个`,
      `支付订单：${payments.length}条`,
      `跟进评估记录：${reviews.length}条`
    ],
    sources: [
      { label: '权限范围', detail: scopeText },
      { label: '系统数据', detail: '客户、任务、会员、支付、互动、KPI、AI销售教练' }
    ],
    actions: [{ label: '打开今日工作台', route: '/workbench' }]
  }));
}

export async function getAiAssistantOverview(user: User | null) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<{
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
    }>('/api/ai/assistant/overview'));
  }
  const { mockDB } = await getDemoRuntime();
  const customers = scopeCustomersForUser(mockDB.customers, user);
  const customerIds = customerIdsFor(mockDB, user);
  const salesIds = salesIdsFor(mockDB, user);
  const tasks = scopeTasksForUser(mockDB, user).filter((task) => customerIds.has(task.customerId));
  const payments = mockDB.paymentOrders.filter((order) => customerIds.has(order.customerId));
  const memberships = mockDB.memberships.filter((membership) => customerIds.has(membership.customerId));
  const reviews = mockDB.salesActionReviews.filter((review) => salesIds.has(review.salesId) && customerIds.has(review.customerId));
  const wecom = mockDB.wecomMessages.filter((message) => salesIds.has(message.salesId) && customerIds.has(message.customerId));
  const sms = mockDB.smsSendRecords.filter((record) => customerIds.has(record.customerId));
  const ticNotes = mockDB.ticNoteRecords.filter((record) => (record.customerId ? customerIds.has(record.customerId) : canViewUnlinkedTicNotes(user)));
  const { salesKpiService } = await import('./salesKpiService');
  const snapshots = await salesKpiService.getSalesKpiSnapshots(user);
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
  const ticNotePending = ticNotes.filter((record) => !record.customerId || record.nextAction || record.sentiment === '消极');
  const overviewTaskRoute = user?.role === 'finance' ? '/membership-payments' : user?.role === 'frontdesk' ? '/frontdesk' : '/tasks';
  const overviewCommunicationRoute = user?.role === 'sales' ? '/tasks' : user?.role === 'finance' ? '/reports' : user?.role === 'frontdesk' ? '/frontdesk' : '/communications';
  const overviewMembershipRoute = user?.role === 'sales' ? '/tasks' : user?.role === 'frontdesk' ? '/frontdesk' : '/membership-payments';
  const overviewCoachRoute = user?.role === 'sales' ? '/sales-kpi' : user?.role === 'finance' ? '/reports' : user?.role === 'frontdesk' ? '/frontdesk' : '/ai-coach';

  return wait({
    scopeText: roleScopeText(user),
    metrics: {
      todayTodo: taskMetrics.todayUnfinished,
      overdue: tasks.filter((task) => task.status === '已逾期').length,
      riskCustomers: customers.filter((customer) => customer.riskLevel !== '低风险').length,
      expiringMemberships: expiringMemberships.length,
      failedPayments: failedPayments.length,
      offlinePending: offlinePending.length,
      lowReviews: lowReviews.length,
      weakWecom: weakWecom.length,
      smsAbnormal: smsAbnormal.length,
      ticNotePending: ticNotePending.length,
      kpiRiskSales: snapshots.filter((snapshot) => snapshot.riskLevel !== '达标').length
    },
    insights: [
      {
        title: '销售执行异常',
        severity: tasks.some((task) => task.status === '已逾期') ? '高' : '中',
        content: `今日待办${taskMetrics.todayUnfinished}项，今日应处理${taskMetrics.todayRequired}项，逾期${tasks.filter((task) => task.status === '已逾期').length}个。`,
        route: overviewTaskRoute
      },
      {
        title: '会员续费异常',
        severity: expiringMemberships.length > 5 ? '高' : '中',
        content: `30天内到期${expiringMemberships.length}个，支付失败${failedPayments.length}个，线下待确认${offlinePending.length}个。`,
        route: overviewMembershipRoute
      },
      {
        title: '沟通触达异常',
        severity: weakWecom.length + smsAbnormal.length > 5 ? '高' : '中',
        content: `企微弱回应${weakWecom.length}条，短信异常${smsAbnormal.length}条，TicNote待处理${ticNotePending.length}条。`,
        route: overviewCommunicationRoute
      },
      {
        title: '销售能力异常',
        severity: lowReviews.length > 3 ? '高' : '中',
        content: `AI跟进评估预警${lowReviews.length}条，KPI预警/危险销售${snapshots.filter((snapshot) => snapshot.riskLevel !== '达标').length}名。`,
        route: overviewCoachRoute
      }
    ],
    recommendedQuestions: [
      '今天哪些销售没有完成跟进？',
      '今天店里的情况怎么样？',
      '哪些会员即将到期还没续费？',
      '今天有哪些支付失败？',
      '哪些客户企微无回应？',
      '哪些销售需要AI教练辅导？',
      '本月销售KPI还差多少？',
      'TicNote有哪些待处理？'
    ]
  });
}

export const aiAssistantService = {
  ask: askAiAssistant,
  getOverview: getAiAssistantOverview
};
