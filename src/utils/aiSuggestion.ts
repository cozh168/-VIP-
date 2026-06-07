import dayjs from 'dayjs';
import { AiSuggestion, Customer, FollowTask, InteractionRecord, KnowledgeItem, Membership, PaymentOrder, PosOrder, SmsConsent, TicNoteRecord } from '../types';
import { isMembershipRenewedRecently, pickActiveMembership } from './customerRenewal';
import { calculateSpendingVipLevel, getCustomerValueSummary } from './vip';

export function generateAiSuggestion(
  customer: Customer,
  orders: PosOrder[] = [],
  interactions: InteractionRecord[] = [],
  ticNotes: TicNoteRecord[] = [],
  knowledgeItems: KnowledgeItem[] = [],
  task?: FollowTask,
  memberships: Membership[] = [],
  paymentOrders: PaymentOrder[] = [],
  smsConsents: SmsConsent[] = []
): AiSuggestion {
  const customerOrders = orders
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(b.consumedAt).valueOf() - dayjs(a.consumedAt).valueOf());
  const customerInteractions = interactions
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf());
  const customerTicNotes = ticNotes
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(b.callTime).valueOf() - dayjs(a.callTime).valueOf());
  const lastInteraction = customerInteractions[0];
  const lastOrder = customerOrders[0];
  const lastTicNote = customerTicNotes[0];
  const noReplyCount = customerInteractions.filter((item) => item.result === '无回应').length;
  const recentWecomNoReplyCount = customerInteractions.filter((item) => item.channel === '企业微信' && item.result === '无回应').length;
  const daysNoFollow = lastInteraction ? dayjs().diff(dayjs(lastInteraction.createdAt), 'day') : 999;
  const amountDrop =
    customerOrders.slice(0, 2).length === 2 &&
    customerOrders.slice(0, 2).every((order) => order.amount < Math.max(customer.avgOrderAmount * 0.7, 100));
  const complaint = customer.tags.includes('服务风险') || customer.tags.includes('差评回访') || lastTicNote?.sentiment === '消极';
  const favorite = customer.preference.favoriteDishes.slice(0, 2);
  const birthdaySoon = customer.profile.birthday
    ? Math.abs(dayjs().diff(dayjs(`${dayjs().year()}-${dayjs(customer.profile.birthday).format('MM-DD')}`), 'day')) <= 7
    : false;
  const customerMemberships = memberships.filter((item) => item.customerId === customer.id);
  const customerPayments = paymentOrders.filter((item) => item.customerId === customer.id);
  const membership = pickActiveMembership(customerMemberships);
  const membershipDaysLeft = membership ? dayjs(membership.expireAt).diff(dayjs(), 'day') : undefined;
  // 单一事实来源：是否已续费，统一由 customerRenewal 判断，避免 AI 对已续费客户仍输出"发支付链接"话术。
  const renewedRecently = isMembershipRenewedRecently(membership, customerPayments);
  const latestPayment = customerPayments
    .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf())[0];
  const renewalDue = !renewedRecently && membershipDaysLeft !== undefined && membershipDaysLeft >= 0 && membershipDaysLeft <= 7;
  const smsConsent = smsConsents.find((item) => item.customerId === customer.id);
  const smsAllowed = Boolean(smsConsent ? smsConsent.smsAllowed && !smsConsent.unsubscribed && !smsConsent.blacklisted : true);
  const smsPreferred =
    smsAllowed &&
    (customer.wecomStatus !== '已绑定' ||
      recentWecomNoReplyCount >= 3 ||
      renewalDue ||
      latestPayment?.paymentStatus === 'pending' ||
      customer.couponCount > 0);

  const recommendedChannel = complaint || noReplyCount >= 2 || task?.source === 'TicNote提取' ? '电话' : smsPreferred ? '短信' : '企业微信';
  const phoneFirst = recommendedChannel === '电话';
  const managerIntervention = complaint || customer.riskLevel === '高风险' || task?.status === '等待店长处理';
  const rhythmStatus: AiSuggestion['rhythmStatus'] =
    task?.status === '已逾期' || daysNoFollow > 30
      ? '停滞'
      : daysNoFollow > 14 || recentWecomNoReplyCount >= 2
        ? '偏慢'
        : customerInteractions.length >= 6 && daysNoFollow <= 3
          ? '偏快'
          : '正常';
  const riskText =
    customer.riskLevel === '高风险'
      ? '高流失风险'
      : amountDrop || daysNoFollow > 30 || (membershipDaysLeft !== undefined && membershipDaysLeft < 0)
        ? '中度流失风险'
        : '当前维护风险可控';

  const citedKnowledgeIds = knowledgeItems
    .filter((item) => item.status === '已启用')
    .filter(
      (item) =>
        item.tags.some((tag) => customer.tags.includes(tag) || favorite.includes(tag)) ||
        (task?.nodeId && item.applicableNode === task.nodeId) ||
        item.applicableVipLevels?.some((level) => [customer.vipLevel, calculateSpendingVipLevel(customer)].includes(level))
    )
    .slice(0, 4)
    .map((item) => item.id);
  const citedKnowledgeItems = citedKnowledgeIds
    .map((id) => knowledgeItems.find((item) => item.id === id))
    .filter((item): item is KnowledgeItem => Boolean(item));
  const channelReason = buildChannelReason(recommendedChannel, customer, recentWecomNoReplyCount, membershipDaysLeft, latestPayment, complaint);
  const communicationTopic = buildCommunicationTopic(customer, favorite, birthdaySoon, membership, membershipDaysLeft, latestPayment, complaint, lastTicNote);
  const bestContactTime = buildBestContactTime(recommendedChannel, customer, birthdaySoon);
  const conversionGoal = buildConversionGoal(membershipDaysLeft, latestPayment, complaint, customer);
  const actionChecklist = buildActionChecklist(recommendedChannel, membershipDaysLeft, latestPayment, complaint, managerIntervention);
  const attentionPoints = [
    ...new Set([
      ...(
        complaint
          ? ['先确认体验问题，不要急着解释责任']
          : ['不要一上来硬推储值或套餐']
      ),
      ...customer.preference.allergies.map((item) => `注意过敏：${item}`),
      ...(customer.preference.avoidFood.length ? [`忌口：${customer.preference.avoidFood.slice(0, 2).join('、')}`] : []),
      ...(customer.preference.seatPreference ? [`偏好${customer.preference.seatPreference}`] : []),
      ...(latestPayment?.paymentStatus === 'pending' ? ['支付链接提醒要简短，避免连续催付'] : [])
    ])
  ].slice(0, 5);
  const evidenceItems = buildEvidenceItems({
    customer,
    task,
    lastOrder,
    lastInteraction,
    lastTicNote,
    membership,
    membershipDaysLeft,
    latestPayment,
    smsConsent,
    citedKnowledgeItems
  });
  const evidenceTimeRange = buildEvidenceTimeRange(evidenceItems.map((item) => item.occurredAt).filter((item): item is string => Boolean(item)));
  const confidence = calculateSuggestionConfidence(evidenceItems, {
    hasOrder: Boolean(lastOrder),
    hasInteraction: Boolean(lastInteraction),
    hasTicNote: Boolean(lastTicNote),
    hasKnowledge: citedKnowledgeItems.length > 0,
    complaint,
    daysNoFollow
  });
  const reviewRequired = managerIntervention || confidence < 76 || complaint || customer.riskLevel === '高风险';

  return {
    generatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    modelVersion: 'rule-ai-coach-v1.4',
    confidence,
    evidenceTimeRange,
    evidenceItems,
    knowledgeReferences: citedKnowledgeItems.map((item) => ({
      id: item.id,
      title: item.title,
      category: item.category,
      source: item.source,
      updatedAt: item.updatedAt,
      reason: buildKnowledgeReferenceReason(item, customer, favorite, task),
      version: item.version || String(item.meta?.version || item.meta?.knowledgeVersion || dayjs(item.updatedAt).format('YYYYMMDD'))
    })),
    reviewRequired,
    reviewReason: reviewRequired
      ? managerIntervention
        ? '存在高风险、投诉、逾期或店长介入信号，建议店长复核后再作为培训或绩效依据。'
        : confidence < 76
          ? '可用证据不足，建议补充POS、企微、TicNote或最近跟进记录后再执行。'
          : '客户风险较高，建议人工确认服务补救口径。'
      : undefined,
    riskJudgement: `该客户${daysNoFollow > 900 ? '暂无有效跟进记录' : `最近${daysNoFollow}天未跟进`}，${
      amountDrop ? '近两次消费金额低于历史平均客单价，' : ''
    }${complaint ? '近期出现服务不满信号，' : ''}${
      membershipDaysLeft !== undefined ? `会员权益${membershipDaysLeft >= 0 ? `将在${membershipDaysLeft}天后到期` : `已到期${Math.abs(membershipDaysLeft)}天`}，` : ''
    }判断为${riskText}。`,
    recommendedChannel,
    channelReason,
    bestContactTime,
    communicationTopic,
    decisionReason: `结合客户价值${customer.totalSpend.toLocaleString()}元、${rhythmStatus}的跟进节奏、上次关注点“${lastTicNote?.summary || lastInteraction?.summary || '暂无明确记录'}”以及当前节点，AI建议先用${recommendedChannel}完成本次服务动作。`,
    rhythmStatus,
    conversionGoal,
    actionChecklist,
    attentionPoints,
    recommendedScript: buildScript(customer, lastOrder, lastTicNote, birthdaySoon, membership, latestPayment),
    recommendedDishes: favorite.length ? favorite : ['榴莲披萨', '芝士瀑布披萨'],
    recommendedBenefits: renewedRecently
      ? ['续费已完成，发送续费感谢与权益生效提醒', '确认下次到店、生日关怀与留座安排']
      : renewalDue
        ? [`推荐${membership?.membershipName || 'VIP年度权益包'}`, '强调生日权益、家庭聚餐留座和专属券包']
        : customer.couponCount > 0
        ? [`提醒还有${customer.couponCount}张券可用`, '到店前协助预留座位']
        : ['专属生日关怀', '企业用餐提前排餐'],
    avoidExpressions: complaint ? ['不要直接解释责任', '不要先推储值或套餐'] : ['不要一上来硬推储值', '不要重复发送同一条群发话术'],
    lastConcern: lastTicNote?.summary || lastInteraction?.summary || '最近关注点不足，建议先做用餐体验回访。',
    ticNoteReminder: lastTicNote
      ? `最近TicNote提到：${lastTicNote.summary}，下次动作：${lastTicNote.nextAction}`
      : undefined,
    managerIntervention,
    phoneFirst,
    nextAction: managerIntervention
      ? '先由销售电话确认具体问题，再转交店长做服务补偿或复访。'
      : renewedRecently
        ? '续费已完成，发送续费感谢和权益生效提醒，并确认下一次到店安排。'
        : renewalDue
          ? '先发送续费提醒和支付链接，再根据支付状态设置后续任务。'
          : latestPayment?.paymentStatus === 'failed'
            ? '先协助客户确认失败原因，重新生成支付链接或登记线下支付。'
            : '先完成本节点关怀，再根据客户回复设置下一次跟进时间。',
    renewalSuggestion: renewedRecently
      ? `客户已续费成功${membership ? `，权益有效至${dayjs(membership.expireAt).format('YYYY-MM-DD')}` : ''}，发送续费感谢与权益生效提醒即可。`
      : membershipDaysLeft !== undefined
        ? `客户${membershipDaysLeft >= 0 ? `剩余${membershipDaysLeft}天到期` : `已到期${Math.abs(membershipDaysLeft)}天`}，累计消费${customer.totalSpend.toLocaleString()}元，建议推荐${membership?.membershipName || 'VIP年度权益包'}。`
        : undefined,
    smsSuggestion: smsAllowed
      ? smsPreferred
        ? '客户短信授权有效，可用短信作为企微无回应、会员到期或支付链接的补充触达，内容应简短、服务导向。'
        : '当前可保留短信作为补充渠道，优先使用企微或电话。'
      : '该客户已退订短信或在短信黑名单中，不可建议短信触达。',
    paymentSuggestion: latestPayment
      ? latestPayment.paymentStatus === 'pending'
        ? `客户有待支付订单${latestPayment.actualAmount}元，建议提醒链接有效期至${dayjs(latestPayment.expiredAt).format('MM-DD HH:mm')}。`
        : latestPayment.paymentStatus === 'failed'
          ? '最近支付失败，建议重新生成链接或转线下支付确认。'
          : latestPayment.paymentStatus === 'success'
            ? '最近已续费成功，可发送感谢和权益生效提醒。'
            : undefined
      : undefined,
    smsAllowed,
    citedKnowledgeIds
  };
}

