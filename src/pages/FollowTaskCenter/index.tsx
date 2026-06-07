import { ReloadOutlined } from '@ant-design/icons';
import { Alert, Badge, Button, Card, Empty, Input, Modal, Select, Skeleton, Space, Table, Tabs, Tag, Typography, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import CustomerValueTags from '../../components/CustomerValueTags';
import FollowTaskCard from '../../components/FollowTaskCard';
import FollowUpDrawer from '../../components/FollowUpDrawer';
import PageErrorState from '../../components/PageErrorState';
import StatusBadge from '../../components/StatusBadge';
import { FollowTaskContextData, followTaskContextService } from '../../services/followTaskContextService';
import { isBackendApiEnabled } from '../../services/apiClient';
import { followTaskService } from '../../services/followTaskService';
import { customerService } from '../../services/customerService';
import { useAuthStore } from '../../store/authStore';
import { Customer, FollowTask, FollowTaskStatus, ManagerTaskAction } from '../../types';
import { hasPermission } from '../../utils/permissions';
import { buildTaskDisplayInfo, formatPriority } from '../../utils/taskDisplay';
import './FollowTaskCenter.less';

const statuses: FollowTaskStatus[] = ['待跟进', '已完成', '已逾期', '需再跟进', '无回应', '客户拒绝', '已取消', '等待客户回复', '等待店长处理'];
const managerActions: ManagerTaskAction[] = ['督办销售', '退回销售处理', '店长已处理', '取消任务'];

type TaskBusinessCategory = 'all' | 'today' | 'overdue' | 'renewalPayment' | 'communication' | 'waiting' | 'future' | 'closed';
type BoardStage = 'pending' | 'processing' | 'retry' | 'waiting' | 'done';

const businessCategories: Array<{ key: TaskBusinessCategory; label: string; desc: string }> = [
  { key: 'all', label: '全部任务', desc: '完整任务台账' },
  { key: 'today', label: '今日到期待办', desc: '今天到期且未完成' },
  { key: 'overdue', label: '逾期未闭环', desc: '超时未完成' },
  { key: 'renewalPayment', label: '续费与支付', desc: '会员/权益/支付' },
  { key: 'communication', label: '互动证据任务', desc: '企微/短信/电话/TicNote' },
  { key: 'waiting', label: '等待协同', desc: '等客户/店长/财务' },
  { key: 'future', label: '未来计划', desc: '明天以后' },
  { key: 'closed', label: '已闭环/关闭', desc: '完成和取消' }
];

const boardStages: Array<{ key: BoardStage; title: string; desc: string }> = [
  { key: 'pending', title: '待处理', desc: '还未开始' },
  { key: 'processing', title: '处理中', desc: '今天推进' },
  { key: 'retry', title: '需再跟进', desc: '需要二次触达' },
  { key: 'waiting', title: '等待协同', desc: '等客户/店长/财务' },
  { key: 'done', title: '已完成', desc: '已闭环或关闭' }
];

function isRenewalPaymentTask(task: FollowTask, context: FollowTaskContextData) {
  const node = context.nodes.find((item) => item.id === task.nodeId);
  return Boolean(
    task.membershipId ||
    task.paymentOrderId ||
    task.paymentStatus ||
    ['会员到期', '权益到期', '券包到期', '支付提醒', '储值维护'].includes(node?.type || '')
  );
}

function isCommunicationTask(task: FollowTask, context: FollowTaskContextData) {
  const node = context.nodes.find((item) => item.id === task.nodeId);
  return Boolean(
    ['node-sms-no-reply', 'node-ticnote-next', 'node-day-1', 'node-day-7', 'node-day-10', 'node-manual'].includes(task.nodeId) ||
    ['企微添加', '长期未跟进', 'TicNote下次跟进', '手动任务'].includes(node?.type || '') ||
    /企微|短信|电话|TicNote|跟进/.test(`${task.source || ''}${task.aiSuggestion?.recommendedChannel || ''}`)
  );
}

function matchBusinessCategory(task: FollowTask, category: TaskBusinessCategory, context: FollowTaskContextData) {
  if (category === 'all') return true;
  if (category === 'today') return dayjs(task.dueAt).isSame(dayjs(), 'day') && !['已完成', '已取消'].includes(task.status);
  if (category === 'overdue') return task.status === '已逾期' || dayjs(task.dueAt).isBefore(dayjs(), 'day');
  if (category === 'renewalPayment') return isRenewalPaymentTask(task, context);
  if (category === 'communication') return isCommunicationTask(task, context);
  if (category === 'waiting') return ['等待客户回复', '等待店长处理'].includes(task.status) || task.paymentStatus === 'offline_pending_confirm';
  if (category === 'future') return dayjs(task.dueAt).isAfter(dayjs(), 'day') && !['已完成', '已取消'].includes(task.status);
  if (category === 'closed') return ['已完成', '已取消'].includes(task.status);
  return true;
}

function getBoardStage(task: FollowTask): BoardStage {
  if (['已完成', '已取消'].includes(task.status)) return 'done';
  if (task.status === '需再跟进' || task.status === '无回应') return 'retry';
  if (['等待客户回复', '等待店长处理'].includes(task.status) || task.paymentStatus === 'offline_pending_confirm') return 'waiting';
  if (task.status === '待跟进' || task.status === '已逾期') return 'pending';
  return 'processing';
}

export default function FollowTaskCenter() {
  const navigate = useNavigate();
  const currentUser = useAuthStore((state) => state.currentUser);
  const [tasks, setTasks] = useState<FollowTask[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [taskContext, setTaskContext] = useState<FollowTaskContextData>({ nodes: [], memberships: [], payments: [], stores: [], users: [] });
  const [category, setCategory] = useState<TaskBusinessCategory>('all');
  const [status, setStatus] = useState<FollowTaskStatus>();
  const [nodeId, setNodeId] = useState<string>();
  const [keyword, setKeyword] = useState('');
  const [drawerTask, setDrawerTask] = useState<FollowTask | null>(null);
  const [managerTask, setManagerTask] = useState<FollowTask | null>(null);
  const [managerAction, setManagerAction] = useState<ManagerTaskAction>('督办销售');
  const [managerReason, setManagerReason] = useState('');
  const [managerNextDueAt, setManagerNextDueAt] = useState('');
  const [managerSubmitting, setManagerSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [taskTotal, setTaskTotal] = useState(0);
  const backendApiEnabled = isBackendApiEnabled();

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    setTasks([]);
    setCustomers([]);
    try {
      const taskQuery = {
        status,
        nodeId,
        keyword: keyword.trim() || undefined
      };
      const [taskList, customerList, contextData] = await Promise.all([
        followTaskService.getTasks(taskQuery),
        customerService.getCustomers(),
        followTaskContextService.getFollowTaskContext()
      ]);
      setTasks(taskList);
      setTaskTotal(taskList.length);
      setCustomers(customerList);
      setTaskContext(contextData);
    } catch (error) {
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [currentUser?.id, status, nodeId, keyword, backendApiEnabled]);

  const customerMap = useMemo(() => new Map(customers.map((customer) => [customer.id, customer])), [customers]);
  const nodeMap = useMemo(() => new Map(taskContext.nodes.map((node) => [node.id, node])), [taskContext.nodes]);
  const membershipMap = useMemo(() => new Map(taskContext.memberships.map((item) => [item.id, item])), [taskContext.memberships]);
  const paymentMap = useMemo(() => new Map(taskContext.payments.map((item) => [item.id, item])), [taskContext.payments]);
  const storeMap = useMemo(() => new Map(taskContext.stores.map((store) => [store.id, store])), [taskContext.stores]);
  const userMap = useMemo(() => new Map(taskContext.users.map((user) => [user.id, user])), [taskContext.users]);
  const canWriteFollow = hasPermission(currentUser, 'write_follow');
  const isSupervisor = Boolean(currentUser && ['boss', 'admin', 'store_manager', 'system_admin'].includes(currentUser.role));
  const canGenerateTasks = isSupervisor;
  const searchedTasks = tasks
    .filter((task) => !status || task.status === status)
    .filter((task) => !nodeId || task.nodeId === nodeId)
    .filter((task) => {
      const customer = customerMap.get(task.customerId);
      return !keyword || customer?.name.includes(keyword) || customer?.phone.includes(keyword);
    });
  const categoryCounts = useMemo(() => {
    return businessCategories.reduce<Record<TaskBusinessCategory, number>>((result, item) => {
      result[item.key] = searchedTasks.filter((task) => matchBusinessCategory(task, item.key, taskContext)).length;
      return result;
    }, {} as Record<TaskBusinessCategory, number>);
  }, [searchedTasks, taskContext]);
  const filtered = searchedTasks.filter((task) => matchBusinessCategory(task, category, taskContext));
  const groupedTasks = useMemo(() => {
    return boardStages.reduce<Record<BoardStage, FollowTask[]>>((result, stage) => {
      result[stage.key] = filtered.filter((task) => getBoardStage(task) === stage.key);
      return result;
    }, {} as Record<BoardStage, FollowTask[]>);
  }, [filtered]);

  const openManagerAction = (task: FollowTask) => {
    setManagerTask(task);
    setManagerAction(task.status === '等待店长处理' ? '店长已处理' : '督办销售');
    setManagerReason(task.status === '等待店长处理' ? '店长已查看客户证据链并完成异常处理' : '任务已逾期或存在风险，需要责任销售今天完成闭环');
    setManagerNextDueAt('');
  };

  const submitManagerAction = async () => {
    if (!managerTask) return;
    if (managerReason.trim().length < 8) {
      message.warning('请填写至少8个字的处理原因');
      return;
    }
    setManagerSubmitting(true);
    try {
      await followTaskService.handleManagerAction(managerTask.id, {
        action: managerAction,
        reason: managerReason,
        nextDueAt: managerNextDueAt || undefined
      });
      message.success('已写入任务处理记录和审计');
      setManagerTask(null);
      await load();
    } catch (error) {
      message.warning(error instanceof Error ? error.message : '处理失败，请检查任务状态');
    } finally {
      setManagerSubmitting(false);
    }
  };

  const columns: ColumnsType<FollowTask> = [
    {
      title: '客户',
      width: 220,
      fixed: 'left',
      render: (_, record) => {
        const customer = customerMap.get(record.customerId);
        return customer ? (
          <Space direction="vertical" size={2}>
            <Button type="link" style={{ padding: 0 }} onClick={() => navigate(`/customers/${customer.id}`)}>
              {customer.name}
            </Button>
            <Space>
              <CustomerValueTags customer={customer} compact />
              <StatusBadge status={customer.riskLevel} />
            </Space>
          </Space>
        ) : (
          '-'
        );
      }
    },
    {
      title: '任务与节点',
      width: 380,
      render: (_, record) => {
        const customer = customerMap.get(record.customerId);
        const display = buildTaskDisplayInfo(record, customer, taskContext);
        const nodeName = nodeMap.get(record.nodeId)?.name || '未匹配节点';
        return (
          <Space direction="vertical" size={2}>
            <Space wrap size={6}>
              <Typography.Text strong>{display.title}</Typography.Text>
              <Tag>{nodeName}</Tag>
            </Space>
            <Typography.Paragraph className="small-text muted" ellipsis={{ rows: 2 }} style={{ margin: 0 }}>
              {display.reason}
            </Typography.Paragraph>
            {display.lastRecordText && (
              <Typography.Paragraph className="small-text muted" ellipsis={{ rows: 1 }} style={{ margin: 0 }}>
                {display.lastRecordText}
              </Typography.Paragraph>
            )}
          </Space>
        );
      }
    },
    {
      title: '续费/支付',
      width: 220,
      render: (_, record) => {
        const customer = customerMap.get(record.customerId);
        const membership = record.membershipId ? membershipMap.get(record.membershipId) : taskContext.memberships.find((item) => customer && item.customerId === customer.id);
        const payment = record.paymentOrderId ? paymentMap.get(record.paymentOrderId) : taskContext.payments.find((item) => customer && item.customerId === customer.id && ['pending', 'failed', 'offline_pending_confirm'].includes(item.paymentStatus));
        return membership || payment ? (
          <Space direction="vertical" size={2}>
            <Tag color="orange">{membership?.membershipName || record.recommendedRenewalPlan}</Tag>
            {payment && <Tag color={payment.paymentStatus === 'failed' ? 'red' : payment.paymentStatus === 'success' ? 'green' : 'purple'}>{payment.paymentStatus}</Tag>}
          </Space>
        ) : '-';
      }
    },
    {
      title: '跟进时限',
      width: 150,
      dataIndex: 'dueAt',
      sorter: (a, b) => dayjs(a.dueAt).valueOf() - dayjs(b.dueAt).valueOf(),
      render: (_, record) => buildTaskDisplayInfo(record, customerMap.get(record.customerId), taskContext).dueText
    },
    {
      title: '责任人',
      width: 160,
      render: (_, record) => (
        <Space direction="vertical" size={2}>
          <Typography.Text>{userMap.get(record.assignedSalesId)?.name || '未分配'}</Typography.Text>
          <span className="small-text muted">{storeMap.get(record.storeId)?.name || '-'}</span>
        </Space>
      )
    },
    {
      title: '状态',
      width: 150,
      dataIndex: 'status',
      render: (_, record) => (
        <Space direction="vertical" size={4}>
          <StatusBadge status={record.status} />
          <Tag color={record.priority === '高' ? 'red' : record.priority === '中' ? 'orange' : 'blue'}>{formatPriority(record.priority)}</Tag>
        </Space>
      )
    },
    {
      title: '操作',
      width: 220,
      fixed: 'right',
      render: (_, record) => (
        <div className="task-ledger-actions">
          {canWriteFollow && (
            <Button size="small" onClick={() => setDrawerTask(record)}>
              写跟进
            </Button>
          )}
          <Button size="small" onClick={() => navigate(`/customers/${record.customerId}`)}>
            客户详情
          </Button>
          {isSupervisor && !['已完成', '已取消'].includes(record.status) && (
            <Button size="small" type={record.status === '等待店长处理' ? 'primary' : 'default'} onClick={() => openManagerAction(record)}>
              督办处理
            </Button>
          )}
        </div>
      )
    }
  ];

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">任务总账</h1>
          <div className="page-subtitle">完整任务台账，用于查询、筛选、追踪和复盘；今天先处理什么请看今日工作台。</div>
        </div>
        {canGenerateTasks && backendApiEnabled && (
          <Button
            icon={<ReloadOutlined />}
            onClick={async () => {
              const generated = await followTaskService.generateTasks();
              message.success(`已按当前数据范围完成任务校验，新增/确认 ${generated.length} 个任务，已有任务自动跳过`);
              await load();
            }}
          >
            校验并生成任务
          </Button>
        )}
      </div>
      <Card>
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          {backendApiEnabled && taskTotal > 0 ? <Alert showIcon type="info" message={`当前筛选共 ${taskTotal} 条任务，已完整加载。`} /> : null}
          <div className="task-category-grid">
            {businessCategories.map((item) => (
              <button
                className={`task-category-card ${category === item.key ? 'active' : ''}`}
                key={item.key}
                type="button"
                onClick={() => setCategory(item.key)}
              >
                <span>{item.label}</span>
                <strong>{categoryCounts[item.key] || 0}</strong>
                <em>{item.desc}</em>
              </button>
            ))}
          </div>
          <Space wrap className="toolbar">
            <Input.Search placeholder="按客户姓名或手机号查任务" allowClear onSearch={setKeyword} style={{ width: 240 }} />
            <Select allowClear placeholder="任务状态" style={{ width: 160 }} options={statuses.map((item) => ({ label: item, value: item }))} onChange={setStatus} />
            <Select allowClear placeholder="服务节点" style={{ width: 220 }} options={taskContext.nodes.map((item) => ({ label: item.name, value: item.id }))} onChange={setNodeId} />
          </Space>
        </Space>
      </Card>
      {loading && !tasks.length ? <Card><Skeleton active paragraph={{ rows: 8 }} /></Card> : null}
      {loadError && !tasks.length ? <PageErrorState error={loadError} onRetry={load} /> : null}
      {!loading && !loadError && <Tabs
        items={[
          {
            key: 'table',
            label: '任务表格',
            children: (
              <Table
                rowKey="id"
                columns={columns}
                dataSource={filtered}
                loading={loading}
                pagination={{ pageSize: 10, showSizeChanger: true }}
                tableLayout="fixed"
                scroll={{ x: 1300 }}
                className="task-ledger-table"
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前筛选条件下没有任务记录；今日行动请回到今日工作台查看。" /> }}
              />
            )
          },
          {
            key: 'board',
            label: '任务看板',
            children: (
              <div className="task-board-stage-grid">
                {boardStages.map((stage) => (
                  <div className="task-board-stage" key={stage.key}>
                    <div className="task-board-stage-head">
                      <div>
                        <strong>{stage.title}</strong>
                        <span>{stage.desc}</span>
                      </div>
                      <Badge count={groupedTasks[stage.key].length} overflowCount={99} />
                    </div>
                    <div className="task-board-stage-body">
                      {groupedTasks[stage.key].length ? groupedTasks[stage.key].map((task) => {
                        const customer = customerMap.get(task.customerId);
                        return customer ? <FollowTaskCard key={task.id} task={task} customer={customer} context={taskContext} onFollow={setDrawerTask} readonly={!canWriteFollow} /> : null;
                      }) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="该阶段暂无任务记录" />}
                    </div>
                  </div>
                ))}
              </div>
            )
          }
        ]}
      />}
      <FollowUpDrawer open={Boolean(drawerTask)} task={drawerTask} customer={drawerTask ? customerMap.get(drawerTask.customerId) : null} onClose={() => setDrawerTask(null)} onSaved={load} />
      <Modal
        title="店长/管理处理"
        open={Boolean(managerTask)}
        onCancel={() => setManagerTask(null)}
        onOk={submitManagerAction}
        confirmLoading={managerSubmitting}
        okText="确认处理"
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Select
            value={managerAction}
            options={managerActions.map((item) => ({ label: item, value: item }))}
            onChange={setManagerAction}
            style={{ width: '100%' }}
          />
          <Input.TextArea
            rows={4}
            value={managerReason}
            onChange={(event) => setManagerReason(event.target.value)}
            placeholder="填写督办、退回、处理或取消的具体原因"
          />
          <Input
            value={managerNextDueAt}
            onChange={(event) => setManagerNextDueAt(event.target.value)}
            placeholder="可选：重新指定截止时间，如 2026-06-01 18:00:00"
          />
        </Space>
      </Modal>
    </div>
  );
}
