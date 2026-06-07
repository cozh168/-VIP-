import dayjs from 'dayjs';
import {
  Channel,
  ConversationAnalysisResult,
  Coupon,
  CrmMember,
  Customer,
  CustomerTag,
  CustomerTransferRecord,
  DataMappingVersion,
  FollowNode,
  FollowTask,
  InteractionRecord,
  KnowledgeCategory,
  KnowledgeItem,
  Membership,
  NodeCompletionMetric,
  OperationAudit,
  PaymentOrder,
  PosOrder,
  ProviderCallbackEvent,
  ProviderRequestLog,
  ScriptTemplate,
  PointRecord,
  SalesActionReview,
  SalesCapabilityProfile,
  SchedulerLock,
  SmsConfig,
  SmsConsent,
  SmsSendRecord,
  SmsTemplate,
  StoredValueRecord,
  Store,
  SyncConfig,
  SyncLog,
  TaskGenerationRun,
  TaskGenerationRetryJob,
  TicNoteRecord,
  TrainingScenario,
  User,
  VipLevel,
  WecomContact,
  WecomMessage
} from '../types';
import { calculateRiskLevel } from '../utils/risk';
import { calculateVipLevel } from '../utils/vip';
import { generateAiSuggestion } from '../utils/aiSuggestion';
import { calcAge } from '../utils/date';

const now = dayjs();
const dateTime = (daysAgo: number, hour = 18) => now.subtract(daysAgo, 'day').hour(hour).minute(0).second(0).format('YYYY-MM-DD HH:mm:ss');
const futureDateTime = (days: number, hour = 18) => now.add(days, 'day').hour(hour).minute(0).second(0).format('YYYY-MM-DD HH:mm:ss');
const birthdayIn = (days: number, year = 1988) => `${year}-${now.add(days, 'day').format('MM-DD')}`;

export const stores: Store[] = [
  { id: 'store-001', name: '泰华店', city: '潍坊', address: '潍城区泰华城', managerId: 'u-manager-1', status: '营业中' },
  { id: 'store-002', name: '济南店', city: '济南', address: '历下区泉城路商圈', managerId: 'u-manager-2', status: '营业中' },
  { id: 'store-003', name: '环宇店', city: '济南', address: '市中区环宇城', managerId: 'u-manager-3', status: '营业中' },
  { id: 'store-004', name: '银座店', city: '济南', address: '历下区银座商城', managerId: 'u-manager-4', status: '营业中' }
];

export const users: User[] = [
  { id: 'u-boss', name: '林总', role: 'boss', roleName: '老板 / 管理员', phone: '13800000001', status: '在职' },
  { id: 'u-admin', name: '集团运营', role: 'admin', roleName: '集团管理员', phone: '13800000002', status: '在职' },
  { id: 'u-manager-1', name: '陈店长', role: 'store_manager', roleName: '店长', storeId: 'store-001', phone: '13800001001', status: '在职' },
  { id: 'u-manager-2', name: '黄店长', role: 'store_manager', roleName: '店长', storeId: 'store-002', phone: '13800001002', status: '在职' },
  { id: 'u-manager-3', name: '赵店长', role: 'store_manager', roleName: '店长', storeId: 'store-003', phone: '13800001003', status: '在职' },
  { id: 'u-manager-4', name: '孙店长', role: 'store_manager', roleName: '店长', storeId: 'store-004', phone: '13800001004', status: '在职' },
  { id: 'u-sales-1', name: '小周', role: 'sales', roleName: '销售', storeId: 'store-001', phone: '13800002001', status: '在职' },
  { id: 'u-sales-2', name: '小杨', role: 'sales', roleName: '销售', storeId: 'store-001', phone: '13800002002', status: '在职' },
  { id: 'u-sales-3', name: '小吴', role: 'sales', roleName: '销售', storeId: 'store-002', phone: '13800002003', status: '在职' },
  { id: 'u-sales-4', name: '小郑', role: 'sales', roleName: '销售', storeId: 'store-002', phone: '13800002004', status: '在职' },
  { id: 'u-sales-5', name: '小沈', role: 'sales', roleName: '销售', storeId: 'store-003', phone: '13800002005', status: '在职' },
  { id: 'u-sales-6', name: '小许', role: 'sales', roleName: '销售', storeId: 'store-003', phone: '13800002006', status: '在职' },
  { id: 'u-sales-7', name: '小何', role: 'sales', roleName: '销售', storeId: 'store-004', phone: '13800002007', status: '在职' },
  { id: 'u-sales-8', name: '小卢', role: 'sales', roleName: '销售', storeId: 'store-004', phone: '13800002008', status: '在职' },
  { id: 'u-finance-1', name: '财务王', role: 'finance', roleName: '财务', phone: '13800003001', status: '在职' },
  { id: 'u-finance-2', name: '财务刘', role: 'finance', roleName: '财务', phone: '13800003002', status: '在职' },
  { id: 'u-front-1', name: '前台冯', role: 'frontdesk', roleName: '前台', storeId: 'store-001', phone: '13800004001', status: '在职' },
  { id: 'u-front-2', name: '前台蒋', role: 'frontdesk', roleName: '前台', storeId: 'store-002', phone: '13800004002', status: '在职' },
  { id: 'u-system', name: '系统管理员', role: 'system_admin', roleName: '系统管理员', phone: '13800009999', status: '在职' }
];

const salesUsers = users.filter((user) => user.role === 'sales');
const salesByStore = (storeId: string) => salesUsers.filter((user) => user.storeId === storeId);

export const followNodes: FollowNode[] = [
  {
    id: 'node-day1',
    name: '添加企微后第1天',
    type: '企微添加',
    triggerCondition: '客户添加销售企业微信后第1天触发欢迎和权益说明',
    triggerDays: 1,
    enabled: true,
    remindTime: '10:00',
    defaultChannel: '企业微信',
    scriptTemplateId: 'tpl-day1',
    autoGenerateTask: true,
    required: true,
    allowSkip: false,
    needManagerAudit: false,
    needAiSuggestion: true
  },
  {
    id: 'node-day7',
    name: '添加企微后第7天',
    type: '企微添加',
    triggerCondition: '第7天做首次体验回访，沉淀口味、忌口、座位偏好',
    triggerDays: 7,
    enabled: true,
    remindTime: '11:00',
    defaultChannel: '企业微信',
    scriptTemplateId: 'tpl-day7',
    autoGenerateTask: true,
    required: true,
    allowSkip: false,
    needManagerAudit: false,
    needAiSuggestion: true
  },
  {
    id: 'node-day10',
    name: '添加企微后第10天',
    type: '企微添加',
    triggerCondition: '第10天检查客户是否回复并补充电话触达',
    triggerDays: 10,
    enabled: true,
    remindTime: '16:00',
    defaultChannel: '电话',
    scriptTemplateId: 'tpl-no-reply',
    autoGenerateTask: true,
    required: true,
    allowSkip: true,
    needManagerAudit: false,
    needAiSuggestion: true
  },
  {
    id: 'node-day100',
    name: '添加企微后第100天',
    type: '企微添加',
    triggerCondition: '第100天做阶段复盘和权益提醒',
    triggerDays: 100,
    enabled: true,
    remindTime: '15:00',
    defaultChannel: '企业微信',
    scriptTemplateId: 'tpl-care',
    autoGenerateTask: true,
    required: false,
    allowSkip: true,
    needManagerAudit: false,
    needAiSuggestion: true
  },
  {
    id: 'node-day365',
    name: '添加企微后第365天',
    type: '企微添加',
    triggerCondition: '年度关系维护，回顾消费偏好和权益',
    triggerDays: 365,
    enabled: true,
    remindTime: '14:30',
    defaultChannel: '电话',
    scriptTemplateId: 'tpl-care',
    autoGenerateTask: true,
    required: false,
    allowSkip: true,
    needManagerAudit: false,
    needAiSuggestion: true
  },
  {
    id: 'node-birthday',
    name: '客户生日',
    type: '生日',
    triggerCondition: '客户生日7天内触发生日关怀',
    triggerDays: 7,
    enabled: true,
    remindTime: '11:00',
    defaultChannel: '企业微信',
    scriptTemplateId: 'tpl-birthday',
    autoGenerateTask: true,
    required: true,
    allowSkip: false,
    needManagerAudit: false,
    needAiSuggestion: true
  },
  {
    id: 'node-family-birthday',
    name: '家人生日',
    type: '家人生日',
    triggerCondition: '家人生日7天内触发家庭聚餐关怀',
    triggerDays: 7,
    enabled: true,
    remindTime: '11:30',
    defaultChannel: '企业微信',
    scriptTemplateId: 'tpl-family',
    autoGenerateTask: true,
    required: false,
    allowSkip: true,
    needManagerAudit: false,
    needAiSuggestion: true
  },
  {
    id: 'node-wedding',
    name: '结婚纪念日',
    type: '结婚纪念日',
    triggerCondition: '结婚纪念日10天内触发纪念日关怀',
    triggerDays: 10,
    enabled: true,
    remindTime: '12:00',
    defaultChannel: '企业微信',
    scriptTemplateId: 'tpl-anniversary',
    autoGenerateTask: true,
    required: false,
    allowSkip: true,
    needManagerAudit: false,
    needAiSuggestion: true
  },
  {
    id: 'node-company',
    name: '企业纪念日',
    type: '企业纪念日',
    triggerCondition: '企业纪念日或团队活动周期前触发企业客户维护',
    triggerDays: 14,
    enabled: true,
    remindTime: '10:30',
    defaultChannel: '电话',
    scriptTemplateId: 'tpl-enterprise',
    autoGenerateTask: true,
    required: false,
    allowSkip: true,
    needManagerAudit: true,
    needAiSuggestion: true
  },
  {
    id: 'node-holiday',
    name: '节假日',
    type: '节假日',
    triggerCondition: '节日前5天触发节日关怀和家庭聚餐提醒',
    triggerDays: 5,
    enabled: true,
    remindTime: '10:00',
    defaultChannel: '企业微信',
    scriptTemplateId: 'tpl-holiday',
    autoGenerateTask: true,
    required: false,
    allowSkip: true,
    needManagerAudit: false,
    needAiSuggestion: true
  },
  {
    id: 'node-overdue',
    name: '长期未跟进',
    type: '长期未跟进',
    triggerCondition: '超过30天无有效互动触发风险跟进',
    triggerDays: 30,
    enabled: true,
    remindTime: '17:00',
    defaultChannel: '电话',
    scriptTemplateId: 'tpl-no-reply',
    autoGenerateTask: true,
    required: true,
    allowSkip: false,
    needManagerAudit: true,
    needAiSuggestion: true
  },
  {
    id: 'node-drop',
    name: '消费下降预警',
    type: '消费下降',
    triggerCondition: '近两次消费低于历史客单价70%',
    enabled: true,
    remindTime: '15:30',
    defaultChannel: '电话',
    scriptTemplateId: 'tpl-care',
    autoGenerateTask: true,
    required: true,
    allowSkip: false,
    needManagerAudit: true,
    needAiSuggestion: true
  },
  {
    id: 'node-bad-review',
    name: '差评后回访',
    type: '差评回访',
    triggerCondition: '评价系统或店长标记差评后24小时内回访',
    triggerDays: 1,
    enabled: true,
    remindTime: '13:00',
    defaultChannel: '电话',
    scriptTemplateId: 'tpl-service-complaint',
    autoGenerateTask: true,
    required: true,
    allowSkip: false,
    needManagerAudit: true,
    needAiSuggestion: true
  },
  {
    id: 'node-ticnote-next',
    name: 'TicNote下次跟进',
    type: 'TicNote下次跟进',
    triggerCondition: 'TicNote摘要提取出下次跟进时间',
    enabled: true,
    remindTime: '09:30',
    defaultChannel: '电话',
    scriptTemplateId: 'tpl-care',
    autoGenerateTask: true,
    required: true,
    allowSkip: false,
    needManagerAudit: false,
    needAiSuggestion: true
  },
  {
    id: 'node-manual',
    name: '销售手动创建任务',
    type: '手动任务',
    triggerCondition: '销售、店长或老板手动创建',
    enabled: true,
    remindTime: '18:00',
    defaultChannel: '企业微信',
    scriptTemplateId: 'tpl-care',
    autoGenerateTask: false,
    required: false,
    allowSkip: true,
    needManagerAudit: false,
    needAiSuggestion: true
  }
];