function buildEvidenceItems(input: {
  customer: Customer;
  task?: FollowTask;
  lastOrder?: PosOrder;
  lastInteraction?: InteractionRecord;
  lastTicNote?: TicNoteRecord;
  membership?: Membership;
  membershipDaysLeft?: number;
  latestPayment?: PaymentOrder;
  smsConsent?: SmsConsent;
  citedKnowledgeItems: KnowledgeItem[];
}): AiSuggestion['evidenceItems'] {
  const items: AiSuggestion['evidenceItems'] = [
    {
      id: input.customer.id,
      type: '客户画像',
      label: `${input.customer.name} / ${getCustomerValueSummary(input.customer)}`,
      detail: `累计消费${input.customer.totalSpend.toLocaleString()}元，风险${input.customer.riskLevel}，常点${input.customer.preference.favoriteDishes.slice(0, 2).join('、') || '暂无'}`,
      confidence: 92
    }
  ];
  if (input.task) {
    items.push({
      id: input.task.id,
      type: '任务节点',
      label: input.task.source,
      detail: `任务状态${input.task.status}，截止${dayjs(input.task.dueAt).format('MM-DD HH:mm')}`,
      occurredAt: input.task.dueAt,
      confidence: 86
    });
  }
  if (input.lastOrder) {
    items.push({
      id: input.lastOrder.id,
      type: 'POS订单',
      label: `${dayjs(input.lastOrder.consumedAt).format('MM-DD')} 消费${input.lastOrder.amount.toLocaleString()}元`,
      detail: `最近菜品：${input.lastOrder.dishes.slice(0, 2).map((dish) => dish.name).join('、') || '未记录菜品'}`,
      occurredAt: input.lastOrder.consumedAt,
      confidence: 90
    });
  }
  if (input.lastInteraction) {
    items.push({
      id: input.lastInteraction.id,
      type: '互动记录',
      label: `${input.lastInteraction.channel} / ${input.lastInteraction.result || '未记录结果'}`,
      detail: input.lastInteraction.summary,
      occurredAt: input.lastInteraction.createdAt,
      confidence: 84
    });
  }
  if (input.lastTicNote) {
    items.push({
      id: input.lastTicNote.id,
      type: 'TicNote',
      label: `${dayjs(input.lastTicNote.callTime).format('MM-DD')} 通话摘要`,
      detail: `${input.lastTicNote.summary}；情绪：${input.lastTicNote.sentiment}`,
      occurredAt: input.lastTicNote.callTime,
      confidence: 88
    });
  }
  if (input.membership) {
    items.push({
      id: input.membership.id,
      type: '会员权益',
      label: input.membership.membershipName,
      detail: input.membershipDaysLeft !== undefined
        ? `到期时间${dayjs(input.membership.expireAt).format('YYYY-MM-DD')}，剩余${input.membershipDaysLeft}天`
        : `到期时间${dayjs(input.membership.expireAt).format('YYYY-MM-DD')}`,
      occurredAt: input.membership.expireAt,
      confidence: 86
    });
  }
  if (input.latestPayment) {
    items.push({
      id: input.latestPayment.id,
      type: '支付订单',
      label: `${input.latestPayment.productName} / ${input.latestPayment.paymentStatus}`,
      detail: `金额${input.latestPayment.actualAmount.toLocaleString()}元，渠道${input.latestPayment.paymentChannel}`,
      occurredAt: input.latestPayment.createdAt,
      confidence: 86
    });
  }
  if (input.smsConsent) {
    items.push({
      id: input.smsConsent.customerId,
      type: '短信授权',
      label: input.smsConsent.blacklisted ? '短信黑名单' : input.smsConsent.unsubscribed ? '已退订短信' : '短信可触达',
      detail: input.smsConsent.reason || (input.smsConsent.smsAllowed ? '客户短信授权有效' : '客户短信授权不可用'),
      occurredAt: input.smsConsent.lastConsentAt || input.smsConsent.unsubscribeAt,
      confidence: 82
    });
  }
  input.citedKnowledgeItems.forEach((item) => {
    items.push({
      id: item.id,
      type: '知识库',
      label: item.title,
      detail: `${item.category} / ${item.source}`,
      occurredAt: item.updatedAt,
      confidence: 78
    });
  });
  return items.slice(0, 10);
}

