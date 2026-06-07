export type Role =
  | 'boss'
  | 'admin'
  | 'store_manager'
  | 'sales'
  | 'finance'
  | 'frontdesk'
  | 'system_admin';

export type VipLevel =
  | 'VIP-2W'
  | 'VIP-3W'
  | 'VIP-5W'
  | 'VIP-10W'
  | '企业VIP'
  | '老板重点客户'
  | '待确认VIP'
  | '非VIP';

export type RiskLevel = '低风险' | '中风险' | '高风险';

export type FollowTaskStatus =
  | '待跟进'
  | '已完成'
  | '已逾期'
  | '需再跟进'
  | '无回应'
  | '客户拒绝'
  | '已取消'
  | '等待客户回复'
  | '等待店长处理';

export type FollowResult =
  | '成功跟进'
  | '需再跟进'
  | '无回应'
  | '客户拒绝'
  | '等待客户回复'
  | '需要店长处理';

export type Channel = '企业微信' | '短信' | '电话' | '到店' | 'TicNote听记' | '手动记录';

export type ManagerTaskAction = '督办销售' | '退回销售处理' | '店长已处理' | '取消任务';

export interface ManagerTaskActionPayload {
  action: ManagerTaskAction;
  reason: string;
  nextDueAt?: string;
}

export type NodeType =
  | '企微添加'
  | 'VIP创建'
  | '生日'
  | '家人生日'
  | '结婚纪念日'
  | '企业纪念日'
  | '节假日'
  | '长期未跟进'
  | '消费下降'
  | '差评回访'
  | 'TicNote下次跟进'
  | '会员到期'
  | '权益到期'
  | '券包到期'
  | '储值维护'
  | '支付提醒'
  | '短信补充联系'
  | '手动任务';

export type KnowledgeCategory =
  | '服务规则库'
  | '话术模板库'
  | '菜品知识库'
  | '权益与活动知识库'
  | '客户标签规则库'
  | '异议处理知识库'
  | '销售SOP知识库'
  | 'TicNote语音摘要知识库';

export type SyncProvider = 'POS' | 'CRM' | '企业微信' | 'TicNote' | '短信' | '支付' | '评价';
export type ProviderCapability = 'testConnection' | 'sync' | 'sendWecomMessage' | 'sendSmsMessage' | 'createPaymentOrder' | 'queryPaymentStatus' | 'analyzeConversation';

export interface ProviderContract {
  provider: SyncProvider;
  tier: 'core' | 'reserved';
  envKey: string;
  requiredCapabilities: ProviderCapability[];
  optionalCapabilities: ProviderCapability[];
  configChecklist: string[];
  inboundObjects: string[];
  outboundOperations: string[];
  idempotencyKey: string;
  evidenceTables: string[];
  notConfiguredBehavior: string;
}

export type MembershipStatus = 'active' | 'expiring' | 'expired' | 'pending_renewal' | 'renewed' | 'cancelled' | 'frozen';
export type MembershipBenefitStatus = 'active' | 'expiring' | 'expired' | 'used_up' | 'disabled';
export type PaymentStatus =
  | 'pending'
  | 'processing'
  | 'success'
  | 'failed'
  | 'cancelled'
  | 'closed'
  | 'refunded'
  | 'partial_refunded'
  | 'offline_pending_confirm';
export type PaymentChannel = 'wechat_pay' | 'alipay' | 'wecom_payment_link' | 'offline_transfer' | 'store_cashier' | 'other';
export type SmsStatus = 'draft' | 'pending' | 'queued' | 'sent' | 'delivered' | 'failed' | 'rejected' | 'unsubscribed' | 'blocked' | 'expired';

export type OperationAuditModule =
  | '客户运营'
  | '客户主档案'
  | '客户分配'
  | '跟进任务'
  | '会员续费'
  | '支付'
  | '短信'
  | '企业微信'
  | 'TicNote'
  | '对话分析'
  | 'AI知识库'
  | 'AI教练'
  | 'AI销售教练'
  | '话术模板'
  | '服务节点'
  | '数据集成'
  | '系统配置';

export type OperationAuditResult = '成功' | '失败' | '拦截';

export interface OperationAudit {
  id: string;
  module: OperationAuditModule;
  action: string;
  operatorId: string;
  operatorName: string;
  operatorRole: Role;
  operatorRoleName: string;
  storeId?: string;
  targetType: '客户' | '任务' | '会员权益' | '支付订单' | '短信' | '模板' | '知识' | '服务节点' | '接口' | '系统' | '客户标签' | '质检报告' | '跟进评估报告';
  targetId?: string;
  targetName?: string;
  before?: string;
  after?: string;
  summary: string;
  result: OperationAuditResult;
  ip?: string;
  userAgent?: string;
  createdAt: string;
}