const requiredTemplates: ScriptTemplate[] = [
  {
    id: 'tpl-day1',
    name: '第1天企微欢迎',
    nodeId: 'node-day1',
    vipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户', '待确认VIP'],
    channel: '企业微信',
    content:
      '{客户名}您好，我是老友批萨{门店名}的{销售名}，以后由我为您提供专属服务。您在我们这边已经是{VIP等级}客户，后续如果有订位、口味偏好、家庭聚餐或企业用餐需求，都可以随时联系我。',
    variables: ['客户名', '门店名', '销售名', 'VIP等级'],
    allowSalesEdit: true,
    needManagerAudit: false,
    enabled: true,
    usageCount: 128,
    replyRate: 0.62,
    updatedAt: dateTime(2)
  },
  {
    id: 'tpl-day7',
    name: '第7天体验回访',
    nodeId: 'node-day7',
    vipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户'],
    channel: '企业微信',
    content:
      '{客户名}您好，我是{销售名}。想简单回访一下您上次在{门店名}的用餐体验，您上次点的{最近消费菜品}还满意吗？如果您有口味、座位或忌口方面的偏好，我这边会记录好，后续为您提前安排。',
    variables: ['客户名', '销售名', '门店名', '最近消费菜品'],
    allowSalesEdit: true,
    needManagerAudit: false,
    enabled: true,
    usageCount: 96,
    replyRate: 0.55,
    updatedAt: dateTime(4)
  },
  {
    id: 'tpl-birthday',
    name: '生日关怀',
    nodeId: 'node-birthday',
    vipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户'],
    channel: '企业微信',
    content:
      '{客户名}您好，提前祝您生日快乐。您一直是老友批萨非常重视的{VIP等级}客户，我们为您准备了一份专属生日关怀，到店前联系我，我帮您提前安排座位和服务。',
    variables: ['客户名', 'VIP等级'],
    allowSalesEdit: true,
    needManagerAudit: false,
    enabled: true,
    usageCount: 74,
    replyRate: 0.71,
    updatedAt: dateTime(1)
  },
  {
    id: 'tpl-no-reply',
    name: '客户无回应后跟进',
    nodeId: 'node-day10',
    vipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户', '待确认VIP'],
    channel: '企业微信',
    content:
      '{客户名}您好，我是{销售名}。前几天有给您发过一条用餐回访信息，担心您工作忙没有看到。我这边主要是想确认一下您最近一次用餐体验是否满意，如果后续有家庭聚餐或企业用餐需求，可以随时联系我。',
    variables: ['客户名', '销售名'],
    allowSalesEdit: true,
    needManagerAudit: false,
    enabled: true,
    usageCount: 55,
    replyRate: 0.31,
    updatedAt: dateTime(3)
  },
  {
    id: 'tpl-enterprise',
    name: '企业客户维护',
    nodeId: 'node-company',
    vipLevels: ['企业VIP', 'VIP-5W', 'VIP-10W', '老板重点客户'],
    channel: '电话',
    content:
      '{客户名}您好，看到您这边之前有企业用餐需求，我是老友批萨{门店名}的{销售名}。后续如果有团队餐、下午茶、会议餐或员工活动，我们可以提前帮您安排套餐、配送和发票等事项。',
    variables: ['客户名', '门店名', '销售名'],
    allowSalesEdit: true,
    needManagerAudit: true,
    enabled: true,
    usageCount: 42,
    replyRate: 0.68,
    updatedAt: dateTime(5)
  },
  {
    id: 'tpl-care',
    name: '长期关系维护',
    nodeId: 'node-overdue',
    vipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户'],
    channel: '电话',
    content:
      '{客户名}您好，我是{销售名}。最近想确认一下您在老友批萨的用餐体验和服务安排，有任何口味、座位、停车或家庭聚餐需求，都可以提前告诉我。',
    variables: ['客户名', '销售名'],
    allowSalesEdit: true,
    needManagerAudit: false,
    enabled: true,
    usageCount: 63,
    replyRate: 0.47,
    updatedAt: dateTime(6)
  },
  {
    id: 'tpl-service-complaint',
    name: '服务不满回访',
    nodeId: 'node-bad-review',
    vipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户'],
    channel: '电话',
    content:
      '{客户名}您好，我是老友批萨{门店名}的{销售名}。了解到您上次体验不够满意，我今天主要想了解具体情况并把处理结果反馈给店长，后续一定提前为您安排好。',
    variables: ['客户名', '门店名', '销售名'],
    allowSalesEdit: false,
    needManagerAudit: true,
    enabled: true,
    usageCount: 19,
    replyRate: 0.79,
    updatedAt: dateTime(1)
  },
  {
    id: 'tpl-family',
    name: '家庭生日聚餐',
    nodeId: 'node-family-birthday',
    vipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '老板重点客户'],
    channel: '企业微信',
    content: '{客户名}您好，看到您家人生日快到了，如果近期有家庭聚餐需求，我可以帮您提前安排靠窗座位和孩子喜欢的{最近消费菜品}。',
    variables: ['客户名', '最近消费菜品'],
    allowSalesEdit: true,
    needManagerAudit: false,
    enabled: true,
    usageCount: 33,
    replyRate: 0.58,
    updatedAt: dateTime(2)
  },
  {
    id: 'tpl-anniversary',
    name: '结婚纪念日关怀',
    nodeId: 'node-wedding',
    vipLevels: ['VIP-3W', 'VIP-5W', 'VIP-10W', '老板重点客户'],
    channel: '企业微信',
    content: '{客户名}您好，提前祝您和家人纪念日快乐。到店前联系我，我帮您安排安静座位，并备注您偏好的{最近消费菜品}。',
    variables: ['客户名', '最近消费菜品'],
    allowSalesEdit: true,
    needManagerAudit: false,
    enabled: true,
    usageCount: 22,
    replyRate: 0.61,
    updatedAt: dateTime(7)
  },
  {
    id: 'tpl-holiday',
    name: '节假日关怀',
    nodeId: 'node-holiday',
    vipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户'],
    channel: '企业微信',
    content: '{客户名}您好，节日前后门店用餐比较集中，如果您有家庭聚餐或企业用餐计划，可以提前联系我帮您安排座位和套餐。',
    variables: ['客户名'],
    allowSalesEdit: true,
    needManagerAudit: false,
    enabled: true,
    usageCount: 80,
    replyRate: 0.44,
    updatedAt: dateTime(8)
  }
];

export const scriptTemplates: ScriptTemplate[] = [
  ...requiredTemplates,
  ...Array.from({ length: 30 }).map<ScriptTemplate>((_, index) => {
    const channels: Array<Channel | '企微卡片'> = ['企业微信', '短信', '电话', '企微卡片'];
    const node = followNodes[index % followNodes.length];
    return {
      id: `tpl-extra-${index + 1}`,
      name: `${node.name}标准话术-${index + 1}`,
      nodeId: node.id,
      vipLevels: index % 5 === 0 ? (['企业VIP', 'VIP-10W'] as VipLevel[]) : (['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W'] as VipLevel[]),
      channel: channels[index % channels.length],
      content: '{客户名}您好，我是{销售名}。本次联系是想结合您最近在{门店名}的用餐情况，为您确认服务偏好和下次安排。',
      variables: ['客户名', '销售名', '门店名'],
      allowSalesEdit: index % 4 !== 0,
      needManagerAudit: index % 6 === 0,
      enabled: index % 9 !== 0,
      usageCount: 10 + index * 3,
      replyRate: 0.25 + ((index % 9) / 20),
      updatedAt: dateTime(index + 1)
    };
  })
];

const dishPool = [
  { name: '榴莲披萨', category: '经典披萨', taste: '甜香浓郁', allergen: '乳制品' },
  { name: '芝士瀑布披萨', category: '经典披萨', taste: '芝士浓郁', allergen: '乳制品' },
  { name: '黑松露牛肉披萨', category: '高端披萨', taste: '咸鲜', allergen: '麸质' },
  { name: '奥尔良烤翅', category: '小食', taste: '微辣', allergen: '无' },
  { name: '凯撒沙拉', category: '沙拉', taste: '清爽', allergen: '蛋类' },
  { name: '意式肉酱面', category: '意面', taste: '酸甜', allergen: '麸质' },
  { name: '水果茶', category: '饮品', taste: '清甜', allergen: '无' },
  { name: '儿童芝士套餐', category: '套餐', taste: '奶香', allergen: '乳制品' },
  { name: '企业下午茶套餐', category: '套餐', taste: '组合', allergen: '麸质' },
  { name: '低脂鸡胸沙拉', category: '轻食', taste: '清淡', allergen: '蛋类' }
];

const names = [
  '王一鸣',
  '李若琳',
  '张启明',
  '赵佳宁',
  '陈思远',
  '刘晓彤',
  '杨越',
  '黄嘉怡',
  '周明轩',
  '吴雨桐',
  '郑浩然',
  '孙可欣',
  '胡景文',
  '朱雅雯',
  '高辰',
  '林子涵',
  '何嘉诚',
  '郭雨菲',
  '马俊杰',
  '罗诗涵',
  '宋亦辰',
  '谢心怡',
  '唐泽宇',
  '许芷晴',
  '邓明哲',
  '冯可',
  '曹语桐',
  '彭昊',
  '曾欣怡',
  '卢嘉豪',
  '梁思琪',
  '江宇航',
  '潘悦',
  '田梓墨',
  '董佳琪',
  '袁博文',
  '任思妍',
  '叶晨',
  '苏婉婷',
  '杜明睿',
  '程安琪',
  '魏子轩',
  '沈若曦',
  '韩睿',
  '方怡然',
  '余泽',
  '钟雨晴',
  '邵明朗',
  '石佳悦',
  '姜奕'
];

const spends = [
  128000, 108000, 88000, 76000, 65000, 56000, 52000, 49000, 45000, 41000, 38000, 35000, 32000, 30500, 29000, 26800, 24800,
  22500, 20600, 20100, 62000, 58000, 53000, 47000, 33000, 26000, 23000, 22000, 21000, 20500, 16800, 15500, 14300, 13200, 12100,
  11200, 9800, 8600, 7600, 6900, 6200, 5600, 4800, 4200, 3600, 3100, 2500, 1800, 1200, 800
];
const unassignedVipIndexes = [1, 13, 23, 27];

function buildCustomers() {
  return names.map<Customer>((name, index) => {
    const store = stores[index % stores.length];
    const storeSales = salesByStore(store.id);
    const sales = storeSales[Math.floor(index / stores.length) % Math.max(storeSales.length, 1)] || salesUsers[index % salesUsers.length];
    const isEnterprise = [2, 8, 20, 24, 33].includes(index);
    const tags = new Set<string>();
    if (index < 30) tags.add('高价值客户');
    if ([0, 4, 17].includes(index)) tags.add('老板重点客户');
    if ([6, 14, 27].includes(index)) tags.add('跟进风险');
    if ([3, 11, 22].includes(index)) tags.add('流失风险');
    if ([5, 18].includes(index)) tags.add('服务风险');
    if ([8, 20, 24].includes(index)) tags.add('企业客户');
    if ([9, 29].includes(index)) tags.add('CRM重点客户');
    if ([12, 21, 35].includes(index)) tags.add('榴莲披萨偏好');
    if ([7, 15, 26].includes(index)) tags.add('生日关怀');
    if ([18].includes(index)) tags.add('差评回访');
    const favorite1 = dishPool[index % dishPool.length].name;
    const favorite2 = dishPool[(index + 2) % dishPool.length].name;
    const customerBase = {
      totalSpend: spends[index],
      storedValueBalance: index % 6 === 0 ? 22000 + index * 300 : 1000 + (index % 12) * 500,
      isEnterprise,
      tags: Array.from(tags),
      manualVipLevel: [0, 4, 17].includes(index) ? ('老板重点客户' as const) : undefined
    };
    const vipLevel = calculateVipLevel(customerBase);
    const birthday = [7, 15, 26].includes(index)
      ? birthdayIn(3 + (index % 2), 1986 + (index % 8))
      : `198${index % 10}-${String((index % 12) + 1).padStart(2, '0')}-${String((index % 26) + 1).padStart(2, '0')}`;
    return {
      id: `cust-${String(index + 1).padStart(3, '0')}`,
      name,
      phone: `139${String(88000000 + index * 137).slice(0, 8)}`,
      memberId: `M${String(20250000 + index)}`,
      externalUserId: index % 5 === 0 ? undefined : `external-${index + 1}`,
      storeId: store.id,
      salesId: index < 36 && !unassignedVipIndexes.includes(index) ? sales.id : undefined,
      source: index % 3 === 0 ? 'CRM会员系统' : index % 3 === 1 ? 'POS消费沉淀' : '企业微信好友同步',
      tags: Array.from(tags),
      vipLevel,
      manualVipLevel: customerBase.manualVipLevel,
      isEnterprise,
      companyName: isEnterprise ? ['松果科技', '星河传媒', '云舟咨询', '青禾贸易', '北辰教育'][index % 5] : undefined,
      totalSpend: spends[index],
      consumeCount: Math.max(2, Math.round(spends[index] / (260 + (index % 8) * 40))),
      avgOrderAmount: Math.round(spends[index] / Math.max(2, Math.round(spends[index] / (260 + (index % 8) * 40)))),
      storedValueBalance: customerBase.storedValueBalance,
      points: 500 + index * 260,
      couponCount: index % 7 === 0 ? 8 : index % 5,
      recentConsumeAt: dateTime(index % 9 === 0 ? 38 + index : index % 28, 19),
      wecomAddedAt: dateTime([1, 7, 10, 100, 365, 35, 3][index % 7], 10),
      createdAt: [0, 1, 2, 8].includes(index) ? dateTime(0, 9 + (index % 6)) : dateTime(200 + index, 9),
      crmStatus: index % 11 === 0 ? '待合并' : index % 13 === 0 ? '待确认' : '已同步',
      wecomStatus: index % 5 === 0 ? '待绑定' : '已绑定',
      riskLevel: '低风险',
      profile: {
        gender: index % 2 === 0 ? '男' : '女',
        birthday,
        age: calcAge(birthday) ?? 30,
        vehiclePlate: index % 7 === 0 ? `浙A${String(60000 + index * 83).slice(0, 5)}` : undefined,
        workUnit: isEnterprise ? ['松果科技', '星河传媒', '云舟咨询', '青禾贸易', '北辰教育'][index % 5] : index % 6 === 0 ? '互联网公司' : undefined,
        spouseBirthday: index % 6 === 0 ? birthdayIn(14, 1988) : undefined,
        familyBirthdays:
          index % 5 === 0
            ? [{ name: '孩子', date: birthdayIn(5, 2016), relation: '子女' }]
            : index % 9 === 0
              ? [{ name: '配偶', date: birthdayIn(8, 1989), relation: '配偶' }]
              : [],
        weddingAnniversary: [10, 16, 28].includes(index) ? birthdayIn(6, 2012) : undefined,
        companyAnniversary: isEnterprise ? birthdayIn(12, 2018) : undefined,
        companyName: isEnterprise ? ['松果科技', '星河传媒', '云舟咨询', '青禾贸易', '北辰教育'][index % 5] : undefined,
        appearanceNote: index % 8 === 0 ? '常穿商务休闲，偏好靠窗安静区' : undefined,
        clothingStyle: index % 4 === 0 ? '商务休闲' : index % 4 === 1 ? '简洁通勤' : index % 4 === 2 ? '亲子休闲' : '运动休闲',
        heightWeightNote: index % 5 === 0 ? '中等身高，体型适中' : index % 5 === 1 ? '偏高，身形偏瘦' : undefined,
        photoUrl: undefined,
        attachmentUrls: [],
        importantRemark: index % 7 === 0 ? '到店前希望提前确认停车位；家庭聚餐时需要儿童座椅。' : undefined
      },
      preference: {
        taste: index % 4 === 0 ? ['少辣', '芝士多'] : index % 4 === 1 ? ['清淡', '少油'] : ['正常口味'],
        allergies: index % 10 === 0 ? ['海鲜'] : index % 9 === 0 ? ['花生'] : [],
        avoidFood: index % 8 === 0 ? ['洋葱'] : [],
        seatPreference: index % 3 === 0 ? '靠窗座位' : index % 4 === 0 ? '安静角落' : '普通座位',
        parkingNeed: index % 7 === 0 ? '需要提前确认停车' : undefined,
        favoriteDishes: [favorite1, favorite2],
        companions: index % 5 === 0 ? ['孩子', '配偶'] : index % 6 === 0 ? ['同事'] : ['朋友'],
        serviceRequests: index % 7 === 0 ? ['儿童餐具', '提前留位'] : index % 8 === 0 ? ['发票', '企业套餐'] : []
      }
    };
  });
}