function buildEvidenceTimeRange(times: string[]) {
  if (!times.length) return '仅客户主档案';
  const sorted = times.map((time) => dayjs(time)).filter((time) => time.isValid()).sort((a, b) => a.valueOf() - b.valueOf());
  if (!sorted.length) return '仅客户主档案';
  return `${sorted[0].format('YYYY-MM-DD')} 至 ${sorted[sorted.length - 1].format('YYYY-MM-DD')}`;
}

function calculateSuggestionConfidence(
  evidenceItems: AiSuggestion['evidenceItems'],
  flags: { hasOrder: boolean; hasInteraction: boolean; hasTicNote: boolean; hasKnowledge: boolean; complaint: boolean; daysNoFollow: number }
) {
  let score = 58 + Math.min(evidenceItems.length, 8) * 4;
  if (flags.hasOrder) score += 7;
  if (flags.hasInteraction) score += 7;
  if (flags.hasTicNote) score += 6;
  if (flags.hasKnowledge) score += 5;
  if (flags.daysNoFollow > 60) score -= 6;
  if (flags.complaint) score -= 3;
  return Math.max(45, Math.min(96, Math.round(score)));
}

function buildKnowledgeReferenceReason(item: KnowledgeItem, customer: Customer, favorite: string[], task?: FollowTask) {
  if (task?.nodeId && item.applicableNode === task.nodeId) return `匹配当前任务节点 ${task.source}`;
  const matchedTags = item.tags.filter((tag) => customer.tags.includes(tag) || favorite.includes(tag));
  if (matchedTags.length) return `匹配客户标签/菜品偏好：${matchedTags.slice(0, 3).join('、')}`;
  if (item.applicableVipLevels?.some((level) => [customer.vipLevel, calculateSpendingVipLevel(customer)].includes(level))) return `适用于客户价值 ${getCustomerValueSummary(customer)}`;
  return '作为当前服务场景的通用知识参考';
}