export interface Store {
  id: string;
  name: string;
  city: string;
  address: string;
  managerId?: string;
  status: '营业中' | '暂停营业';
}

export interface User {
  id: string;
  name: string;
  role: Role;
  roleName: string;
  storeId?: string;
  phone: string;
  avatar?: string;
  status: '在职' | '停用';
  passwordUpdatedAt?: string;
  passwordResetAt?: string;
  failedLoginCount?: number;
  lastLoginAt?: string;
  lastLoginFailedAt?: string;
  lockedUntil?: string;
  mustChangePassword?: boolean;
}

export interface CustomerPreference {
  taste: string[];
  allergies: string[];
  avoidFood: string[];
  seatPreference?: string;
  parkingNeed?: string;
  favoriteDishes: string[];
  companions: string[];
  serviceRequests: string[];
}

export interface CustomerProfile {
  gender?: '男' | '女' | '未知';
  birthday?: string;
  age?: number;
  vehiclePlate?: string;
  workUnit?: string;
  spouseBirthday?: string;
  familyBirthdays: Array<{ name: string; date: string; relation: string }>;
  weddingAnniversary?: string;
  companyAnniversary?: string;
  companyName?: string;
  appearanceNote?: string;
  clothingStyle?: string;
  heightWeightNote?: string;
  photoUrl?: string;
  attachmentUrls: string[];
  importantRemark?: string;
}

export interface CrmMember {
  id: string;
  customerId?: string;
  name: string;
  phone: string;
  memberNo: string;
  memberLevel: string;
  registeredAt: string;
  storeId: string;
  source: string;
  isEnterprise: boolean;
  companyName?: string;
  tags: string[];
  birthday?: string;
  benefits: string[];
  storedCardInfo: string;
  historyRemark: string;
  status: '正常' | '冻结' | '注销';
}

export interface DishItem {
  id: string;
  name: string;
  category: string;
  quantity: number;
  unitPrice: number;
  amount: number;
}

export interface PosOrder {
  id: string;
  orderNo: string;
  customerId: string;
  memberId?: string;
  phone: string;
  storeId: string;
  consumedAt: string;
  amount: number;
  paidAmount: number;
  dishes: DishItem[];
  guestUnitPrice: number;
  paymentMethod: string;
  tableNo: string;
  cashier: string;
}

export interface Coupon {
  id: string;
  customerId: string;
  name: string;
  count: number;
  expireAt: string;
  status: '可用' | '已过期' | '已使用';
}

export interface MembershipBenefit {
  id: string;
  name: string;
  description: string;
  benefitType: '券包' | '储值权益' | '生日权益' | '订位权益' | '企业权益' | '服务权益';
  validFrom: string;
  validTo: string;
  usageLimit: number;
  usedCount: number;
  status: MembershipBenefitStatus;
}