export const customers: Customer[] = buildCustomers();

export const posOrders: PosOrder[] = Array.from({ length: 150 }).map((_, index) => {
  const customer = customers[index % customers.length];
  const mainDish = dishPool[(index + customers.indexOf(customer)) % dishPool.length];
  const sideDish = dishPool[(index + 3) % dishPool.length];
  const amount = Math.round(customer.avgOrderAmount * (0.65 + ((index % 9) + 1) / 10));
  return {
    id: `order-${String(index + 1).padStart(3, '0')}`,
    orderNo: `POS${now.format('YYYYMM')}${String(10000 + index)}`,
    customerId: customer.id,
    memberId: customer.memberId,
    phone: customer.phone,
    storeId: customer.storeId,
    consumedAt: dateTime((index * 3) % 90, 12 + (index % 9)),
    amount,
    paidAmount: Math.round(amount * (0.92 + (index % 5) / 100)),
    dishes: [
      { id: `dish-${index}-1`, name: mainDish.name, category: mainDish.category, quantity: 1 + (index % 2), unitPrice: 128 + (index % 5) * 20, amount: 128 + (index % 5) * 20 },
      { id: `dish-${index}-2`, name: sideDish.name, category: sideDish.category, quantity: 1, unitPrice: 38 + (index % 4) * 12, amount: 38 + (index % 4) * 12 }
    ],
    guestUnitPrice: Math.round(amount / (2 + (index % 4))),
    paymentMethod: ['微信', '支付宝', '储值卡', '银行卡'][index % 4],
    tableNo: `${String.fromCharCode(65 + (index % 4))}${index % 18}`,
    cashier: ['收银员A', '收银员B', '收银员C'][index % 3]
  };
});

export const crmMembers: CrmMember[] = customers.map((customer, index) => ({
  id: `crm-${customer.id}`,
  customerId: customer.id,
  name: customer.name,
  phone: customer.phone,
  memberNo: customer.memberId || `M${index}`,
  memberLevel: customer.vipLevel === '非VIP' ? '普通会员' : customer.vipLevel,
  registeredAt: [0, 1, 5, 8].includes(index) ? dateTime(0, 10 + (index % 6)) : dateTime(260 + index, 10),
  storeId: customer.storeId,
  source: customer.source,
  isEnterprise: customer.isEnterprise,
  companyName: customer.companyName,
  tags: customer.tags,
  birthday: customer.profile.birthday,
  benefits: customer.vipLevel === '非VIP' ? ['积分累计'] : ['专属生日礼', '提前订位', '会员菜品权益'],
  storedCardInfo: `储值余额${customer.storedValueBalance}元`,
  historyRemark: customer.profile.importantRemark || 'CRM历史备注已同步',
  status: index % 17 === 0 ? '冻结' : '正常'
}));

export const wecomContacts: WecomContact[] = customers
  .filter((customer) => customer.externalUserId)
  .map((customer) => ({
    id: `wecom-contact-${customer.id}`,
    customerId: customer.id,
    externalUserId: customer.externalUserId!,
    addedAt: customer.wecomAddedAt || dateTime(20),
    addedBy: customer.salesId || 'u-sales-1',
    status: customer.wecomStatus === '已绑定' ? '已绑定' : '待绑定'
  }));

export const interactions: InteractionRecord[] = Array.from({ length: 100 }).map((_, index) => {
  const customer = customers[index % customers.length];
  const channels: Channel[] = ['企业微信', '短信', '电话', '到店', '手动记录'];
  const channel = channels[index % channels.length];
  const noReply = [6, 16, 26, 36, 46, 56].includes(index);
  const complaint = [18, 45].includes(index);
  return {
    id: `interaction-${String(index + 1).padStart(3, '0')}`,
    customerId: customer.id,
    salesId: customer.salesId || 'u-sales-1',
    channel,
    type: channel === '企业微信' ? '企微消息' : channel === '短信' ? '短信记录' : channel === '电话' ? '电话记录' : channel === '到店' ? '到店接待' : '跟进记录',
    summary: complaint
      ? '客户反馈上次等位时间长，菜品出餐偏慢，需要店长回访'
      : noReply
        ? '企微触达后客户暂无回应'
        : `已完成${channel}跟进，记录客户偏好和下次用餐计划`,
    content: complaint
      ? '客户提到上次门店高峰期等位较久，希望下次提前安排座位。'
      : `围绕${customer.preference.favoriteDishes[0]}、${customer.preference.seatPreference}和近期用餐安排做了沟通。`,
    result: complaint ? '需要店长处理' : noReply ? '无回应' : '成功跟进',
    createdAt: dateTime(index % 12 === 0 ? 36 + index : index % 34, 9 + (index % 9))
  };
});

export const ticNoteRecords: TicNoteRecord[] = Array.from({ length: 30 }).map((_, index) => {
  const customer = customers[(index * 2) % customers.length];
  const negative = [2, 11, 18].includes(index);
  return {
    id: `ticnote-${String(index + 1).padStart(3, '0')}`,
    recordId: `TN${now.format('YYYYMM')}${String(7000 + index)}`,
    customerId: index % 8 === 0 ? undefined : customer.id,
    callTime: dateTime(index + 1, 14),
    caller: customer.salesId || 'u-sales-1',
    callee: customer.phone,
    duration: 180 + index * 17,
    transcript: negative
      ? '客户表示上次出餐太慢，孩子等得比较久，希望下次提前安排。'
      : `客户提到喜欢${customer.preference.favoriteDishes[0]}，偏好${customer.preference.seatPreference}，下次可能带家人到店。`,
    summary: negative
      ? '客户对出餐速度不满意，要求下次提前安排座位和菜品节奏。'
      : `客户认可菜品，偏好${customer.preference.favoriteDishes[0]}，需要记录${customer.preference.seatPreference}。`,
    sentiment: negative ? '消极' : index % 4 === 0 ? '积极' : '中性',
    keywords: negative ? ['服务不满', '出餐慢', '店长介入'] : [customer.preference.favoriteDishes[0], customer.preference.seatPreference || '座位偏好', '家庭聚餐'],
    nextAction: negative ? '24小时内由店长电话回访，并提供下次优先安排' : '下次到店前提前确认座位和菜品偏好',
    followUpTime: futureDateTime((index % 6) + 1, 16),
    relatedTaskId: undefined,
    audioUrl: undefined,
    syncStatus: index % 8 === 0 ? '待关联' : '已同步'
  };
});

const knowledgeCategories: KnowledgeCategory[] = [
  '服务规则库',
  '话术模板库',
  '菜品知识库',
  '权益与活动知识库',
  '客户标签规则库',
  '异议处理知识库',
  '销售SOP知识库',
  'TicNote语音摘要知识库'
];

const knowledgeSeeds: Array<Pick<KnowledgeItem, 'category' | 'title' | 'content' | 'tags' | 'applicableNode'>> = [
  {
    category: '服务规则库',
    title: '第1天欢迎服务规则',
    content: '添加企微后第1天必须完成欢迎、身份说明、服务范围说明，并询问口味、座位、忌口等基础偏好。',
    tags: ['第1天', '企微欢迎'],
    applicableNode: 'node-day1'
  },
  {
    category: '服务规则库',
    title: '第7天体验回访规则',
    content: '第7天以体验回访切入，不直接销售储值，重点收集常点菜品、是否满意、是否有家庭聚餐需求。',
    tags: ['第7天', '体验回访'],
    applicableNode: 'node-day7'
  },
  {
    category: '菜品知识库',
    title: '榴莲披萨推荐说明',
    content: '榴莲披萨适合偏甜口、家庭聚餐客户，可搭配水果茶。对乳制品敏感客户需谨慎推荐。',
    tags: ['榴莲披萨', '家庭聚餐'],
    applicableNode: 'node-day7'
  },
  {
    category: '权益与活动知识库',
    title: 'VIP生日关怀权益',
    content: 'VIP生日7天内可提醒客户提前联系销售安排座位、生日甜品和门店服务备注。',
    tags: ['生日关怀', 'VIP权益'],
    applicableNode: 'node-birthday'
  },
  {
    category: '客户标签规则库',
    title: '30天未互动标签',
    content: '客户超过30天无有效互动，自动标记跟进风险；超过45天进入高风险提醒。',
    tags: ['跟进风险', '流失风险'],
    applicableNode: 'node-overdue'
  },
  {
    category: '异议处理知识库',
    title: '服务不满处理',
    content: '遇到服务不满，先确认事实和感受，再承诺反馈给店长，避免解释过多或直接推销。',
    tags: ['服务风险', '差评回访'],
    applicableNode: 'node-bad-review'
  },
  {
    category: '销售SOP知识库',
    title: '销售转交SOP',
    content: '客户转交时必须保留历史互动、偏好、未完成任务和TicNote摘要，新销售首次跟进需说明服务承接。',
    tags: ['销售换人', '服务承接'],
    applicableNode: 'node-manual'
  },
  {
    category: 'TicNote语音摘要知识库',
    title: 'TicNote摘要沉淀规则',
    content: '电话听记中出现偏好、抱怨、下次时间、企业用餐需求时，应一键沉淀为知识库或客户标签。',
    tags: ['TicNote', '听记摘要'],
    applicableNode: 'node-ticnote-next'
  }
];