function buildChannelReason(
  channel: AiSuggestion['recommendedChannel'],
  customer: Customer,
  recentWecomNoReplyCount: number,
  membershipDaysLeft?: number,
  latestPayment?: PaymentOrder,
  complaint?: boolean
) {
  if (channel === '电话') {
    if (complaint) return '存在服务不满或高风险信号，电话更适合确认真实原因并建立信任。';
    if (recentWecomNoReplyCount >= 2) return `企微已有${recentWecomNoReplyCount}次无回应，建议电话确认需求方向。`;
    return '当前任务需要快速确认客户意向，电话优先。';
  }
  if (channel === '短信') {
    if (customer.wecomStatus !== '已绑定') return '客户未绑定企微，短信可作为服务通知补充触达。';
    if (membershipDaysLeft !== undefined && membershipDaysLeft <= 7) return '会员权益临近到期，短信适合发送简短提醒和支付链接。';
    if (latestPayment?.paymentStatus === 'pending') return '存在待支付订单，短信适合承载支付链接并保留触达记录。';
    return '短信授权有效，可作为企微无回应后的补充触达。';
  }
  return '客户企微关系正常，适合先用企微做低打扰服务提醒，再根据回复决定是否电话跟进。';
}

function buildCommunicationTopic(
  customer: Customer,
  favorite: string[],
  birthdaySoon: boolean,
  membership?: Membership,
  membershipDaysLeft?: number,
  latestPayment?: PaymentOrder,
  complaint?: boolean,
  lastTicNote?: TicNoteRecord
) {
  if (complaint) return '上次体验问题处理结果确认';
  if (latestPayment?.paymentStatus === 'failed') return '支付失败协助与线下支付备选';
  if (latestPayment?.paymentStatus === 'pending') return `${latestPayment.productName}支付链接完成提醒`;
  if (membershipDaysLeft !== undefined && membershipDaysLeft <= 7) return `${membership?.membershipName || '会员权益'}到期续费提醒`;
  if (birthdaySoon) return '生日关怀与提前留座';
  if (customer.isEnterprise) return '企业用餐、团队餐和发票安排';
  if (lastTicNote?.keywords.length) return `${lastTicNote.keywords.slice(0, 2).join('、')}相关回访`;
  return `${favorite[0] || customer.preference.favoriteDishes[0] || '常点菜品'}体验回访`;
}

