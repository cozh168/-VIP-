import { ArrowLeftOutlined, EditOutlined, MessageOutlined, PhoneOutlined, UserSwitchOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Collapse, DatePicker, Descriptions, Empty, Form, Input, Modal, Progress, Select, Skeleton, Space, Switch, Table, Tabs, Tag, Typography, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import AiSuggestionPanel from '../../components/AiSuggestionPanel';
import CustomerValueTags from '../../components/CustomerValueTags';
import FollowTaskCard from '../../components/FollowTaskCard';
import FollowUpDrawer from '../../components/FollowUpDrawer';
import PageErrorState from '../../components/PageErrorState';
import StatusBadge from '../../components/StatusBadge';
import TimelinePanel from '../../components/TimelinePanel';
import { aiCoachService } from '../../services/aiCoachService';
import { aiSuggestionService } from '../../services/aiSuggestionService';
import { customerService } from '../../services/customerService';
import { followNodeService } from '../../services/followNodeService';
import { receptionService } from '../../services/receptionService';
import { smsService } from '../../services/smsService';
import { userService } from '../../services/userService';
import { wecomService } from '../../services/wecomService';
import { ApiRequestError } from '../../services/apiClient';
import { useAuthStore } from '../../store/authStore';
import { calcAge, formatDateTime } from '../../utils/date';
import { deriveRenewalView } from '../../utils/customerRenewal';
import { canSendCustomerMessage, formatCountByFinanceRole, formatMoneyByRole, formatPhoneByRole, formatStoredCountByRole, formatStoredValueByRole } from '../../utils/fieldAccess';
import { AiSuggestion, Channel, Coupon, CustomerFinancialLedger, CustomerTag, FollowNode, FollowResult, FollowTask, PaymentOrder, PointRecord, PosOrder, SmsSendRecord, SmsTemplate, StoredValueRecord, User } from '../../types';
import { getMembershipStatusText, getPaymentStatusText } from '../../utils/membership';
import { hasPermission } from '../../utils/permissions';
import { buildTaskDisplayInfo } from '../../utils/taskDisplay';
import './CustomerDetail.less';

type DetailData = Awaited<ReturnType<typeof customerService.getCustomerDetail>>;

type EditCustomerFormValues = {
  name: string;
  phone: string;
  memberId?: string;
  source?: string;
  isEnterprise?: boolean;
  companyName?: string;
  birthday?: string | dayjs.Dayjs;
  tags?: string;
  importantRemark?: string;
};

type SupplementInteractionFormValues = {
  channel: Channel;
  occurredAt?: dayjs.Dayjs;
  summary?: string;
  result?: FollowResult;
  content: string;
};

type WecomConfirmFormValues = {
  content: string;
};

const serviceNodeIds = ['node-day1', 'node-day7', 'node-day10', 'node-day100', 'node-day365', 'node-birthday', 'node-wedding', 'node-holiday', 'node-ticnote-next'];
const closedTaskStatuses = ['已完成', '已取消'];
const phoneRule = /^1[3-9]\d{9}$/;
const interactionChannelOptions = ['企业微信', '短信', '电话', '到店', 'TicNote听记', '手动记录'].map((value) => ({ label: value, value }));
const supplementResultOptions: FollowResult[] = ['成功跟进', '需再跟进', '无回应', '客户拒绝', '等待客户回复'];

function taskUrgency(task: FollowTask) {
  if (task.status === '已逾期') return 4;
  if (task.status === '等待店长处理') return 3;
  if (task.status === '需再跟进' || task.status === '无回应') return 2;
  return 1;
}

function sortOpenTasks(tasks: FollowTask[]) {
  return [...tasks]
    .filter((task) => !closedTaskStatuses.includes(task.status))
    .sort((a, b) => taskUrgency(b) - taskUrgency(a) || dayjs(a.dueAt).valueOf() - dayjs(b.dueAt).valueOf());
}

function selectPrimaryTask(tasks: FollowTask[]) {
  return sortOpenTasks(tasks)[0];
}

function normalizeBirthday(value?: string | dayjs.Dayjs) {
  if (!value) return undefined;
  if (dayjs.isDayjs(value)) return value.format('YYYY-MM-DD');
  const text = String(value).trim();
  return text || undefined;
}

export default function CustomerDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const currentUser = useAuthStore((state) => state.currentUser);
  const [editForm] = Form.useForm<EditCustomerFormValues>();
  const [supplementForm] = Form.useForm<SupplementInteractionFormValues>();
  const [wecomForm] = Form.useForm<WecomConfirmFormValues>();
  const [detail, setDetail] = useState<NonNullable<DetailData> | null>(null);
  const [aiSuggestion, setAiSuggestion] = useState<AiSuggestion | null>(null);
  const [customerTags, setCustomerTags] = useState<CustomerTag[]>([]);
  const [followNodes, setFollowNodes] = useState<FollowNode[]>([]);
  const [smsTemplates, setSmsTemplates] = useState<SmsTemplate[]>([]);
  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [financialLedger, setFinancialLedger] = useState<CustomerFinancialLedger | null>(null);
  const [drawerTask, setDrawerTask] = useState<FollowTask | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [supplementOpen, setSupplementOpen] = useState(false);
  const [supplementSubmitting, setSupplementSubmitting] = useState(false);
  const [wecomOpen, setWecomOpen] = useState(false);
  const [wecomSending, setWecomSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);

  const load = async () => {
    if (!id) return;
    setLoading(true);
    setLoadError(null);
    setDetail(null);
    setAiSuggestion(null);
    setCustomerTags([]);
    setFollowNodes([]);
    setSmsTemplates([]);
    setAllUsers([]);
    setFinancialLedger(null);
    try {
      const data = await customerService.getCustomerDetail(id);
      setDetail(data);
      if (data?.customer) {
        const taskForSuggestion = selectPrimaryTask(data.tasks);
        const [suggestion, tags, nodes, templates, users, ledger] = await Promise.all([
          aiSuggestionService.getAiSuggestion(data.customer.id, taskForSuggestion?.id),
          aiCoachService.getCustomerTags(data.customer.id),
          followNodeService.getFollowNodes(),
          smsService.getSmsTemplates(),
          userService.getUsers(),
          currentUser?.role === 'frontdesk'
            ? Promise.resolve(null)
            : customerService.getCustomerFinancialLedger(data.customer.id).catch(() => null)
        ]);
        setAiSuggestion(suggestion);
        setCustomerTags(tags);
        setFollowNodes(nodes);
        setSmsTemplates(templates);
        setAllUsers(users);
        setFinancialLedger(ledger);
      }
    } catch (error) {
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [id, currentUser?.id]);

  const customer = detail?.customer;
  const canEditProfile = Boolean(currentUser && ['boss', 'admin', 'store_manager', 'sales', 'system_admin'].includes(currentUser.role));
  const splitTags = (value?: string) =>
    Array.from(new Set(String(value || '').split(/[，,;；、\s]+/).map((item) => item.trim()).filter(Boolean)));

  const openEditCustomer = () => {
    if (!customer) return;
    editForm.setFieldsValue({
      name: customer.name,
      phone: customer.phone,
      memberId: customer.memberId,
      source: customer.source,
      isEnterprise: customer.isEnterprise,
      companyName: customer.companyName || customer.profile.companyName,
      birthday: customer.profile.birthday ? dayjs(customer.profile.birthday) : undefined,
      tags: customer.tags.join('、'),
      importantRemark: customer.profile.importantRemark
    });
    setEditOpen(true);
  };

  const submitEditCustomer = async () => {
    if (!customer) return;
    const values = await editForm.validateFields();
    setEditSubmitting(true);
    try {
      await customerService.updateCustomer(customer.id, {
        name: values.name.trim(),
        phone: values.phone.trim(),
        memberId: values.memberId?.trim(),
        source: values.source?.trim() || customer.source,
        isEnterprise: Boolean(values.isEnterprise),
        companyName: values.companyName?.trim(),
        tags: splitTags(values.tags),
        profile: {
          ...customer.profile,
          birthday: normalizeBirthday(values.birthday),
          companyName: values.companyName?.trim(),
          importantRemark: values.importantRemark?.trim()
        }
      });
      message.success('客户资料已更新');
      setEditOpen(false);
      await load();
    } finally {
      setEditSubmitting(false);
    }
  };

  if (!detail || !customer) {
    return (
      <div className="page">
        {loading ? <Card><Skeleton active paragraph={{ rows: 10 }} /></Card> : loadError ? <PageErrorState error={loadError} onRetry={load} /> : <Empty description="未找到客户或无权限查看" />}
      </div>
    );
  }

  const store = detail.store;
  const sales = detail.sales;
  const userName = (userId?: string) => allUsers.find((user) => user.id === userId)?.name || userId || '-';
  const orderColumns: ColumnsType<PosOrder> = [
    { title: '订单号', dataIndex: 'orderNo' },
    { title: '消费时间', dataIndex: 'consumedAt', render: formatDateTime },
    { title: '门店', dataIndex: 'storeId', render: (value) => (value === store?.id ? store?.name : value) || '-' },
    { title: '实付', dataIndex: 'paidAmount', render: (value) => formatMoneyByRole(value, currentUser) },
    { title: '菜品', dataIndex: 'dishes', render: (_, record) => record.dishes.map((dish) => <Tag key={dish.id}>{dish.name} x{dish.quantity}</Tag>) },
    { title: '支付', dataIndex: 'paymentMethod' },
    { title: '桌台', dataIndex: 'tableNo' }
  ];

  const completedNodes = new Set(detail.tasks.filter((task) => task.status === '已完成').map((task) => task.nodeId));
  const memberships = detail.memberships || [];
  const paymentOrders = detail.paymentOrders || [];
  const taskDisplayContext = { nodes: followNodes, memberships, payments: paymentOrders };
  const smsRecords = detail.smsRecords || [];
  const arrivalTask = detail.tasks.find((task) => task.source === '前台到店通知' && !['已完成', '已取消'].includes(task.status));
  // 单一事实来源：顶部预警、客户作战摘要、续费/支付信号面板、会员 Tab 全部从这里取"挑哪张卡、剩余几天、是否已续费"。
  const renewalView = deriveRenewalView(memberships, paymentOrders);
  const activeMembership = renewalView.activeMembership;
  const membershipDaysLeft = renewalView.daysLeft;
  const renewed = renewalView.state === 'renewed';
  const couponRows = financialLedger?.coupons || [];
  const pointRows = financialLedger?.pointRecords || [];
  const storedValueRows = financialLedger?.storedValueRecords || [];
  const availableCouponCount = couponRows
    .filter((item) => item.status === '可用')
    .reduce((sum, item) => sum + item.count, 0);
  const smsConsent = detail.smsConsent;
  const serviceTrackTasks = detail.tasks.filter((task) => task.status !== '已取消');
  const completedTaskCount = serviceTrackTasks.filter((task) => task.status === '已完成').length;
  const servicePercent = serviceTrackTasks.length ? Math.round((completedTaskCount / serviceTrackTasks.length) * 100) : 0;
  const channelStats = ['企业微信', '电话', '短信', '到店', 'TicNote听记'].map((channel) => ({
    channel,
    count: detail.interactions.filter((record) => record.channel === channel).length
  }));
  const maxChannelCount = Math.max(1, ...channelStats.map((item) => item.count));
  const dishStats = detail.orders
    .flatMap((order) => order.dishes)
    .reduce<Record<string, number>>((acc, dish) => {
      acc[dish.name] = (acc[dish.name] || 0) + dish.quantity;
      return acc;
    }, {});
  const topDishes = Object.entries(dishStats)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 4);
  const maxDishCount = Math.max(1, ...topDishes.map((item) => item.count));
  const latestOrder = detail.orders[0];
  const latestTicNote = detail.ticNotes[0];
  const sortedOpenTasks = sortOpenTasks(detail.tasks);
  const openTasks = sortedOpenTasks.slice(0, 2);
  const primaryTask = sortedOpenTasks[0];
  // 只用实时 AI 建议，不再回退到 db:init 冻结的旧副本，避免出现"7天 vs 暂无风险"两套口径。
  const primarySuggestion = aiSuggestion;
  const drawerSuggestion = drawerTask?.id === primaryTask?.id ? primarySuggestion : drawerTask?.aiSuggestion || null;
  const canSendMessage = hasPermission(currentUser, 'send_message') && canSendCustomerMessage(currentUser);
  const canWriteFollow = hasPermission(currentUser, 'write_follow');
  const canOpenAiCoach = Boolean(currentUser && ['boss', 'admin', 'store_manager', 'system_admin'].includes(currentUser.role));
  const isFrontdesk = currentUser?.role === 'frontdesk';
  const latestPayment = paymentOrders
    .filter((item) => ['pending', 'failed', 'offline_pending_confirm', 'success'].includes(item.paymentStatus))
    .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf())[0];
  const tagCategories: CustomerTag['category'][] = ['基本信息', '消费', '外貌识别', '喜好忌口', '身份价值', '服务风险', 'AI建议'];
  const tagColorMap: Record<CustomerTag['category'], string> = {
    基本信息: 'blue',
    消费: 'red',
    外貌识别: 'purple',
    喜好忌口: 'orange',
    身份价值: 'green',
    服务风险: 'volcano',
    AI建议: 'geekblue'
  };
  const dataLinks = [
    { name: 'POS消费', ready: detail.orders.length > 0, meta: `近${detail.orders.length}笔同步`, status: detail.orders.length ? '订单可查' : '等待导入' },
    { name: 'CRM会员', ready: customer.crmStatus === '已同步', meta: customer.memberId || '待匹配', status: customer.crmStatus },
    { name: '企业微信', ready: customer.wecomStatus === '已绑定', meta: customer.externalUserId || '待绑定', status: customer.wecomStatus },
    { name: 'TicNote', ready: detail.ticNotes.length > 0, meta: `${detail.ticNotes.length} 条听记`, status: detail.ticNotes.length ? '摘要可用' : '暂无听记' }
  ];
  const currentActionReason = primaryTask
    ? followNodes.find((node) => node.id === primaryTask.nodeId)?.name || primaryTask.source
    : renewalView.needsRenewalPush
      ? '会员权益到期'
      : latestPayment?.paymentStatus === 'failed'
        ? '支付失败'
        : '常规维护';

  const openSupplementInteraction = () => {
    supplementForm.setFieldsValue({
      channel: '电话',
      occurredAt: dayjs(),
      summary: '',
      result: undefined,
      content: ''
    });
    setSupplementOpen(true);
  };

  const submitSupplementInteraction = async () => {
    const values = await supplementForm.validateFields();
    setSupplementSubmitting(true);
    try {
      const result = await customerService.createInteractionRecord(customer.id, {
        channel: values.channel,
        content: values.content.trim(),
        summary: values.summary?.trim(),
        result: values.result,
        occurredAt: values.occurredAt?.format('YYYY-MM-DD HH:mm:ss')
      });
      if (!result) {
        message.warning('补记失败：当前账号无权限或内容不完整');
        return;
      }
      message.success('沟通已补记到客户时间线');
      setSupplementOpen(false);
      await load();
    } catch (error) {
      message.warning(error instanceof ApiRequestError ? error.message : error instanceof Error ? error.message : '补记沟通失败');
    } finally {
      setSupplementSubmitting(false);
    }
  };

  const openWecomConfirm = () => {
    wecomForm.setFieldsValue({
      content: primarySuggestion?.recommendedScript || `您好，我是老友批萨${sales?.name ? ` ${sales.name}` : ''}，想和您确认一下最近的会员权益和到店安排。`
    });
    setWecomOpen(true);
  };

  const submitWecomMessage = async () => {
    const values = await wecomForm.validateFields();
    setWecomSending(true);
    try {
      const result = await wecomService.sendWecomMessage(customer.id, values.content.trim());
      if (!result || result.status === '失败') {
        message.warning(result?.failedReason || '企微消息发送失败，请检查 provider 或企微配置');
        return;
      }
      message.success('企微消息已发送，互动时间线已更新');
      setWecomOpen(false);
      await load();
    } catch (error) {
      message.warning(error instanceof ApiRequestError ? error.message : error instanceof Error ? error.message : '企微消息发送失败');
    } finally {
      setWecomSending(false);
    }
  };
  const paymentColumns: ColumnsType<PaymentOrder> = [
    { title: '订单', dataIndex: 'id' },
    { title: '产品', dataIndex: 'productName' },
    { title: '金额', dataIndex: 'actualAmount', render: (value) => formatMoneyByRole(value, currentUser) },
    { title: '状态', dataIndex: 'paymentStatus', render: (value) => <Tag color={value === 'success' ? 'green' : value === 'failed' ? 'red' : 'orange'}>{getPaymentStatusText(value)}</Tag> },
    { title: '创建时间', dataIndex: 'createdAt', render: formatDateTime }
  ];
  const couponColumns: ColumnsType<Coupon> = [
    { title: '券包', dataIndex: 'name' },
    { title: '剩余数量', dataIndex: 'count', render: (value) => formatStoredCountByRole(value, currentUser, '张') },
    { title: '到期时间', dataIndex: 'expireAt', render: formatDateTime },
    { title: '状态', dataIndex: 'status', render: (value) => <Tag color={value === '可用' ? 'green' : value === '已过期' ? 'red' : 'default'}>{value}</Tag> }
  ];
  const pointColumns: ColumnsType<PointRecord> = [
    { title: '时间', dataIndex: 'createdAt', render: formatDateTime },
    { title: '类型', dataIndex: 'type', render: (value) => <Tag color={value === '增加' ? 'green' : 'orange'}>{value}</Tag> },
    { title: '积分', dataIndex: 'points', render: (value) => formatStoredCountByRole(value, currentUser, '分') },
    { title: '原因', dataIndex: 'reason' }
  ];
  const storedValueColumns: ColumnsType<StoredValueRecord> = [
    { title: '时间', dataIndex: 'createdAt', render: formatDateTime },
    { title: '类型', dataIndex: 'type', render: (value) => <Tag color={value === '充值' ? 'green' : value === '退款' ? 'orange' : 'blue'}>{value}</Tag> },
    { title: '金额', dataIndex: 'amount', render: (value) => formatStoredValueByRole(value, currentUser) },
    { title: '余额', dataIndex: 'balance', render: (value) => formatStoredValueByRole(value, currentUser) }
  ];
  const smsColumns: ColumnsType<SmsSendRecord> = [
    { title: '发送时间', dataIndex: 'sentAt', render: formatDateTime },
    { title: '模板', dataIndex: 'templateId', render: (value) => smsTemplates.find((item) => item.id === value)?.templateName || '-' },
    { title: '状态', dataIndex: 'status', render: (value) => <Tag color={value === 'failed' || value === 'blocked' ? 'red' : value === 'delivered' || value === 'sent' ? 'green' : 'orange'}>{value}</Tag> },
    { title: '失败原因', dataIndex: 'failureReason', ellipsis: true },
    { title: '内容', dataIndex: 'content', ellipsis: true }
  ];

  if (isFrontdesk) {
    const receptionTasks = detail.tasks.filter((task) => !['已完成', '已取消'].includes(task.status)).slice(0, 5);
    return (
      <div className="page">
        <div className="page-header">
          <Space>
            <Button icon={<ArrowLeftOutlined />} onClick={() => navigate(-1)} />
            <div>
              <h1 className="page-title">{customer.name} · 到店接待</h1>
              <div className="page-subtitle">只展示接待所需信息：忌口、座位、停车、常点菜品和专属销售。</div>
            </div>
          </Space>
        </div>

        <Card title="接待提醒" extra={<CustomerValueTags customer={customer} compact />}>
          <div className="responsive-grid">
            <div className="section-card">
              <Typography.Text type="secondary" className="small-text">专属销售</Typography.Text>
              <Typography.Title level={4}>{sales?.name || '未分配'}</Typography.Title>
              <Button
                size="small"
                icon={<PhoneOutlined />}
                disabled={!customer.salesId || Boolean(arrivalTask)}
                onClick={async () => {
                  const result = await receptionService.notifySalesArrival(customer);
                  message.success(result?.created ? '已通知专属销售，并生成到店确认任务' : '已有待确认到店任务，请等待销售处理');
                  await load();
                }}
              >
                {arrivalTask ? '已通知待确认' : '通知销售'}
              </Button>
            </div>
            <div className="section-card">
              <Typography.Text type="secondary" className="small-text">会员权益</Typography.Text>
              <Typography.Title level={4}>{activeMembership?.membershipName || '暂无权益'}</Typography.Title>
              <Tag color={membershipDaysLeft !== undefined && membershipDaysLeft <= 7 ? 'orange' : 'green'}>
                {membershipDaysLeft !== undefined ? (membershipDaysLeft >= 0 ? `剩余${membershipDaysLeft}天` : `已到期${Math.abs(membershipDaysLeft)}天`) : '无到期提醒'}
              </Tag>
            </div>
            <div className="section-card">
              <Typography.Text type="secondary" className="small-text">座位/停车</Typography.Text>
              <Typography.Title level={4}>{customer.preference.seatPreference || '按现场安排'}</Typography.Title>
              <span className="small-text muted">{customer.preference.parkingNeed || '无特殊停车需求'}</span>
            </div>
            <div className="section-card">
              <Typography.Text type="secondary" className="small-text">重要备注</Typography.Text>
              <Typography.Paragraph ellipsis={{ rows: 3 }} style={{ margin: '8px 0 0' }}>
                {customer.profile.importantRemark || customer.profile.appearanceNote || '暂无特殊备注'}
              </Typography.Paragraph>
            </div>
          </div>
        </Card>

        <div className="two-column-grid">
          <Card title="口味与服务偏好">
            <Descriptions bordered size="small" column={1}>
              <Descriptions.Item label="常点菜品">{customer.preference.favoriteDishes.map((item) => <Tag key={item}>{item}</Tag>)}</Descriptions.Item>
              <Descriptions.Item label="口味偏好">{customer.preference.taste.join('、') || '-'}</Descriptions.Item>
              <Descriptions.Item label="忌口/过敏">{customer.preference.allergies.concat(customer.preference.avoidFood).join('、') || '无'}</Descriptions.Item>
              <Descriptions.Item label="同行人">{customer.preference.companions.join('、') || '-'}</Descriptions.Item>
              <Descriptions.Item label="生日/纪念日">{[customer.profile.birthday, customer.profile.weddingAnniversary].filter(Boolean).join(' / ') || '-'}</Descriptions.Item>
            </Descriptions>
          </Card>
          <Card title="未完成接待提醒">
            {receptionTasks.length ? (
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                {receptionTasks.map((task) => (
                  <div className="compact-list-row" key={task.id}>
                    <div>
                      <Typography.Text strong>{buildTaskDisplayInfo(task, customer, taskDisplayContext).title}</Typography.Text>
                      <div className="small-text muted">{buildTaskDisplayInfo(task, customer, taskDisplayContext).dueText}</div>
                    </div>
                    <StatusBadge status={task.status} />
                  </div>
                ))}
              </Space>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无接待提醒" />
            )}
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-header">
        <Space>
          <Button icon={<ArrowLeftOutlined />} onClick={() => navigate(-1)} />
          <div>
            <h1 className="page-title">{customer.name} · 客户作战页</h1>
            <div className="page-subtitle">今日动作、关键证据、会员权益和跟进记录。</div>
          </div>
        </Space>
        {(canEditProfile || canSendMessage || canWriteFollow) && (
          <Space>
            {canEditProfile && (
              <Button icon={<EditOutlined />} onClick={openEditCustomer}>
                编辑资料
              </Button>
            )}
            {canSendMessage && (
              <Button icon={<MessageOutlined />} onClick={openWecomConfirm}>
                发送企微
              </Button>
            )}
            {canWriteFollow && (
              <Button onClick={openSupplementInteraction}>
                补记沟通
              </Button>
            )}
            {canWriteFollow && (
              <Button icon={<PhoneOutlined />} type="primary" disabled={!primaryTask} onClick={() => setDrawerTask(primaryTask || null)}>
                写跟进
              </Button>
            )}
          </Space>
        )}
      </div>

      {renewed ? (
        <Alert type="success" showIcon message={renewalView.headline} description={primarySuggestion?.renewalSuggestion} />
      ) : renewalView.needsRenewalPush ? (
        <Alert
          type={renewalView.state === 'expired' ? 'error' : 'warning'}
          showIcon
          message={renewalView.headline}
          description={primarySuggestion?.renewalSuggestion}
        />
      ) : null}

      <Card title="现在该做什么" extra={<Tag color={primaryTask?.status === '已逾期' ? 'red' : 'blue'}>{currentActionReason}</Tag>}>
        <div className="next-action-band">
          <div>
            <Typography.Text type="secondary" className="small-text">建议动作</Typography.Text>
            <Typography.Title level={4}>
              {primarySuggestion?.nextAction || (primaryTask ? buildTaskDisplayInfo(primaryTask, customer, taskDisplayContext).title : undefined) || '当前无具体待办，可补记沟通或做常规维护'}
            </Typography.Title>
            <Typography.Paragraph className="small-text muted" ellipsis={{ rows: 2 }}>
              {primarySuggestion?.riskJudgement || '先查看最近互动和消费，再选择企微、电话或短信渠道。'}
            </Typography.Paragraph>
          </div>
          <div>
            <Typography.Text type="secondary" className="small-text">推荐渠道</Typography.Text>
            <div className="next-action-channel">{primarySuggestion?.recommendedChannel || '企业微信'}</div>
            <div className="small-text muted">{primarySuggestion?.bestContactTime || '10:00-20:00'}</div>
          </div>
          <Space wrap>
            {canWriteFollow && <Button type="primary" disabled={!primaryTask} onClick={() => setDrawerTask(primaryTask || null)}>写跟进</Button>}
            {canWriteFollow && <Button onClick={openSupplementInteraction}>补记沟通</Button>}
            {canOpenAiCoach && <Button onClick={() => navigate('/ai-coach')}>查看AI销售教练</Button>}
            <Button onClick={() => navigate('/sales-kpi')}>查看销售KPI</Button>
          </Space>
        </div>
      </Card>

      <Card title="客户作战摘要" extra={<Tag color="red">核心信息</Tag>}>
        <div className="responsive-grid">
          <div className="section-card">
            <Typography.Text type="secondary" className="small-text">客户价值</Typography.Text>
            <div className="battle-money">{formatMoneyByRole(customer.totalSpend, currentUser)}</div>
            <Space wrap><CustomerValueTags customer={customer} /><Tag>{customer.consumeCount}次消费</Tag></Space>
          </div>
          <div className="section-card">
            <Typography.Text type="secondary" className="small-text">当前风险</Typography.Text>
            <div style={{ marginTop: 8 }}><StatusBadge status={customer.riskLevel} /></div>
            <Typography.Paragraph className="small-text muted" ellipsis={{ rows: 2 }} style={{ margin: '8px 0 0' }}>
              {primarySuggestion?.riskJudgement}
            </Typography.Paragraph>
          </div>
          <div className="section-card">
            <Typography.Text type="secondary" className="small-text">下一步动作</Typography.Text>
            <Typography.Paragraph strong ellipsis={{ rows: 3 }} style={{ margin: '8px 0 0' }}>
              {primarySuggestion?.nextAction || '完成当前服务节点跟进'}
            </Typography.Paragraph>
          </div>
          <div className="section-card">
            <Typography.Text type="secondary" className="small-text">最近关键互动</Typography.Text>
            <Typography.Paragraph ellipsis={{ rows: 3 }} style={{ margin: '8px 0 0' }}>
              {detail.interactions[0]?.summary || latestTicNote?.summary || '暂无关键互动'}
            </Typography.Paragraph>
          </div>
        </div>
      </Card>

      <Card title="客户互动与待办优先区" extra={<Tag color="blue">待办与最近互动</Tag>}>
        <div className="communication-priority-grid">
          <div className="priority-panel">
            <div className="priority-panel-title">当前要处理</div>
            {openTasks.length ? (
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                {openTasks.map((task) => (
                  <div className="compact-list-row" key={task.id}>
                    <div>
                      <Typography.Text strong>{buildTaskDisplayInfo(task, customer, taskDisplayContext).title}</Typography.Text>
                      <div className="small-text muted">
                        {buildTaskDisplayInfo(task, customer, taskDisplayContext).dueText} / {buildTaskDisplayInfo(task, customer, taskDisplayContext).reason}
                      </div>
                    </div>
                    <Space>
                      <StatusBadge status={task.status} />
                      {canWriteFollow && (
                        <Button size="small" type="primary" onClick={() => setDrawerTask(task)}>处理</Button>
                      )}
                    </Space>
                  </div>
                ))}
              </Space>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无未完成任务" />
            )}
          </div>

          <div className="priority-panel">
            <div className="priority-panel-title">最近说过什么</div>
            <Space direction="vertical" size={8} style={{ width: '100%' }}>
              {detail.interactions.slice(0, 2).map((record) => (
                <div className="compact-list-row" key={record.id}>
                  <div>
                    <Space wrap>
                      <Tag>{record.channel}</Tag>
                      <Typography.Text strong>{record.type}</Typography.Text>
                    </Space>
                    <Typography.Paragraph className="small-text muted" ellipsis={{ rows: 2 }} style={{ margin: '4px 0 0' }}>
                      {record.summary}
                    </Typography.Paragraph>
                  </div>
                  <span className="small-text muted">{dayjs(record.createdAt).format('MM-DD')}</span>
                </div>
              ))}
            </Space>
          </div>

          <div className="priority-panel">
            <div className="priority-panel-title">续费 / 支付信号</div>
            <Space direction="vertical" size={8} style={{ width: '100%' }}>
              <div className="compact-list-row">
                <span>会员剩余</span>
                <Tag color={renewed ? 'green' : renewalView.needsRenewalPush ? 'red' : 'orange'}>
                  {renewed ? '已续费' : membershipDaysLeft !== undefined ? (membershipDaysLeft >= 0 ? `${membershipDaysLeft}天` : `已到期${Math.abs(membershipDaysLeft)}天`) : '暂无'}
                </Tag>
              </div>
              <div className="compact-list-row">
                <span>最近支付</span>
                <Tag color={latestPayment?.paymentStatus === 'success' ? 'green' : latestPayment?.paymentStatus === 'failed' ? 'red' : 'orange'}>
                  {latestPayment ? getPaymentStatusText(latestPayment.paymentStatus) : '暂无订单'}
                </Tag>
              </div>
              <Typography.Paragraph className="small-text muted" ellipsis={{ rows: 3 }} style={{ margin: 0 }}>
                {renewalView.headline}
              </Typography.Paragraph>
            </Space>
          </div>

          <div className="priority-panel">
            <div className="priority-panel-title">沟通禁忌与偏好</div>
            <Space wrap size={6}>
              {customer.preference.favoriteDishes.slice(0, 3).map((item) => <Tag color="red" key={item}>{item}</Tag>)}
              <Tag>{customer.preference.seatPreference}</Tag>
              {customer.preference.parkingNeed && <Tag color="blue">{customer.preference.parkingNeed}</Tag>}
              {customer.preference.allergies.concat(customer.preference.avoidFood).slice(0, 4).map((item) => <Tag color="purple" key={item}>忌口：{item}</Tag>)}
            </Space>
            <Typography.Paragraph className="small-text muted" ellipsis={{ rows: 3 }} style={{ margin: '8px 0 0' }}>
              {aiSuggestion?.avoidExpressions?.join('；') || customer.profile.importantRemark || '先做体验回访，再进入权益或储值话题。'}
            </Typography.Paragraph>
          </div>
        </div>
      </Card>

      <Collapse
        className="customer-secondary-collapse"
        defaultActiveKey={['evidence']}
        items={[
          {
            key: 'evidence',
            label: '关键证据总览',
            children: (
              <Space direction="vertical" size={16} style={{ width: '100%' }}>
                <div className="customer-battle-grid">
                  <Card title="客户价值">
                    <div className="battle-value">
                      <div>
                        <Typography.Text type="secondary" className="small-text">累计消费</Typography.Text>
                        <div className="battle-money">{formatMoneyByRole(customer.totalSpend, currentUser)}</div>
                      </div>
                      <CustomerValueTags customer={customer} />
                    </div>
                    <div className="battle-bar">
                      <span style={{ width: `${Math.min(100, Math.round((customer.totalSpend / 100000) * 100))}%` }} />
                    </div>
                    <div className="battle-mini-row">
                      <span>客单价 {formatMoneyByRole(customer.avgOrderAmount, currentUser)}</span>
                      <span>{formatCountByFinanceRole(customer.consumeCount, currentUser, '次消费')}</span>
                    </div>
                    <Space wrap size={6} className="battle-tags">
                      <StatusBadge status={customer.riskLevel} />
                      {customer.tags.slice(0, 3).map((tag) => <Tag key={tag}>{tag}</Tag>)}
                    </Space>
                  </Card>

                  <Card title="服务进度">
                    <div className="progress-card">
	                      <Progress type="circle" percent={servicePercent} size={92} strokeColor="#b42318" />
	                      <div className="progress-copy">
	                        <Typography.Text strong>{sortedOpenTasks.length ? `当前待处理 ${sortedOpenTasks.length} 个` : '当前无待办'}</Typography.Text>
	                        <span className="small-text muted">
	                          历史完成：{completedTaskCount}/{serviceTrackTasks.length || 0}
	                        </span>
	                        <span className="small-text muted">
	                          下一步：{primaryTask ? buildTaskDisplayInfo(primaryTask, customer, taskDisplayContext).title : '无需处理'}
	                        </span>
	                        <span className="small-text muted">最近互动：{detail.interactions[0] ? dayjs(detail.interactions[0].createdAt).format('MM-DD HH:mm') : '暂无'}</span>
	                      </div>
                    </div>
                    <div className="service-strip">
                      {serviceNodeIds.slice(0, 7).map((nodeId) => {
                        const task = detail.tasks.find((item) => item.nodeId === nodeId);
                        const done = task?.status === '已完成' || completedNodes.has(nodeId);
                        return <span key={nodeId} className={done ? 'done' : task ? 'pending' : ''} />;
                      })}
                    </div>
                  </Card>

                  <Card title="渠道互动" extra={<Tag>累计互动次数</Tag>}>
                    <div className="small-text muted" style={{ marginBottom: 8 }}>统计历史沟通次数，与"数据链路状态"的接入开通情况口径不同。</div>
                    <div className="bar-list">
                      {channelStats.map((item) => (
                        <div className="bar-row" key={item.channel}>
                          <span>{item.channel}</span>
                          <div className="bar-track"><i style={{ width: `${Math.max(8, (item.count / maxChannelCount) * 100)}%` }} /></div>
                          <b>{item.count}</b>
                        </div>
                      ))}
                    </div>
                  </Card>

                  <Card title="菜品偏好">
                    <div className="bar-list">
                      {topDishes.length ? topDishes.map((item) => (
                        <div className="bar-row" key={item.name}>
                          <span>{item.name}</span>
                          <div className="bar-track warm"><i style={{ width: `${Math.max(8, (item.count / maxDishCount) * 100)}%` }} /></div>
                          <b>{item.count}</b>
                        </div>
                      )) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无POS菜品数据" />}
                    </div>
                  </Card>
                </div>

                <Card title="数据链路状态" extra={<Tag color="blue">接入开通状态</Tag>}>
                  <div className="small-text muted" style={{ marginBottom: 8 }}>展示各系统是否已打通；是否产生过互动请看上方"渠道互动"。</div>
                  <div className="data-health-grid">
                    {dataLinks.map((item) => (
                      <div className="data-health-item" key={item.name}>
                        <div>
                          <Tag color={item.ready ? 'green' : 'orange'}>{item.ready ? '已接入' : '待处理'}</Tag>
                          <Typography.Text strong>{item.name}</Typography.Text>
                        </div>
                        <span className="small-text muted">{item.meta}</span>
                        <Tag>{item.status}</Tag>
                      </div>
                    ))}
                  </div>
                  <div className="battle-summary">
                    <span>最近POS：{latestOrder ? `${formatDateTime(latestOrder.consumedAt)} / ${latestOrder.dishes[0]?.name}` : '暂无'}</span>
                    <span>最近TicNote：{latestTicNote?.summary || '暂无'}</span>
                  </div>
                </Card>
              </Space>
            )
          },
          {
            key: 'membership',
            label: '消费与权益',
            children: (
              <div>
                <div className="responsive-grid">
                  <div className="section-card">
                    <Typography.Text strong>当前会员权益</Typography.Text>
                    <Descriptions size="small" column={1} style={{ marginTop: 10 }}>
                      <Descriptions.Item label="会员类型">{activeMembership?.membershipName || '暂无'}</Descriptions.Item>
                      <Descriptions.Item label="有效期">{activeMembership ? `${formatDateTime(activeMembership.startAt)} 至 ${formatDateTime(activeMembership.expireAt)}` : '-'}</Descriptions.Item>
                      <Descriptions.Item label="剩余天数">{membershipDaysLeft !== undefined ? (membershipDaysLeft >= 0 ? `${membershipDaysLeft}天` : `已到期${Math.abs(membershipDaysLeft)}天`) : '-'}</Descriptions.Item>
                      <Descriptions.Item label="权益状态">{activeMembership ? (renewed ? '已续费' : getMembershipStatusText(activeMembership.status)) : '-'}</Descriptions.Item>
                      <Descriptions.Item label="储值/积分/券包">{formatStoredValueByRole(customer.storedValueBalance, currentUser)} / {formatStoredCountByRole(customer.points, currentUser, '分')} / {formatStoredCountByRole(availableCouponCount || customer.couponCount, currentUser, '张')}</Descriptions.Item>
                    </Descriptions>
                    <Space wrap>
                      {activeMembership?.benefits.map((benefit) => (
                        <Tag key={benefit.id} color={benefit.status === 'expiring' ? 'orange' : benefit.status === 'expired' ? 'red' : 'green'}>
                          {benefit.name} {benefit.usedCount}/{benefit.usageLimit}
                        </Tag>
                      ))}
                    </Space>
                  </div>
                  <div className="section-card">
                    <Typography.Text strong>短信授权状态</Typography.Text>
                    <Descriptions size="small" column={1} style={{ marginTop: 10 }}>
                      <Descriptions.Item label="允许短信">{smsConsent?.smsAllowed ? '允许' : '不允许'}</Descriptions.Item>
                      <Descriptions.Item label="退订">{smsConsent?.unsubscribed ? '已退订' : '否'}</Descriptions.Item>
                      <Descriptions.Item label="黑名单">{smsConsent?.blacklisted ? '是' : '否'}</Descriptions.Item>
                      <Descriptions.Item label="最近短信">{formatDateTime(smsRecords[0]?.sentAt || smsRecords[0]?.createdAt)}</Descriptions.Item>
                      <Descriptions.Item label="近30天短信">{smsRecords.filter((item) => dayjs().diff(dayjs(item.createdAt), 'day') <= 30).length} 条</Descriptions.Item>
                    </Descriptions>
                    {aiSuggestion?.smsSuggestion && <Typography.Paragraph className="small-text muted">{aiSuggestion.smsSuggestion}</Typography.Paragraph>}
                  </div>
                </div>
                <Tabs
                  items={[
                    { key: 'payments', label: '支付订单', children: <Table rowKey="id" size="small" columns={paymentColumns} dataSource={paymentOrders} pagination={{ pageSize: 5 }} scroll={{ x: 900 }} /> },
                    { key: 'coupons', label: '券包明细', children: <Table rowKey="id" size="small" columns={couponColumns} dataSource={couponRows} pagination={{ pageSize: 5 }} /> },
                    { key: 'points', label: '积分流水', children: <Table rowKey="id" size="small" columns={pointColumns} dataSource={pointRows} pagination={{ pageSize: 5 }} /> },
                    { key: 'stored-value', label: '储值流水', children: <Table rowKey="id" size="small" columns={storedValueColumns} dataSource={storedValueRows} pagination={{ pageSize: 5 }} /> },
                    { key: 'sms', label: '短信记录', children: <Table rowKey="id" size="small" columns={smsColumns} dataSource={smsRecords} pagination={{ pageSize: 5 }} scroll={{ x: 1000 }} /> }
                  ]}
                />
              </div>
            )
          },
          {
            key: 'tags',
            label: '客户画像',
            children: (
              <div className="tag-profile-grid">
                {tagCategories.map((category) => {
                  const items = customerTags.filter((tag) => tag.category === category);
                  return (
                    <div className="tag-profile-card" key={category}>
                      <div className="tag-profile-head">
                        <Typography.Text strong>{category}</Typography.Text>
                        <Tag color={tagColorMap[category]}>{items.length}</Tag>
                      </div>
                      {items.length ? (
                        <Space direction="vertical" size={8} style={{ width: '100%' }}>
                          {items.slice(0, 3).map((tag) => (
                            <div className="tag-profile-item" key={tag.id}>
                              <Space wrap size={6}>
                                <Tag color={tagColorMap[category]}>{tag.name}</Tag>
                                <Typography.Text>{tag.value}</Typography.Text>
                              </Space>
                              <div className="small-text muted">
                                来源：{tag.source} / 置信度 {tag.confidence}% {tag.usedByAi ? ' / AI引用' : ''}
                              </div>
                            </div>
                          ))}
                        </Space>
                      ) : (
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="待补充" />
                      )}
                    </div>
                  );
                })}
              </div>
            )
          },
          {
            key: 'records',
            label: '沟通时间线与历史记录',
            children: (
              <div className="two-column-grid compact-secondary-grid">
                <Space direction="vertical" size={16}>
                  <Card title="客户基础与会员信息">
                    <Descriptions bordered size="small" column={2}>
                      <Descriptions.Item label="客户">{customer.name}</Descriptions.Item>
                      <Descriptions.Item label="手机号">{formatPhoneByRole(customer.phone, currentUser)}</Descriptions.Item>
                      <Descriptions.Item label="客户价值/身份"><CustomerValueTags customer={customer} /></Descriptions.Item>
                      <Descriptions.Item label="风险等级"><StatusBadge status={customer.riskLevel} /></Descriptions.Item>
                      <Descriptions.Item label="所属门店">{store?.name}</Descriptions.Item>
                      <Descriptions.Item label="专属销售">{sales?.name || '未分配'}</Descriptions.Item>
                      <Descriptions.Item label="企微绑定">{customer.wecomStatus}</Descriptions.Item>
                      <Descriptions.Item label="CRM状态">{customer.crmStatus}</Descriptions.Item>
                      <Descriptions.Item label="企业客户">{customer.isEnterprise ? customer.companyName : '否'}</Descriptions.Item>
                      <Descriptions.Item label="来源">{customer.source}</Descriptions.Item>
                      <Descriptions.Item label="性别/年龄">{customer.profile.gender || '-'} / {calcAge(customer.profile.birthday) ?? customer.profile.age ?? '-'}岁</Descriptions.Item>
                      <Descriptions.Item label="车牌/单位">{customer.profile.vehiclePlate || '-'} / {customer.profile.workUnit || customer.companyName || '-'}</Descriptions.Item>
                    </Descriptions>
                  </Card>

                  <Tabs
                    items={[
                      {
                        key: 'timeline',
                        label: '客户互动时间线',
                        children: detail.interactions.length ? <TimelinePanel records={detail.interactions} /> : <Empty description="暂无互动记录" />
                      },
                      {
                        key: 'tasks',
                        label: '跟进任务',
                        children: (
                          <div className="responsive-grid">
                            {detail.tasks.map((task) => (
                              <FollowTaskCard key={task.id} task={task} customer={customer} onFollow={setDrawerTask} readonly={!canWriteFollow} />
                            ))}
                          </div>
                        )
                      },
                      { key: 'orders', label: '订单明细', children: <Table rowKey="id" columns={orderColumns} dataSource={detail.orders} scroll={{ x: 900 }} /> },
                      {
                        key: 'ticnote',
                        label: 'TicNote记录',
                        children: (
                          <Space direction="vertical" style={{ width: '100%' }}>
                            {detail.ticNotes.map((note) => (
                              <Card key={note.id} size="small" title={`${note.recordId} / ${formatDateTime(note.callTime)}`}>
                                <p>{note.summary}</p>
                                <Space wrap>
                                  <Tag>{note.sentiment}</Tag>
                                  {note.keywords.map((keyword) => <Tag key={keyword}>{keyword}</Tag>)}
                                </Space>
                              </Card>
                            ))}
                          </Space>
                        )
                      },
                      {
                        key: 'transfer',
                        label: '销售转交',
                        children: detail.transfers.length ? (
                          detail.transfers.map((record) => (
                            <Card key={record.id} size="small" title={record.reason}>
                              <Space>
                                <UserSwitchOutlined />
                                <span>{userName(record.fromSalesId)} → {userName(record.toSalesId)}</span>
                                <span>{formatDateTime(record.transferredAt)}</span>
                              </Space>
                            </Card>
                          ))
                        ) : (
                          <Empty description="暂无销售转交记录" />
                        )
                      }
                    ]}
                  />
                </Space>

                <Space direction="vertical" size={16}>
                  <Card title="POS消费摘要">
                    <Descriptions size="small" column={1}>
                      <Descriptions.Item label="累计消费">{formatMoneyByRole(customer.totalSpend, currentUser)}</Descriptions.Item>
                      <Descriptions.Item label="消费次数">{formatCountByFinanceRole(customer.consumeCount, currentUser, '次')}</Descriptions.Item>
                      <Descriptions.Item label="客单价">{formatMoneyByRole(customer.avgOrderAmount, currentUser)}</Descriptions.Item>
                      <Descriptions.Item label="储值余额">{formatStoredValueByRole(customer.storedValueBalance, currentUser)}</Descriptions.Item>
                      <Descriptions.Item label="积分/券包">{formatStoredCountByRole(customer.points, currentUser, '分')} / {formatStoredCountByRole(customer.couponCount, currentUser, '张券')}</Descriptions.Item>
                    </Descriptions>
                    <Progress percent={Math.min(100, Math.round((customer.totalSpend / 100000) * 100))} strokeColor="#b42318" />
                  </Card>
                  <Card title="偏好画像">
                    <Space wrap>
                      {customer.preference.favoriteDishes.map((item) => <Tag color="red" key={item}>{item}</Tag>)}
                      {customer.preference.taste.map((item) => <Tag color="orange" key={item}>{item}</Tag>)}
                      <Tag>{customer.preference.seatPreference}</Tag>
                      {customer.preference.parkingNeed && <Tag color="blue">{customer.preference.parkingNeed}</Tag>}
                      {customer.preference.allergies.map((item) => <Tag color="purple" key={item}>过敏：{item}</Tag>)}
                    </Space>
                  </Card>
                  <Card title="纪念日与重要备注">
                    <Descriptions size="small" column={1}>
                      <Descriptions.Item label="生日">{customer.profile.birthday}</Descriptions.Item>
                      <Descriptions.Item label="家人生日">{customer.profile.familyBirthdays.map((item) => `${item.relation}${dayjs(item.date).format('MM-DD')}`).join('、') || '-'}</Descriptions.Item>
                      <Descriptions.Item label="结婚纪念日">{customer.profile.weddingAnniversary || '-'}</Descriptions.Item>
                      <Descriptions.Item label="企业纪念日">{customer.profile.companyAnniversary || '-'}</Descriptions.Item>
                      <Descriptions.Item label="外貌识别">{[customer.profile.clothingStyle, customer.profile.heightWeightNote, customer.profile.appearanceNote].filter(Boolean).join('；') || '-'}</Descriptions.Item>
                      <Descriptions.Item label="备注">{customer.profile.importantRemark || '-'}</Descriptions.Item>
                    </Descriptions>
                  </Card>
                  <AiSuggestionPanel suggestion={aiSuggestion || undefined} />
                </Space>
              </div>
            )
          }
        ]}
      />

      <Modal
        title="编辑资料"
        open={editOpen}
        onCancel={() => setEditOpen(false)}
        onOk={submitEditCustomer}
        confirmLoading={editSubmitting}
        okText="保存资料"
        width={720}
      >
        <Form form={editForm} layout="vertical">
          <div className="responsive-grid">
            <Form.Item label="客户姓名" name="name" rules={[{ required: true, message: '请输入客户姓名' }]}>
              <Input />
            </Form.Item>
	            <Form.Item
	              label="手机号"
	              name="phone"
	              rules={[
	                { required: true, message: '请输入手机号' },
	                { pattern: phoneRule, message: '请输入11位有效手机号' }
	              ]}
	            >
	              <Input />
	            </Form.Item>
            <Form.Item label="会员编号" name="memberId">
              <Input />
            </Form.Item>
            <Form.Item label="客户来源" name="source">
              <Input />
            </Form.Item>
            <Form.Item label="企业客户" name="isEnterprise" valuePropName="checked">
              <Switch />
            </Form.Item>
            <Form.Item label="公司名称" name="companyName">
              <Input />
            </Form.Item>
	            <Form.Item label="生日" name="birthday">
	              <DatePicker style={{ width: '100%' }} />
	            </Form.Item>
            <Form.Item label="标签" name="tags">
              <Input placeholder="用逗号、顿号或空格分隔" />
            </Form.Item>
          </div>
          <Form.Item label="重要备注" name="importantRemark">
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="发送企微确认"
        open={wecomOpen}
        onCancel={() => setWecomOpen(false)}
        onOk={submitWecomMessage}
        confirmLoading={wecomSending}
        okText="确认发送"
        width={720}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert
            showIcon
            type={customer.wecomStatus === '已绑定' ? 'info' : 'warning'}
            message={customer.wecomStatus === '已绑定' ? '发送前请确认内容' : '该客户企微未显示已绑定'}
            description="企微发送是独立触达动作，发送成功后会写入企微消息和客户互动时间线；provider 或配置失败不会提示成功。"
          />
          <Form form={wecomForm} layout="vertical">
            <Form.Item label="企微消息内容" name="content" rules={[{ required: true, message: '请输入企微消息内容' }]}>
              <Input.TextArea rows={6} />
            </Form.Item>
          </Form>
        </Space>
      </Modal>

      <Modal
        title="补记沟通"
        open={supplementOpen}
        onCancel={() => setSupplementOpen(false)}
        onOk={submitSupplementInteraction}
        confirmLoading={supplementSubmitting}
        okText="保存补记"
        width={720}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert showIcon type="info" message="补记只进入客户互动时间线" description="不会完成任务、不会改变任务状态，也不会生成后续任务；需要处理具体待办时请使用“写跟进”。" />
          <Form form={supplementForm} layout="vertical">
            <div className="responsive-grid">
              <Form.Item label="沟通渠道" name="channel" rules={[{ required: true, message: '请选择沟通渠道' }]}>
                <Select options={interactionChannelOptions} />
              </Form.Item>
              <Form.Item label="沟通时间" name="occurredAt">
                <DatePicker showTime style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item label="沟通摘要" name="summary">
                <Input placeholder="例如：电话确认续费意向" />
              </Form.Item>
              <Form.Item label="客户反馈结果" name="result">
                <Select allowClear options={supplementResultOptions.map((value) => ({ label: value, value }))} />
              </Form.Item>
            </div>
            <Form.Item label="沟通内容" name="content" rules={[{ required: true, message: '请输入沟通内容' }]}>
              <Input.TextArea rows={5} placeholder="记录实际沟通内容、客户反馈、异议和承诺事项。" />
            </Form.Item>
          </Form>
        </Space>
      </Modal>

      <FollowUpDrawer
        open={Boolean(drawerTask)}
        task={drawerTask}
        customer={customer}
        suggestion={drawerSuggestion}
        onClose={() => setDrawerTask(null)}
        onSaved={load}
      />
    </div>
  );
}