export const knowledgeItems: KnowledgeItem[] = [
  ...knowledgeSeeds.map<KnowledgeItem>((item, index) => ({
    id: `knowledge-seed-${index + 1}`,
    category: item.category,
    title: item.title,
    content: item.content,
    source: '系统内置',
    status: '已启用',
    applicableNode: item.applicableNode,
    applicableVipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户'],
    applicableStores: stores.map((store) => store.id),
    tags: item.tags,
    usageCount: 30 + index * 6,
    updatedAt: dateTime(index + 1),
    version: 'v1.0',
    revision: 1,
    reviewerId: 'u-admin',
    reviewedAt: dateTime(index + 1),
    reviewComment: '系统内置知识已通过初始化审核。',
    publisherId: 'u-admin',
    publishedAt: dateTime(index + 1),
    referenceCount: 30 + index * 6,
    lastReferencedAt: dateTime(index + 1),
    lastReferencedBy: 'u-system',
    lastReferenceSource: 'AI建议',
    meta: {}
  })),
  ...Array.from({ length: 42 }).map((_, index) => {
    const category = knowledgeCategories[index % knowledgeCategories.length];
    const dish = dishPool[index % dishPool.length];
    return {
      id: `knowledge-${String(index + 1).padStart(3, '0')}`,
      category,
      title: `${category}运营资产-${index + 1}`,
      content:
        category === '菜品知识库'
          ? `${dish.name}属于${dish.category}，口味${dish.taste}，过敏原：${dish.allergen}。适合结合客户偏好做个性化推荐。`
          : category === '客户标签规则库'
            ? '累计消费超过5万标记高价值客户；30天未互动标记跟进风险；企微连续3次无回应建议电话联系。'
            : '销售跟进、服务节点、异议处理、AI建议检索标准。',
      source: index % 5 === 0 ? 'TicNote沉淀' : index % 4 === 0 ? '运营录入' : '系统内置',
      status: index % 11 === 0 ? '待审核' : index % 13 === 0 ? '已停用' : '已启用',
      applicableNode: followNodes[index % followNodes.length].id,
      applicableVipLevels: index % 3 === 0 ? ['VIP-5W', 'VIP-10W', '老板重点客户'] : ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W'],
      applicableStores: [stores[index % stores.length].id],
      tags: [dish.name, category.replace('知识库', '')],
      usageCount: 5 + index * 2,
      updatedAt: dateTime(index + 2),
      version: `v1.${index % 4}`,
      revision: 1 + (index % 3),
      reviewerId: index % 11 === 0 ? undefined : 'u-admin',
      reviewedAt: index % 11 === 0 ? undefined : dateTime(index + 2),
      reviewComment: index % 11 === 0 ? undefined : '知识已审核，可按适用范围引用。',
      publisherId: index % 11 === 0 ? undefined : 'u-admin',
      publishedAt: index % 11 === 0 ? undefined : dateTime(index + 2),
      disabledById: index % 13 === 0 ? 'u-admin' : undefined,
      disabledAt: index % 13 === 0 ? dateTime(index + 1) : undefined,
      referenceCount: 5 + index * 2,
      lastReferencedAt: index % 11 === 0 ? undefined : dateTime(index + 1),
      lastReferencedBy: index % 11 === 0 ? undefined : 'u-system',
      lastReferenceSource: index % 2 === 0 ? 'AI建议' : '销售训练',
      meta: { reviewed: index % 2 === 0 }
    } satisfies KnowledgeItem;
  })
];

customers.forEach((customer) => {
  customer.riskLevel = calculateRiskLevel(customer, interactions, posOrders);
});

const taskSeedCustomers = customers.filter((customer) => customer.vipLevel !== '非VIP' && customer.salesId);
export const followTasks: FollowTask[] = Array.from({ length: 80 }).map((_, index) => {
  const customer = taskSeedCustomers[index % taskSeedCustomers.length];
  const node = followNodes[index % followNodes.length];
  const statuses: FollowTask['status'][] = ['待跟进', '已完成', '已逾期', '需再跟进', '无回应', '等待客户回复', '等待店长处理'];
  const status = statuses[index % statuses.length];
  const dueAt =
    status === '已逾期'
      ? dateTime(2 + (index % 7), 18)
      : status === '已完成'
        ? dateTime(index % 5, 17)
        : index % 4 === 0
          ? now.hour(18).minute(0).second(0).format('YYYY-MM-DD HH:mm:ss')
          : futureDateTime(index % 6, 18);
  return {
    id: `task-${String(index + 1).padStart(3, '0')}`,
    customerId: customer.id,
    nodeId: node.id,
    source:
      node.type === 'TicNote下次跟进'
        ? 'TicNote提取'
        : node.type === '生日'
          ? '生日触发'
          : node.type === '结婚纪念日'
            ? '结婚纪念日触发'
            : node.type === '长期未跟进'
              ? '客户逾期未跟进触发'
              : node.type === '消费下降'
                ? '消费下降触发'
                : node.type === '差评回访'
                  ? '差评触发'
                  : '企微添加时间触发',
    status,
    dueAt,
    createdAt: dateTime(10 + (index % 20), 9),
    completedAt: status === '已完成' ? dateTime(index % 4, 17) : undefined,
    assignedSalesId: customer.salesId!,
    storeId: customer.storeId,
    priority: customer.riskLevel === '高风险' ? '高' : customer.riskLevel === '中风险' ? '中' : '低',
    lastInteractionSummary: interactions.find((item) => item.customerId === customer.id)?.summary,
    recommendedScriptId: node.scriptTemplateId,
    aiSuggestion: generateAiSuggestion(customer, posOrders, interactions, ticNoteRecords, knowledgeItems),
    result: status === '已完成' ? '成功跟进' : status === '无回应' ? '无回应' : undefined,
    remark: status === '等待店长处理' ? '客户反馈上次体验一般，需店长介入' : undefined
  };
});

export const wecomMessages: WecomMessage[] = interactions
  .filter((item) => item.channel === '企业微信')
  .map((item, index) => ({
    id: `wecom-msg-${String(index + 1).padStart(3, '0')}`,
    customerId: item.customerId,
    salesId: item.salesId,
    content: item.content,
    status: item.result === '无回应' ? '已读' : index % 6 === 0 ? '失败' : index % 3 === 0 ? '已回复' : '已发送',
    replyContent: index % 3 === 0 ? '好的，谢谢，最近有空会联系你。' : undefined,
    failedReason: index % 6 === 0 ? '客户企微关系异常或发送频控' : undefined,
    sentAt: item.createdAt,
    readAt: dateTime(index + 1, 12),
    repliedAt: index % 3 === 0 ? dateTime(index + 1, 13) : undefined
  }));

export const customerTransfers: CustomerTransferRecord[] = [
  {
    id: 'transfer-001',
    customerId: 'cust-004',
    fromSalesId: 'u-sales-1',
    toSalesId: 'u-sales-2',
    reason: '销售岗位调整，需承接历史高价值客户',
    transferredAt: dateTime(0, 11),
    approvedBy: 'u-manager-1'
  },
  {
    id: 'transfer-002',
    customerId: 'cust-021',
    fromSalesId: 'u-sales-3',
    toSalesId: 'u-sales-4',
    reason: '企业客户改由有企业餐经验销售维护',
    transferredAt: dateTime(18),
    approvedBy: 'u-manager-2'
  }
];

const baseMapping = [
  { id: 'map-phone', sourceField: '手机号', targetField: 'phone', required: true, example: '13988880000' },
  { id: 'map-member', sourceField: '会员ID', targetField: 'memberId', required: true, example: 'M20250001' },
  { id: 'map-store', sourceField: '门店', targetField: 'storeId', required: true, example: '泰华店' }
];

export const syncConfigs: SyncConfig[] = [
  {
    id: 'sync-pos',
    provider: 'POS',
    configured: true,
    endpoint: 'POS消费订单同步',
    syncFrequency: '每30分钟',
    lastSyncAt: dateTime(0, 8),
    maskedCredential: 'pos_app_****_2026',
    enabled: true,
    fieldMappings: [
      ...baseMapping,
      { id: 'map-order', sourceField: '订单号', targetField: 'orderNo', required: true, example: 'POS20260510001' },
      { id: 'map-amount', sourceField: '实付金额', targetField: 'paidAmount', required: true, example: '328' },
      { id: 'map-dishes', sourceField: '菜品明细', targetField: 'dishes', required: true, example: '榴莲披萨*1' }
    ]
  },
  {
    id: 'sync-crm',
    provider: 'CRM',
    configured: true,
    endpoint: 'CRM会员资料同步',
    syncFrequency: '每1小时',
    lastSyncAt: dateTime(0, 7),
    maskedCredential: 'crm_token_****_safe',
    enabled: true,
    fieldMappings: [
      ...baseMapping,
      { id: 'map-name', sourceField: '客户姓名', targetField: 'name', required: true, example: '王一鸣' },
      { id: 'map-level', sourceField: '会员等级', targetField: 'memberLevel', required: true, example: 'VIP-5W' }
    ]
  },
  {
    id: 'sync-wecom',
    provider: '企业微信',
    configured: true,
    endpoint: '企业微信客户与消息同步',
    syncFrequency: '每15分钟',
    lastSyncAt: dateTime(0, 9),
    maskedCredential: '企业微信授权已校验',
    enabled: true,
    fieldMappings: [
      { id: 'map-external', sourceField: 'external_userid', targetField: 'externalUserId', required: true, example: 'wm_xxx' },
      { id: 'map-add-time', sourceField: 'add_time', targetField: 'wecomAddedAt', required: true, example: '2026-05-20' }
    ]
  },
  {
    id: 'sync-ticnote',
    provider: 'TicNote',
    configured: true,
    endpoint: 'TicNote听记记录同步',
    syncFrequency: '每10分钟',
    lastSyncAt: dateTime(0, 9),
    maskedCredential: 'tn_key_****_masked',
    enabled: true,
    fieldMappings: [
      { id: 'map-record', sourceField: 'recordId', targetField: 'recordId', required: true, example: 'TN2026057001' },
      { id: 'map-summary', sourceField: 'summary', targetField: 'summary', required: true, example: '客户偏好靠窗' },
      { id: 'map-next', sourceField: 'followUpTime', targetField: 'followUpTime', required: false, example: '2026-05-29 18:00' }
    ]
  },
  {
    id: 'sync-sms',
    provider: '短信',
    configured: true,
    endpoint: '短信发送与状态回执',
    syncFrequency: '实时',
    lastSyncAt: dateTime(0, 10),
    maskedCredential: '短信平台授权已校验',
    enabled: true,
    fieldMappings: [
      { id: 'map-sms-phone', sourceField: 'phone', targetField: 'phone', required: true, example: '139****0137' },
      { id: 'map-sms-status', sourceField: 'send_status', targetField: 'status', required: true, example: 'DELIVERED' },
      { id: 'map-sms-callback', sourceField: 'callback_time', targetField: 'deliveredAt', required: false, example: '2026-05-28 10:30:00' }
    ]
  },
  {
    id: 'sync-payment',
    provider: '支付',
    configured: true,
    endpoint: '会员续费支付状态同步',
    syncFrequency: '实时回调 + 每5分钟补偿轮询',
    lastSyncAt: dateTime(0, 10),
    maskedCredential: 'wechat_mch_**** / alipay_app_****',
    enabled: true,
    fieldMappings: [
      { id: 'map-pay-order', sourceField: 'out_trade_no', targetField: 'id', required: true, example: 'pay-202605-001' },
      { id: 'map-pay-status', sourceField: 'trade_status', targetField: 'paymentStatus', required: true, example: 'SUCCESS' },
      { id: 'map-pay-amount', sourceField: 'total_amount', targetField: 'actualAmount', required: true, example: '1299' }
    ]
  },
  {
    id: 'sync-review',
    provider: '评价',
    configured: false,
    endpoint: '评价与回访数据同步',
    syncFrequency: '每2小时',
    maskedCredential: '未配置',
    enabled: false,
    fieldMappings: []
  }
];

export const syncLogs: SyncLog[] = [
  ...Array.from({ length: 20 }).map((_, index) => ({
    id: `pos-log-${index + 1}`,
    provider: 'POS' as const,
    startedAt: dateTime(index, 8),
    finishedAt: dateTime(index, 8),
    status: index % 7 === 0 ? ('部分失败' as const) : ('成功' as const),
    successCount: 120 + index,
    failedCount: index % 7 === 0 ? 3 : 0,
    errorMessage: index % 7 === 0 ? '部分订单缺少手机号，进入待确认客户池' : undefined
  })),
  ...Array.from({ length: 20 }).map((_, index) => ({
    id: `crm-log-${index + 1}`,
    provider: 'CRM' as const,
    startedAt: dateTime(index, 7),
    finishedAt: dateTime(index, 7),
    status: index % 8 === 0 ? ('部分失败' as const) : ('成功' as const),
    successCount: 85 + index,
    failedCount: index % 8 === 0 ? 2 : 0,
    errorMessage: index % 8 === 0 ? '会员等级字段映射异常，已记录' : undefined
  })),
  ...Array.from({ length: 20 }).map((_, index) => ({
    id: `wecom-log-${index + 1}`,
    provider: '企业微信' as const,
    startedAt: dateTime(index, 9),
    finishedAt: dateTime(index, 9),
    status: index % 9 === 0 ? ('部分失败' as const) : ('成功' as const),
    successCount: 43 + index,
    failedCount: index % 9 === 0 ? 4 : 0,
    errorMessage: index % 9 === 0 ? '部分客户external_userid未绑定' : undefined
  }))
];

export const providerRequestLogs: ProviderRequestLog[] = [
  {
    id: 'provider-req-seed-001',
    provider: 'POS',
    direction: 'outbound',
    operation: '手动同步',
    endpoint: 'POS消费订单同步',
    method: 'POST',
    status: 'success',
    httpStatus: 200,
    requestId: 'REQ-POS-001',
    traceId: 'trace-pos-seed-001',
    durationMs: 428,
    requestSummary: '同步消费订单，字段映射版本 v1',
    responseSummary: '成功120条，失败0条',
    createdAt: dateTime(0, 8)
  },
  {
    id: 'provider-req-seed-002',
    provider: 'CRM',
    direction: 'outbound',
    operation: '连接测试',
    endpoint: 'CRM会员资料同步',
    method: 'GET',
    status: 'success',
    httpStatus: 200,
    requestId: 'REQ-CRM-001',
    traceId: 'trace-crm-seed-001',
    durationMs: 216,
    requestSummary: '校验CRM代理接口与脱敏凭证',
    responseSummary: '连接通过',
    createdAt: dateTime(0, 7)
  },
  {
    id: 'provider-req-seed-003',
    provider: '短信',
    direction: 'outbound',
    operation: '发送短信',
    endpoint: '短信发送与状态回执',
    method: 'POST',
    status: 'failed',
    httpStatus: 502,
    requestId: 'REQ-SMS-001',
    traceId: 'trace-sms-seed-001',
    durationMs: 913,
    requestSummary: '会员到期短信，客户手机号已脱敏',
    responseSummary: '服务商返回通道拥塞',
    errorMessage: '短信服务商临时不可用',
    createdAt: dateTime(0, 10)
  }
];