function buildBestContactTime(channel: AiSuggestion['recommendedChannel'], customer: Customer, birthdaySoon: boolean) {
  if (customer.isEnterprise) return channel === '电话' ? '工作日 14:00-16:00' : '工作日 10:00-11:30';
  if (birthdaySoon) return '工作日 10:00-11:00';
  if (channel === '短信') return '10:00-20:00，避开夜间发送';
  if (channel === '电话') return '工作日 14:00-16:00 或 18:30前';
  return '午餐后 13:30-15:00 或 晚餐前 16:30-17:30';
}

function buildConversionGoal(membershipDaysLeft: number | undefined, latestPayment: PaymentOrder | undefined, complaint: boolean, customer: Customer) {
  if (complaint) return '恢复信任并约定店长复访';
  if (latestPayment?.paymentStatus === 'pending') return '完成支付或确认失败原因';
  if (latestPayment?.paymentStatus === 'failed') return '重新生成支付链接或转线下确认';
  if (membershipDaysLeft !== undefined && membershipDaysLeft <= 30) return '确认续费意向并发送权益方案';
  if (customer.isEnterprise) return '确认下一次企业用餐需求';
  return '获得客户反馈并设置下一次跟进时间';
}

function buildActionChecklist(
  channel: AiSuggestion['recommendedChannel'],
  membershipDaysLeft: number | undefined,
  latestPayment: PaymentOrder | undefined,
  complaint: boolean,
  managerIntervention: boolean
) {
  const list = ['先引用客户画像或上次消费记录', '确认最近一次体验是否满意'];
  if (membershipDaysLeft !== undefined && membershipDaysLeft <= 30) list.push('说明权益到期时间和续费后可获得的服务');
  if (latestPayment?.paymentStatus === 'pending') list.push('发送或重发支付链接并说明有效期');
  if (latestPayment?.paymentStatus === 'failed') list.push('确认失败原因，准备线下支付或重新下单');
  if (complaint) list.push('记录客户不满点，必要时提交店长处理');
  if (channel === '短信') list.push('短信内容保持简短，发送前确认授权和频控');
  if (managerIntervention) list.push('同步店长介入原因和期望处理结果');
  list.push('写入跟进结果并设置下次跟进时间');
  return list.slice(0, 6);
}

