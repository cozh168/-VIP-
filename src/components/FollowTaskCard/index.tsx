import { ClockCircleOutlined, CreditCardOutlined, MessageOutlined, MoreOutlined, PhoneOutlined, UserOutlined } from '@ant-design/icons';
import { Button, Card, Collapse, Dropdown, Space, Tag, Tooltip, Typography, message } from 'antd';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore';
import { Customer, FollowTask } from '../../types';
import { FollowTaskContextData } from '../../services/followTaskContextService';
import { ApiRequestError } from '../../services/apiClient';
import { dataGovernanceService } from '../../services/dataGovernanceService';
import { paymentService } from '../../services/paymentService';
import { smsService } from '../../services/smsService';
import { relativeText } from '../../utils/date';
import { canViewPaymentLink, formatMoneyByRole, formatStoredCountByRole, formatStoredValueByRole } from '../../utils/fieldAccess';
import { buildTaskDisplayInfo, formatTaskDue } from '../../utils/taskDisplay';
import CustomerValueTags from '../CustomerValueTags';
import StatusBadge from '../StatusBadge';
import './FollowTaskCard.less';

interface FollowTaskCardProps {
  task: FollowTask;
  customer: Customer;
  context?: FollowTaskContextData;
  onFollow?: (task: FollowTask) => void;
  readonly?: boolean;
}