export const providerCallbackEvents: ProviderCallbackEvent[] = [
  {
    id: 'provider-callback-seed-001',
    provider: '支付',
    eventType: 'payment_status',
    eventId: 'cb-pay-001',
    relatedId: 'pay-001',
    status: 'success',
    signatureStatus: 'valid',
    rawPayloadMasked: '{"orderId":"pay-001","status":"success","transactionNo":"TX****001"}',
    processedAt: dateTime(0, 10)
  },
  {
    id: 'provider-callback-seed-002',
    provider: '短信',
    eventType: 'sms_status',
    eventId: 'cb-sms-001',
    relatedId: 'sms-001',
    status: 'success',
    signatureStatus: 'not_required',
    rawPayloadMasked: '{"messageId":"SMSMSG****001","status":"delivered","phone":"139****0001"}',
    processedAt: dateTime(0, 10)
  }
];

export const conversationAnalysisResults: ConversationAnalysisResult[] = [];

export const dataMappingVersions: DataMappingVersion[] = syncConfigs.map((config, index) => ({
  id: `mapping-version-seed-${index + 1}`,
  provider: config.provider,
  version: 1,
  mappingRules: config.fieldMappings,
  changeSummary: `${config.provider}初始字段映射版本`,
  createdBy: 'u-admin',
  createdAt: dateTime(2, 10 + (index % 4)),
  active: true
}));

const renewalNodeSeeds: FollowNode[] = [
  ['node-member-expire-30', '会员到期前30天', '会员到期', 30, '会员权益将在30天后到期，提前生成轻提醒', '企业微信', 'tpl-renew-expire'],
  ['node-member-expire-15', '会员到期前15天', '会员到期', 15, '会员权益将在15天后到期，推荐续费方案', '企业微信', 'tpl-renew-expire'],
  ['node-member-expire-7', '会员到期前7天', '会员到期', 7, '会员权益将在7天后到期，生成续费跟进任务', '短信', 'tpl-sms-renew-expire'],
  ['node-member-expire-1', '会员到期前1天', '会员到期', 1, '会员权益明天到期，必须触达客户', '电话', 'tpl-renew-expire'],
  ['node-member-expire-today', '会员到期当天', '会员到期', 0, '会员权益当天到期，提醒续费或线下确认', '电话', 'tpl-renew-expire'],
  ['node-member-expired-7', '到期后7天未续费', '会员到期', -7, '会员已到期7天仍未续费，进入挽回', '电话', 'tpl-renew-winback'],
  ['node-member-expired-30', '到期后30天未续费', '会员到期', -30, '会员已到期30天仍未续费，标记高价值未续费', '电话', 'tpl-renew-winback'],
  ['node-coupon-expire-7', '券包到期前7天', '券包到期', 7, '客户券包将在7天内到期，提醒使用或续费', '短信', 'tpl-sms-coupon-expire'],
  ['node-stored-value-maintain', '高储值未消费维护', '储值维护', 30, '客户储值余额较高且30天未消费，需要做服务唤醒', '企业微信', 'tpl-care'],
  ['node-payment-pending', '支付待完成提醒', '支付提醒', 1, '支付链接已发送但未完成支付，生成提醒', '短信', 'tpl-sms-payment-pending'],
  ['node-payment-failed', '支付失败后跟进', '支付提醒', 0, '支付失败后由销售协助客户完成续费', '电话', 'tpl-payment-failed'],
  ['node-offline-confirm', '线下支付待确认', '支付提醒', 0, '客户线下支付后等待财务确认', '手动记录', 'tpl-offline-confirm'],
  ['node-sms-no-reply', '企微无回应后短信联系', '短信补充联系', 0, '企微连续无回应时通过短信简短提醒', '短信', 'tpl-sms-no-reply']
].map(([id, name, type, triggerDays, triggerCondition, defaultChannel, scriptTemplateId]) => ({
  id: id as string,
  name: name as string,
  type: type as FollowNode['type'],
  triggerCondition: triggerCondition as string,
  triggerDays: triggerDays as number,
  enabled: true,
  remindTime: '10:30',
  defaultChannel: defaultChannel as FollowNode['defaultChannel'],
  scriptTemplateId: scriptTemplateId as string,
  autoGenerateTask: true,
  required: true,
  allowSkip: false,
  needManagerAudit: ['node-member-expired-30', 'node-offline-confirm'].includes(id as string),
  needAiSuggestion: true
}));
followNodes.push(...renewalNodeSeeds);

const renewalTemplateSeeds: ScriptTemplate[] = [
  {
    id: 'tpl-renew-expire',
    name: '会员到期提醒',
    nodeId: 'node-member-expire-7',
    vipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户'],
    channel: '企业微信',
    scene: '会员到期提醒',
    content:
      '{客户名}您好，我是老友批萨{门店名}的{销售名}。看到您的{会员权益名称}将在{到期时间}到期，您一直是我们非常重视的{VIP等级}客户。如果您近期还有家庭聚餐、朋友聚会或企业用餐需求，我可以提前帮您安排续费权益和专属服务。',
    variables: ['客户名', '门店名', '销售名', '会员权益名称', '到期时间', 'VIP等级'],
    allowSalesEdit: true,
    needManagerAudit: false,
    enabled: true,
    usageCount: 68,
    replyRate: 0.52,
    updatedAt: dateTime(1)
  },
  {
    id: 'tpl-sms-renew-expire',
    name: '短信-会员到期提醒',
    nodeId: 'node-member-expire-7',
    vipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户'],
    channel: '短信',
    scene: '会员权益即将到期',
    providerTemplateCode: 'SMS_810001',
    signName: '老友批萨',
    auditStatus: '审核通过',
    content: '【老友批萨】{客户名}您好，您的{会员权益名称}将在{到期时间}到期，续费链接：{支付链接}，有效至{支付截止时间}。',
    variables: ['客户名', '会员权益名称', '到期时间', '支付链接', '支付截止时间'],
    allowSalesEdit: false,
    needManagerAudit: true,
    enabled: true,
    usageCount: 45,
    replyRate: 0.34,
    updatedAt: dateTime(1)
  },
  {
    id: 'tpl-sms-payment-pending',
    name: '短信-支付未完成提醒',
    nodeId: 'node-payment-pending',
    vipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户'],
    channel: '短信',
    scene: '支付未完成提醒',
    providerTemplateCode: 'SMS_810002',
    signName: '老友批萨',
    auditStatus: '审核通过',
    content: '【老友批萨】{客户名}您好，您刚收到的{会员权益名称}续费链接还未完成支付，有效期到{支付截止时间}，如需协助请联系{销售名}。',
    variables: ['客户名', '会员权益名称', '支付截止时间', '销售名'],
    allowSalesEdit: false,
    needManagerAudit: true,
    enabled: true,
    usageCount: 33,
    replyRate: 0.29,
    updatedAt: dateTime(2)
  },
  {
    id: 'tpl-renew-success',
    name: '续费成功感谢',
    nodeId: 'node-manual',
    vipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户'],
    channel: '企业微信',
    scene: '续费成功感谢',
    content: '{客户名}您好，您的{会员权益名称}已经续费成功，新的有效期至{新的到期时间}。后续订位、聚餐、企业用餐或生日安排，可以随时联系我。',
    variables: ['客户名', '会员权益名称', '新的到期时间'],
    allowSalesEdit: true,
    needManagerAudit: false,
    enabled: true,
    usageCount: 26,
    replyRate: 0.66,
    updatedAt: dateTime(2)
  },
  {
    id: 'tpl-renew-winback',
    name: '到期未续费挽回',
    nodeId: 'node-member-expired-7',
    vipLevels: ['VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户'],
    channel: '电话',
    scene: '到期未续费挽回',
    content: '{客户名}您好，我是{销售名}。看到您的{会员权益名称}已经到期，我想确认是否还有家庭聚餐、企业用餐或订位服务需要继续为您保留。',
    variables: ['客户名', '销售名', '会员权益名称'],
    allowSalesEdit: true,
    needManagerAudit: true,
    enabled: true,
    usageCount: 18,
    replyRate: 0.41,
    updatedAt: dateTime(3)
  },
  {
    id: 'tpl-sms-coupon-expire',
    name: '短信-券包过期提醒',
    nodeId: 'node-coupon-expire-7',
    vipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W'],
    channel: '短信',
    scene: '券包即将过期',
    providerTemplateCode: 'SMS_810003',
    signName: '老友批萨',
    auditStatus: '审核通过',
    content: '【老友批萨】{客户名}您好，您的{券包名称}将在{券包到期时间}到期，可联系{销售名}提前安排用餐。',
    variables: ['客户名', '券包名称', '券包到期时间', '销售名'],
    allowSalesEdit: false,
    needManagerAudit: true,
    enabled: true,
    usageCount: 39,
    replyRate: 0.27,
    updatedAt: dateTime(4)
  },
  {
    id: 'tpl-payment-failed',
    name: '支付失败提醒',
    nodeId: 'node-payment-failed',
    vipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户'],
    channel: '电话',
    scene: '支付失败提醒',
    content: '{客户名}您好，刚才的{会员权益名称}续费支付没有完成，可能是支付渠道超时。我可以重新为您生成链接，或者协助您到店/转账完成。',
    variables: ['客户名', '会员权益名称'],
    allowSalesEdit: true,
    needManagerAudit: false,
    enabled: true,
    usageCount: 16,
    replyRate: 0.36,
    updatedAt: dateTime(1)
  },
  {
    id: 'tpl-sms-no-reply',
    name: '短信-企微无回应后联系',
    nodeId: 'node-sms-no-reply',
    vipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户'],
    channel: '短信',
    scene: '企微无回应后短信联系',
    providerTemplateCode: 'SMS_810004',
    signName: '老友批萨',
    auditStatus: '审核通过',
    content: '【老友批萨】{客户名}您好，我是{门店名}{销售名}，有一条会员权益服务提醒发给您，如需协助可直接回复或来电。',
    variables: ['客户名', '门店名', '销售名'],
    allowSalesEdit: false,
    needManagerAudit: true,
    enabled: true,
    usageCount: 20,
    replyRate: 0.22,
    updatedAt: dateTime(1)
  },
  {
    id: 'tpl-offline-confirm',
    name: '线下支付待确认',
    nodeId: 'node-offline-confirm',
    vipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户'],
    channel: '手动记录',
    scene: '支付未完成提醒',
    content: '{客户名}的线下续费支付待财务确认，请核对金额、流水号和门店收银记录。',
    variables: ['客户名'],
    allowSalesEdit: false,
    needManagerAudit: true,
    enabled: true,
    usageCount: 12,
    replyRate: 0.18,
    updatedAt: dateTime(1)
  }
];
scriptTemplates.push(...renewalTemplateSeeds);

const benefitNames = ['年度生日关怀', '家庭聚餐留座', '专属券包', '企业用餐协助', '停车协助', '新品优先体验'];
export const memberships: Membership[] = Array.from({ length: 30 }).map((_, index) => {
  const customer = customers[index];
  const expireOffsets = [7, 0, 1, 5, 12, 15, 20, 25, 29, 6, 3, 10, 14, 18, 22, 27, 8, 4, 2, 13, -1, -3, -7, -9, -15, -21, -30, -35, -45, -60];
  const expireAt = now.add(expireOffsets[index], 'day').hour(23).minute(59).second(59);
  const status = expireOffsets[index] < 0 ? 'expired' : expireOffsets[index] <= 30 ? 'expiring' : 'active';
  return {
    id: `membership-${String(index + 1).padStart(3, '0')}`,
    customerId: customer.id,
    membershipType: customer.isEnterprise ? '企业权益包' : index % 4 === 0 ? '储值权益包' : '年度权益包',
    membershipName: customer.isEnterprise ? '企业VIP年度权益包' : index % 4 === 0 ? '高储值客户权益包' : 'VIP年度权益包',
    vipLevel: customer.vipLevel,
    startAt: now.subtract(330 - (index % 20), 'day').format('YYYY-MM-DD HH:mm:ss'),
    expireAt: expireAt.format('YYYY-MM-DD HH:mm:ss'),
    status,
    benefits: benefitNames.slice(0, 4 + (index % 3)).map((name, benefitIndex) => ({
      id: `benefit-${index + 1}-${benefitIndex + 1}`,
      name,
      description: `${name}覆盖会员续费、生日关怀、留座和企业用餐服务`,
      benefitType: name.includes('券') ? '券包' : name.includes('停车') ? '服务权益' : name.includes('企业') ? '企业权益' : '订位权益',
      validFrom: now.subtract(330 - (index % 20), 'day').format('YYYY-MM-DD HH:mm:ss'),
      validTo: expireAt.subtract(benefitIndex % 2 === 0 ? 0 : 7, 'day').format('YYYY-MM-DD HH:mm:ss'),
      usageLimit: 12,
      usedCount: (index + benefitIndex) % 8,
      status: expireOffsets[index] < 0 ? 'expired' : expireOffsets[index] <= 7 ? 'expiring' : 'active'
    })),
    autoRemind: true,
    lastRenewAt: dateTime(120 + (index % 60)),
    assignedSalesId: customer.salesId,
    storeId: customer.storeId,
    createdAt: dateTime(340 - index),
    updatedAt: dateTime(index % 12)
  };
});

