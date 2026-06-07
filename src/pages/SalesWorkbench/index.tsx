import {
  AlertOutlined,
  ApiOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CreditCardOutlined,
  DatabaseOutlined,
  FireOutlined,
  MessageOutlined,
  PhoneOutlined,
  ShopOutlined,
  TeamOutlined,
  UsergroupAddOutlined
} from '@ant-design/icons';
import { Button, Card, Collapse, Empty, Modal, Popover, Progress, Segmented, Skeleton, Space, Tabs, Tag, Typography, message } from 'antd';
import dayjs from 'dayjs';
import { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AiSuggestionPanel from '../../components/AiSuggestionPanel';
import CustomerValueTags from '../../components/CustomerValueTags';
import FollowUpDrawer from '../../components/FollowUpDrawer';
import MetricCard from '../../components/MetricCard';
import PageErrorState from '../../components/PageErrorState';
import { FollowTaskContextData, followTaskContextService } from '../../services/followTaskContextService';
import { isBackendApiEnabled } from '../../services/apiClient';
import { followTaskService } from '../../services/followTaskService';
import { customerService } from '../../services/customerService';
import { WorkbenchContextData, workbenchContextService } from '../../services/workbenchContextService';
import { Customer, FollowTask, Role } from '../../types';
import { useAuthStore } from '../../store/authStore';
import { calculateTodayGrowthMetrics } from '../../utils/growthMetrics';
import { formatCountByFinanceRole, formatMoneyByRole, formatPhoneByRole, formatStoredCountByRole, formatStoredValueByRole } from '../../utils/fieldAccess';
import { hasPermission } from '../../utils/permissions';
import { buildTaskDisplayInfo, formatPriority, formatTaskDue, getTaskMembership, getTaskPayment, TaskDisplayContext } from '../../utils/taskDisplay';
import { getCustomerValueSummary } from '../../utils/vip';
import './SalesWorkbench.less';

const nodeGroups = [
  { label: '第1天', nodeId: 'node-day1' },
  { label: '第7天', nodeId: 'node-day7' },
  { label: '第10天', nodeId: 'node-day10' },
  { label: '第100天', nodeId: 'node-day100' },
  { label: '第365天', nodeId: 'node-day365' },
  { label: '生日', nodeId: 'node-birthday' },
  { label: '家人生日', nodeId: 'node-family-birthday' },
  { label: '结婚纪念日', nodeId: 'node-wedding' },
  { label: '企业纪念日', nodeId: 'node-company' },
  { label: '节假日', nodeId: 'node-holiday' },
  { label: '逾期', status: '已逾期' },
  { label: '需再跟进', status: '需再跟进' },
  { label: 'TicNote待处理', nodeId: 'node-ticnote-next' },
  { label: '会员即将到期', nodeId: 'node-member-expire-7' },
  { label: '权益即将到期', nodeId: 'node-member-expire-15' },
  { label: '券包即将过期', nodeId: 'node-coupon-expire-7' },
  { label: '储值客户待维护', nodeId: 'node-stored-value-maintain' },
  { label: '续费待跟进', nodeId: 'node-member-expire-1' },
  { label: '支付待确认', nodeId: 'node-offline-confirm' },
  { label: '到期未续费', nodeId: 'node-member-expired-7' },
  { label: '支付失败待跟进', nodeId: 'node-payment-failed' }
];

const workModes = [
  {
    key: 'today',
    title: '常规服务待办',
    desc: '未归入风险/续费/等待的常规任务',
    color: 'blue',
    unit: '项任务',
    match: (task: FollowTask) =>
      dayjs(task.dueAt).isSame(dayjs(), 'day') ||
      ['node-day1', 'node-day7', 'node-birthday', 'node-family-birthday', 'node-wedding', 'node-ticnote-next'].includes(task.nodeId)
  },
  {
    key: 'risk',
    title: '风险任务待办',
    desc: '逾期、高风险客户、差评或无回应的任务',
    color: 'red',
    unit: '项任务',
    match: (task: FollowTask, customer?: Customer) =>
      isTaskPastDue(task) ||
      customer?.riskLevel === '高风险' ||
      ['node-overdue', 'node-drop', 'node-bad-review', 'node-sms-no-reply'].includes(task.nodeId)
  },
  {
    key: 'renewal',
    title: '续费支付待办',
    desc: '会员到期、支付失败、线下确认任务',
    color: 'orange',
    unit: '项任务',
    match: (task: FollowTask) =>
      Boolean(task.membershipId || task.paymentOrderId) ||
      ['node-member-expire-30', 'node-member-expire-15', 'node-member-expire-7', 'node-member-expire-1', 'node-member-expire-today', 'node-member-expired-7', 'node-member-expired-30', 'node-coupon-expire-7', 'node-payment-pending', 'node-payment-failed', 'node-offline-confirm'].includes(task.nodeId)
  },
  {
    key: 'waiting',
    title: '等待反馈待办',
    desc: '等待客户、店长或财务协同的任务',
    color: 'purple',
    unit: '项任务',
    match: (task: FollowTask) => ['等待客户回复', '需再跟进', '无回应', '等待店长处理'].includes(task.status)
  }
];

const renewalNodeIds = [
  'node-member-expire-30',
  'node-member-expire-15',
  'node-member-expire-7',
  'node-member-expire-1',
  'node-member-expire-today',
  'node-member-expired-7',
  'node-member-expired-30',
  'node-coupon-expire-7',
  'node-payment-pending',
  'node-payment-failed',
  'node-offline-confirm'
];

const membershipExpiryNodeIds = [
  'node-member-expire-30',
  'node-member-expire-15',
  'node-member-expire-7',
  'node-member-expire-1',
  'node-member-expire-today',
  'node-member-expired-7',
  'node-member-expired-30'
];

const DAILY_FOCUS_SPLIT_KEY = 'laoyou-vip-daily-focus-split';
const DEFAULT_DAILY_FOCUS_SPLIT = 36;
const MIN_DAILY_FOCUS_SPLIT = 28;
const MAX_DAILY_FOCUS_SPLIT = 62;

const emptyWorkbenchContext: WorkbenchContextData = {
  orders: [],
  interactions: [],
  smsRecords: [],
  syncLogs: [],
  crmMembers: [],
  transfers: [],
  stores: [],
  users: []
};

interface FocusDetailRow {
  id: string;
  primary: string;
  secondary: string;
  route?: string;
  tags?: Array<{ label: string; color?: string }>;
}

interface FocusDetail {
  title: string;
  route: string;
  rows: FocusDetailRow[];
}

interface WorkProgressItem {
  label: string;
  value: number | string;
  tone: string;
  detail: string;
  detailKey: string;
}

interface WorkProgressSection {
  title: string;
  items: WorkProgressItem[];
}

interface WorkProgressModel {
  title: string;
  percent: number;
  progressLabel?: string;
  stateLabel?: string;
  stateTone?: string;
  primary: string;
  line1: string;
  line2: string;
  items: WorkProgressItem[];
  sections?: WorkProgressSection[];
  scopeNote?: string;
}

interface RoleFocusCard {
  key: string;
  title: string;
  value: number | string;
  desc: string;
  tone: string;
  objectLabel?: string;
  unit?: string;
}

const roleWorkbenchCopy: Record<Role, { title: string; subtitle: string; focusTitle: string; focusNote: string; priorityTitle: string; scope: string }> = {
  boss: {
    title: '集团经营工作台',
    subtitle: '看VIP是否被维护、销售是否有结果、门店和客户哪里有风险',
    focusTitle: '集团今日关注',
    focusNote: '经营指标口径，客户数、会员数和任务完成率分开统计',
    priorityTitle: '集团优先介入清单',
    scope: '全集团'
  },
  admin: {
    title: '集团运营工作台',
    subtitle: '看VIP责任归属、今日执行、风险客户和服务闭环',
    focusTitle: '运营今日关注',
    focusNote: '运营指标口径，用来判断今天要盯哪些结果',
    priorityTitle: '运营优先介入清单',
    scope: '全集团'
  },
  store_manager: {
    title: '店长工作台',
    subtitle: '看本店哪些VIP没人管、哪些销售没跟进、哪些客户需要介入',
    focusTitle: '本店今日关注',
    focusNote: '门店管理口径，客户、任务和新增入池分开看',
    priorityTitle: '本店优先处理清单',
    scope: '本店'
  },
  sales: {
    title: '销售工作台',
    subtitle: '今天跟谁、为什么跟、怎么说',
    focusTitle: '我的今日关注总览',
    focusNote: '客户池、订单池和任务池分开统计；这里用于发现关注对象，不等同于下方任务分拣完成率',
    priorityTitle: '当前优先客户清单',
    scope: '本人客户'
  },
  finance: {
    title: '财务工作台',
    subtitle: '支付记录 / 线下确认 / 续费金额',
    focusTitle: '财务今日关注',
    focusNote: '财务订单口径，按支付状态和续费金额统计',
    priorityTitle: '支付续费紧急核对',
    scope: '财务数据'
  },
  frontdesk: {
    title: '前台工作台',
    subtitle: '到店识别 / 接待提醒 / 服务偏好',
    focusTitle: '前台今日关注',
    focusNote: '接待客户口径，优先识别到店服务风险',
    priorityTitle: '到店接待优先事项',
    scope: '本店接待'
  },
  system_admin: {
    title: '系统管理员工作台',
    subtitle: '接口状态、账号权限、审计和系统配置',
    focusTitle: '系统今日关注',
    focusNote: '系统运维口径，接口、账号和数据异常分开统计',
    priorityTitle: '系统数据异常处理',
    scope: '系统全局'
  }
};

function getTaskReason(task: FollowTask, customer?: Customer, context?: TaskDisplayContext) {
  return buildTaskDisplayInfo(task, customer, context).reason;
}

function getTaskAction(task: FollowTask, customer?: Customer, context?: TaskDisplayContext) {
  if (task.status === '已完成') return '查看结果';
  const payment = getTaskPayment(task, customer, context);
  if (payment?.paymentStatus === 'failed') return '重新协助支付';
  if (payment?.paymentStatus === 'pending') return '提醒支付';
  if (task.nodeId === 'node-sms-no-reply' || task.aiSuggestion?.recommendedChannel === '短信') return '短信补充联系';
  if (renewalNodeIds.includes(task.nodeId) || task.membershipId) return '生成续费方案';
  if (task.nodeId === 'node-bad-review') return '转店长处理';
  return '写跟进';
}

function isOpenTask(task: FollowTask) {
  return !['已完成', '已取消'].includes(task.status);
}

function isTaskPastDue(task: FollowTask, now = dayjs()) {
  return isOpenTask(task) && (task.status === '已逾期' || dayjs(task.dueAt).isBefore(now));
}

function uniqueTasksById(taskList: FollowTask[]) {
  const seen = new Set<string>();
  return taskList.filter((task) => {
    if (seen.has(task.id)) return false;
    seen.add(task.id);
    return true;
  });
}

function clampDailyFocusSplit(value: number) {
  if (!Number.isFinite(value)) return DEFAULT_DAILY_FOCUS_SPLIT;
  return Math.min(MAX_DAILY_FOCUS_SPLIT, Math.max(MIN_DAILY_FOCUS_SPLIT, Math.round(value)));
}

function getStoredDailyFocusSplit() {
  if (typeof window === 'undefined') return DEFAULT_DAILY_FOCUS_SPLIT;
  return clampDailyFocusSplit(Number(window.localStorage.getItem(DAILY_FOCUS_SPLIT_KEY)));
}

function getPriorityScore(task: FollowTask, customer?: Customer, context?: TaskDisplayContext) {
  const membership = getTaskMembership(task, customer, context);
  const payment = getTaskPayment(task, customer, context);
  let score = 0;
  if (customer?.tags.includes('老板重点客户')) score += 120;
  if (customer?.riskLevel === '高风险') score += 100;
  if (isTaskPastDue(task)) score += 90;
  if (payment?.paymentStatus === 'failed') score += 85;
  if (payment?.paymentStatus === 'offline_pending_confirm') score += 75;
  if (membership && dayjs(membership.expireAt).diff(dayjs(), 'day') <= 7) score += 70;
  if (task.nodeId === 'node-sms-no-reply' || task.status === '无回应') score += 55;
  if (task.nodeId === 'node-ticnote-next') score += 45;
  if (['node-birthday', 'node-family-birthday', 'node-wedding'].includes(task.nodeId)) score += 35;
  score -= Math.max(0, dayjs(task.dueAt).diff(dayjs(), 'hour')) / 24;
  return score;
}

function getPriorityLevel(score: number) {
  if (score >= 160) return { label: '最高', caption: '马上处理', color: 'red', tone: 'critical' };
  if (score >= 90) return { label: '高', caption: '优先处理', color: 'volcano', tone: 'high' };
  if (score >= 55) return { label: '中', caption: '今天处理', color: 'orange', tone: 'medium' };
  return { label: '普通', caption: '按时处理', color: 'blue', tone: 'normal' };
}

function getPriorityReasonTags(task: FollowTask, customer?: Customer, context?: TaskDisplayContext) {
  const membership = getTaskMembership(task, customer, context);
  const payment = getTaskPayment(task, customer, context);
  const tags: Array<{ label: string; color: string }> = [];
  const daysLeft = membership ? dayjs(membership.expireAt).diff(dayjs(), 'day') : undefined;
  if (customer?.tags.includes('老板重点客户')) tags.push({ label: '老板重点', color: 'purple' });
  if (customer?.totalSpend && customer.totalSpend >= 50000) tags.push({ label: `高价值${Math.round(customer.totalSpend / 10000)}万`, color: 'gold' });
  if (customer?.riskLevel === '高风险') tags.push({ label: '高风险', color: 'red' });
  if (isTaskPastDue(task)) {
    const overdueDays = dayjs().diff(dayjs(task.dueAt), 'day');
    tags.push({ label: overdueDays >= 1 ? `逾期${overdueDays}天` : '已超时', color: 'red' });
  }
  if (payment?.paymentStatus === 'failed') tags.push({ label: '支付失败', color: 'red' });
  if (payment?.paymentStatus === 'offline_pending_confirm') tags.push({ label: '线下待确认', color: 'purple' });
  if (payment?.paymentStatus === 'pending') tags.push({ label: '支付待完成', color: 'orange' });
  if (daysLeft !== undefined && daysLeft <= 7) tags.push({ label: daysLeft < 0 ? `权益过期${Math.abs(daysLeft)}天` : `权益剩${daysLeft}天`, color: 'orange' });
  if (dayjs(task.dueAt).isSame(dayjs(), 'day')) tags.push({ label: '今日截止', color: 'blue' });
  if (task.status === '需再跟进') tags.push({ label: '需再跟进', color: 'orange' });
  return tags.slice(0, 4);
}

function getDueLabel(task: FollowTask) {
  return formatTaskDue(task);
}

function getTaskTone(task: FollowTask, customer?: Customer) {
  if (isTaskPastDue(task) || task.nodeId === 'node-payment-failed') return 'danger';
  if (customer?.riskLevel === '高风险') return 'risk';
  if (renewalNodeIds.includes(task.nodeId) || task.membershipId || task.paymentOrderId) return 'renewal';
  if (task.status === '需再跟进' || task.status === '无回应') return 'warning';
  if (task.status === '已完成') return 'done';
  return 'normal';
}

function getExclusiveWorkModeKey(task: FollowTask, customer?: Customer) {
  if (
    isTaskPastDue(task) ||
    customer?.riskLevel === '高风险' ||
    ['node-overdue', 'node-drop', 'node-bad-review', 'node-sms-no-reply', 'node-payment-failed'].includes(task.nodeId)
  ) {
    return 'risk';
  }
  if (Boolean(task.membershipId || task.paymentOrderId) || renewalNodeIds.includes(task.nodeId)) return 'renewal';
  if (['等待客户回复', '需再跟进', '无回应', '等待店长处理'].includes(task.status)) return 'waiting';
  return 'today';
}

function getVipLevelTagColor(level?: string) {
  if (level === '老板重点客户') return 'purple';
  if (level === '企业VIP') return 'geekblue';
  if (level === '待确认VIP') return 'default';
  return 'gold';
}

function getStatusTagColor(status: FollowTask['status']) {
  if (status === '已完成') return 'red';
  if (status === '已逾期') return 'red';
  if (status === '需再跟进') return 'orange';
  if (status === '无回应') return 'default';
  if (status === '等待店长处理') return 'purple';
  return 'blue';
}

function collapseWorkbenchTasks(taskList: FollowTask[], customerMap: Map<string, Customer>, context?: TaskDisplayContext) {
  const seen = new Set<string>();
  return taskList.filter((task) => {
    const customer = customerMap.get(task.customerId);
    const key = `${task.customerId}|${getTaskReason(task, customer, context)}|${getTaskAction(task, customer, context)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export default function SalesWorkbench() {
  const navigate = useNavigate();
  const dailyFocusGridRef = useRef<HTMLDivElement | null>(null);
  const currentUser = useAuthStore((state) => state.currentUser);
  const currentStoreId = useAuthStore((state) => state.currentStoreId);
  const [tasks, setTasks] = useState<FollowTask[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [taskContext, setTaskContext] = useState<FollowTaskContextData>({ nodes: [], memberships: [], payments: [], stores: [], users: [] });
  const [workbenchContext, setWorkbenchContext] = useState<WorkbenchContextData>(emptyWorkbenchContext);
  const [active, setActive] = useState<string>('node-day1');
  const [activeMode, setActiveMode] = useState<string>('today');
  const [selectedTaskId, setSelectedTaskId] = useState<string>();
  const [focusDetailKey, setFocusDetailKey] = useState<string>();
  const [drawerTask, setDrawerTask] = useState<FollowTask | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [dailyFocusSplit, setDailyFocusSplit] = useState(getStoredDailyFocusSplit);
  const role = currentUser?.role || 'sales';
  const roleCopy = roleWorkbenchCopy[role];
  const canWriteFollow = hasPermission(currentUser, 'write_follow');
  const canGenerateTasks = ['boss', 'admin', 'store_manager', 'system_admin'].includes(role);
  const isSupervisor = ['boss', 'admin', 'store_manager', 'system_admin'].includes(role);

  const setAndStoreDailyFocusSplit = (nextValue: number | ((current: number) => number)) => {
    setDailyFocusSplit((current) => {
      const next = clampDailyFocusSplit(typeof nextValue === 'function' ? nextValue(current) : nextValue);
      if (typeof window !== 'undefined') window.localStorage.setItem(DAILY_FOCUS_SPLIT_KEY, String(next));
      return next;
    });
  };

  const updateDailyFocusSplitFromPointer = (clientX: number) => {
    const grid = dailyFocusGridRef.current;
    if (!grid) return;
    const rect = grid.getBoundingClientRect();
    const next = ((clientX - rect.left) / Math.max(rect.width, 1)) * 100;
    setAndStoreDailyFocusSplit(next);
  };

  const handleDailyFocusResizeStart = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    updateDailyFocusSplitFromPointer(event.clientX);
    document.body.classList.add('resizing-daily-focus');

    const handlePointerMove = (moveEvent: PointerEvent) => updateDailyFocusSplitFromPointer(moveEvent.clientX);
    const stopResize = () => {
      document.removeEventListener('pointermove', handlePointerMove);
      document.body.classList.remove('resizing-daily-focus');
    };

    document.addEventListener('pointermove', handlePointerMove);
    document.addEventListener('pointerup', stopResize, { once: true });
  };

  const handleDailyFocusResizeKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'Home') {
      setAndStoreDailyFocusSplit(MIN_DAILY_FOCUS_SPLIT);
      return;
    }
    if (event.key === 'End') {
      setAndStoreDailyFocusSplit(MAX_DAILY_FOCUS_SPLIT);
      return;
    }
    const step = event.shiftKey ? 5 : 2;
    setAndStoreDailyFocusSplit((current) => current + (event.key === 'ArrowRight' ? step : -step));
  };

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    setTasks([]);
    setCustomers([]);
    setWorkbenchContext(emptyWorkbenchContext);
    try {
      const [taskList, customerList, contextData, workbenchData] = await Promise.all([
        followTaskService.getTasks(),
        customerService.getCustomers(),
        followTaskContextService.getFollowTaskContext(),
        workbenchContextService.getWorkbenchContext()
      ]);
      setTasks(taskList);
      setCustomers(customerList);
      setTaskContext(contextData);
      setWorkbenchContext(workbenchData);
      const loadCustomerMap = new Map(customerList.map((customer) => [customer.id, customer]));
      const firstMode = workModes.find((mode) =>
        taskList.some((task) => task.status !== '已取消' && getExclusiveWorkModeKey(task, loadCustomerMap.get(task.customerId)) === mode.key)
      );
      setActiveMode(firstMode?.key || 'today');
      const firstNode = nodeGroups.find((group) =>
        taskList.some((task) => (group.nodeId ? task.nodeId === group.nodeId : task.status === group.status))
      );
      if (firstNode) setActive(firstNode.nodeId || firstNode.status || 'node-day1');
    } catch (error) {
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [currentUser?.id]);

  const visibleCustomers = useMemo(
    () => (currentStoreId ? customers.filter((customer) => customer.storeId === currentStoreId) : customers),
    [currentStoreId, customers]
  );
  const visibleCustomerIds = useMemo(() => new Set(visibleCustomers.map((customer) => customer.id)), [visibleCustomers]);
  const visibleTasks = useMemo(
    () => tasks.filter((task) => visibleCustomerIds.has(task.customerId) || (currentStoreId ? task.storeId === currentStoreId : true)),
    [currentStoreId, tasks, visibleCustomerIds]
  );
  const visiblePayments = useMemo(
    () => taskContext.payments.filter((order) => visibleCustomerIds.has(order.customerId)),
    [taskContext.payments, visibleCustomerIds]
  );
  const visibleOrders = useMemo(
    () => workbenchContext.orders.filter((order) => visibleCustomerIds.has(order.customerId)),
    [visibleCustomerIds, workbenchContext.orders]
  );
  const visibleInteractions = useMemo(
    () => workbenchContext.interactions.filter((interaction) => visibleCustomerIds.has(interaction.customerId)),
    [visibleCustomerIds, workbenchContext.interactions]
  );
  const visibleSmsRecords = useMemo(
    () => workbenchContext.smsRecords.filter((record) => visibleCustomerIds.has(record.customerId)),
    [visibleCustomerIds, workbenchContext.smsRecords]
  );
  const customerMap = useMemo(() => new Map(visibleCustomers.map((customer) => [customer.id, customer])), [visibleCustomers]);
  const storeName = (storeId?: string) => workbenchContext.stores.find((store) => store.id === storeId)?.name || '-';
  const syncLogs = workbenchContext.syncLogs;
  const now = dayjs();
  const todayTasks = visibleTasks.filter((task) => dayjs(task.dueAt).isSame(now, 'day'));
  const currentGroup = nodeGroups.find((group) => (group.nodeId || group.status) === active) || nodeGroups[0];
  const filtered = visibleTasks.filter((task) => {
    if (currentGroup.nodeId) return task.nodeId === currentGroup.nodeId && task.status !== '已取消';
    return task.status === currentGroup.status;
  });
  const currentMode = workModes.find((mode) => mode.key === activeMode) || workModes[0];
  const modeFiltered = visibleTasks
    .filter((task) => task.status !== '已取消' && getExclusiveWorkModeKey(task, customerMap.get(task.customerId)) === currentMode.key)
    .sort((a, b) => {
      const score = getPriorityScore(b, customerMap.get(b.customerId), taskContext) - getPriorityScore(a, customerMap.get(a.customerId), taskContext);
      return score || dayjs(a.dueAt).valueOf() - dayjs(b.dueAt).valueOf();
    });
  const nodeTimeline = nodeGroups.map((group) => {
    const list = visibleTasks.filter((task) => (group.nodeId ? task.nodeId === group.nodeId : task.status === group.status));
    return {
      ...group,
      count: list.length,
      overdue: list.filter((task) => isTaskPastDue(task, now)).length,
      completed: list.filter((task) => task.status === '已完成').length
    };
  });
  const rankedPriorityTasks = [...visibleTasks]
    .filter((task) => task.status !== '已完成' && task.status !== '已取消')
    .sort((a, b) => {
      const score = getPriorityScore(b, customerMap.get(b.customerId), taskContext) - getPriorityScore(a, customerMap.get(a.customerId), taskContext);
      return score || dayjs(a.dueAt).valueOf() - dayjs(b.dueAt).valueOf();
    });
  const priorityTasks = rankedPriorityTasks.reduce<FollowTask[]>((acc, task) => {
    if (acc.length >= 10) return acc;
    if (!acc.some((item) => item.customerId === task.customerId)) acc.push(task);
    return acc;
  }, []);
  const shouldShowSalesTasks = ['boss', 'admin', 'store_manager', 'sales'].includes(role);
  const todayRequired = todayTasks.filter((task) => task.status !== '已取消');
  const todayCompleted = todayRequired.filter((task) => task.status === '已完成');
  const todayUnfinished = todayRequired.filter((task) => task.status !== '已完成');
  const progressPercent = todayRequired.length ? Math.round((todayCompleted.length / todayRequired.length) * 100) : 0;
  const openTasks = visibleTasks.filter(isOpenTask);
  const currentOverdueTasks = openTasks.filter((task) => isTaskPastDue(task, now));
  const overdueCarryoverTasks = currentOverdueTasks.filter((task) => !dayjs(task.dueAt).isSame(now, 'day'));
  const todayMustHandle = uniqueTasksById([...todayUnfinished, ...currentOverdueTasks]);
  const hasTodayDueTasks = todayRequired.length > 0;
  const hasTodayDueUnfinished = todayUnfinished.length > 0;
  const hasOverduePressure = currentOverdueTasks.length > 0;
  const todayDueRateText = hasTodayDueTasks ? `${progressPercent}%` : '--';
  const todayDueCompletionText = hasTodayDueTasks ? `${todayCompleted.length}/${todayRequired.length}` : '无今日到期';
  const todayDueCompletionTone = !hasTodayDueTasks ? 'neutral' : progressPercent >= 80 ? 'green' : progressPercent >= 50 ? 'orange' : 'red';
  const dailyProgressState = (() => {
    if (hasOverduePressure) return { label: '优先处理', tone: 'red' };
    if (hasTodayDueUnfinished) return { label: '加速', tone: 'orange' };
    if (hasTodayDueTasks) return { label: '正常', tone: 'green' };
    return { label: '无今日到期', tone: 'neutral' };
  })();
  const retryTasks = openTasks.filter((task) => task.status === '需再跟进');
  const renewalPendingTasks = openTasks.filter((task) => renewalNodeIds.includes(task.nodeId) || Boolean(task.membershipId || task.paymentOrderId));
  const todayRenewalPendingTasks = todayUnfinished.filter((task) => renewalNodeIds.includes(task.nodeId) || Boolean(task.membershipId || task.paymentOrderId));
  const todayMembershipDueTasks = todayUnfinished.filter((task) => membershipExpiryNodeIds.includes(task.nodeId) || Boolean(task.membershipId));
  const todayPaymentConfirmTasks = todayUnfinished.filter((task) => {
    const payment = task.paymentOrderId ? taskContext.payments.find((order) => order.id === task.paymentOrderId) : undefined;
    return task.nodeId === 'node-offline-confirm' || payment?.paymentStatus === 'offline_pending_confirm';
  });
  const todayHighValueTasks = todayUnfinished.filter((task) => {
    const customer = customerMap.get(task.customerId);
    return Boolean(customer && (customer.totalSpend >= 30000 || customer.riskLevel === '高风险' || customer.tags.includes('老板重点客户')));
  });

  const highRiskCount = visibleCustomers.filter((customer) => customer.riskLevel === '高风险').length;
  const vipCount = visibleCustomers.filter((customer) => customer.vipLevel !== '非VIP').length;
  const expiringMembershipCount = renewalPendingTasks.length;
  const todayPayments = visiblePayments.filter((order) => dayjs(order.createdAt).isSame(dayjs(), 'day') || dayjs(order.paidAt || '').isSame(dayjs(), 'day'));
  const activeTodayPayments = todayPayments.filter((order) => ['success', 'failed', 'pending', 'offline_pending_confirm', 'processing'].includes(order.paymentStatus));
  const todayPaymentSuccessCount = todayPayments.filter((order) => order.paymentStatus === 'success').length;
  const todayPaymentSuccessPercent = activeTodayPayments.length ? Math.round((todayPaymentSuccessCount / activeTodayPayments.length) * 100) : 0;
  const monthPayments = visiblePayments.filter((order) => dayjs(order.createdAt).isSame(dayjs(), 'month') || dayjs(order.paidAt || '').isSame(dayjs(), 'month'));
  const activeMonthPayments = monthPayments.filter((order) => ['success', 'failed', 'pending', 'offline_pending_confirm', 'processing'].includes(order.paymentStatus));
  const monthPaymentSuccessCount = monthPayments.filter((order) => order.paymentStatus === 'success').length;
  const monthPaymentSuccessRate = activeMonthPayments.length ? `${Math.round((monthPaymentSuccessCount / activeMonthPayments.length) * 100)}%` : '0%';
  const paymentSuccessAmount = visiblePayments
    .filter((order) => order.paymentStatus === 'success' && dayjs(order.paidAt || order.createdAt).isSame(dayjs(), 'month'))
    .reduce((sum, order) => sum + order.actualAmount, 0);
  const paymentFailedCount = visiblePayments.filter((order) => order.paymentStatus === 'failed').length;
  const paymentPendingConfirmCount = visiblePayments.filter((order) => order.paymentStatus === 'offline_pending_confirm').length;
  const smsSentCount = visibleSmsRecords.filter((record) => ['sent', 'delivered'].includes(record.status)).length;
  const smsFailedCount = visibleSmsRecords.filter((record) => ['failed', 'blocked', 'unsubscribed', 'rejected'].includes(record.status)).length;
  const posExceptionCount = syncLogs.filter((log) => log.provider === 'POS' && log.failedCount > 0).length;
  const interfaceExceptionCount = syncLogs.filter((log) => log.failedCount > 0).length;
  const crmPendingCount = visibleCustomers.filter((customer) => customer.crmStatus !== '已同步').length;
  const wecomUnboundCount = visibleCustomers.filter((customer) => customer.wecomStatus !== '已绑定').length;
  const parkingNeedCount = visibleCustomers.filter((customer) => customer.preference.parkingNeed).length;
  const allergyCustomerCount = visibleCustomers.filter((customer) => customer.preference.allergies.length || customer.preference.avoidFood.length).length;
  const recentInteractions = visibleInteractions.filter((interaction) => dayjs().diff(dayjs(interaction.createdAt), 'day') <= 7);
  const recentReplyCount = recentInteractions.filter((interaction) => interaction.result && interaction.result !== '无回应').length;
  const recentReplyRate = recentInteractions.length ? `${Math.round((recentReplyCount / recentInteractions.length) * 100)}%` : '0%';
  const recentRepurchaseCount = visibleCustomers.filter((customer) => visibleOrders.filter((order) => order.customerId === customer.id && dayjs().diff(dayjs(order.consumedAt), 'day') <= 7).length >= 2).length;
  const longInactiveCustomers = visibleCustomers.filter((customer) => {
    const latestInteraction = visibleInteractions
      .filter((interaction) => interaction.customerId === customer.id)
      .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf())[0];
    return !latestInteraction || dayjs().diff(dayjs(latestInteraction.createdAt), 'day') >= 30;
  });
  const growthMetrics = calculateTodayGrowthMetrics({
    customers: visibleCustomers,
    crmMembers: workbenchContext.crmMembers,
    transfers: workbenchContext.transfers
  });

  const roleFocusCards: RoleFocusCard[] = (() => {
    if (role === 'finance') {
      return [
        { key: 'offline-confirm', title: '线下待确认订单', value: paymentPendingConfirmCount, desc: '转账凭证与权益待核对', tone: 'orange', objectLabel: '订单池' },
        { key: 'payment-failed', title: '支付失败订单', value: paymentFailedCount, desc: '待补跟或重新发起支付', tone: 'red', objectLabel: '订单池' },
        { key: 'month-renew-amount', title: '本月续费金额', value: formatMoneyByRole(paymentSuccessAmount, currentUser), desc: `本月支付成功率 ${monthPaymentSuccessRate}`, tone: 'green', objectLabel: '金额' },
        { key: 'pos-exception', title: 'POS导入异常', value: posExceptionCount, desc: '消费、储值、券包待核对', tone: 'blue', objectLabel: '接口日志' }
      ];
    }
    if (role === 'frontdesk') {
      return [
        { key: 'vip-customers', title: '本店VIP客户', value: vipCount, desc: '接待提醒客户池', tone: 'blue', objectLabel: '客户池' },
        { key: 'allergy-customers', title: '忌口/过敏客户', value: allergyCustomerCount, desc: '后厨与服务提醒', tone: 'red', objectLabel: '客户池' },
        { key: 'parking-customers', title: '停车需求', value: parkingNeedCount, desc: '车位与到店动线', tone: 'orange', objectLabel: '客户池' },
        { key: 'wecom-unbound', title: '企微待绑定', value: wecomUnboundCount, desc: '到店补充绑定', tone: 'purple', objectLabel: '客户池' }
      ];
    }
    if (role === 'system_admin') {
      return [
        { key: 'interface-exception', title: '接口异常日志', value: interfaceExceptionCount, desc: 'POS / CRM / 企微 / 短信 / 支付', tone: 'red', objectLabel: '接口日志' },
        { key: 'crm-pending', title: 'CRM待确认', value: crmPendingCount, desc: '客户资料待合并', tone: 'orange', objectLabel: '客户池' },
        { key: 'wecom-unbound', title: '企微待绑定', value: wecomUnboundCount, desc: '客户触达待补齐', tone: 'blue', objectLabel: '客户池' },
        { key: 'today-tasks', title: '今日到期任务', value: todayRequired.length, desc: '服务节点待办', tone: 'green', objectLabel: '任务池' }
      ];
    }
    if (role === 'store_manager') {
      return [
        { key: 'overdue-tasks', title: '逾期待督办任务', value: currentOverdueTasks.length, desc: '超时未闭环，店长督办责任人', tone: 'red', objectLabel: '任务池' },
        { key: 'manager-waiting', title: '店长亲自处理任务', value: visibleTasks.filter((task) => task.status === '等待店长处理').length, desc: '转交、投诉、特殊服务', tone: 'orange', objectLabel: '任务池' },
        { key: 'today-new-customers', title: '本店新增客户档案', value: growthMetrics.todayNewCustomers, desc: '今日合并入池客户', tone: 'blue', objectLabel: '客户池' },
        { key: 'today-new-vip', title: '本店新增VIP客户', value: growthMetrics.todayNewVip, desc: '今日入池且达到VIP', tone: 'purple', objectLabel: '客户池' }
      ];
    }
    if (role === 'boss' || role === 'admin') {
      return [
        { key: 'today-completion', title: '集团今日到期完成率', value: todayDueRateText, desc: hasTodayDueTasks ? `${todayCompleted.length}/${todayRequired.length} 到期已完成` : '今日无到期任务', tone: todayDueCompletionTone, objectLabel: '任务池' },
        { key: 'today-new-customers', title: '新增客户档案', value: growthMetrics.todayNewCustomers, desc: '今日合并入池客户', tone: 'blue', objectLabel: '客户池' },
        { key: 'today-new-members', title: '新增CRM会员', value: growthMetrics.todayNewMembers, desc: '今日会员系统注册', tone: 'orange', objectLabel: '会员池' },
        { key: 'today-new-vip', title: '新增VIP客户', value: growthMetrics.todayNewVip, desc: '今日入池且达到VIP', tone: 'purple', objectLabel: '客户池' }
      ];
    }
    return [
      { key: 'today-must-handle', title: '今日必须闭环', value: todayMustHandle.length, desc: '任务口径：今日未完 + 历史逾期，同一任务只算一次', tone: 'blue', objectLabel: '任务池', unit: '项任务' },
      { key: 'high-risk-customers', title: '高风险客户', value: highRiskCount, desc: '客户口径：按客户档案风险等级统计，不代表今日任务数', tone: 'red', objectLabel: '客户池', unit: '位客户' },
      { key: 'renewal-tasks', title: '续费/支付待办', value: expiringMembershipCount, desc: '任务口径：全部未完成续费、支付或线下确认节点', tone: 'orange', objectLabel: '任务池', unit: '项任务' },
      { key: 'today-assigned-vip', title: '今日新承接', value: growthMetrics.todayAssignedVip, desc: '客户口径：新入池已分配或今日发生销售转交', tone: 'purple', objectLabel: '客户池', unit: '位客户' }
    ];
  })();

  const toCustomerRow = (customer: Customer, secondary?: string): FocusDetailRow => ({
    id: customer.id,
    primary: customer.name,
    secondary: secondary || `${getCustomerValueSummary(customer)} / ${formatMoneyByRole(customer.totalSpend, currentUser)} / ${customer.riskLevel}`,
    route: role === 'frontdesk' ? '/frontdesk' : `/customers/${customer.id}`,
    tags: [
      { label: getCustomerValueSummary(customer), color: getVipLevelTagColor(customer.vipLevel) },
      { label: customer.riskLevel, color: customer.riskLevel === '高风险' ? 'red' : customer.riskLevel === '中风险' ? 'orange' : 'green' }
    ]
  });

  const toTaskRow = (task: FollowTask): FocusDetailRow => {
    const customer = customerMap.get(task.customerId);
    const taskDisplay = buildTaskDisplayInfo(task, customer, taskContext);
    return {
      id: task.id,
      primary: customer?.name || task.customerId,
      secondary: `${taskDisplay.title} · ${taskDisplay.dueText} · ${taskDisplay.reason}`,
      route: customer ? `/customers/${customer.id}` : '/tasks',
      tags: [
        { label: task.status, color: getStatusTagColor(task.status) },
        { label: formatPriority(task.priority), color: task.priority === '高' ? 'red' : task.priority === '中' ? 'orange' : 'blue' }
      ]
    };
  };

  const toPaymentRow = (order: (typeof visiblePayments)[number]): FocusDetailRow => {
    const customer = customerMap.get(order.customerId);
    return {
      id: order.id,
      primary: customer?.name || order.customerId,
      secondary: `${order.productName} / ${formatMoneyByRole(order.actualAmount, currentUser)} / ${dayjs(order.paidAt || order.createdAt).format('MM-DD HH:mm')}`,
      route: '/membership-payments',
      tags: [
        { label: order.paymentStatus, color: order.paymentStatus === 'success' ? 'green' : order.paymentStatus === 'failed' ? 'red' : 'orange' },
        { label: order.paymentChannel }
      ]
    };
  };

  const buildFocusDetail = (key?: string): FocusDetail | null => {
    if (!key) return null;
    const todayTransferIds = new Set(workbenchContext.transfers.filter((item) => dayjs(item.transferredAt).isSame(dayjs(), 'day')).map((item) => item.customerId));
    const assignmentRoute = ['boss', 'admin', 'store_manager', 'system_admin'].includes(role) ? '/assignments' : '/tasks';
    const todayNewCustomers = visibleCustomers.filter((customer) => dayjs(customer.createdAt).isSame(dayjs(), 'day'));
    const todayNewVipCustomers = todayNewCustomers.filter((customer) => customer.vipLevel !== '非VIP');
    const todayAssignedVipCustomers = visibleCustomers.filter((customer) => {
      const isNewVipAssignedToday = dayjs(customer.createdAt).isSame(dayjs(), 'day') && customer.vipLevel !== '非VIP' && Boolean(customer.salesId);
      const isTransferredToday = todayTransferIds.has(customer.id);
      return isNewVipAssignedToday || isTransferredToday;
    });
    const monthSuccessPayments = visiblePayments.filter((order) => order.paymentStatus === 'success' && dayjs(order.paidAt || order.createdAt).isSame(dayjs(), 'month'));
    const membershipRoute = role === 'sales' ? '/tasks' : '/membership-payments';
    const communicationDetailRoute = role === 'frontdesk' ? '/frontdesk' : '/communications';
    const detailMap: Record<string, FocusDetail> = {
      'overdue-tasks': { title: '逾期待督办明细', route: '/tasks', rows: currentOverdueTasks.map(toTaskRow) },
      'manager-waiting': { title: '店长亲自处理事项明细', route: '/tasks', rows: visibleTasks.filter((task) => task.status === '等待店长处理').map(toTaskRow) },
      'today-must-handle': { title: '今日待闭环任务明细', route: '/tasks', rows: todayMustHandle.map(toTaskRow) },
      'today-tasks': { title: '今日到期任务明细', route: '/tasks', rows: todayRequired.map(toTaskRow) },
      'today-completion': { title: '今日到期完成率明细', route: '/tasks', rows: todayRequired.map(toTaskRow) },
      'today-unfinished': { title: '今日到期未完成明细', route: '/tasks', rows: todayUnfinished.map(toTaskRow) },
      'high-value-today': { title: '今日高价值客户待办', route: '/tasks', rows: todayHighValueTasks.map(toTaskRow) },
      'today-membership-due': { title: '今日会员到期待办明细', route: membershipRoute, rows: todayMembershipDueTasks.map(toTaskRow) },
      'today-renewal-tasks': { title: '今日续费/支付待处理明细', route: membershipRoute, rows: todayRenewalPendingTasks.map(toTaskRow) },
      'today-payment-confirm': { title: '今日支付待确认明细', route: membershipRoute, rows: todayPaymentConfirmTasks.map(toTaskRow) },
      'retry-tasks': { title: '需再跟进存量明细', route: '/tasks', rows: retryTasks.map(toTaskRow) },
      'long-inactive-customers': { title: '长期未互动客户明细', route: '/vip-customers', rows: longInactiveCustomers.map((customer) => toCustomerRow(customer, '30天以上没有互动记录')) },
      'renewal-tasks': { title: '续费支付待办明细', route: membershipRoute, rows: renewalPendingTasks.map(toTaskRow) },
      'today-new-customers': { title: '今日新增客户档案明细', route: '/vip-customers', rows: todayNewCustomers.map((customer) => toCustomerRow(customer, `${storeName(customer.storeId)} / 来源：${customer.source}`)) },
      'today-new-vip': { title: '今日新增VIP客户明细', route: '/vip-customers', rows: todayNewVipCustomers.map((customer) => toCustomerRow(customer, `${storeName(customer.storeId)} / 来源：${customer.source}`)) },
      'today-assigned-vip': {
        title: '今日承接VIP客户明细',
        route: assignmentRoute,
        rows: todayAssignedVipCustomers.map((customer) => {
          const reason = todayTransferIds.has(customer.id) ? '今日发生销售转交' : '今日新增入池且已分配销售';
          return toCustomerRow(customer, reason);
        })
      },
      'today-new-members': {
        title: '今日新增CRM会员明细',
        route: '/crm-sync',
        rows: workbenchContext.crmMembers
          .filter((member) => dayjs(member.registeredAt).isSame(dayjs(), 'day') && (!member.customerId || visibleCustomerIds.has(member.customerId)))
          .map((member) => ({
            id: member.id,
            primary: member.name,
            secondary: `${member.memberLevel} / ${formatPhoneByRole(member.phone, currentUser)} / ${storeName(member.storeId)}`,
            route: member.customerId ? `/customers/${member.customerId}` : '/crm-sync',
            tags: [{ label: member.status, color: member.status === '正常' ? 'green' : 'orange' }]
          }))
      },
      'high-risk-customers': { title: '高风险客户明细', route: '/vip-customers', rows: visibleCustomers.filter((customer) => customer.riskLevel === '高风险').map((customer) => toCustomerRow(customer)) },
      'vip-customers': { title: 'VIP客户明细', route: '/frontdesk', rows: visibleCustomers.filter((customer) => customer.vipLevel !== '非VIP').map((customer) => toCustomerRow(customer)) },
      'allergy-customers': { title: '忌口/过敏客户明细', route: '/frontdesk', rows: visibleCustomers.filter((customer) => customer.preference.allergies.length || customer.preference.avoidFood.length).map((customer) => toCustomerRow(customer, [...customer.preference.allergies, ...customer.preference.avoidFood].join('、'))) },
      'parking-customers': { title: '停车需求客户明细', route: '/frontdesk', rows: visibleCustomers.filter((customer) => customer.preference.parkingNeed).map((customer) => toCustomerRow(customer, customer.preference.parkingNeed)) },
      'wecom-unbound': { title: '企微待绑定客户明细', route: communicationDetailRoute, rows: visibleCustomers.filter((customer) => customer.wecomStatus !== '已绑定').map((customer) => toCustomerRow(customer, `企微状态：${customer.wecomStatus}`)) },
      'crm-pending': { title: 'CRM待确认客户明细', route: '/crm-sync', rows: visibleCustomers.filter((customer) => customer.crmStatus !== '已同步').map((customer) => toCustomerRow(customer, `CRM状态：${customer.crmStatus}`)) },
      'offline-confirm': { title: '线下待确认订单明细', route: '/membership-payments', rows: visiblePayments.filter((order) => order.paymentStatus === 'offline_pending_confirm').map(toPaymentRow) },
      'payment-failed': { title: '支付失败订单明细', route: '/membership-payments', rows: visiblePayments.filter((order) => order.paymentStatus === 'failed').map(toPaymentRow) },
      'month-renew-amount': { title: '本月续费成功明细', route: '/membership-payments', rows: monthSuccessPayments.map(toPaymentRow) },
      'pos-exception': {
        title: 'POS导入异常明细',
        route: '/pos-sync',
        rows: syncLogs.filter((log) => log.provider === 'POS' && log.failedCount > 0).map((log) => ({
          id: log.id,
          primary: `${log.provider} / ${log.status}`,
          secondary: `${dayjs(log.startedAt).format('MM-DD HH:mm')} / 成功${log.successCount} / 失败${log.failedCount}`,
          route: '/pos-sync',
          tags: [{ label: log.status, color: log.status === '失败' ? 'red' : 'orange' }]
        }))
      },
      'interface-exception': {
        title: '接口异常日志明细',
        route: '/integrations',
        rows: syncLogs.filter((log) => log.failedCount > 0).map((log) => ({
          id: log.id,
          primary: `${log.provider} / ${log.status}`,
          secondary: `${dayjs(log.startedAt).format('MM-DD HH:mm')} / 成功${log.successCount} / 失败${log.failedCount}`,
          route: '/integrations',
          tags: [{ label: log.provider }, { label: log.status, color: log.status === '失败' ? 'red' : 'orange' }]
        }))
      }
    };
    const detail = detailMap[key];
    return detail ? { ...detail, rows: detail.rows.slice(0, 30) } : null;
  };

  const focusDetail = buildFocusDetail(focusDetailKey);

  const metrics = (() => {
    if (role === 'finance') {
      return [
        { title: '本月续费金额', value: paymentSuccessAmount, suffix: '元', icon: <CreditCardOutlined />, trend: 'up' as const },
        { title: '本月支付成功率', value: monthPaymentSuccessRate, icon: <CheckCircleOutlined />, trend: 'up' as const },
        { title: '线下待确认订单', value: paymentPendingConfirmCount, icon: <AlertOutlined />, trend: 'down' as const },
        { title: '支付失败订单', value: paymentFailedCount, icon: <FireOutlined />, trend: 'down' as const },
        { title: 'POS导入异常', value: posExceptionCount, icon: <DatabaseOutlined />, trend: 'down' as const },
        { title: '订单明细数', value: visibleOrders.length, icon: <DatabaseOutlined />, trend: 'flat' as const },
        { title: '高储值客户', value: visibleCustomers.filter((customer) => customer.storedValueBalance >= 10000).length, icon: <CreditCardOutlined />, trend: 'up' as const },
        { title: '券包客户数', value: visibleCustomers.filter((customer) => customer.couponCount > 0).length, icon: <UsergroupAddOutlined />, trend: 'flat' as const }
      ];
    }
    if (role === 'frontdesk') {
      return [
        { title: '今日新增客户档案', value: growthMetrics.todayNewCustomers, icon: <UsergroupAddOutlined />, trend: 'up' as const },
        { title: '本店VIP客户', value: vipCount, icon: <ShopOutlined />, trend: 'up' as const },
        { title: '高风险接待', value: highRiskCount, icon: <FireOutlined />, trend: 'down' as const },
        { title: '忌口/过敏客户', value: allergyCustomerCount, icon: <AlertOutlined />, trend: 'flat' as const },
        { title: '停车需求客户', value: parkingNeedCount, icon: <ShopOutlined />, trend: 'flat' as const },
        { title: '待通知销售', value: visibleCustomers.filter((customer) => customer.salesId).length, icon: <PhoneOutlined />, trend: 'up' as const },
        { title: '企微待绑定', value: wecomUnboundCount, icon: <MessageOutlined />, trend: 'down' as const },
        { title: '生日关怀客户', value: visibleCustomers.filter((customer) => customer.tags.includes('生日关怀')).length, icon: <UsergroupAddOutlined />, trend: 'up' as const },
        { title: '储值高客户', value: visibleCustomers.filter((customer) => customer.storedValueBalance >= 10000).length, icon: <CreditCardOutlined />, trend: 'flat' as const }
      ];
    }
    if (role === 'system_admin') {
      return [
        { title: '今日新增客户档案', value: growthMetrics.todayNewCustomers, icon: <UsergroupAddOutlined />, trend: 'up' as const },
        { title: '今日新增CRM会员', value: growthMetrics.todayNewMembers, icon: <TeamOutlined />, trend: 'up' as const },
        { title: '接口异常日志', value: interfaceExceptionCount, icon: <ApiOutlined />, trend: 'down' as const },
        { title: 'POS异常', value: posExceptionCount, icon: <DatabaseOutlined />, trend: 'down' as const },
        { title: 'CRM待确认', value: crmPendingCount, icon: <UsergroupAddOutlined />, trend: 'down' as const },
        { title: '企微待绑定', value: wecomUnboundCount, icon: <MessageOutlined />, trend: 'down' as const },
        { title: '员工账号数', value: workbenchContext.users.length, icon: <TeamOutlined />, trend: 'flat' as const },
        { title: '门店数', value: workbenchContext.stores.length, icon: <ShopOutlined />, trend: 'flat' as const },
        { title: '短信失败', value: smsFailedCount, icon: <MessageOutlined />, trend: 'down' as const },
        { title: '任务规则数', value: taskContext.nodes.length, icon: <ClockCircleOutlined />, trend: 'flat' as const }
      ];
    }
    if (role === 'boss' || role === 'admin' || role === 'store_manager') {
      return [
        { title: role === 'store_manager' ? '本店新增客户档案' : '今日新增客户档案', value: growthMetrics.todayNewCustomers, icon: <UsergroupAddOutlined />, trend: 'up' as const },
        { title: role === 'store_manager' ? '本店新增CRM会员' : '今日新增CRM会员', value: growthMetrics.todayNewMembers, icon: <TeamOutlined />, trend: 'up' as const },
        { title: role === 'store_manager' ? '本店新增VIP客户' : '今日新增VIP客户', value: growthMetrics.todayNewVip, icon: <UsergroupAddOutlined />, trend: 'up' as const },
        { title: role === 'store_manager' ? '本店今日到期任务' : '今日到期任务', value: todayRequired.length, icon: <ClockCircleOutlined />, trend: 'up' as const },
        { title: '今日到期已完成', value: todayCompleted.length, icon: <CheckCircleOutlined />, trend: 'up' as const },
        { title: '逾期任务数', value: currentOverdueTasks.length, icon: <AlertOutlined />, trend: 'down' as const },
        { title: '高风险客户数', value: highRiskCount, icon: <FireOutlined />, trend: 'down' as const },
        { title: '本月续费金额', value: paymentSuccessAmount, suffix: '元', icon: <CreditCardOutlined />, trend: 'up' as const },
        { title: '支付失败订单', value: paymentFailedCount, icon: <FireOutlined />, trend: 'down' as const },
        { title: '短信触达数', value: smsSentCount, icon: <MessageOutlined />, trend: 'up' as const },
        { title: 'VIP客户数', value: vipCount, icon: <UsergroupAddOutlined />, trend: 'up' as const }
      ];
    }
    return [
      { title: '今日待闭环任务', value: todayMustHandle.length, icon: <ClockCircleOutlined />, trend: 'up' as const },
      { title: '今日到期已完成', value: todayCompleted.length, icon: <CheckCircleOutlined />, trend: 'up' as const },
      { title: '逾期任务数', value: currentOverdueTasks.length, icon: <AlertOutlined />, trend: 'down' as const },
      { title: '需再跟进任务', value: visibleTasks.filter((task) => task.status === '需再跟进').length, icon: <MessageOutlined />, trend: 'flat' as const },
      { title: '今日承接VIP客户', value: growthMetrics.todayAssignedVip, icon: <UsergroupAddOutlined />, trend: 'up' as const },
      { title: '我的VIP客户数', value: vipCount, icon: <UsergroupAddOutlined />, trend: 'up' as const },
      { title: '高风险客户数', value: highRiskCount, icon: <FireOutlined />, trend: 'down' as const },
      { title: '近7天客户回复率', value: recentReplyRate, icon: <MessageOutlined />, trend: 'up' as const },
      { title: '近7天复购客户', value: recentRepurchaseCount, icon: <PhoneOutlined />, trend: 'up' as const },
      { title: '会员到期任务', value: visibleTasks.filter((task) => task.source === '会员到期触发').length, icon: <ClockCircleOutlined />, trend: 'down' as const },
      { title: '支付待确认', value: visibleTasks.filter((task) => task.nodeId === 'node-offline-confirm').length, icon: <AlertOutlined />, trend: 'flat' as const },
      { title: '支付失败待跟进', value: visibleTasks.filter((task) => task.nodeId === 'node-payment-failed').length, icon: <FireOutlined />, trend: 'down' as const },
      { title: '短信补充联系', value: visibleTasks.filter((task) => task.nodeId === 'node-sms-no-reply' || task.aiSuggestion?.recommendedChannel === '短信').length, icon: <MessageOutlined />, trend: 'up' as const }
    ];
  })();

  const handlePriorityTask = (task: FollowTask) => {
    if (role === 'frontdesk') {
      navigate('/frontdesk');
      return;
    }
    if (role === 'finance') {
      navigate('/membership-payments');
      return;
    }
    if (task.status === '已完成') {
      navigate(`/customers/${task.customerId}`);
      return;
    }
    if (isSupervisor) {
      message.info('已进入客户作战页，可查看证据、督办销售或转交处理');
      navigate(`/customers/${task.customerId}`);
      return;
    }
    if (!canWriteFollow) {
      navigate(`/customers/${task.customerId}`);
      return;
    }
    setDrawerTask(task);
  };

  const priorityActionText = role === 'frontdesk' ? '看接待' : role === 'finance' ? '核对' : isSupervisor ? '督办' : canWriteFollow ? '处理' : '查看';
  const workProgress: WorkProgressModel = (() => {
    if (role === 'finance') {
      return {
        title: '今日支付进度',
        percent: todayPaymentSuccessPercent,
        primary: `今日支付成功 ${todayPaymentSuccessCount} / 今日订单 ${activeTodayPayments.length}`,
        line1: `线下待确认订单：${paymentPendingConfirmCount}`,
        line2: `支付失败订单：${paymentFailedCount}`,
        items: [
          { label: '线下待确认订单', value: paymentPendingConfirmCount, tone: 'orange', detail: '财务核对', detailKey: 'offline-confirm' },
          { label: '支付失败订单', value: paymentFailedCount, tone: 'red', detail: '协助重发', detailKey: 'payment-failed' },
          { label: '今日成功', value: todayPaymentSuccessCount, tone: 'green', detail: '支付完成', detailKey: 'month-renew-amount' }
        ]
      };
    }
    if (role === 'frontdesk') {
      const readyCount = visibleCustomers.filter((customer) => customer.wecomStatus === '已绑定' && customer.salesId).length;
      const readyPercent = vipCount ? Math.round((readyCount / vipCount) * 100) : 0;
      return {
        title: '接待准备进度',
        percent: readyPercent,
        primary: `可通知销售 ${readyCount} / VIP ${vipCount}`,
        line1: `忌口/过敏：${allergyCustomerCount}`,
        line2: `停车需求：${parkingNeedCount}`,
        items: [
          { label: 'VIP到店', value: vipCount, tone: 'blue', detail: '接待提醒', detailKey: 'vip-customers' },
          { label: '忌口过敏', value: allergyCustomerCount, tone: 'red', detail: '提前告知', detailKey: 'allergy-customers' },
          { label: '停车需求', value: parkingNeedCount, tone: 'orange', detail: '提前安排', detailKey: 'parking-customers' }
        ]
      };
    }
    if (role === 'system_admin') {
      const healthPercent = syncLogs.length ? Math.max(0, Math.round(((syncLogs.length - interfaceExceptionCount) / syncLogs.length) * 100)) : 100;
      return {
        title: '接口健康',
        percent: healthPercent,
        primary: `异常日志 ${interfaceExceptionCount} / 同步日志 ${syncLogs.length}`,
        line1: `CRM待确认：${crmPendingCount}`,
        line2: `企微待绑定：${wecomUnboundCount}`,
        items: [
          { label: '接口异常', value: interfaceExceptionCount, tone: 'red', detail: '同步日志', detailKey: 'interface-exception' },
          { label: 'CRM待确认', value: crmPendingCount, tone: 'orange', detail: '资料合并', detailKey: 'crm-pending' },
          { label: '企微待绑定', value: wecomUnboundCount, tone: 'blue', detail: '触达补齐', detailKey: 'wecom-unbound' }
        ]
      };
    }
    return {
      title: '今日任务闭环进度',
      percent: progressPercent,
      progressLabel: hasTodayDueTasks ? `${progressPercent}%` : '无',
      stateLabel: dailyProgressState.label,
      stateTone: dailyProgressState.tone,
      primary: hasTodayDueTasks
        ? `今日待闭环任务：${todayMustHandle.length}｜今日到期完成：${todayDueCompletionText}｜到期完成率：${todayDueRateText}`
        : `今日待闭环任务：${todayMustHandle.length}｜今日无到期任务`,
      line1: `今日待闭环任务 = 今日到期未完成 ${todayUnfinished.length} + 历史逾期未闭环 ${overdueCarryoverTasks.length}`,
      line2: '到期完成率只统计今日到期任务，历史积压不并入分母',
      items: [
        { label: '今日待闭环任务', value: todayMustHandle.length, tone: 'blue', detail: '今日未完+历史逾期', detailKey: 'today-must-handle' },
        { label: '今日到期未完成', value: todayUnfinished.length, tone: 'orange', detail: '完成率分母', detailKey: 'today-unfinished' },
        { label: '逾期待督办', value: currentOverdueTasks.length, tone: 'red', detail: '超时未闭环', detailKey: 'overdue-tasks' },
        { label: '需再跟进总数', value: retryTasks.length, tone: 'orange', detail: '存量压力', detailKey: 'retry-tasks' },
        { label: '续费支付待办总数', value: expiringMembershipCount, tone: 'purple', detail: '存量压力', detailKey: 'renewal-tasks' }
      ],
      sections: [
        {
          title: '今天整体执行',
          items: [
            { label: '今日待闭环任务', value: todayMustHandle.length, tone: 'blue', detail: '今日未完+历史逾期', detailKey: 'today-must-handle' },
            { label: '今日到期', value: todayRequired.length, tone: 'blue', detail: '完成率口径', detailKey: 'today-tasks' },
            { label: '到期已完成', value: todayCompleted.length, tone: 'green', detail: '只算今日到期', detailKey: 'today-completion' },
            { label: '到期完成率', value: todayDueRateText, tone: todayDueCompletionTone, detail: hasTodayDueTasks ? '今日到期' : '暂无到期', detailKey: 'today-completion' }
          ]
        },
        {
          title: '今天最紧急',
          items: [
            { label: '逾期待督办', value: currentOverdueTasks.length, tone: 'red', detail: '超时未闭环', detailKey: 'overdue-tasks' },
            { label: '高价值待办', value: todayHighValueTasks.length, tone: 'orange', detail: '今日到期', detailKey: 'high-value-today' },
            { label: '会员到期', value: todayMembershipDueTasks.length, tone: 'purple', detail: '今日到期权益', detailKey: 'today-membership-due' },
            { label: '支付待确认', value: todayPaymentConfirmTasks.length, tone: 'blue', detail: '今日支付', detailKey: 'today-payment-confirm' }
          ]
        },
        {
          title: '存量压力',
          items: [
            { label: '需再跟进', value: retryTasks.length, tone: 'orange', detail: '历史存量', detailKey: 'retry-tasks' },
            { label: '续费支付待办', value: expiringMembershipCount, tone: 'purple', detail: '全部未完成', detailKey: 'renewal-tasks' },
            { label: '长期未互动客户', value: longInactiveCustomers.length, tone: 'red', detail: '30天以上', detailKey: 'long-inactive-customers' }
          ]
        }
      ],
      scopeNote: '今日待闭环任务 = 今日到期未完成任务 + 历史逾期未闭环任务，同一任务只算一次；到期完成率只按今日到期任务计算，不把历史存量并入分母。'
    };
  })();
  const progressVisualItems = workProgress.items.filter((item) => typeof item.value === 'number' && item.value > 0);
  const progressVisualTotal = progressVisualItems.reduce((sum, item) => sum + Number(item.value), 0);
  const completionSegments = (() => {
    if (role === 'finance') {
      const unfinished = Math.max(0, activeTodayPayments.length - todayPaymentSuccessCount);
      return [
        { label: '成功', value: todayPaymentSuccessCount, tone: 'green' },
        { label: '待处理', value: unfinished, tone: unfinished ? 'orange' : 'green' }
      ];
    }
    if (role === 'frontdesk') {
      const readyCount = visibleCustomers.filter((customer) => customer.wecomStatus === '已绑定' && customer.salesId).length;
      const notReadyCount = Math.max(0, vipCount - readyCount);
      return [
        { label: '可接待', value: readyCount, tone: 'green' },
        { label: '待补齐', value: notReadyCount, tone: notReadyCount ? 'orange' : 'green' }
      ];
    }
    if (role === 'system_admin') {
      const healthy = Math.max(0, syncLogs.length - interfaceExceptionCount);
      return [
        { label: '正常', value: healthy, tone: 'green' },
        { label: '异常', value: interfaceExceptionCount, tone: interfaceExceptionCount ? 'red' : 'green' }
      ];
    }
    return [
      { label: '到期已完成', value: todayCompleted.length, tone: 'green' },
      { label: '到期未完成', value: todayUnfinished.length, tone: todayUnfinished.length ? 'orange' : 'green' }
    ];
  })();
  const completionTotal = completionSegments.reduce((sum, item) => sum + item.value, 0);
  const completionVisualSegments = completionSegments.filter((item) => item.value > 0);
  const completionLegendSegments = completionSegments.map((item) => ({ ...item, tone: item.value > 0 ? item.tone : 'muted' }));
  const progressStateTone = workProgress.stateTone || (workProgress.percent >= 80 ? 'green' : workProgress.percent >= 50 ? 'orange' : 'red');
  const progressStateLabel = workProgress.stateLabel || (workProgress.percent >= 80 ? '正常' : workProgress.percent >= 50 ? '加速' : '优先处理');
  const progressStrokeColors: Record<string, string> = {
    green: '#039855',
    orange: '#f79009',
    red: '#b42318',
    neutral: '#d0d5dd'
  };
  const topPriorityTask = priorityTasks[0];
  const topPriorityCustomer = topPriorityTask ? customerMap.get(topPriorityTask.customerId) : undefined;
  const nextActionText = (() => {
    if (role === 'finance') {
      if (paymentPendingConfirmCount) return `先核对 ${paymentPendingConfirmCount} 笔线下支付`;
      if (paymentFailedCount) return `复核 ${paymentFailedCount} 笔支付失败`;
      return '查看本月续费与支付明细';
    }
    if (role === 'frontdesk') {
      if (allergyCustomerCount) return `先确认 ${allergyCustomerCount} 位忌口/过敏客户`;
      if (parkingNeedCount) return `提前安排 ${parkingNeedCount} 位停车需求客户`;
      return '搜索到店客户并通知专属销售';
    }
    if (role === 'system_admin') {
      if (interfaceExceptionCount) return `先处理 ${interfaceExceptionCount} 条接口异常`;
      if (crmPendingCount) return `处理 ${crmPendingCount} 个CRM待确认客户`;
      return '检查接口同步和权限配置';
    }
    if (topPriorityTask && topPriorityCustomer) return `${topPriorityCustomer.name}：${getTaskAction(topPriorityTask, topPriorityCustomer, taskContext)}`;
    return '今日待处理任务已清空';
  })();
  const prioritySortText = role === 'finance'
    ? '按财务处理紧急度排序：线下待确认、支付失败、大额订单和临近截止时间优先。这个清单不是今日完成率口径，只用于安排处理顺序。'
    : '按任务紧急度排序：老板重点、高风险、逾期、支付失败、权益到期和临近截止时间优先。这个清单包含历史存量压力，不等同于今日到期完成率口径。';
  const priorityScopeText = role === 'finance'
    ? '当前清单按财务紧急度排序，可能包含历史线下待确认、支付失败和今日支付任务，不并入左侧今日完成率。'
    : '当前清单按客户与任务风险排序，包含今日任务、历史逾期、续费/支付待办；左侧“今日待闭环任务”包含今日未完成和历史逾期未闭环，“到期完成率”只统计今日到期任务。';
  const todayActionSequence = [...todayMustHandle]
    .sort((a, b) => {
      const score = getPriorityScore(b, customerMap.get(b.customerId), taskContext) - getPriorityScore(a, customerMap.get(a.customerId), taskContext);
      return score || dayjs(a.dueAt).valueOf() - dayjs(b.dueAt).valueOf();
    });

  const renderCompactTaskWorkspace = (taskList: FollowTask[], emptyDescription: string) => {
    const list = collapseWorkbenchTasks(taskList.filter((task) => customerMap.has(task.customerId)), customerMap, taskContext);
    const visibleList = list.slice(0, isSupervisor ? 6 : 7);
    const selectedTask = list.find((task) => task.id === selectedTaskId) || list[0];
    const selectedCustomer = selectedTask ? customerMap.get(selectedTask.customerId) : undefined;
    const selectedNode = selectedTask ? taskContext.nodes.find((node) => node.id === selectedTask.nodeId) : undefined;
    const selectedMembership = selectedTask ? getTaskMembership(selectedTask, selectedCustomer, taskContext) : undefined;
    const selectedPayment = selectedTask ? getTaskPayment(selectedTask, selectedCustomer, taskContext) : undefined;

    if (!list.length || !selectedTask || !selectedCustomer) return <Empty description={emptyDescription} />;

    return (
      <div className="task-command-layout">
        <div className="compact-task-list">
          <div className="compact-task-list-head">
            <div>
              <strong>{role === 'sales' ? '当前优先客户' : '当前任务摘录'}</strong>
              <em>{role === 'sales' ? '含今日任务、历史逾期和存量压力' : '从任务总账中筛出当前最该处理的任务'}</em>
            </div>
            <Space size={8}>
              <span>{list.length > visibleList.length ? `先看前 ${visibleList.length} 个 / 共 ${list.length} 个` : `${list.length} 个`}</span>
              <Button size="small" type="link" onClick={() => navigate('/tasks')}>任务总账</Button>
            </Space>
          </div>
          {visibleList.map((task) => {
            const customer = customerMap.get(task.customerId)!;
            const tone = getTaskTone(task, customer);
            const taskDisplay = buildTaskDisplayInfo(task, customer, taskContext);
            return (
              <div
                key={task.id}
                className={`compact-task-row tone-${tone} ${selectedTask.id === task.id ? 'active' : ''}`}
                onClick={() => setSelectedTaskId(task.id)}
              >
                <div className="compact-task-customer">
                  <Space wrap size={6}>
                    <Typography.Text strong>{customer.name}</Typography.Text>
                    <CustomerValueTags customer={customer} compact />
                    <Tag color={getStatusTagColor(task.status)}>{task.status}</Tag>
                    <Tag color={task.priority === '高' ? 'red' : task.priority === '中' ? 'orange' : 'blue'}>{taskDisplay.priorityText}</Tag>
                  </Space>
                  <Typography.Paragraph className="compact-task-reason" ellipsis={{ rows: 1 }}>
                    {taskDisplay.title}
                  </Typography.Paragraph>
                </div>
                <div className="compact-task-meta">
                  <span>{getDueLabel(task)}</span>
                  <strong>{getTaskAction(task, customer, taskContext)}</strong>
                </div>
                <Button
                  size="small"
                  type={tone === 'danger' || tone === 'risk' ? 'primary' : 'default'}
                  onClick={(event) => {
                    event.stopPropagation();
                    handlePriorityTask(task);
                  }}
                >
                  {task.status === '已完成' ? '查看' : priorityActionText}
                </Button>
              </div>
            );
          })}
          {list.length > visibleList.length && (
            <div className="compact-task-more">
              已按优先级显示前 {visibleList.length} 个，完整记录在任务总账。
            </div>
          )}
        </div>

        {(() => {
          const taskDisplay = buildTaskDisplayInfo(selectedTask, selectedCustomer, taskContext);
          const detailTone = getTaskTone(selectedTask, selectedCustomer);
          return (
            <>
              <div className={`task-command-detail tone-${detailTone}`}>
                <div className="task-command-detail-head">
                  <div>
                    <Space wrap>
                      <Typography.Title level={4} style={{ margin: 0 }}>{selectedCustomer.name}</Typography.Title>
                      <CustomerValueTags customer={selectedCustomer} compact />
                      <Tag color={getStatusTagColor(selectedTask.status)}>{selectedTask.status}</Tag>
                      <Tag color={selectedTask.priority === '高' ? 'red' : selectedTask.priority === '中' ? 'orange' : 'blue'}>{taskDisplay.priorityText}</Tag>
                    </Space>
                    <div className="small-text muted">{taskDisplay.title}</div>
                  </div>
                  <Space>
                    <Button onClick={() => navigate(role === 'frontdesk' ? '/frontdesk' : `/customers/${selectedCustomer.id}`)}>
                      {role === 'frontdesk' ? '到店识别' : '客户详情'}
                    </Button>
                    <Button type="primary" onClick={() => handlePriorityTask(selectedTask)}>
                      {selectedTask.status === '已完成' ? '查看客户' : isSupervisor ? '查看并督办' : getTaskAction(selectedTask, selectedCustomer, taskContext)}
                    </Button>
                  </Space>
                </div>

                <div className="task-brief-grid">
                  <div>
                    <span>为什么跟进</span>
                    <strong>{taskDisplay.reason}</strong>
                  </div>
                  <div>
                    <span>跟进时限</span>
                    <strong>{taskDisplay.dueText}</strong>
                  </div>
                  <div>
                    <span>建议渠道</span>
                    <strong>{selectedTask.aiSuggestion?.recommendedChannel || selectedNode?.defaultChannel || '-'}</strong>
                  </div>
                </div>

                {(taskDisplay.membershipText || taskDisplay.paymentText || taskDisplay.lastRecordText) && (
                  <div className="task-explain-box workbench-task-explain">
                    {taskDisplay.membershipText && <div><span>会员权益</span><strong>{taskDisplay.membershipText}</strong></div>}
                    {taskDisplay.paymentText && <div><span>支付状态</span><strong>{taskDisplay.paymentText}</strong></div>}
                    {taskDisplay.lastRecordText && <div><span>上次记录</span><strong>{taskDisplay.lastRecordText}</strong></div>}
                  </div>
                )}
              </div>

              <div className={`task-command-insights tone-${detailTone}`}>
                <Collapse
                  bordered={false}
                  className="task-command-insights-collapse"
                  size="small"
                  items={[
                    {
                      key: 'ai-action',
                      label: (
                        <span className="task-command-insights-label">
                          <strong>AI今日行动建议</strong>
                          <em>
                            {selectedTask.aiSuggestion
                              ? `${selectedTask.aiSuggestion.confidence}% · ${selectedTask.aiSuggestion.reviewRequired ? '建议复核' : '可直接执行'} · ${selectedTask.aiSuggestion.recommendedChannel} · ${selectedTask.aiSuggestion.nextAction}`
                              : taskDisplay.lastRecordText || '先完成当前节点触达，再根据客户回复设置下一次跟进'}
                          </em>
                        </span>
                      ),
                      children: (
                        <>
                          {selectedTask.aiSuggestion ? (
                            <div className="task-ai-panel">
                              <AiSuggestionPanel suggestion={selectedTask.aiSuggestion} title="" />
                            </div>
                          ) : (
                            <div className="task-ai-line">
                              <span>AI建议</span>
                              <Typography.Paragraph ellipsis={{ rows: 2 }}>
                                {taskDisplay.lastRecordText || '先完成当前节点触达，再根据客户回复设置下一次跟进。'}
                              </Typography.Paragraph>
                            </div>
                          )}

                          <div className="task-context-strip">
                            <Tag>累计 {formatMoneyByRole(selectedCustomer.totalSpend, currentUser)}</Tag>
                            <Tag>储值 {formatStoredValueByRole(selectedCustomer.storedValueBalance, currentUser)}</Tag>
                            <Tag>券 {formatStoredCountByRole(selectedCustomer.couponCount, currentUser, '张')}</Tag>
                            {selectedMembership && <Tag color="orange">{selectedMembership.membershipName}</Tag>}
                            {selectedPayment && <Tag color={selectedPayment.paymentStatus === 'failed' ? 'red' : 'purple'}>{selectedPayment.productName} / {selectedPayment.paymentStatus}</Tag>}
                            {selectedCustomer.preference.favoriteDishes.slice(0, 2).map((dish) => <Tag key={dish}>{dish}</Tag>)}
                          </div>
                        </>
                      )
                    }
                  ]}
                />
              </div>
            </>
          );
        })()}
      </div>
    );
  };

  if (loading && !tasks.length) {
    return (
      <div className="page workbench-page">
        <div className="page-header">
          <div>
            <h1 className="page-title">{roleCopy.title}</h1>
            <div className="page-subtitle">{roleCopy.subtitle}</div>
          </div>
          <Space>
            {['boss', 'admin', 'store_manager', 'sales', 'system_admin'].includes(role) && (
              <Button onClick={() => navigate('/sales-kpi')}>查看KPI</Button>
            )}
          </Space>
        </div>
        <Card>
          <Skeleton active paragraph={{ rows: 10 }} />
        </Card>
      </div>
    );
  }

  if (loadError && !tasks.length) {
    return (
      <div className="page workbench-page">
        <div className="page-header">
          <div>
            <h1 className="page-title">{roleCopy.title}</h1>
            <div className="page-subtitle">{roleCopy.subtitle}</div>
          </div>
        </div>
        <PageErrorState error={loadError} onRetry={load} />
      </div>
    );
  }

  return (
    <div className="page workbench-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{roleCopy.title}</h1>
          <div className="page-subtitle">{roleCopy.subtitle}</div>
        </div>
        <Space>
          {isSupervisor && (
            <Popover
              placement="bottomRight"
              title="管理范围"
              content={
                <div className="manager-scope-popover">
                  <strong>逾期、续费、支付失败、高价值客户。</strong>
                  <span>进入客户作战页查看证据链，按需发起督办、转交或AI训练。</span>
                </div>
              }
              trigger="click"
            >
              <Button size="small" type="text">管理范围</Button>
            </Popover>
          )}
          {['boss', 'admin', 'store_manager', 'sales', 'system_admin'].includes(role) && (
            <Button onClick={() => navigate('/sales-kpi')}>查看KPI</Button>
          )}
          {canGenerateTasks && isBackendApiEnabled() && (
            <Button
              onClick={async () => {
                const generated = await followTaskService.generateTasks();
                message.success(`已完成任务校验，新增/确认 ${generated.length} 个服务节点任务，已有任务自动跳过`);
                await load();
              }}
            >
              校验并生成任务
            </Button>
          )}
        </Space>
      </div>

      <Card
        title={
          <div className="role-focus-title">
            <strong>{roleCopy.focusTitle}</strong>
            <span>{roleCopy.focusNote}</span>
          </div>
        }
        extra={<Tag color="blue">{roleCopy.scope}</Tag>}
        loading={loading && !tasks.length}
      >
        <div className="role-focus-grid">
          {roleFocusCards.map((item) => (
            <button className={`role-focus-card tone-${item.tone}`} key={item.title} onClick={() => setFocusDetailKey(item.key)}>
              <span>{item.title}</span>
              <i>{item.objectLabel || '统计项'}</i>
              <strong>
                {item.value}
                {item.unit && <small>{item.unit}</small>}
              </strong>
              <em>{item.desc}</em>
              <small>查看明细</small>
            </button>
          ))}
        </div>
      </Card>

      <div
        className="daily-focus-grid"
        ref={dailyFocusGridRef}
        style={{ '--daily-progress-width': `${dailyFocusSplit}%` } as CSSProperties}
      >
        <Card title={workProgress.title} className="work-progress-card" extra={<Button size="small" type="link" onClick={() => setFocusDetailKey(role === 'finance' ? 'offline-confirm' : 'today-must-handle')}>明细</Button>}>
          <div className="work-progress-compact">
            <div className="work-progress-primary">
              <Progress
                type="dashboard"
                percent={workProgress.percent}
                size={96}
                strokeColor={progressStrokeColors[progressStateTone] || '#b42318'}
                trailColor="#f2f4f7"
                format={() => workProgress.progressLabel || `${workProgress.percent}%`}
              />
              <div>
                <span className={`progress-state tone-${progressStateTone}`}>{progressStateLabel}</span>
                <strong>{workProgress.primary}</strong>
              </div>
            </div>
            <div className="completion-balance-bar" aria-label="完成与待处理占比">
              {completionVisualSegments.length ? (
                completionVisualSegments.map((item) => (
                  <span
                    className={`tone-${item.tone}`}
                    key={item.label}
                    style={{ width: `${Math.round((item.value / completionTotal) * 100)}%` }}
                    title={`${item.label} ${item.value}`}
                  />
                ))
              ) : (
                <span className="tone-muted" style={{ width: '100%' }} />
              )}
            </div>
            <div className="progress-legend progress-legend-compact">
              {completionLegendSegments.map((item) => (
                <span key={item.label}>
                  <i className={`tone-${item.tone}`} />
                  {item.label} {item.value}
                </span>
              ))}
            </div>
            {workProgress.sections ? (
              <div className="progress-section-stack">
                {workProgress.sections.map((section) => (
                  <div className="progress-section" key={section.title}>
                    <div className="progress-section-title">{section.title}</div>
                    <div className="progress-section-grid">
                      {section.items.map((item) => (
                        <button
                          key={`${section.title}-${item.label}`}
                          className={`progress-section-item tone-${item.tone}`}
                          onClick={() => setFocusDetailKey(item.detailKey)}
                          type="button"
                        >
                          <strong>{item.value}</strong>
                          <span>{item.label}</span>
                          <em>{item.detail}</em>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
                {workProgress.scopeNote && <div className="progress-scope-note">{workProgress.scopeNote}</div>}
              </div>
            ) : (
              <>
                <div className="progress-stack-bar mini-distribution">
                  {progressVisualItems.length ? (
                    progressVisualItems.map((item) => (
                      <span
                        className={`tone-${item.tone}`}
                        key={item.label}
                        style={{ width: `${Math.max(8, Math.round((Number(item.value) / progressVisualTotal) * 100))}%` }}
                      />
                    ))
                  ) : (
                    <span className="tone-green" style={{ width: '100%' }} />
                  )}
                </div>
                <div className="progress-snapshot-row">
                  {workProgress.items.slice(0, 4).map((item) => (
                    <button
                      key={`snapshot-${item.label}`}
                      className={`progress-snapshot-item tone-${item.tone}`}
                      onClick={() => setFocusDetailKey(item.detailKey)}
                      type="button"
                    >
                      <strong>{item.value}</strong>
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
            <button className="next-action-strip" type="button" onClick={() => (topPriorityTask ? handlePriorityTask(topPriorityTask) : setFocusDetailKey(role === 'finance' ? 'offline-confirm' : 'today-must-handle'))}>
              <ClockCircleOutlined />
              <span>下一步</span>
              <strong>{nextActionText}</strong>
            </button>
          </div>
        </Card>
        <button
          aria-label="调整今日执行与优先清单宽度"
          aria-valuemax={MAX_DAILY_FOCUS_SPLIT}
          aria-valuemin={MIN_DAILY_FOCUS_SPLIT}
          aria-valuenow={dailyFocusSplit}
          className="daily-focus-resizer"
          onKeyDown={handleDailyFocusResizeKeyDown}
          onPointerDown={handleDailyFocusResizeStart}
          role="separator"
          type="button"
        />
        <Card
          title={roleCopy.priorityTitle}
          extra={(shouldShowSalesTasks || role === 'finance') ? (
            <Space size={8}>
              <Button size="small" onClick={() => navigate('/tasks')}>任务总账</Button>
              <Popover content={<div className="priority-rule-popover">{prioritySortText}</div>} trigger="click">
                <Button size="small">排序规则</Button>
              </Popover>
            </Space>
          ) : <Tag color="blue">按岗位处理</Tag>}
        >
          {shouldShowSalesTasks || role === 'finance' ? (
            <Space direction="vertical" size={8} style={{ width: '100%' }}>
              <div className="priority-scope-note">{priorityScopeText}</div>
              {priorityTasks.slice(0, isSupervisor ? 6 : 7).map((task, index) => {
                const customer = customerMap.get(task.customerId);
                const taskDisplay = buildTaskDisplayInfo(task, customer, taskContext);
                const reasonTags = getPriorityReasonTags(task, customer, taskContext);
                const priorityScore = Math.round(getPriorityScore(task, customer, taskContext));
                const priorityLevel = getPriorityLevel(priorityScore);
                const priorityPercent = Math.min(100, Math.max(12, Math.round(priorityScore / 3)));
                const visibleReasonTags = reasonTags.slice(0, 3);
                return (
                  <div className={`priority-row tone-${getTaskTone(task, customer)}`} key={task.id}>
                    <span className="flow-index">{index + 1}</span>
                    <div className="priority-main">
                      <div className="priority-headline">
                        <Space wrap size={6}>
                          <Typography.Text strong>{customer?.name}</Typography.Text>
                          {customer && <CustomerValueTags customer={customer} compact />}
                          <Tag color={isTaskPastDue(task, now) ? 'red' : renewalNodeIds.includes(task.nodeId) ? 'orange' : 'blue'}>{getTaskAction(task, customer, taskContext)}</Tag>
                        </Space>
                        <span>{taskDisplay.dueText}</span>
                      </div>
                      <div className="priority-summary">
                        <span>{taskDisplay.title}</span>
                      </div>
                      <div className="priority-score-rail">
                        <i style={{ width: `${priorityPercent}%` }} />
                      </div>
                      <div className="priority-evidence">
                        {visibleReasonTags.length ? visibleReasonTags.map((item) => <Tag color={item.color} key={item.label}>{item.label}</Tag>) : <Tag>常规跟进</Tag>}
                        {(reasonTags.length > visibleReasonTags.length || taskDisplay.reason) && (
                          <Popover
                            content={
                              <Space direction="vertical" size={4}>
                                <Typography.Text strong>优先级依据</Typography.Text>
                                <Tag color={priorityLevel.color}>{priorityLevel.label}优先级：{priorityLevel.caption}</Tag>
                                <span className="small-text muted">{taskDisplay.reason}</span>
                                <span className="small-text muted">该优先级只决定任务排序，不计入销售KPI或AI跟进评估分。</span>
                                {reasonTags.map((item) => <Tag color={item.color} key={`detail-${item.label}`}>{item.label}</Tag>)}
                              </Space>
                            }
                            trigger="click"
                          >
                            <Button size="small" type="link">证据</Button>
                          </Popover>
                        )}
                      </div>
                    </div>
                    <div className={`priority-score-pill priority-level-${priorityLevel.tone}`}>
                      <strong>{priorityLevel.label}</strong>
                      <span>{priorityLevel.caption}</span>
                    </div>
                    <Button size="small" type="primary" onClick={() => handlePriorityTask(task)}>
                      {priorityActionText}
                    </Button>
                  </div>
                );
              })}
            </Space>
          ) : (
            <div className="role-empty-action">
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={role === 'frontdesk' ? '前台只处理到店接待，不处理销售跟进任务' : '系统管理员优先处理接口和权限配置'} />
              <Button type="primary" onClick={() => navigate(role === 'frontdesk' ? '/frontdesk' : '/integrations')}>
                {role === 'frontdesk' ? '进入到店识别' : '进入接口总览'}
              </Button>
            </div>
          )}
        </Card>
      </div>

      <Collapse
        className="workbench-more-metrics"
        size="small"
        items={[
          {
            key: 'metrics',
            label: '更多运营指标',
            children: (
              <div className="metric-grid">
                {metrics.map((metric) => (
                  <MetricCard key={metric.title} {...metric} />
                ))}
              </div>
            )
          }
        ]}
      />

      {shouldShowSalesTasks ? (
        <Tabs
          items={[
          {
            key: 'battle',
            label: '任务分拣',
            children:
              (
                <Space direction="vertical" size={16} style={{ width: '100%' }}>
                  <Card
                    title={
                      <div className="work-mode-title">
                        <strong>今天按任务类型分拣</strong>
                        <span>只统计未取消的服务任务；每个任务只进入一个分类。客户数量、订单数量请看上方“今日关注总览”。</span>
                      </div>
                    }
                    extra={<Tag color="blue">每项都是任务数</Tag>}
                  >
                    <div className="work-mode-grid">
                      {workModes.map((mode) => {
                        const list = visibleTasks.filter((task) => task.status !== '已取消' && getExclusiveWorkModeKey(task, customerMap.get(task.customerId)) === mode.key);
                        const overdueCount = list.filter((task) => isTaskPastDue(task, now)).length;
                        const completedCount = list.filter((task) => task.status === '已完成').length;
                        const completionRate = list.length ? Math.round((completedCount / list.length) * 100) : 0;
                        return (
                          <button
                            key={mode.key}
                            className={`work-mode-card ${activeMode === mode.key ? 'active' : ''}`}
                            onClick={() => setActiveMode(mode.key)}
                          >
                            <span>{mode.title}</span>
                            <strong>
                              {list.length}
                              <small>{mode.unit}</small>
                            </strong>
                            <p>{mode.desc}</p>
                            <small className="work-mode-object">统计对象：{mode.unit}</small>
                            <div className="work-mode-mini-bar">
                              <i style={{ width: `${completionRate}%` }} />
                            </div>
                            <em>完成 {completionRate}%</em>
                            {overdueCount > 0 && <Tag color="red">{overdueCount} 逾期</Tag>}
                          </button>
                        );
                      })}
                    </div>
                  </Card>
                  {renderCompactTaskWorkspace(modeFiltered, '当前作战分类暂无任务')}
                </Space>
              )
          },
          {
            key: 'nodes',
            label: '按节点查看',
            children: (
              <Space direction="vertical" size={16} style={{ width: '100%' }}>
                <Card
                  title="服务节点明细"
                  extra={
                    <Space wrap>
                      <Tag color="red">红字=逾期数量</Tag>
                      <Tag color="blue">进度条=该节点完成率</Tag>
                      <Tag color="orange">橙框=当前选中节点</Tag>
                    </Space>
                  }
                >
                  <div className="node-timeline">
                    {nodeTimeline.map((node) => (
                      <button
                        key={node.nodeId || node.status}
                        className={`node-timeline-item ${active === (node.nodeId || node.status) ? 'active' : ''}`}
                        onClick={() => setActive(node.nodeId || node.status || '')}
                      >
                        <span>{node.label}</span>
                        <strong>{node.count}</strong>
                        <Progress percent={node.count ? Math.round((node.completed / node.count) * 100) : 0} size="small" showInfo={false} strokeColor="#b42318" />
                        {node.overdue > 0 && <em>{node.overdue}逾期</em>}
                      </button>
                    ))}
                  </div>
                  <Segmented
                    className="node-segmented"
                    value={active}
                    onChange={(value) => setActive(String(value))}
                    options={nodeGroups.map((group) => ({
                      label: (
                        <span>
                          {group.label}
                          <b className="node-count">
                            {
                              visibleTasks.filter((task) =>
                                group.nodeId ? task.nodeId === group.nodeId : task.status === group.status
                              ).length
                            }
                          </b>
                        </span>
                      ),
                      value: group.nodeId || group.status || ''
                    }))}
                  />
                </Card>
                {renderCompactTaskWorkspace(filtered, '当前节点暂无任务')}
              </Space>
            )
          },
          {
            key: 'flow',
            label: '今日动作顺序',
            children: (
              <div className="workbench-flow">
                {todayActionSequence.slice(0, 8).map((task, index) => {
                  const customer = customerMap.get(task.customerId);
                  const taskDisplay = buildTaskDisplayInfo(task, customer, taskContext);
                  return (
                    <div key={task.id} className="flow-item">
                      <span className="flow-index">{index + 1}</span>
                      <Typography.Text strong>{customer?.name}</Typography.Text>
                      <span>{taskDisplay.title} · {getTaskAction(task, customer, taskContext)}</span>
                      <Tag>{task.status}</Tag>
                    </div>
                  );
                })}
                {!todayActionSequence.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="今日待处理任务已完成" />}
              </div>
            )
          }
          ]}
        />
      ) : (
        <Card title={role === 'finance' ? '财务处理入口' : role === 'frontdesk' ? '接待处理入口' : '系统处理入口'}>
          <Space wrap>
            {role === 'finance' && (
              <>
                <Button type="primary" onClick={() => navigate('/membership-payments')}>核对支付与续费</Button>
                <Button onClick={() => navigate('/pos-sync')}>查看POS导入</Button>
                <Button onClick={() => navigate('/reports')}>查看财务报表</Button>
              </>
            )}
            {role === 'frontdesk' && (
              <Button type="primary" onClick={() => navigate('/frontdesk')}>搜索到店客户</Button>
            )}
            {role === 'system_admin' && (
              <>
                <Button type="primary" onClick={() => navigate('/integrations')}>查看接口状态</Button>
                <Button onClick={() => navigate('/stores-users')}>管理员工与权限</Button>
                <Button onClick={() => navigate('/system')}>系统配置</Button>
              </>
            )}
          </Space>
        </Card>
      )}

      <FollowUpDrawer
        open={Boolean(drawerTask)}
        task={drawerTask}
        customer={drawerTask ? customerMap.get(drawerTask.customerId) : null}
        onClose={() => setDrawerTask(null)}
        onSaved={load}
      />

      <Modal
        title={focusDetail?.title || '明细'}
        open={Boolean(focusDetail)}
        onCancel={() => setFocusDetailKey(undefined)}
        width={760}
        footer={[
          <Button key="close" onClick={() => setFocusDetailKey(undefined)}>关闭</Button>,
          <Button
            key="route"
            type="primary"
            disabled={!focusDetail}
            onClick={() => {
              if (focusDetail) {
                setFocusDetailKey(undefined);
                navigate(focusDetail.route);
              }
            }}
          >
            查看完整页面
          </Button>
        ]}
      >
        {focusDetail?.rows.length ? (
          <div className="focus-detail-list">
            {focusDetail.rows.map((row) => (
              <button
                key={row.id}
                className="focus-detail-row"
                onClick={() => {
                  if (row.route) {
                    setFocusDetailKey(undefined);
                    navigate(row.route);
                  }
                }}
              >
                <div>
                  <strong>{row.primary}</strong>
                  <span>{row.secondary}</span>
                </div>
                <Space wrap size={6}>
                  {row.tags?.map((tag) => <Tag key={`${row.id}-${tag.label}`} color={tag.color}>{tag.label}</Tag>)}
                </Space>
              </button>
            ))}
          </div>
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前没有明细数据" />
        )}
      </Modal>
    </div>
  );
}