export default function FollowTaskCard({ task, customer, context, onFollow, readonly = false }: FollowTaskCardProps) {
  const navigate = useNavigate();
  const currentUser = useAuthStore((state) => state.currentUser);
  const node = context?.nodes.find((item) => item.id === task.nodeId);
  const membership = task.membershipId ? context?.memberships.find((item) => item.id === task.membershipId) : context?.memberships.find((item) => item.customerId === customer.id);
  const payment = task.paymentOrderId ? context?.payments.find((item) => item.id === task.paymentOrderId) : context?.payments.find((item) => item.customerId === customer.id && item.paymentStatus === 'pending');
  const completed = task.status === '已完成';
  const overdue = task.status === '已逾期';
  const isRenewalTask = Boolean(task.membershipId || task.paymentOrderId || ['会员到期', '权益到期', '券包到期', '支付提醒', '短信补充联系', '储值维护'].includes(node?.type || ''));
  const taskDisplay = buildTaskDisplayInfo(task, customer, context);

  const createPayment = async () => {
    if (!membership) {
      message.warning('该客户暂无可续费会员权益');
      return;
    }
    const order = await paymentService.createPaymentOrder({
      customerId: customer.id,
      membershipId: membership.id,
      productName: membership.membershipName,
      amount: customer.isEnterprise ? 3999 : customer.totalSpend > 80000 ? 1999 : 999
    });
    message[order ? 'success' : 'warning'](order ? '已创建支付订单，支付链接可在续费记录中查看' : '当前角色不可创建支付订单');
  };

  const sendSms = async () => {
    const content = task.aiSuggestion?.recommendedScript || `${customer.name}您好，这是一条老友批萨会员权益服务提醒。`;
    const result = await smsService.sendSmsMessage({ customerId: customer.id, taskId: task.id, templateId: task.smsTemplateId, content });
    message[result?.record.status === 'sent' ? 'success' : 'warning'](result?.validation.reason || '短信已处理');
  };

  const copyLink = async () => {
    if (!payment) {
      message.warning('当前任务暂无支付订单');
      return;
    }
    if (!canViewPaymentLink(currentUser)) {
      message.warning('当前角色不可复制支付链接');
      return;
    }
    try {
      const governedCopy = await dataGovernanceService.copyPaymentLink(payment.id);
      const link = governedCopy?.value || payment.paymentUrl;
      if (!link) {
        message.warning('当前任务暂无支付链接');
        return;
      }
      await navigator.clipboard?.writeText(link);
      message.success(governedCopy ? '支付链接已复制，并写入审计记录' : '支付链接已复制');
    } catch (error) {
      if (error instanceof ApiRequestError) message.warning(error.message || '复制支付链接被权限策略拦截');
      else message.error('复制支付链接失败');
    }
  };

  const primaryAction = isRenewalTask
    ? payment?.paymentStatus === 'failed'
      ? { label: '重新协助', icon: <CreditCardOutlined />, onClick: () => onFollow?.(task) }
      : payment?.paymentStatus === 'pending'
        ? { label: '提醒支付', icon: <MessageOutlined />, onClick: sendSms }
        : { label: '生成续费方案', icon: <CreditCardOutlined />, onClick: payment ? () => onFollow?.(task) : createPayment }
    : { label: '写跟进', icon: <MessageOutlined />, onClick: () => onFollow?.(task) };
  const moreItems = [
    { key: 'detail', label: '查看客户', icon: <UserOutlined /> },
    { key: 'call', label: '登记电话', icon: <PhoneOutlined /> },
    ...(isRenewalTask
      ? [
          { key: 'pay', label: '创建支付订单', icon: <CreditCardOutlined /> },
          { key: 'copy', label: '复制支付链接' },
          { key: 'sms', label: '发送短信' }
        ]
      : [])
  ];
  return (
    <Card
      size="small"
      className={`task-card ${completed ? 'task-card-completed' : ''} ${overdue ? 'task-card-overdue' : ''}`}
      title={
        <Space wrap>
          <Typography.Text strong>{customer.name}</Typography.Text>
          <CustomerValueTags customer={customer} compact />
          <StatusBadge status={task.status} />
        </Space>
      }
      extra={completed && <div className="complete-stamp">已完成</div>}
    >
      <Space direction="vertical" size={10} style={{ width: '100%' }}>
        <div className="task-meta-grid">
          <div>
            <span className="task-meta-label">任务</span>
            <strong>{taskDisplay.title}</strong>
          </div>
          <div>
            <span className="task-meta-label">推荐动作</span>
            <strong>{primaryAction.label}</strong>
          </div>
          <div>
            <span className="task-meta-label">跟进时限</span>
            <strong><ClockCircleOutlined /> {formatTaskDue(task)}</strong>
          </div>
          <div>
            <span className="task-meta-label">优先级</span>
            <Tag color={task.priority === '高' ? 'red' : task.priority === '中' ? 'orange' : 'blue'}>{taskDisplay.priorityText}</Tag>
          </div>
        </div>
        <div className="task-explain-box">
          <div>
            <span>为什么要跟进</span>
            <strong>{taskDisplay.reason}</strong>
          </div>
          {taskDisplay.membershipText && (
            <div>
              <span>会员权益</span>
              <strong>{taskDisplay.membershipText}</strong>
            </div>
          )}
          {taskDisplay.lastRecordText && (
            <div>
              <span>上次记录</span>
              <strong>{taskDisplay.lastRecordText}</strong>
            </div>
          )}
        </div>
        <Tooltip title={task.aiSuggestion?.riskJudgement}>
          <Typography.Paragraph className="small-text task-next-action" ellipsis={{ rows: 2 }}>
            {task.aiSuggestion?.renewalSuggestion || task.aiSuggestion?.smsSuggestion || task.aiSuggestion?.nextAction || taskDisplay.lastRecordText || relativeText(customer.wecomAddedAt)}
          </Typography.Paragraph>
        </Tooltip>
        <Collapse
          ghost
          size="small"
          items={[
            {
              key: 'detail',
              label: '展开客户与支付细节',
              children: (
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  <div className="task-meta-grid">
                    <div>
                      <span className="task-meta-label">累计消费</span>
                      <strong>{formatMoneyByRole(customer.totalSpend, currentUser)}</strong>
                    </div>
                    <div>
                      <span className="task-meta-label">储值/券</span>
                      <strong>{formatStoredValueByRole(customer.storedValueBalance, currentUser)} / {formatStoredCountByRole(customer.couponCount, currentUser, '张')}</strong>
                    </div>
                    <div>
                      <span className="task-meta-label">权益</span>
                      <strong>{membership?.membershipName || task.recommendedRenewalPlan || '-'}</strong>
                    </div>
                    <div>
                      <span className="task-meta-label">支付</span>
                      <Tag color={payment?.paymentStatus === 'failed' ? 'red' : payment?.paymentStatus === 'success' ? 'green' : 'orange'}>
                        {payment?.paymentStatus || task.paymentStatus || '未创建'}
                      </Tag>
                    </div>
                  </div>
                  <Space wrap>
                    <Tag>{customer.preference.seatPreference}</Tag>
                    {customer.preference.favoriteDishes.slice(0, 2).map((dish) => (
                      <Tag key={dish}>{dish}</Tag>
                    ))}
                    {customer.riskLevel !== '低风险' && <StatusBadge status={customer.riskLevel} />}
                  </Space>
                </Space>
              )
            }
          ]}
        />
        {readonly ? (
          <Button size="small" onClick={() => navigate(`/customers/${customer.id}`)}>查看客户</Button>
        ) : (
          <Space wrap>
            <Button size="small" type="primary" icon={primaryAction.icon} onClick={primaryAction.onClick}>
              {primaryAction.label}
            </Button>
            <Dropdown
              menu={{
                items: moreItems,
                onClick: async ({ key }) => {
                  if (key === 'detail') navigate(`/customers/${customer.id}`);
                  if (key === 'call') onFollow?.(task);
                  if (key === 'pay') await createPayment();
                  if (key === 'copy') await copyLink();
                  if (key === 'sms') await sendSms();
                }
              }}
            >
              <Button size="small" icon={<MoreOutlined />}>更多</Button>
            </Dropdown>
          </Space>
        )}
      </Space>
    </Card>
  );
}