const paymentStatuses: PaymentOrder['paymentStatus'][] = [
  ...Array.from({ length: 10 }, () => 'success' as const),
  ...Array.from({ length: 8 }, () => 'failed' as const),
  ...Array.from({ length: 6 }, () => 'pending' as const),
  ...Array.from({ length: 6 }, () => 'offline_pending_confirm' as const)
];
const paymentChannels: PaymentOrder['paymentChannel'][] = ['wechat_pay', 'alipay', 'wecom_payment_link', 'offline_transfer', 'store_cashier'];
export const paymentOrders: PaymentOrder[] = Array.from({ length: 30 }).map((_, index) => {
  const membership = memberships[index % memberships.length];
  const customer = customers.find((item) => item.id === membership.customerId)!;
  const status = paymentStatuses[index];
  const amount = customer.isEnterprise ? 3999 : customer.vipLevel === 'VIP-10W' || customer.vipLevel === '老板重点客户' ? 1999 : 999;
  return {
    id: `pay-${String(index + 1).padStart(3, '0')}`,
    customerId: customer.id,
    membershipId: membership.id,
    orderType: index !== 0 && index % 5 === 0 ? '储值权益' : '会员续费',
    productName: membership.membershipName,
    amount,
    discountAmount: index % 4 === 0 ? 100 : 0,
    actualAmount: amount - (index % 4 === 0 ? 100 : 0),
    paymentChannel: status === 'offline_pending_confirm' ? 'offline_transfer' : paymentChannels[index % paymentChannels.length],
    paymentStatus: status,
    paymentUrl: `/demo-pay/renewal/${String(index + 1).padStart(3, '0')}`,
    qrCodeUrl: `/demo-pay/renewal/qr/${String(index + 1).padStart(3, '0')}`,
    transactionNo: status === 'success' ? `TX${now.format('YYYYMMDD')}${String(9000 + index)}` : undefined,
    createdAt: dateTime(index % 18, 10),
    paidAt: status === 'success' ? dateTime(index % 10, 11) : undefined,
    expiredAt: futureDateTime((index % 4) + 1, 23),
    refundStatus: '无退款',
    operatorId: customer.salesId || 'u-sales-1',
    storeId: customer.storeId,
    remark: status === 'failed' ? '支付渠道超时或客户取消' : status === 'offline_pending_confirm' ? '客户已线下转账，待财务确认' : undefined
  };
});

// 数据一致性：凡是存在"成功的续费支付单"的会员，回写为已续费——到期日往后滚动一年、状态置 renewed、权益恢复有效，
// 避免出现"已支付成功却仍在催续费 / 顶部 5 天而 AI 7 天"这类自相矛盾。运行时支付成功会经 paymentDomain 做同样滚动。
memberships.forEach((membership) => {
  const successRenewal = paymentOrders.find(
    (order) =>
      order.membershipId === membership.id &&
      order.paymentStatus === 'success' &&
      (order.orderType === '会员续费' || order.orderType === '权益包续费')
  );
  if (!successRenewal) return;
  const base = dayjs(membership.expireAt).isAfter(now) ? dayjs(membership.expireAt) : now;
  membership.expireAt = base.add(1, 'year').hour(23).minute(59).second(59).format('YYYY-MM-DD HH:mm:ss');
  membership.status = 'renewed';
  membership.lastRenewAt = successRenewal.paidAt || now.format('YYYY-MM-DD HH:mm:ss');
  membership.updatedAt = membership.lastRenewAt;
  membership.benefits = membership.benefits.map((benefit) => ({
    ...benefit,
    status: 'active',
    validTo: membership.expireAt
  }));
});

export const coupons: Coupon[] = customers.flatMap((customer, customerIndex) => (
  Array.from({ length: Math.min(3, Math.max(1, customer.couponCount || 1)) }).map((_, couponIndex) => {
    const expireAt = now.add((couponIndex + 1) * 5 - (customerIndex % 4 === 0 ? 9 : 0), 'day').hour(23).minute(59).second(59);
    return {
      id: `coupon-${String(customerIndex + 1).padStart(3, '0')}-${couponIndex + 1}`,
      customerId: customer.id,
      name: couponIndex % 2 === 0 ? 'VIP专属披萨券' : '家庭聚餐饮品券',
      count: Math.max(1, customer.couponCount - couponIndex),
      expireAt: expireAt.format('YYYY-MM-DD HH:mm:ss'),
      status: expireAt.isBefore(now) ? '已过期' : couponIndex === 2 && customerIndex % 5 === 0 ? '已使用' : '可用'
    } satisfies Coupon;
  })
));

export const pointRecords: PointRecord[] = Array.from({ length: 90 }).map((_, index) => {
  const customer = customers[index % customers.length];
  return {
    id: `point-${String(index + 1).padStart(3, '0')}`,
    customerId: customer.id,
    points: index % 4 === 0 ? -120 - (index % 5) * 20 : 180 + (index % 9) * 40,
    type: index % 4 === 0 ? '扣减' : '增加',
    reason: index % 4 === 0 ? '兑换会员券包' : 'POS消费积分入账',
    createdAt: dateTime(index % 60, 12)
  };
});

export const storedValueRecords: StoredValueRecord[] = Array.from({ length: 70 }).map((_, index) => {
  const customer = customers[index % customers.length];
  const isConsume = index % 3 === 0;
  const amount = isConsume ? -(120 + (index % 7) * 35) : 500 + (index % 6) * 300;
  return {
    id: `stored-${String(index + 1).padStart(3, '0')}`,
    customerId: customer.id,
    amount,
    balance: Math.max(0, customer.storedValueBalance + amount),
    type: isConsume ? '消费' : index % 11 === 0 ? '退款' : '充值',
    createdAt: dateTime(index % 75, 13)
  };
});

export const smsConfig: SmsConfig = {
  id: 'sms-config-aliyun',
  provider: '阿里云短信',
  signName: '老友批萨',
  accessKeyMasked: 'LTAI****9K2S',
  callbackUrl: '短信状态回执已配置',
  dailyLimit: 2000,
  singleCustomerDailyLimit: 2,
  enabled: true,
  status: '已配置',
  lastTestAt: dateTime(0, 9),
  lastSyncAt: dateTime(0, 10)
};

const smsScenes: SmsTemplate['scene'][] = [
  '会员权益即将到期',
  '会员已到期未续费',
  '支付链接发送',
  '支付未完成提醒',
  '续费成功通知',
  '券包即将过期',
  '生日关怀',
  '家人生日关怀',
  '结婚纪念日提醒',
  '企业客户活动提醒',
  '企微无回应后短信联系',
  '预约确认',
  '到店提醒',
  '重要服务通知',
  '差评回访提醒',
  '销售手动发送'
];
export const smsTemplates: SmsTemplate[] = Array.from({ length: 20 }).map((_, index) => ({
  id: `sms-tpl-${String(index + 1).padStart(3, '0')}`,
  templateName: `${smsScenes[index % smsScenes.length]}短信模板`,
  providerTemplateCode: `SMS_${810100 + index}`,
  scene: smsScenes[index % smsScenes.length],
  content:
    index % 4 === 0
      ? '【老友批萨】{客户名}您好，您的{会员权益名称}将在{到期时间}到期，续费链接：{支付链接}。'
      : index % 4 === 1
        ? '【老友批萨】{客户名}您好，您刚收到的支付链接还未完成，有效期至{支付截止时间}。'
        : index % 4 === 2
          ? '【老友批萨】{客户名}您好，您的{券包名称}将在{券包到期时间}到期，可联系{销售名}安排使用。'
          : '【老友批萨】{客户名}您好，这是一条来自{门店名}的会员服务提醒，如需协助可联系{销售名}。',
  variables: ['客户名', '会员权益名称', '到期时间', '支付链接', '支付截止时间', '券包名称', '券包到期时间', '销售名', '门店名'],
  signName: '老友批萨',
  auditStatus: index % 9 === 0 ? '待审核' : index % 13 === 0 ? '审核拒绝' : '审核通过',
  enabled: index % 13 !== 0,
  createdAt: dateTime(30 + index),
  updatedAt: dateTime(index)
}));

export const smsConsents: SmsConsent[] = customers.map((customer, index) => ({
  customerId: customer.id,
  phone: customer.phone,
  smsAllowed: ![5, 12, 19, 26, 33, 8, 16, 24, 32, 40].includes(index),
  unsubscribed: [5, 12, 19, 26, 33].includes(index),
  blacklisted: [8, 16, 24, 32, 40].includes(index),
  lastConsentAt: dateTime(90 + index),
  unsubscribeAt: [5, 12, 19, 26, 33].includes(index) ? dateTime(index % 20) : undefined,
  reason: [8, 16, 24, 32, 40].includes(index) ? '客户投诉营销短信，已加入黑名单' : [5, 12, 19, 26, 33].includes(index) ? '客户主动退订' : undefined
}));

export const smsSendRecords: SmsSendRecord[] = Array.from({ length: 80 }).map((_, index) => {
  const customer = customers[index % customers.length];
  const consent = smsConsents.find((item) => item.customerId === customer.id)!;
  const failed = index < 10;
  const blocked = consent.blacklisted && index % 3 === 0;
  const unsubscribed = consent.unsubscribed && index % 4 === 0;
  const status: SmsSendRecord['status'] = blocked ? 'blocked' : unsubscribed ? 'unsubscribed' : failed ? 'failed' : index % 5 === 0 ? 'sent' : 'delivered';
  return {
    id: `sms-rec-${String(index + 1).padStart(3, '0')}`,
    customerId: customer.id,
    taskId: index % 3 === 0 ? `task-${String((index % 80) + 1).padStart(3, '0')}` : undefined,
    templateId: smsTemplates[index % smsTemplates.length].id,
    phoneMasked: `${customer.phone.slice(0, 3)}****${customer.phone.slice(-4)}`,
    content: `【老友批萨】${customer.name}您好，您的会员权益/支付链接有一条服务提醒，请联系专属销售处理。`,
    variables: { 客户名: customer.name, 门店名: stores.find((store) => store.id === customer.storeId)?.name },
    senderId: customer.salesId || 'u-sales-1',
    storeId: customer.storeId,
    status,
    providerMessageId: status === 'delivered' || status === 'sent' ? `SMSMSG${String(10000 + index)}` : undefined,
    failureReason: failed ? '运营商通道超时' : blocked ? '客户在短信黑名单中' : unsubscribed ? '客户已退订短信' : undefined,
    sentAt: ['sent', 'delivered'].includes(status) ? dateTime(index % 25, 10 + (index % 8)) : undefined,
    deliveredAt: status === 'delivered' ? dateTime(index % 25, 11 + (index % 7)) : undefined,
    createdAt: dateTime(index % 25, 10)
  };
});

const paymentInteractions: InteractionRecord[] = paymentOrders.slice(0, 20).map((order, index) => {
  const customer = customers.find((item) => item.id === order.customerId)!;
  return {
    id: `interaction-payment-${String(index + 1).padStart(3, '0')}`,
    customerId: customer.id,
    salesId: order.operatorId,
    channel: order.paymentStatus === 'offline_pending_confirm' ? '手动记录' : '企业微信',
    type: order.paymentStatus === 'success' ? '续费记录' : '支付记录',
    summary:
      order.paymentStatus === 'success'
        ? `会员续费成功，金额${order.actualAmount}元`
        : order.paymentStatus === 'failed'
          ? '支付失败，需销售跟进'
          : order.paymentStatus === 'offline_pending_confirm'
            ? '线下支付待财务确认'
            : '支付链接已发送，等待客户完成',
    content: `${order.productName} / ${order.paymentUrl || '线下支付'} / 状态：${order.paymentStatus}`,
    result: order.paymentStatus === 'success' ? '成功跟进' : order.paymentStatus === 'failed' ? '需再跟进' : '等待客户回复',
    createdAt: order.paidAt || order.createdAt,
    relatedId: order.id
  };
});
interactions.unshift(...paymentInteractions);
interactions.unshift(
  ...smsSendRecords.slice(0, 30).map<InteractionRecord>((record) => ({
    id: `interaction-${record.id}`,
    customerId: record.customerId,
    taskId: record.taskId,
    salesId: record.senderId,
    channel: '短信',
    type: '短信记录',
    summary: `短信触达：${record.status}`,
    content: record.content,
    result: record.status === 'delivered' || record.status === 'sent' ? '成功跟进' : '需再跟进',
    createdAt: record.sentAt || record.createdAt,
    relatedId: record.id
  }))
);