function buildScript(customer: Customer, lastOrder?: PosOrder, lastTicNote?: TicNoteRecord, birthdaySoon?: boolean, membership?: Membership, payment?: PaymentOrder) {
  if (payment?.paymentStatus === 'failed') {
    return `${customer.name}您好，刚才看到您的${payment.productName}支付没有完成，可能是链接或支付方式出了问题。我可以重新给您生成链接，也可以帮您登记线下支付确认。`;
  }
  if (payment?.paymentStatus === 'offline_pending_confirm') {
    return `${customer.name}您好，您的${payment.productName}线下支付我这边已记录，正在和财务核对到账。确认后我会同步您的会员权益生效时间。`;
  }
  if (payment?.paymentStatus === 'pending') {
    return `${customer.name}您好，刚刚给您发送的${payment.productName}续费链接可能还没有完成支付。链接有效期到${dayjs(payment.expiredAt).format('MM-DD HH:mm')}，如果操作时有任何问题，可以直接发我。`;
  }
  if (membership && dayjs(membership.expireAt).diff(dayjs(), 'day') <= 30) {
    return `${customer.name}您好，我是老友批萨专属销售。看到您的${membership.membershipName}将在${dayjs(membership.expireAt).format('YYYY-MM-DD')}到期，我可以提前帮您安排续费权益和后续订位服务。`;
  }
  if (lastTicNote?.sentiment === '消极') {
    return `${customer.name}您好，我是老友批萨${customer.companyName ? '企业客户' : ''}专属服务人员。上次沟通里您提到的体验问题我已经记录，今天主要想确认处理结果是否让您满意。`;
  }
  if (birthdaySoon) {
    return `${customer.name}您好，提前祝您生日快乐。您是我们非常重视的${getCustomerValueSummary(customer)}客户，到店前联系我，我帮您提前安排座位和生日关怀。`;
  }
  return `${customer.name}您好，想回访一下您上次在老友批萨的用餐体验，${
    lastOrder ? `您上次点的${lastOrder.dishes[0]?.name || '常点菜品'}` : '您常点的菜品'
  }还满意吗？我这边可以把口味、忌口和座位偏好记录好。`;
}