export interface Membership {
  id: string;
  customerId: string;
  membershipType: '年度权益包' | '季度权益包' | '企业权益包' | '储值权益包' | '生日关怀权益';
  membershipName: string;
  vipLevel: VipLevel;
  startAt: string;
  expireAt: string;
  status: MembershipStatus;
  benefits: MembershipBenefit[];
  autoRemind: boolean;
  lastRenewAt?: string;
  assignedSalesId?: string;
  storeId: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentOrder {
  id: string;
  customerId: string;
  membershipId?: string;
  orderType: '会员续费' | '权益包续费' | '储值权益' | '线下补录' | '退款';
  productName: string;
  amount: number;
  discountAmount: number;
  actualAmount: number;
  paymentChannel: PaymentChannel;
  paymentStatus: PaymentStatus;
  paymentUrl?: string;
  qrCodeUrl?: string;
  transactionNo?: string;
  createdAt: string;
  paidAt?: string;
  expiredAt: string;
  refundStatus?: '无退款' | '退款中' | '已退款' | '部分退款';
  operatorId: string;
  storeId: string;
  remark?: string;
}

export interface SmsConfig {
  id: string;
  provider: string;
  signName: string;
  accessKeyMasked: string;
  callbackUrl: string;
  dailyLimit: number;
  singleCustomerDailyLimit: number;
  enabled: boolean;
  status: '未配置' | '已配置' | '异常';
  lastTestAt?: string;
  lastSyncAt?: string;
}

export interface SmsTemplate {
  id: string;
  templateName: string;
  providerTemplateCode: string;
  scene:
    | '会员权益即将到期'
    | '会员已到期未续费'
    | '支付链接发送'
    | '支付未完成提醒'
    | '续费成功通知'
    | '券包即将过期'
    | '生日关怀'
    | '家人生日关怀'
    | '结婚纪念日提醒'
    | '企业客户活动提醒'
    | '企微无回应后短信联系'
    | '预约确认'
    | '到店提醒'
    | '重要服务通知'
    | '差评回访提醒'
    | '销售手动发送';
  content: string;
  variables: string[];
  signName: string;
  auditStatus: '待审核' | '审核通过' | '审核拒绝';
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SmsSendRecord {
  id: string;
  customerId: string;
  taskId?: string;
  templateId?: string;
  phoneMasked: string;
  content: string;
  variables: Record<string, string | number | boolean | undefined>;
  senderId: string;
  storeId: string;
  status: SmsStatus;
  providerMessageId?: string;
  failureReason?: string;
  sentAt?: string;
  deliveredAt?: string;
  createdAt: string;
}

export interface SmsConsent {
  customerId: string;
  phone: string;
  smsAllowed: boolean;
  unsubscribed: boolean;
  blacklisted: boolean;
  lastConsentAt?: string;
  unsubscribeAt?: string;
  reason?: string;
}

export interface PointRecord {
  id: string;
  customerId: string;
  points: number;
  type: '增加' | '扣减';
  reason: string;
  createdAt: string;
}

export interface StoredValueRecord {
  id: string;
  customerId: string;
  amount: number;
  balance: number;
  type: '充值' | '消费' | '退款';
  createdAt: string;
}

export interface CustomerFinancialLedger {
  customerId: string;
  coupons: Coupon[];
  pointRecords: PointRecord[];
  storedValueRecords: StoredValueRecord[];
}

export interface WecomContact {
  id: string;
  customerId: string;
  externalUserId: string;
  addedAt: string;
  addedBy: string;
  status: '已绑定' | '待绑定' | '已流失';
}

export interface WecomMessage {
  id: string;
  customerId: string;
  salesId: string;
  content: string;
  templateId?: string;
  status: '已发送' | '已读' | '已回复' | '失败';
  replyContent?: string;
  failedReason?: string;
  sentAt: string;
  readAt?: string;
  repliedAt?: string;
}

export interface TicNoteRecord {
  id: string;
  recordId: string;
  customerId?: string;
  callTime: string;
  caller: string;
  callee: string;
  duration: number;
  transcript: string;
  summary: string;
  sentiment: '积极' | '中性' | '消极';
  keywords: string[];
  nextAction: string;
  followUpTime?: string;
  relatedTaskId?: string;
  audioUrl?: string;
  syncStatus: '已同步' | '待关联' | '失败';
}

export type ConversationSourceType = 'TicNote' | '企业微信' | '短信' | '手动跟进';
export type ConversationAnalysisStatus = 'pending' | 'success' | 'failed' | 'needs_review';

export interface ConversationAnalysisQualityDimension {
  key: string;
  label: string;
  score: number;
  comment: string;
}

export interface ConversationAnalysisSuggestedTask {
  title: string;
  priority: '高' | '中' | '低';
  dueAt?: string;
  assigneeId?: string;
  nodeId?: string;
}

export interface ConversationAnalysisSuggestedKnowledge {
  title: string;
  category: KnowledgeCategory;
  content: string;
  tags: string[];
}

export interface ConversationAnalysisProviderInput {
  sourceType: ConversationSourceType;
  sourceId: string;
  customerId?: string;
  salesId?: string;
  storeId?: string;
  audioUrl?: string;
  transcript?: string;
  summary?: string;
  customerContext?: Record<string, unknown>;
  callbackUrl?: string;
  idempotencyKey: string;
  dryRun?: boolean;
  contractCheck?: boolean;
}

export interface ConversationAnalysisProviderResult {
  analysisStatus: ConversationAnalysisStatus;
  taskId?: string;
  provider?: '通义听悟' | '对话分析' | '规则兜底';
  customerIntent?: string;
  emotion?: '积极' | '中性' | '消极';
  riskSignals?: string[];
  objections?: string[];
  preferences?: string[];
  nextActions?: string[];
  qualityScore?: number;
  qualityDimensions?: ConversationAnalysisQualityDimension[];
  suggestedTags?: string[];
  suggestedTask?: ConversationAnalysisSuggestedTask;
  suggestedKnowledge?: ConversationAnalysisSuggestedKnowledge;
  confidence?: number;
  modelVersion?: string;
  rawResultMasked?: string;
  failureReason?: string;
}

export interface ConversationAnalysisResult {
  id: string;
  sourceType: ConversationSourceType;
  sourceId: string;
  customerId?: string;
  salesId?: string;
  storeId?: string;
  provider: '通义听悟' | '对话分析' | '规则兜底';
  analysisStatus: ConversationAnalysisStatus;
  providerTaskId?: string;
  customerIntent: string;
  emotion: '积极' | '中性' | '消极';
  riskSignals: string[];
  objections: string[];
  preferences: string[];
  nextActions: string[];
  qualityScore: number;
  qualityDimensions: ConversationAnalysisQualityDimension[];
  suggestedTags: string[];
  suggestedTask?: ConversationAnalysisSuggestedTask;
  suggestedKnowledge?: ConversationAnalysisSuggestedKnowledge;
  confidence: number;
  modelVersion: string;
  rawResultMasked?: string;
  failureReason?: string;
  appliedTaskId?: string;
  appliedKnowledgeId?: string;
  appliedReviewId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FollowNode {
  id: string;
  name: string;
  type: NodeType;
  triggerCondition: string;
  triggerDays?: number;
  enabled: boolean;
  remindTime: string;
  defaultChannel: Channel;
  scriptTemplateId?: string;
  autoGenerateTask: boolean;
  required: boolean;
  allowSkip: boolean;
  needManagerAudit: boolean;
  needAiSuggestion: boolean;
}

export interface FollowTask {
  id: string;
  customerId: string;
  nodeId: string;
  source:
    | '企微添加时间触发'
    | 'VIP创建时间触发'
    | '生日触发'
    | '家人生日触发'
    | '结婚纪念日触发'
    | '企业纪念日触发'
    | '节假日触发'
    | 'TicNote提取'
    | '销售手动创建'
    | '客户逾期未跟进触发'
    | '消费下降触发'
    | '差评触发'
    | '老板或店长指派'
    | '会员到期触发'
    | '权益到期触发'
    | '券包到期触发'
    | '储值客户维护触发'
    | '支付状态触发'
    | '短信补充联系触发'
    | '前台到店通知';
  status: FollowTaskStatus;
  dueAt: string;
  createdAt: string;
  completedAt?: string;
  assignedSalesId: string;
  storeId: string;
  priority: '高' | '中' | '低';
  lastInteractionSummary?: string;
  recommendedScriptId?: string;
  membershipId?: string;
  paymentOrderId?: string;
  smsTemplateId?: string;
  recommendedRenewalPlan?: string;
  paymentStatus?: PaymentStatus;
  aiSuggestion?: AiSuggestion;
  result?: FollowResult;
  remark?: string;
}

export interface ScriptTemplate {
  id: string;
  name: string;
  nodeId?: string;
  vipLevels: VipLevel[];
  channel: Channel | '企微卡片';
  content: string;
  variables: string[];
  scene?:
    | SmsTemplate['scene']
    | '会员到期提醒'
    | '权益到期提醒'
    | '券包过期提醒'
    | '储值客户关怀'
    | '续费成功感谢'
    | '支付失败提醒'
    | '到期未续费挽回'
    | '企业客户续费提醒';
  providerTemplateCode?: string;
  signName?: string;
  auditStatus?: SmsTemplate['auditStatus'];
  allowSalesEdit: boolean;
  needManagerAudit: boolean;
  enabled: boolean;
  usageCount: number;
  replyRate: number;
  updatedAt: string;
}

export interface KnowledgeItem {
  id: string;
  category: KnowledgeCategory;
  title: string;
  content: string;
  source: '系统内置' | '运营录入' | 'TicNote沉淀' | 'POS数据' | 'CRM数据' | '企微互动' | '对话分析';
  status: '待审核' | '已启用' | '已停用' | '审核拒绝';
  applicableNode?: string;
  applicableVipLevels?: VipLevel[];
  applicableStores?: string[];
  tags: string[];
  usageCount: number;
  updatedAt: string;
  version: string;
  revision: number;
  reviewerId?: string;
  reviewedAt?: string;
  reviewComment?: string;
  publisherId?: string;
  publishedAt?: string;
  disabledById?: string;
  disabledAt?: string;
  referenceCount: number;
  lastReferencedAt?: string;
  lastReferencedBy?: string;
  lastReferenceSource?: string;
  changeReason?: string;
  meta?: Record<string, string | number | boolean | string[]>;
}

export interface InteractionRecord {
  id: string;
  customerId: string;
  taskId?: string;
  salesId: string;
  channel: Channel;
  type: '跟进记录' | '企微消息' | '短信记录' | '电话记录' | 'TicNote摘要' | '到店接待' | '系统事件' | '续费记录' | '支付记录';
  summary: string;
  content: string;
  result?: FollowResult;
  createdAt: string;
  relatedId?: string;
}

export interface AiSuggestion {
  generatedAt: string;
  modelVersion: string;
  confidence: number;
  evidenceTimeRange: string;
  evidenceItems: Array<{
    id: string;
    type: '客户画像' | 'POS订单' | '互动记录' | 'TicNote' | '对话分析' | '会员权益' | '支付订单' | '短信授权' | '知识库' | '任务节点';
    label: string;
    detail: string;
    occurredAt?: string;
    confidence: number;
  }>;
  knowledgeReferences: Array<{
    id: string;
    title: string;
    category: KnowledgeCategory;
    source: KnowledgeItem['source'];
    updatedAt: string;
    reason: string;
    version: string;
  }>;
  reviewRequired: boolean;
  reviewReason?: string;
  riskJudgement: string;
  recommendedChannel: Channel;
  channelReason: string;
  bestContactTime: string;
  communicationTopic: string;
  decisionReason: string;
  rhythmStatus: '正常' | '偏慢' | '偏快' | '停滞';
  conversionGoal: string;
  actionChecklist: string[];
  attentionPoints: string[];
  recommendedScript: string;
  recommendedDishes: string[];
  recommendedBenefits: string[];
  avoidExpressions: string[];
  lastConcern: string;
  ticNoteReminder?: string;
  managerIntervention: boolean;
  phoneFirst: boolean;
  nextAction: string;
  renewalSuggestion?: string;
  smsSuggestion?: string;
  paymentSuggestion?: string;
  smsAllowed?: boolean;
  citedKnowledgeIds: string[];
}

export type CustomerTagCategory = '基本信息' | '消费' | '外貌识别' | '喜好忌口' | '身份价值' | '服务风险' | 'AI建议';
export type CustomerTagSource = 'POS' | 'CRM' | '企业微信' | 'TicNote' | '对话分析' | '销售手动' | 'AI识别' | '店长标记' | '系统规则';

export interface CustomerTag {
  id: string;
  customerId: string;
  category: CustomerTagCategory;
  name: string;
  value: string;
  source: CustomerTagSource;
  confidence: number;
  editable: boolean;
  usedByAi: boolean;
  updatedAt: string;
  description?: string;
}

export interface SalesReviewDimension {
  key: string;
  label: string;
  score: number;
  comment: string;
}

export type SalesReviewStatus = '待复核' | '已复核' | '需申诉处理' | '已作废';
export type SalesReviewAppealStatus = '未申诉' | '申诉中' | '申诉通过' | '申诉驳回';

export interface SalesActionReview {
  id: string;
  taskId?: string;
  customerId: string;
  salesId: string;
  storeId: string;
  actionType: '跟进执行' | '续费推进' | '投诉回访' | '生日关怀' | '企微触达' | '电话沟通' | '短信补充联系';
  channel: Channel;
  nodeName: string;
  actionSummary: string;
  how: string;
  why: string;
  aiAdvice: string;
  score: number;
  dimensions: SalesReviewDimension[];
  problems: Array<{ title: string; severity: '高' | '中' | '低'; evidence: string }>;
  suggestions: Array<{ title: string; detail: string; nextAction?: string }>;
  citedKnowledgeIds: string[];
  createdAt: string;
  trainingScenarioId?: string;
  reviewStatus: SalesReviewStatus;
  rubricVersion: string;
  modelVersion: string;
  evidenceTimeRange: string;
  confidence: number;
  reviewerId?: string;
  reviewedAt?: string;
  reviewComment?: string;
  appealStatus: SalesReviewAppealStatus;
  appealReason?: string;
  appealedAt?: string;
  appealHandledAt?: string;
}

export interface SalesCapabilityProfile {
  salesId: string;
  salesName: string;
  storeId?: string;
  totalScore: number;
  reviewCount: number;
  dimensions: Array<{ key: string; label: string; score: number }>;
  strengths: string[];
  weaknesses: string[];
  aiTrainingPlan: string[];
}

export interface TrainingScenario {
  id: string;
  name: string;
  category: '会员续费' | '企微无回应' | '生日纪念日' | '差评回访' | '企业客户' | '储值唤醒' | '新人训练';
  difficulty: '初级' | '中级' | '高级';
  target: string;
  opening: string;
  recommendedScript: string;
  scoreDimensions: string[];
  enabled: boolean;
}

export type SalesKpiMetricKey =
  | 'vipFollowCompletionRate'
  | 'overdueRate'
  | 'anniversaryCompletionRate'
  | 'renewAmount'
  | 'renewConversionRate'
  | 'paymentSuccessRate'
  | 'wecomReplyRate'
  | 'phoneFollowCount'
  | 'ticNoteValidCount'
  | 'profileCompletenessRate'
  | 'riskRecoveryRate'
  | 'aiReviewAvgScore'
  | 'aiTrainingCompleted';

export interface SalesKpiMetricSnapshot {
  key: SalesKpiMetricKey;
  label: string;
  current: number;
  target: number;
  unit: '%' | '元' | '次' | '分';
  gap: number;
  completionRate: number;
  direction: 'higher_better' | 'lower_better';
  weight: number;
  status: '达标' | '预警' | '未达标';
  aiDiagnosis: string;
}

export interface SalesKpiSnapshot {
  salesId: string;
  salesName: string;
  storeId?: string;
  storeName?: string;
  period: string;
  totalScore: number;
  riskLevel: '达标' | '预警' | '危险';
  projectedCompletionRate: number;
  metrics: SalesKpiMetricSnapshot[];
  topGaps: SalesKpiMetricSnapshot[];
  aiDiagnosis: string;
  managerAction: string;
  suggestedTrainingScenarioIds: string[];
  focusCustomerIds: string[];
}

export interface CustomizedTrainingTask {
  id: string;
  salesId: string;
  salesName: string;
  customerId: string;
  customerName: string;
  taskId?: string;
  nodeName: string;
  scenarioId: string;
  title: string;
  customerContext: string;
  salesWeakness: string;
  trainingGoal: string;
  recommendedOpening: string;
  recommendedScript: string;
  scoreDimensions: string[];
  priority: '高' | '中' | '低';
  createdAt: string;
}

export type AssignmentQueueType =
  | '待分配VIP'
  | '新增VIP待承接'
  | '高风险重新分配建议'
  | '续费重新分配建议'
  | '销售转交承接';

export interface SalesAssignmentRecommendation {
  salesId: string;
  salesName: string;
  storeId?: string;
  matchScore: number;
  workload: number;
  activeTaskCount: number;
  overdueTaskCount: number;
  customerCount: number;
  strengths: string[];
  weaknesses: string[];
  reasons: string[];
  warnings: string[];
}

export interface CustomerAssignmentCandidate {
  id: string;
  customerId: string;
  queueType: AssignmentQueueType;
  customerName: string;
  storeId: string;
  vipLevel: VipLevel;
  riskLevel: RiskLevel;
  currentSalesId?: string;
  currentSalesName?: string;
  currentSalesStatus?: User['status'];
  customerValue: number;
  assignmentReason: string;
  riskFlags: string[];
  recommendedSalesId?: string;
  recommendations: SalesAssignmentRecommendation[];
  aiSummary: string;
}

export interface CustomerAssignmentDecision {
  customerId: string;
  salesId: string;
  reason: string;
  source: 'AI推荐' | '店长手动' | '批量分配';
}

export interface AiAssistantAction {
  label: string;
  route: string;
}

export interface AiAssistantSource {
  label: string;
  detail: string;
}

export interface AiAssistantAnswer {
  intent: string;
  title: string;
  content: string;
  highlights: string[];
  sources: AiAssistantSource[];
  actions: AiAssistantAction[];
}

export interface LlmProviderStatus {
  provider: '阿里云百炼' | '规则引擎';
  enabled: boolean;
  configured: boolean;
  runtimeReady: boolean;
  mode: 'real' | 'fallback';
  status: 'ready' | 'not_configured' | 'fallback';
  model: string;
  endpointMasked?: string;
  apiKeyMasked?: string;
  message: string;
  missingRequirements: string[];
  lastCheckedAt: string;
}

export interface AiAssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  answer?: AiAssistantAnswer;
}

export interface NodeCompletionMetric {
  nodeId: string;
  nodeName: string;
  nodeType: NodeType;
  dueCount: number;
  completedCount: number;
  overdueCount: number;
  completionRate: number;
  storeId?: string;
  salesId?: string;
}

export interface CustomerTransferRecord {
  id: string;
  customerId: string;
  fromSalesId: string;
  toSalesId: string;
  reason: string;
  transferredAt: string;
  approvedBy: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  memberId?: string;
  externalUserId?: string;
  storeId: string;
  salesId?: string;
  source: string;
  tags: string[];
  vipLevel: VipLevel;
  manualVipLevel?: VipLevel;
  isEnterprise: boolean;
  companyName?: string;
  totalSpend: number;
  consumeCount: number;
  avgOrderAmount: number;
  storedValueBalance: number;
  points: number;
  couponCount: number;
  recentConsumeAt?: string;
  wecomAddedAt?: string;
  createdAt: string;
  crmStatus: '已同步' | '待合并' | '待确认';
  wecomStatus: '已绑定' | '待绑定' | '未添加';
  riskLevel: RiskLevel;
  profile: CustomerProfile;
  preference: CustomerPreference;
}

export interface SyncConfig {
  id: string;
  provider: SyncProvider;
  configured: boolean;
  endpoint: string;
  syncFrequency: string;
  lastSyncAt?: string;
  maskedCredential?: string;
  enabled: boolean;
  fieldMappings: DataMappingRule[];
}

export interface SyncLog {
  id: string;
  provider: SyncProvider;
  startedAt: string;
  finishedAt: string;
  status: '成功' | '部分失败' | '失败';
  successCount: number;
  failedCount: number;
  errorMessage?: string;
}

export type ProviderRequestDirection = 'outbound' | 'inbound';
export type ProviderRequestStatus = 'success' | 'failed' | 'blocked' | 'pending';

export interface ProviderRequestLog {
  id: string;
  provider: SyncProvider;
  direction: ProviderRequestDirection;
  operation: string;
  endpoint: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'CALLBACK';
  status: ProviderRequestStatus;
  httpStatus?: number;
  requestId?: string;
  traceId?: string;
  durationMs: number;
  requestSummary: string;
  responseSummary?: string;
  errorMessage?: string;
  createdAt: string;
}

export interface ProviderCallbackEvent {
  id: string;
  provider: SyncProvider;
  eventType: 'payment_status' | 'sms_status' | 'wecom_message' | 'ticnote_record' | 'conversation_analysis' | 'crm_member' | 'pos_order' | 'generic';
  eventId?: string;
  relatedId?: string;
  status: ProviderRequestStatus;
  signatureStatus: 'not_required' | 'valid' | 'invalid';
  rawPayloadMasked: string;
  processedAt: string;
  errorMessage?: string;
}

export interface DataMappingVersion {
  id: string;
  provider: SyncProvider;
  version: number;
  mappingRules: DataMappingRule[];
  changeSummary: string;
  createdBy: string;
  createdAt: string;
  active: boolean;
}

export type TaskGenerationType = 'service_nodes' | 'membership_expiry';
export type TaskGenerationStatus = 'success' | 'partial_success' | 'failed' | 'skipped';

export interface TaskGenerationRun {
  id: string;
  generationType: TaskGenerationType;
  triggerSource: 'manual' | 'scheduler';
  status: TaskGenerationStatus;
  operatorId: string;
  operatorRole: Role;
  storeId?: string;
  scope: 'all' | 'store';
  candidateCount: number;
  generatedCount: number;
  skippedDuplicateCount: number;
  skippedOutOfScopeCount: number;
  missingNodeCount: number;
  idempotencyKeys: string[];
  startedAt: string;
  finishedAt: string;
  errorMessage?: string;
}

export interface SchedulerLock {
  key: 'task_generation';
  ownerId: string;
  ownerType: 'scheduler' | 'manual';
  status: 'locked' | 'released' | 'expired';
  lockedAt: string;
  expiresAt: string;
  releasedAt?: string;
  lastError?: string;
}

export type TaskGenerationRetryStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface TaskGenerationRetryJob {
  id: string;
  jobType: 'task_generation';
  status: TaskGenerationRetryStatus;
  triggerSource: 'scheduler' | 'manual';
  attempts: number;
  maxAttempts: number;
  nextRunAt: string;
  lastRunAt?: string;
  lastError?: string;
  sourceOwnerId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DataMappingRule {
  id: string;
  sourceField: string;
  targetField: string;
  required: boolean;
  example?: string;
}

export interface SalesReportMetric {
  key: string;
  label: string;
  value: number | string;
  previous?: number | string;
  trend?: 'up' | 'down' | 'flat';
  unit?: string;
}

export interface ReportData {
  metrics: SalesReportMetric[];
  vipLevelDistribution: Array<{ level: string; count: number }>;
  storeComparison: Array<{ store: string; vipCount: number; completionRate: number; overdueCount: number }>;
  salesRanking: Array<{ salesId: string; salesName: string; completed: number; overdue: number; replyRate: number; renewalRate?: number; qualityScore?: number }>;
  riskCustomers: Customer[];
  consumptionTrend: Array<{ date: string; amount: number; orders: number }>;
  dishPreference: Array<{ dish: string; count: number }>;
  templateEffect: Array<{ template: string; usage: number; replyRate: number }>;
  renewalMetrics?: Array<{ label: string; value: number | string }>;
  paymentChannelDistribution?: Array<{ channel: string; count: number; amount: number }>;
  smsMetrics?: Array<{ label: string; value: number | string }>;
  nodeCompletionMetrics?: NodeCompletionMetric[];
  aiCoachMetrics?: Array<{ label: string; value: number | string }>;
}

export type ApiMode = 'demo' | 'production';

export type ApiErrorCode =
  | 'UNAUTHORIZED'
  | 'ACCOUNT_LOCKED'
  | 'MUST_CHANGE_PASSWORD'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'CONFLICT'
  | 'STATE_TRANSITION_DENIED'
  | 'NOT_CONFIGURED'
  | 'PROVIDER_ERROR'
  | 'PROVIDER_TIMEOUT'
  | 'SIGNATURE_INVALID'
  | 'IDEMPOTENCY_CONFLICT'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR'
  | 'NOT_IMPLEMENTED';

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
  errorCode?: ApiErrorCode;
  traceId: string;
}

export interface PageResult<T> {
  list: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface QueryParams {
  page?: number;
  pageSize?: number;
  keyword?: string;
  storeId?: string;
  salesId?: string;
  status?: string;
  module?: string;
  result?: string;
  [key: string]: string | number | boolean | undefined;
}

export interface AuthSession {
  token?: string;
  user: User;
  roles: Role[];
  permissions: string[];
  storeId?: string;
  expiresAt?: string;
  mode: ApiMode;
}

export interface PermissionPolicy {
  role: Role;
  routes: string[];
  permissions: string[];
  dataScope: 'all' | 'store' | 'own' | 'finance' | 'frontdesk';
}

export interface FieldAccessPolicy {
  role: Role;
  fieldKey: string;
  access: 'visible' | 'masked' | 'hidden';
  reason?: string;
}

export interface TaskTransition {
  from: FollowTaskStatus;
  to: FollowTaskStatus;
  action: string;
  requiredFields?: string[];
}

export interface PaymentTransition {
  from: PaymentStatus;
  to: PaymentStatus;
  source: 'operator' | 'finance_confirm' | 'backend_callback' | 'demo_simulation';
  reason?: string;
}

export type AuditRecord = OperationAudit;

export type DataExportScope = 'vip_customers' | 'customers' | 'payments' | 'audits' | 'integration_logs' | 'report_drilldown';
export type DataExportStatus = 'approved' | 'requires_approval' | 'rejected';

export interface GovernedDataExportResult {
  id: string;
  scope: DataExportScope;
  status: DataExportStatus;
  reason: string;
  watermark: string;
  fileName?: string;
  mimeType?: string;
  content?: string;
  rowCount: number;
  fields: string[];
  createdAt: string;
}

export type SensitiveCopyScope = 'payment_link' | 'customer_phone';

export interface SensitiveCopyResult {
  id: string;
  scope: SensitiveCopyScope;
  status: 'approved' | 'rejected';
  reason: string;
  value?: string;
  watermark: string;
  targetId?: string;
  createdAt: string;
}

export interface DrilldownQuery {
  metricKey: string;
  scope: 'group' | 'store' | 'sales' | 'customer' | 'task' | 'payment';
  storeId?: string;
  salesId?: string;
  customerId?: string;
  from?: string;
  to?: string;
}

export interface ReportEvidenceItem {
  type: '互动记录' | '企微' | '短信' | 'TicNote' | '支付' | '审计';
  id: string;
  time: string;
  summary: string;
  status?: string;
}

export interface ReportResponsibilityChain {
  id: string;
  metricKey: string;
  storeId?: string;
  storeName?: string;
  salesId?: string;
  salesName?: string;
  customerId?: string;
  customerName?: string;
  customerVipLevel?: VipLevel;
  customerRiskLevel?: RiskLevel;
  taskId?: string;
  taskStatus?: FollowTaskStatus;
  taskDueAt?: string;
  paymentId?: string;
  paymentStatus?: PaymentStatus;
  priority: '高' | '中' | '低';
  issue: string;
  nextAction: string;
  route: string;
  evidence: ReportEvidenceItem[];
  audits: ReportEvidenceItem[];
}

export interface ReportDrilldownResult<T = unknown> {
  metricKey: string;
  scope: DrilldownQuery['scope'];
  total: number;
  items: T[];
  summary?: {
    title: string;
    overdueTasks: number;
    waitingManagerTasks: number;
    highRiskCustomers: number;
    failedPayments: number;
    evidenceCount: number;
  };
  chains?: ReportResponsibilityChain[];
  generatedAt: string;
}