const renewalKnowledge: KnowledgeItem[] = [
  {
    id: 'knowledge-renewal-rule',
    category: '权益与活动知识库',
    title: '会员权益续费推荐规则',
    content: '会员到期前7天优先由专属销售通过企微提醒；企微无回应且短信授权有效时，可发送简短短信并附支付链接。',
    source: '系统内置',
    status: '已启用',
    applicableNode: 'node-member-expire-7',
    applicableVipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户'],
    applicableStores: stores.map((store) => store.id),
    tags: ['会员续费', '支付链接', '短信触达'],
    usageCount: 22,
    updatedAt: dateTime(1),
    version: 'v1.0',
    revision: 1,
    reviewerId: 'u-admin',
    reviewedAt: dateTime(1),
    reviewComment: '会员续费知识已审核。',
    publisherId: 'u-admin',
    publishedAt: dateTime(1),
    referenceCount: 22,
    lastReferencedAt: dateTime(1),
    lastReferencedBy: 'u-system',
    lastReferenceSource: 'AI建议',
    meta: { domain: 'membership-payment' }
  },
  {
    id: 'knowledge-sms-compliance',
    category: '销售SOP知识库',
    title: '短信触达合规SOP',
    content: '短信触达范围：重要服务通知、会员到期、支付链接、企微无回应后短信联系；退订、黑名单、夜间和频控命中时禁止发送。',
    source: '系统内置',
    status: '已启用',
    applicableNode: 'node-sms-no-reply',
    applicableVipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W'],
    applicableStores: stores.map((store) => store.id),
    tags: ['短信合规', '退订', '黑名单', '频控'],
    usageCount: 18,
    updatedAt: dateTime(1),
    version: 'v1.0',
    revision: 1,
    reviewerId: 'u-admin',
    reviewedAt: dateTime(1),
    reviewComment: '短信合规知识已审核。',
    publisherId: 'u-admin',
    publishedAt: dateTime(1),
    referenceCount: 18,
    lastReferencedAt: dateTime(1),
    lastReferencedBy: 'u-system',
    lastReferenceSource: 'AI建议',
    meta: { domain: 'sms' }
  },
  {
    id: 'knowledge-payment-failed',
    category: '异议处理知识库',
    title: '支付失败协助话术',
    content: '支付失败后不要催促客户重复支付，应先说明可能是渠道超时，再提供新链接、线下支付或门店收银协助。',
    source: '系统内置',
    status: '已启用',
    applicableNode: 'node-payment-failed',
    applicableVipLevels: ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP'],
    applicableStores: stores.map((store) => store.id),
    tags: ['支付失败', '线下支付', '续费'],
    usageCount: 14,
    updatedAt: dateTime(1),
    version: 'v1.0',
    revision: 1,
    reviewerId: 'u-admin',
    reviewedAt: dateTime(1),
    reviewComment: '支付失败处理知识已审核。',
    publisherId: 'u-admin',
    publishedAt: dateTime(1),
    referenceCount: 14,
    lastReferencedAt: dateTime(1),
    lastReferencedBy: 'u-system',
    lastReferenceSource: 'AI建议',
    meta: { domain: 'payment' }
  }
];
knowledgeItems.push(...renewalKnowledge);

const renewalTasks: FollowTask[] = [
  ...memberships
    .filter((membership) => customers.find((item) => item.id === membership.customerId)?.salesId)
    .filter((membership) => membership.status !== 'renewed')
    .map((membership, index) => {
    const customer = customers.find((item) => item.id === membership.customerId)!;
    const daysLeft = dayjs(membership.expireAt).diff(dayjs(), 'day');
    const nodeId = daysLeft < 0 ? (daysLeft <= -30 ? 'node-member-expired-30' : 'node-member-expired-7') : daysLeft <= 1 ? 'node-member-expire-1' : daysLeft <= 7 ? 'node-member-expire-7' : daysLeft <= 15 ? 'node-member-expire-15' : 'node-member-expire-30';
    const node = followNodes.find((item) => item.id === nodeId)!;
    return {
      id: `task-renew-${String(index + 1).padStart(3, '0')}`,
      customerId: customer.id,
      nodeId,
      source: daysLeft < 0 ? '会员到期触发' : '会员到期触发',
      status: daysLeft < 0 ? '已逾期' : index % 6 === 0 ? '需再跟进' : '待跟进',
      dueAt: daysLeft < 0 ? dateTime(Math.abs(daysLeft), 18) : dayjs(membership.expireAt).subtract(Math.min(Math.max(daysLeft, 0), 7), 'day').hour(18).format('YYYY-MM-DD HH:mm:ss'),
      createdAt: dateTime(index % 14, 9),
      assignedSalesId: customer.salesId!,
      storeId: customer.storeId,
      priority: customer.totalSpend >= 50000 || daysLeft <= 7 ? '高' : '中',
      lastInteractionSummary: daysLeft >= 0 ? `会员剩余${daysLeft}天到期，需跟进续费` : `会员已到期${Math.abs(daysLeft)}天，需跟进续费`,
      recommendedScriptId: node.scriptTemplateId,
      membershipId: membership.id,
      recommendedRenewalPlan: membership.membershipName,
      aiSuggestion: generateAiSuggestion(customer, posOrders, interactions, ticNoteRecords, knowledgeItems, undefined, memberships, paymentOrders, smsConsents)
    } satisfies FollowTask;
  }),
  ...paymentOrders
    .filter((order) => ['pending', 'failed', 'offline_pending_confirm'].includes(order.paymentStatus))
    .filter((order) => customers.find((item) => item.id === order.customerId)?.salesId)
    .map((order, index) => {
      const customer = customers.find((item) => item.id === order.customerId)!;
      const nodeId = order.paymentStatus === 'failed' ? 'node-payment-failed' : order.paymentStatus === 'offline_pending_confirm' ? 'node-offline-confirm' : 'node-payment-pending';
      const node = followNodes.find((item) => item.id === nodeId)!;
      return {
        id: `task-payment-${String(index + 1).padStart(3, '0')}`,
        customerId: customer.id,
        nodeId,
        source: '支付状态触发',
        status: order.paymentStatus === 'offline_pending_confirm' ? '等待店长处理' : '待跟进',
        dueAt: futureDateTime(index % 2, 18),
        createdAt: order.createdAt,
        assignedSalesId: customer.salesId!,
        storeId: customer.storeId,
        priority: order.actualAmount >= 1999 ? '高' : '中',
        lastInteractionSummary: order.paymentStatus === 'failed' ? '续费支付失败，需要协助客户重新支付' : '支付链接已生成，等待客户完成',
        recommendedScriptId: node.scriptTemplateId,
        membershipId: order.membershipId,
        paymentOrderId: order.id,
        paymentStatus: order.paymentStatus,
        recommendedRenewalPlan: order.productName,
        aiSuggestion: generateAiSuggestion(customer, posOrders, interactions, ticNoteRecords, knowledgeItems, undefined, memberships, paymentOrders, smsConsents)
      } satisfies FollowTask;
    }),
  ...customers
    .filter((customer, index) => index < 12 && customer.couponCount > 0 && customer.salesId)
    .map((customer, index) => ({
      id: `task-coupon-${String(index + 1).padStart(3, '0')}`,
      customerId: customer.id,
      nodeId: 'node-coupon-expire-7',
      source: '券包到期触发',
      status: '待跟进',
      dueAt: futureDateTime((index % 5) + 1, 18),
      createdAt: dateTime(index + 1, 10),
      assignedSalesId: customer.salesId!,
      storeId: customer.storeId,
      priority: customer.totalSpend > 30000 ? '高' : '中',
      lastInteractionSummary: `剩余${customer.couponCount}张券包即将过期`,
      recommendedScriptId: 'tpl-sms-coupon-expire',
      smsTemplateId: 'sms-tpl-006',
      aiSuggestion: generateAiSuggestion(customer, posOrders, interactions, ticNoteRecords, knowledgeItems, undefined, memberships, paymentOrders, smsConsents)
    } satisfies FollowTask))
];
followTasks.unshift(...renewalTasks);

syncLogs.unshift(
  ...Array.from({ length: 12 }).map((_, index) => ({
    id: `sms-log-${index + 1}`,
    provider: '短信' as const,
    startedAt: dateTime(index, 10),
    finishedAt: dateTime(index, 10),
    status: index % 5 === 0 ? ('部分失败' as const) : ('成功' as const),
    successCount: 60 + index,
    failedCount: index % 5 === 0 ? 4 : 0,
    errorMessage: index % 5 === 0 ? '部分客户已退订或命中频控' : undefined
  })),
  ...Array.from({ length: 12 }).map((_, index) => ({
    id: `payment-log-${index + 1}`,
    provider: '支付' as const,
    startedAt: dateTime(index, 10),
    finishedAt: dateTime(index, 10),
    status: index % 6 === 0 ? ('部分失败' as const) : ('成功' as const),
    successCount: 20 + index,
    failedCount: index % 6 === 0 ? 2 : 0,
    errorMessage: index % 6 === 0 ? '部分支付订单回调延迟，已进入补偿轮询' : undefined
  }))
);

export const customerTags: CustomerTag[] = customers.flatMap((customer, index) => {
  const baseTags: CustomerTag[] = [
    {
      id: `ctag-${customer.id}-basic-gender`,
      customerId: customer.id,
      category: '基本信息',
      name: '性别/年龄',
      value: `${customer.profile.gender || '未知'} / ${customer.profile.age || '-'}岁`,
      source: 'CRM',
      confidence: 94,
      editable: true,
      usedByAi: true,
      updatedAt: dateTime(index % 6, 10),
      description: 'CRM会员资料，支撑称呼和家庭服务判断'
    },
    {
      id: `ctag-${customer.id}-basic-family`,
      customerId: customer.id,
      category: '基本信息',
      name: '家人纪念日',
      value: customer.profile.familyBirthdays.length
        ? customer.profile.familyBirthdays.map((item) => `${item.relation}${dayjs(item.date).format('MM-DD')}`).join('、')
        : customer.profile.weddingAnniversary
          ? `结婚纪念日${dayjs(customer.profile.weddingAnniversary).format('MM-DD')}`
          : '待补充',
      source: customer.profile.familyBirthdays.length ? '销售手动' : 'CRM',
      confidence: customer.profile.familyBirthdays.length ? 88 : 62,
      editable: true,
      usedByAi: true,
      updatedAt: dateTime((index + 1) % 7, 11)
    },
    {
      id: `ctag-${customer.id}-consume-level`,
      customerId: customer.id,
      category: '消费',
      name: '消费等级',
      value: `${customer.vipLevel} / 累计${customer.totalSpend.toLocaleString()}元 / 余额${customer.storedValueBalance.toLocaleString()}元`,
      source: 'POS',
      confidence: 98,
      editable: false,
      usedByAi: true,
      updatedAt: dateTime(index % 3, 8),
      description: '由POS消费、储值和VIP规则自动生成'
    },
    {
      id: `ctag-${customer.id}-consume-dish`,
      customerId: customer.id,
      category: '消费',
      name: '历史菜品',
      value: customer.preference.favoriteDishes.join('、'),
      source: 'POS',
      confidence: 92,
      editable: false,
      usedByAi: true,
      updatedAt: dateTime((index + 2) % 8, 8)
    },
    {
      id: `ctag-${customer.id}-appearance`,
      customerId: customer.id,
      category: '外貌识别',
      name: '到店识别',
      value: [customer.profile.clothingStyle, customer.profile.heightWeightNote, customer.profile.vehiclePlate ? `车牌${customer.profile.vehiclePlate}` : undefined]
        .filter(Boolean)
        .join(' / ') || '待前台补充',
      source: customer.profile.appearanceNote ? '销售手动' : 'AI识别',
      confidence: customer.profile.appearanceNote ? 85 : 58,
      editable: true,
      usedByAi: false,
      updatedAt: dateTime((index + 3) % 9, 13),
      description: '前台接待提醒，不作为营销判断依据'
    },
    {
      id: `ctag-${customer.id}-preference`,
      customerId: customer.id,
      category: '喜好忌口',
      name: '偏好与忌口',
      value: `${customer.preference.taste.join('、')}；${customer.preference.seatPreference || '普通座位'}；忌口${customer.preference.allergies.concat(customer.preference.avoidFood).join('、') || '无'}`,
      source: index % 3 === 0 ? 'TicNote' : '销售手动',
      confidence: 90,
      editable: true,
      usedByAi: true,
      updatedAt: dateTime((index + 4) % 8, 15)
    },
    {
      id: `ctag-${customer.id}-identity`,
      customerId: customer.id,
      category: '身份价值',
      name: customer.isEnterprise ? '企业客户' : customer.tags.includes('老板重点客户') ? '老板重点客户' : '家庭聚餐客户',
      value: customer.isEnterprise ? `${customer.companyName || customer.profile.workUnit || '企业客户'} / 适合企业餐维护` : customer.tags.includes('老板重点客户') ? '需店长关注关键节点' : customer.preference.companions.join('、'),
      source: customer.isEnterprise ? 'CRM' : customer.tags.includes('老板重点客户') ? '店长标记' : 'AI识别',
      confidence: customer.isEnterprise || customer.tags.includes('老板重点客户') ? 96 : 74,
      editable: true,
      usedByAi: true,
      updatedAt: dateTime((index + 5) % 10, 16)
    }
  ];

  if (customer.riskLevel !== '低风险') {
    baseTags.push({
      id: `ctag-${customer.id}-risk`,
      customerId: customer.id,
      category: '服务风险',
      name: customer.riskLevel,
      value: customer.tags.includes('服务风险') ? '服务不满或差评回访待闭环' : '近期跟进或消费下降，需要优先维护',
      source: '系统规则',
      confidence: 86,
      editable: false,
      usedByAi: true,
      updatedAt: dateTime(index % 5, 17)
    });
  }

  return baseTags;
});

