import { CreditCardOutlined, LinkOutlined, MessageOutlined, ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Descriptions, Input, Modal, QRCode, Select, Skeleton, Space, Table, Tabs, Tag, Typography, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import CustomerValueTags from '../../components/CustomerValueTags';
import MetricCard from '../../components/MetricCard';
import PageErrorState from '../../components/PageErrorState';
import { ApiRequestError } from '../../services/apiClient';
import { listCustomersForLookup } from '../../services/lookupService';
import { dataGovernanceService } from '../../services/dataGovernanceService';
import { membershipService } from '../../services/membershipService';
import { paymentService } from '../../services/paymentService';
import { storeService } from '../../services/storeService';
import { userService } from '../../services/userService';
import { useAuthStore } from '../../store/authStore';
import { Customer, Membership, PaymentOrder, Store, User } from '../../types';
import { formatDateTime } from '../../utils/date';
import { canSendCustomerMessage, canViewPaymentLink, formatMoneyByRole, formatPaymentLinkByRole, formatStoredCountByRole, formatStoredValueByRole } from '../../utils/fieldAccess';
import { getMembershipDaysLeft, getMembershipStatusText, getPaymentStatusText } from '../../utils/membership';
import './MembershipPaymentCenter.less';

interface MembershipRow {
  membership: Membership;
  customer?: Customer;
  latestPayment?: PaymentOrder;
}

const paymentColor: Record<string, string> = {
  pending: 'orange',
  processing: 'blue',
  success: 'green',
  failed: 'red',
  offline_pending_confirm: 'purple',
  cancelled: 'default'
};

const actionablePaymentStatuses: PaymentOrder['paymentStatus'][] = ['pending', 'processing', 'failed', 'offline_pending_confirm'];
const recreatablePaymentStatuses: PaymentOrder['paymentStatus'][] = ['cancelled', 'closed', 'refunded', 'partial_refunded'];

export default function MembershipPaymentCenter() {
  const currentUser = useAuthStore((state) => state.currentUser);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [payments, setPayments] = useState<PaymentOrder[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [keyword, setKeyword] = useState('');
  const [storeId, setStoreId] = useState<string>();
  const [paymentStatus, setPaymentStatus] = useState<string>();
  const [previewOrder, setPreviewOrder] = useState<PaymentOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [membershipList, paymentList, customerList, storeList, userList] = await Promise.all([
        membershipService.getMemberships(),
        paymentService.getPaymentRecords(),
        listCustomersForLookup(),
        storeService.getStores(),
        userService.getUsers()
      ]);
      setMemberships([...membershipList]);
      setPayments([...paymentList]);
      setCustomers(customerList);
      setStores(storeList);
      setUsers(userList);
    } catch (error) {
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const rows = useMemo<MembershipRow[]>(
    () =>
      memberships
        .map((membership) => ({
          membership,
          customer: customers.find((customer) => customer.id === membership.customerId),
          latestPayment: payments
            .filter((payment) => payment.membershipId === membership.id)
            .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf())[0]
        }))
        .filter((row) => !storeId || row.membership.storeId === storeId)
        .filter((row) => !paymentStatus || row.latestPayment?.paymentStatus === paymentStatus)
        .filter((row) => !keyword || row.customer?.name.includes(keyword) || row.customer?.phone.includes(keyword) || row.membership.membershipName.includes(keyword)),
    [customers, keyword, memberships, paymentStatus, payments, storeId]
  );

  const metricMemberships = rows.map((row) => row.membership);
  const metricCustomerIds = new Set(rows.map((row) => row.membership.customerId));
  const metricMembershipIds = new Set(rows.map((row) => row.membership.id));
  const metricPayments = payments.filter((item) => metricCustomerIds.has(item.customerId) && (!item.membershipId || metricMembershipIds.has(item.membershipId)));
  const expiring = metricMemberships.filter((item) => {
    const left = getMembershipDaysLeft(item);
    return left !== undefined && left >= 0 && left <= 30;
  });
  const expired = metricMemberships.filter((item) => getMembershipDaysLeft(item)! < 0 && item.status !== 'renewed');
  const successThisMonth = metricPayments.filter((item) => item.paymentStatus === 'success' && item.paidAt && dayjs(item.paidAt).isSame(dayjs(), 'month'));
  const pendingConfirm = metricPayments.filter((item) => item.paymentStatus === 'offline_pending_confirm');
  const failed = metricPayments.filter((item) => item.paymentStatus === 'failed');
  const successMembershipIds = new Set(metricPayments.filter((item) => item.paymentStatus === 'success' && item.membershipId).map((item) => item.membershipId));
  const renewalRate = metricMemberships.length ? Math.round((successMembershipIds.size / metricMemberships.length) * 100) : 0;
  const role = currentUser?.role;
  const canCreatePayment = Boolean(role && ['boss', 'admin', 'store_manager', 'sales', 'system_admin'].includes(role));
  const canSendLink = canSendCustomerMessage(currentUser);
  const canViewLink = canViewPaymentLink(currentUser);

  const copyPaymentLink = async (order: PaymentOrder) => {
    if (!canViewLink) {
      message.warning('当前角色不可复制支付链接');
      return;
    }
    try {
      const governedCopy = await dataGovernanceService.copyPaymentLink(order.id);
      const link = governedCopy?.value || order.paymentUrl;
      if (!link) {
        message.warning('该支付订单没有可复制的线上支付链接');
        return;
      }
      await navigator.clipboard?.writeText(link);
      message.success(governedCopy ? '支付链接已复制，并写入审计记录' : '支付链接已复制');
    } catch (error) {
      if (error instanceof ApiRequestError) message.warning(error.message || '复制支付链接被权限策略拦截');
      else message.error('复制支付链接失败');
    }
  };
  const canConfirmPayment = Boolean(role && ['boss', 'admin', 'finance', 'system_admin'].includes(role));
  const canGenerateRenewalTasks = Boolean(role && ['boss', 'admin', 'store_manager', 'system_admin'].includes(role));

  const createOrder = async (membership: Membership) => {
    const activeOrder = payments.find((order) => order.membershipId === membership.id && actionablePaymentStatuses.includes(order.paymentStatus));
    if (activeOrder) {
      setPreviewOrder(activeOrder);
      message.info('该客户已有未完成支付订单，已打开现有支付链接');
      return;
    }
    const customer = customers.find((item) => item.id === membership.customerId);
    const order = await paymentService.createPaymentOrder({
      customerId: membership.customerId,
      membershipId: membership.id,
      productName: membership.membershipName,
      amount: customer?.isEnterprise ? 3999 : customer?.totalSpend && customer.totalSpend > 80000 ? 1999 : 999,
      paymentChannel: 'wecom_payment_link'
    });
    if (order) {
      message.success('已创建续费支付订单并写入客户时间线');
      setPreviewOrder(order);
      await load();
    } else {
      message.warning('当前角色不可为该客户创建支付订单');
    }
  };

  const paymentColumns: ColumnsType<PaymentOrder> = [
    { title: '订单号', dataIndex: 'id' },
    { title: '客户', dataIndex: 'customerId', render: (value) => customers.find((customer) => customer.id === value)?.name },
    { title: '产品', dataIndex: 'productName' },
    { title: '金额', dataIndex: 'actualAmount', render: (value) => formatMoneyByRole(value, currentUser) },
    { title: '渠道', dataIndex: 'paymentChannel' },
    { title: '状态', dataIndex: 'paymentStatus', render: (value) => <Tag color={paymentColor[value]}>{getPaymentStatusText(value)}</Tag> },
    { title: '创建时间', dataIndex: 'createdAt', render: formatDateTime },
    {
      title: '操作',
      render: (_, record) => (
        <Space>
          <Button size="small" onClick={() => setPreviewOrder(record)}>查看</Button>
          {record.paymentStatus === 'offline_pending_confirm' && (
            <Button size="small" type="primary" disabled={!canConfirmPayment} onClick={async () => { const result = await paymentService.confirmOfflinePayment(record.id); message[result ? 'success' : 'warning'](result ? '财务已确认线下支付' : '当前角色不可确认线下支付'); await load(); }}>
              财务确认
            </Button>
          )}
          {record.paymentStatus === 'failed' && (
            <Button size="small" disabled={!canCreatePayment} onClick={async () => { const result = await paymentService.retryPaymentOrder(record.id); message[result ? 'success' : 'warning'](result ? '已重新发起支付' : '当前角色不可重新发起支付'); await load(); }}>
              重新发起
            </Button>
          )}
          {record.paymentStatus === 'pending' && (
            <Button size="small" danger disabled={!canCreatePayment} onClick={async () => { const result = await paymentService.cancelPaymentOrder(record.id); message[result ? 'success' : 'warning'](result ? '支付订单已取消' : '当前角色不可取消支付订单'); await load(); }}>
              取消
            </Button>
          )}
        </Space>
      )
    }
  ];

  const renderPaymentActions = (row: MembershipRow) => (
    <Space wrap>
      {canCreatePayment && (!row.latestPayment || recreatablePaymentStatuses.includes(row.latestPayment.paymentStatus)) && row.membership.status !== 'renewed' && (
        <Button size="small" icon={<CreditCardOutlined />} onClick={() => createOrder(row.membership)}>
          创建支付
        </Button>
      )}
      {row.latestPayment && (
        <>
          <Button size="small" icon={<LinkOutlined />} onClick={() => setPreviewOrder(row.latestPayment!)}>
            {canViewLink ? '链接/二维码' : '支付状态'}
          </Button>
          {canSendLink && actionablePaymentStatuses.includes(row.latestPayment.paymentStatus) && (
            <>
              <Button size="small" onClick={async () => { const result = await paymentService.sendPaymentLinkByWecom(row.latestPayment!.id); message[result ? 'success' : 'warning'](result ? '已通过企微发送支付链接' : '当前角色不可发送支付链接'); await load(); }}>
                发企微
              </Button>
              <Button size="small" onClick={async () => { const result = await paymentService.sendPaymentLinkBySms(row.latestPayment!.id); message[result?.record.status === 'sent' ? 'success' : 'warning'](result?.validation.reason || '短信已处理'); await load(); }}>
                发短信
              </Button>
            </>
          )}
          {canConfirmPayment && ['pending', 'processing', 'offline_pending_confirm'].includes(row.latestPayment.paymentStatus) && (
            row.latestPayment.paymentStatus === 'offline_pending_confirm' ? (
              <Button size="small" onClick={async () => { const result = await paymentService.confirmOfflinePayment(row.latestPayment!.id); message[result ? 'success' : 'warning'](result ? '财务已确认线下支付' : '当前角色不可确认线下支付'); await load(); }}>
                财务确认
              </Button>
            ) : (
              <Button size="small" onClick={async () => { const status = await paymentService.queryPaymentStatus(row.latestPayment!.id); message.info(`当前支付状态：${status ? getPaymentStatusText(status) : '未查询到订单'}`); }}>
                查询状态
              </Button>
            )
          )}
          {row.latestPayment.paymentStatus === 'success' && <Tag color="green">已完成续费</Tag>}
        </>
      )}
    </Space>
  );

  const renderMembershipQueue = () => (
    <div className="membership-renewal-list">
      {rows.map((row) => {
        const daysLeft = getMembershipDaysLeft(row.membership);
        const urgent = daysLeft !== undefined && daysLeft <= 7;
        const expiredRow = daysLeft !== undefined && daysLeft < 0;
        const paymentTone = row.latestPayment?.paymentStatus === 'failed' ? 'failed' : row.latestPayment?.paymentStatus === 'offline_pending_confirm' ? 'offline' : row.latestPayment?.paymentStatus === 'success' ? 'success' : 'pending';
        return (
          <Card
            key={row.membership.id}
            className={`membership-renewal-card tone-${expiredRow ? 'expired' : urgent ? 'urgent' : paymentTone}`}
            onClick={() => row.latestPayment && setPreviewOrder(row.latestPayment)}
          >
            <div className="membership-renewal-head">
              <Space wrap size={8}>
                <Typography.Text strong>{row.customer?.name}</Typography.Text>
                {row.customer ? <CustomerValueTags customer={row.customer} compact /> : <Tag>{row.membership.vipLevel}</Tag>}
                <Tag color={expiredRow ? 'red' : urgent ? 'orange' : 'green'}>
                  {daysLeft !== undefined ? (daysLeft >= 0 ? `剩余 ${daysLeft} 天` : `已到期 ${Math.abs(daysLeft)} 天`) : getMembershipStatusText(row.membership.status)}
                </Tag>
              </Space>
              {row.latestPayment ? (
                <Tag color={paymentColor[row.latestPayment.paymentStatus]}>{getPaymentStatusText(row.latestPayment.paymentStatus)}</Tag>
              ) : (
                <Tag>未创建支付</Tag>
              )}
            </div>
            <div className="membership-renewal-main">
              <div>
                <span>权益</span>
                <strong>{row.membership.membershipName}</strong>
              </div>
              <div>
                <span>到期</span>
                <strong>{formatDateTime(row.membership.expireAt)}</strong>
              </div>
              <div>
                <span>销售</span>
                <strong>{users.find((user) => user.id === row.membership.assignedSalesId)?.name || '-'}</strong>
              </div>
              <div>
                <span>价值</span>
                <strong>{formatMoneyByRole(row.customer?.totalSpend, currentUser)}</strong>
              </div>
            </div>
            <div className="membership-renewal-foot">
              <Space wrap size={6}>
                <Tag>{stores.find((store) => store.id === row.membership.storeId)?.name}</Tag>
                <Tag>储值 {formatStoredValueByRole(row.customer?.storedValueBalance, currentUser)}</Tag>
                <Tag>券包 {formatStoredCountByRole(row.customer?.couponCount, currentUser, '张')}</Tag>
              </Space>
              <div onClick={(event) => event.stopPropagation()}>
                {renderPaymentActions(row)}
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );

  if ((loading && !memberships.length) || (loadError && !memberships.length)) {
    return (
      <div className="page membership-payment-page">
        <div className="page-header">
          <div>
            <h1 className="page-title">会员续费</h1>
            <div className="page-subtitle">会员到期、支付链接、线下确认、续费记录。</div>
          </div>
        </div>
        {loading ? <Card><Skeleton active paragraph={{ rows: 8 }} /></Card> : <PageErrorState error={loadError} onRetry={load} />}
      </div>
    );
  }

  return (
    <div className="page membership-payment-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">会员续费</h1>
          <div className="page-subtitle">会员到期、支付链接、线下确认、续费记录。</div>
        </div>
        {canGenerateRenewalTasks && (
          <Button icon={<ReloadOutlined />} onClick={async () => { const generated = await membershipService.generateMembershipExpiryTasks(); message.success(`已按当前数据范围生成${generated.length}个会员到期任务`); }}>
            生成到期任务
          </Button>
        )}
      </div>

      <div className="metric-grid">
        <MetricCard title="即将到期会员数" value={expiring.length} trend="down" />
        <MetricCard title="已到期未续费" value={expired.length} trend="down" />
        <MetricCard title="本月续费成功" value={successThisMonth.length} trend="up" />
        <MetricCard title="本月续费金额" value={formatMoneyByRole(successThisMonth.reduce((sum, item) => sum + item.actualAmount, 0), currentUser)} trend="up" />
        <MetricCard title="支付待确认" value={pendingConfirm.length} trend="flat" />
        <MetricCard title="支付失败数" value={failed.length} trend="down" />
        <MetricCard title="续费率" value={`${renewalRate}%`} trend="up" />
        <MetricCard title="高价值未续费" value={rows.filter((row) => expired.some((item) => item.id === row.membership.id) && (row.customer?.totalSpend || 0) > 50000).length} trend="down" />
      </div>

      <Card>
        <Space wrap className="toolbar">
          <Input.Search placeholder="客户/手机号/权益名称" allowClear onSearch={setKeyword} onChange={(event) => setKeyword(event.target.value)} style={{ width: 260 }} />
          <Select allowClear placeholder="门店" style={{ width: 220 }} options={stores.map((store) => ({ label: store.name, value: store.id }))} onChange={setStoreId} />
          <Select
            allowClear
            placeholder="支付状态"
            style={{ width: 180 }}
            options={['pending', 'success', 'failed', 'offline_pending_confirm'].map((value) => ({ label: getPaymentStatusText(value as PaymentOrder['paymentStatus']), value }))}
            onChange={setPaymentStatus}
          />
        </Space>
      </Card>

      <Tabs
        items={[
          { key: 'memberships', label: '续费处理队列', children: renderMembershipQueue() },
          { key: 'payments', label: '支付与续费记录', children: <Table rowKey="id" columns={paymentColumns} dataSource={metricPayments} scroll={{ x: 1200 }} /> },
          {
            key: 'finance',
            label: '财务待确认',
            children: <Table rowKey="id" columns={paymentColumns} dataSource={metricPayments.filter((item) => item.paymentStatus === 'offline_pending_confirm')} />
          }
        ]}
      />

      <Modal title={canViewLink ? '支付链接与二维码' : '支付订单状态'} open={Boolean(previewOrder)} onCancel={() => setPreviewOrder(null)} footer={null} width={620}>
        {previewOrder && (
          <Space direction="vertical" style={{ width: '100%' }}>
            <Descriptions size="small" bordered column={1}>
              <Descriptions.Item label="客户">{customers.find((customer) => customer.id === previewOrder.customerId)?.name}</Descriptions.Item>
              <Descriptions.Item label="续费产品">{previewOrder.productName}</Descriptions.Item>
              <Descriptions.Item label="金额">{formatMoneyByRole(previewOrder.actualAmount, currentUser)}</Descriptions.Item>
              <Descriptions.Item label="链接">{formatPaymentLinkByRole(previewOrder.paymentUrl, currentUser)}</Descriptions.Item>
              <Descriptions.Item label="截止时间">{formatDateTime(previewOrder.expiredAt)}</Descriptions.Item>
            </Descriptions>
            {canViewLink ? (
              <QRCode value={previewOrder.paymentUrl || previewOrder.id} />
            ) : (
              <Alert
                showIcon
                type="info"
                message="当前角色只可核对支付状态和金额"
                description="支付链接和二维码由负责客户触达的销售发送，避免管理、财务角色绕过销售服务流程。"
              />
            )}
            <Space>
              <Button disabled={!canViewLink} onClick={() => copyPaymentLink(previewOrder)}>复制支付链接</Button>
              {canSendLink && (
                <>
                  <Button icon={<MessageOutlined />} onClick={async () => { const result = await paymentService.sendPaymentLinkByWecom(previewOrder.id); message[result ? 'success' : 'warning'](result ? '已发送企微支付链接' : '当前角色不可发送支付链接'); await load(); }}>发送企微</Button>
                  <Button onClick={async () => { const result = await paymentService.sendPaymentLinkBySms(previewOrder.id); message[result?.record.status === 'sent' ? 'success' : 'warning'](result?.validation.reason || '短信已处理'); await load(); }}>发送短信</Button>
                </>
              )}
            </Space>
          </Space>
        )}
      </Modal>
    </div>
  );
}