export const trainingScenarios: TrainingScenario[] = [
  {
    id: 'train-renewal-7',
    name: '会员7天后到期续费沟通',
    category: '会员续费',
    difficulty: '中级',
    target: '先确认近期用餐计划，再自然说明年度权益和支付链接，不以低价开场。',
    opening: '客户会员权益还有7天到期，历史消费高但最近企微回复较慢。',
    recommendedScript: '先用体验回访切入，强调生日权益、家庭聚餐提前留座和专属券包，再给续费链接。',
    scoreDimensions: ['客户画像引用', '续费价值表达', '支付协助', '下一步闭环'],
    enabled: true
  },
  {
    id: 'train-wecom-no-reply',
    name: '企微连续无回应后的短信联系',
    category: '企微无回应',
    difficulty: '初级',
    target: '短信只做简短服务提醒，不堆砌营销词，避免触发退订。',
    opening: '客户近3次企微未回复，但短信授权正常。',
    recommendedScript: '短信提醒权益或预约事项，随后设置电话回访，不连续发送重复内容。',
    scoreDimensions: ['短信合规', '节奏控制', '话术简洁', '后续任务'],
    enabled: true
  },
  {
    id: 'train-birthday',
    name: '生日与家庭纪念日关怀',
    category: '生日纪念日',
    difficulty: '初级',
    target: '以关怀和服务安排为主，避免直接推销储值。',
    opening: '客户生日临近，家人生日也在本月。',
    recommendedScript: '提前祝福，询问是否需要家庭聚餐留座和生日甜品安排。',
    scoreDimensions: ['情感关怀', '服务安排', '偏好调用', '不过度营销'],
    enabled: true
  },
  {
    id: 'train-complaint',
    name: '差评后店长回访承接',
    category: '差评回访',
    difficulty: '高级',
    target: '先共情确认，再提出门店补救动作，必要时店长介入。',
    opening: '客户上次反馈等位久、出餐慢，TicNote情绪为消极。',
    recommendedScript: '先确认问题和歉意，再说明下次优先留位、节奏安排和店长回访。',
    scoreDimensions: ['共情', '事实确认', '补救方案', '升级处理'],
    enabled: true
  },
  {
    id: 'train-enterprise',
    name: '企业客户活动续费维护',
    category: '企业客户',
    difficulty: '高级',
    target: '围绕团队餐、下午茶、发票和配送效率表达长期权益价值。',
    opening: '企业客户上季度多次团队餐，本月会员权益到期。',
    recommendedScript: '先复盘团队用餐体验，再推荐企业权益包和专属对接流程。',
    scoreDimensions: ['企业场景识别', '权益匹配', '发票配送', '决策推进'],
    enabled: true
  },
  {
    id: 'train-balance-wakeup',
    name: '高储值客户近期未消费唤醒',
    category: '储值唤醒',
    difficulty: '中级',
    target: '提醒权益和常点菜品，不让客户感觉被催消费。',
    opening: '客户储值余额高，35天未到店。',
    recommendedScript: '从常点菜品新品或家庭聚餐切入，提醒可提前留座和使用券包。',
    scoreDimensions: ['客户价值判断', '菜品推荐', '储值表达', '风险闭环'],
    enabled: true
  }
];

const reviewDimensions = [
  { key: 'profile', label: '客户画像引用' },
  { key: 'node', label: '节点动作完整' },
  { key: 'script', label: '话术质量' },
  { key: 'objection', label: '异议处理' },
  { key: 'close', label: '下一步闭环' },
  { key: 'record', label: '记录沉淀' }
];

export const salesActionReviews: SalesActionReview[] = followTasks.slice(0, 56).map((task, index) => {
  const customer = customers.find((item) => item.id === task.customerId)!;
  const node = followNodes.find((item) => item.id === task.nodeId);
  const interaction = interactions.find((item) => item.customerId === task.customerId);
  const baseScore = task.status === '已完成' ? 82 : task.status === '已逾期' ? 58 : task.status === '无回应' ? 64 : 72;
  const score = Math.max(45, Math.min(96, baseScore + (index % 5) * 3 - (customer.riskLevel === '高风险' ? 8 : 0)));
  const scenario = trainingScenarios[index % trainingScenarios.length];
  const channel = node?.defaultChannel || interaction?.channel || '企业微信';
  const actionType: SalesActionReview['actionType'] =
    node?.type === '会员到期' || node?.type === '支付提醒'
      ? '续费推进'
      : node?.type === '差评回访'
        ? '投诉回访'
        : node?.type === '生日' || node?.type === '结婚纪念日'
          ? '生日关怀'
          : channel === '短信'
            ? '短信补充联系'
            : channel === '电话' || channel === 'TicNote听记'
              ? '电话沟通'
              : '企微触达';

  return {
    id: `review-${String(index + 1).padStart(3, '0')}`,
    taskId: task.id,
    customerId: customer.id,
    salesId: task.assignedSalesId,
    storeId: task.storeId,
    actionType,
    channel,
    nodeName: node?.name || task.source,
    actionSummary:
      task.status === '已完成'
        ? `完成${node?.name || '服务节点'}，同步客户偏好与下次计划`
        : task.status === '已逾期'
          ? `节点逾期，尚未形成有效触达闭环`
          : `已尝试${channel}触达，等待客户反馈`,
    how:
      task.status === '已完成'
        ? `先引用${customer.preference.favoriteDishes[0]}和${customer.preference.seatPreference}，再给出权益或服务安排。`
        : `当前记录对客户画像引用不足，后续需补齐偏好、忌口、纪念日和下一步时间。`,
    why:
      customer.riskLevel === '高风险'
        ? '客户处于高风险状态，先解决体验或关系问题，比直接推荐储值更重要。'
        : `该节点影响${customer.vipLevel}客户的服务连续性，完成后可降低流失和无回应风险。`,
    aiAdvice:
      score >= 80
        ? '保持当前节奏，下一次跟进可以加入更明确的到店或续费确认动作。'
        : '建议使用AI推荐话术重写开场，补充客户画像依据，并设置明确的下次跟进时间。',
    score,
    dimensions: reviewDimensions.map((dimension, dimIndex) => ({
      ...dimension,
      score: Math.max(45, Math.min(96, score - ((dimIndex + index) % 4) * 5 + (dimIndex === 5 && task.status === '已完成' ? 6 : 0))),
      comment:
        dimension.key === 'profile'
          ? customer.preference.favoriteDishes.length ? '已引用常点菜品，但可补充家庭/企业场景。' : '缺少可用客户画像。'
          : dimension.key === 'close'
            ? task.status === '已完成' ? '已形成下一步动作。' : '下一步时间不够明确。'
            : '基本符合当前SOP，仍需提升表达具体度。'
    })),
    problems:
      score < 75
        ? [
            {
              title: '跟进闭环不够明确',
              severity: task.status === '已逾期' ? '高' : '中',
              evidence: task.lastInteractionSummary || '记录中缺少下次跟进时间和客户回应'
            }
          ]
        : [],
    suggestions: [
      {
        title: scenario.name,
        detail: scenario.target,
        nextAction: scenario.recommendedScript
      },
      {
        title: '补充客户标签',
        detail: '把客户关注点沉淀到标签画像，下一次AI建议会自动引用。',
        nextAction: customer.profile.familyBirthdays.length ? '完善家人生日服务备注' : '补充外貌识别、车牌或家庭关系'
      }
    ],
    citedKnowledgeIds: knowledgeItems.slice(index % 8, (index % 8) + 3).map((item) => item.id),
    createdAt: task.completedAt || task.createdAt,
    reviewStatus: score >= 82 ? '已复核' : score < 65 ? '需申诉处理' : '待复核',
    rubricVersion: 'sales-review-rubric-v1.0',
    modelVersion: 'rule-ai-coach-review-v1.2',
    evidenceTimeRange: `${dayjs(task.createdAt).subtract(14, 'day').format('YYYY-MM-DD')} 至 ${dayjs(task.completedAt || task.createdAt).format('YYYY-MM-DD')}`,
    confidence: Math.max(58, Math.min(96, score + (task.status === '已完成' ? 6 : -2))),
    reviewerId: score >= 82 ? users.find((manager) => manager.role === 'store_manager' && manager.storeId === task.storeId)?.id : undefined,
    reviewedAt: score >= 82 ? dayjs(task.completedAt || task.createdAt).add(1, 'hour').format('YYYY-MM-DD HH:mm:ss') : undefined,
    reviewComment: score >= 82 ? '样本已复核，可作为同类节点参考。' : undefined,
    appealStatus: '未申诉',
    trainingScenarioId: scenario.id
  } satisfies SalesActionReview;
});

export const salesCapabilityProfiles: SalesCapabilityProfile[] = salesUsers.map((sales, index) => {
  const reviews = salesActionReviews.filter((review) => review.salesId === sales.id);
  const average = reviews.length ? Math.round(reviews.reduce((sum, review) => sum + review.score, 0) / reviews.length) : 0;
  return {
    salesId: sales.id,
    salesName: sales.name,
    storeId: sales.storeId,
    totalScore: average || 68 + index * 2,
    reviewCount: reviews.length,
    dimensions: reviewDimensions.map((dimension, dimIndex) => ({
      key: dimension.key,
      label: dimension.label,
      score: reviews.length
        ? Math.round(reviews.reduce((sum, review) => sum + (review.dimensions.find((item) => item.key === dimension.key)?.score || 0), 0) / reviews.length)
        : 60 + dimIndex * 4
    })),
    strengths: index % 2 === 0 ? ['客户画像引用较好', '服务态度稳定'] : ['任务响应快', 'TicNote摘要利用较好'],
    weaknesses: index % 3 === 0 ? ['续费推进偏弱', '下一步闭环不稳定'] : ['异议处理可更具体', '短信补充联系节奏需控制'],
    aiTrainingPlan: [
      trainingScenarios[index % trainingScenarios.length].name,
      trainingScenarios[(index + 2) % trainingScenarios.length].name
    ]
  };
});

export const nodeCompletionMetrics: NodeCompletionMetric[] = followNodes.map((node) => {
  const nodeTasks = followTasks.filter((task) => task.nodeId === node.id);
  const completedCount = nodeTasks.filter((task) => task.status === '已完成').length;
  return {
    nodeId: node.id,
    nodeName: node.name,
    nodeType: node.type,
    dueCount: nodeTasks.length,
    completedCount,
    overdueCount: nodeTasks.filter((task) => task.status === '已逾期').length,
    completionRate: nodeTasks.length ? Math.round((completedCount / nodeTasks.length) * 100) : 0
  };
});

export const operationAudits: OperationAudit[] = [
  {
    id: 'audit-seed-001',
    module: '客户分配',
    action: '销售承接',
    operatorId: 'u-manager-1',
    operatorName: '王店长',
    operatorRole: 'store_manager',
    operatorRoleName: '店长',
    storeId: 'store-001',
    targetType: '客户',
    targetId: 'cust-001',
    targetName: '王一鸣',
    before: '未分配',
    after: '已分配给于总',
    summary: '新增VIP客户已分配专属销售，并生成销售承接任务',
    result: '成功',
    createdAt: dateTime(0, 11)
  },
  {
    id: 'audit-seed-002',
    module: '支付',
    action: '财务确认线下支付',
    operatorId: 'u-finance-1',
    operatorName: '刘财务',
    operatorRole: 'finance',
    operatorRoleName: '财务',
    storeId: 'store-002',
    targetType: '支付订单',
    targetId: 'pay-026',
    targetName: 'VIP年度权益包',
    before: 'offline_pending_confirm',
    after: 'success',
    summary: '线下支付已核对流水并确认到账',
    result: '成功',
    createdAt: dateTime(0, 10)
  },
  {
    id: 'audit-seed-003',
    module: '短信',
    action: '短信发送拦截',
    operatorId: 'u-sales-2',
    operatorName: '小周',
    operatorRole: 'sales',
    operatorRoleName: '销售',
    storeId: 'store-001',
    targetType: '短信',
    targetId: 'cust-009',
    targetName: '短信退订客户',
    summary: '客户已退订或在黑名单，系统拦截短信发送',
    result: '拦截',
    createdAt: dateTime(0, 9)
  }
];

export const taskGenerationRuns: TaskGenerationRun[] = [];
export const schedulerLocks: SchedulerLock[] = [];
export const taskGenerationRetryJobs: TaskGenerationRetryJob[] = [];

export const mockSession: { currentUser: User | null } = {
  currentUser: users[0]
};

export const mockDB = {
  stores,
  users,
  customers,
  crmMembers,
  posOrders,
  wecomContacts,
  wecomMessages,
  ticNoteRecords,
  followNodes,
  followTasks,
  scriptTemplates,
  memberships,
  paymentOrders,
  coupons,
  pointRecords,
  storedValueRecords,
  smsConfig,
  smsTemplates,
  smsSendRecords,
  smsConsents,
  knowledgeItems,
  interactions,
  customerTransfers,
  syncConfigs,
  syncLogs,
  customerTags,
  salesActionReviews,
  salesCapabilityProfiles,
  trainingScenarios,
  nodeCompletionMetrics,
  providerRequestLogs,
  providerCallbackEvents,
  conversationAnalysisResults,
  dataMappingVersions,
  taskGenerationRuns,
  schedulerLocks,
  taskGenerationRetryJobs,
  operationAudits
};
