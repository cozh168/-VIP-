import { CheckCircleOutlined, ReloadOutlined, RobotOutlined, UserSwitchOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Descriptions, Empty, Input, List, Progress, Select, Skeleton, Space, Tag, Typography, message } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import MetricCard from '../../components/MetricCard';
import StatusBadge from '../../components/StatusBadge';
import VipLevelTag from '../../components/VipLevelTag';
import { assignmentService } from '../../services/assignmentService';
import { storeService } from '../../services/storeService';
import { userService } from '../../services/userService';
import { useAuthStore } from '../../store/authStore';
import { AssignmentQueueType, CustomerAssignmentCandidate, Store, User } from '../../types';
import './CustomerAssignmentCenter.less';

const queueTypes: AssignmentQueueType[] = ['待分配VIP', '新增VIP待承接', '销售转交承接', '高风险重新分配建议', '续费重新分配建议'];

const queueColor: Record<AssignmentQueueType, string> = {
  待分配VIP: 'red',
  新增VIP待承接: 'blue',
  高风险重新分配建议: 'volcano',
  续费重新分配建议: 'gold',
  销售转交承接: 'purple'
};

const isReassignmentQueue = (type: AssignmentQueueType) =>
  type === '高风险重新分配建议' || type === '续费重新分配建议' || type === '销售转交承接';

export default function CustomerAssignmentCenter() {
  const navigate = useNavigate();
  const currentUser = useAuthStore((state) => state.currentUser);
  const [loading, setLoading] = useState(true);
  const [candidates, setCandidates] = useState<CustomerAssignmentCandidate[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [selectedSalesId, setSelectedSalesId] = useState<string>();
  const [keyword, setKeyword] = useState('');
  const [queueType, setQueueType] = useState<AssignmentQueueType>();
  const [storeId, setStoreId] = useState<string>();

  const load = async () => {
    setLoading(true);
    const [list, storeList, userList] = await Promise.all([
      assignmentService.getAssignmentCandidates(),
      storeService.getStores(),
      userService.getUsers()
    ]);
    setCandidates(list);
    setStores(storeList);
    setUsers(userList);
    setSelectedId((current) => (list.some((item) => item.id === current) ? current : list[0]?.id));
    setLoading(false);
  };

  useEffect(() => {
    void load();
  }, [currentUser?.id]);

  const selected = useMemo(
    () => candidates.find((item) => item.id === selectedId) || candidates[0],
    [candidates, selectedId]
  );

  useEffect(() => {
    setSelectedSalesId(selected?.recommendedSalesId);
  }, [selected?.id, selected?.recommendedSalesId]);

  const filtered = useMemo(
    () =>
      candidates
        .filter((item) => !keyword || item.customerName.includes(keyword))
        .filter((item) => !queueType || item.queueType === queueType)
        .filter((item) => !storeId || item.storeId === storeId),
    [candidates, keyword, queueType, storeId]
  );

  const summary = useMemo(
    () => ({
      waiting: candidates.length,
      unassigned: candidates.filter((item) => item.queueType === '待分配VIP').length,
      newVip: candidates.filter((item) => item.queueType === '新增VIP待承接').length,
      reassignment: candidates.filter((item) => item.queueType === '高风险重新分配建议' || item.queueType === '续费重新分配建议').length,
      aiHighMatch: candidates.filter((item) => (item.recommendations[0]?.matchScore || 0) >= 80).length
    }),
    [candidates]
  );

  const salesOptions = users
    .filter((user) => user.role === 'sales' && user.status === '在职')
    .filter((user) => currentUser?.role !== 'store_manager' || user.storeId === currentUser.storeId)
    .map((user) => ({ label: `${user.name} / ${stores.find((store) => store.id === user.storeId)?.name}`, value: user.id }));

  const confirmAssignment = async () => {
    if (!selected || !selectedSalesId) {
      message.warning('请选择要承接的销售');
      return;
    }
    const targetSales = users.find((user) => user.id === selectedSalesId);
    const result = await assignmentService.confirmAssignment({
      customerId: selected.customerId,
      salesId: selectedSalesId,
      source: selectedSalesId === selected.recommendedSalesId ? 'AI推荐' : '店长手动',
      reason: `${selected.assignmentReason} 店长确认由${targetSales?.name || '销售'}承接。`
    });
    if (!result) {
      message.warning('当前角色无权分配，或目标销售不可承接该客户');
      return;
    }
    message.success(isReassignmentQueue(selected.queueType) ? '已完成接管，并生成销售承接任务' : '已完成分配/承接确认，并生成销售承接任务');
    await load();
  };

  if (loading) {
    return (
      <div className="page">
        <Card>
          <Skeleton active paragraph={{ rows: 12 }} />
        </Card>
      </div>
    );
  }

  return (
    <div className="page assignment-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">客户分配与承接</h1>
          <div className="page-subtitle">VIP客户先分配专属销售，再进入后续服务节点；高风险和续费只做换人接管建议。</div>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={load}>
            刷新推荐
          </Button>
          <Button type="primary" icon={<RobotOutlined />} onClick={() => navigate('/ai-assistant')}>
            问AI助手
          </Button>
        </Space>
      </div>

      <div className="metric-grid">
        <MetricCard title="待确认分配" value={summary.waiting} trend="down" />
        <MetricCard title="待分配VIP" value={summary.unassigned} trend="down" />
        <MetricCard title="新增VIP承接" value={summary.newVip} trend="up" />
        <MetricCard title="换人接管建议" value={summary.reassignment} trend="down" />
        <MetricCard title="AI高匹配" value={summary.aiHighMatch} trend="up" />
      </div>

      <Card>
        <Space wrap className="toolbar">
          <Input.Search placeholder="搜索客户" allowClear style={{ width: 240 }} onSearch={setKeyword} onChange={(event) => setKeyword(event.target.value)} />
          <Select
            allowClear
            placeholder="队列类型"
            style={{ width: 180 }}
            options={queueTypes.map((item) => ({ label: item, value: item }))}
            onChange={setQueueType}
          />
          <Select
            allowClear
            placeholder="门店"
            style={{ width: 220 }}
            options={stores.map((store) => ({ label: store.name, value: store.id }))}
            onChange={setStoreId}
          />
        </Space>
      </Card>

      <div className="assignment-layout">
        <Card title="待分配队列" className="assignment-table-card" extra={<Tag>{filtered.length} 个</Tag>}>
          {filtered.length ? (
            <div className="assignment-queue-list">
              {filtered.map((record) => {
                const best = record.recommendations[0];
                return (
                  <div
                    className={`assignment-queue-item ${record.id === selected?.id ? 'active' : ''}`}
                    key={record.id}
                    onClick={() => setSelectedId(record.id)}
                  >
                    <div className="assignment-queue-main">
                      <div className="assignment-queue-head">
                        <Space size={6} wrap>
                          <Typography.Text strong>{record.customerName}</Typography.Text>
                          <VipLevelTag level={record.vipLevel} />
                          <StatusBadge status={record.riskLevel} />
                          <Tag color={queueColor[record.queueType]}>{record.queueType}</Tag>
                        </Space>
                        <strong>{record.customerValue.toLocaleString()} 元</strong>
                      </div>
                      <Typography.Paragraph className="assignment-queue-reason" ellipsis={{ rows: 2 }}>
                        {record.assignmentReason}
                      </Typography.Paragraph>
                      <div className="assignment-queue-meta">
                        <span>{stores.find((store) => store.id === record.storeId)?.name}</span>
                        <span>当前：{record.currentSalesName || '未分配'}{record.currentSalesStatus === '停用' ? ' / 已停用' : ''}</span>
                        <span>推荐：{best ? `${best.salesName} ${best.matchScore}分` : '暂无可用销售'}</span>
                      </div>
                    </div>
                    <div className="assignment-queue-actions">
                      <Button size="small" onClick={(event) => { event.stopPropagation(); navigate(`/customers/${record.customerId}`); }}>
                        客户
                      </Button>
                      <Button
                        size="small"
                        type="primary"
                        icon={<UserSwitchOutlined />}
                        disabled={!record.recommendedSalesId}
                        onClick={async (event) => {
                          event.stopPropagation();
                          setSelectedId(record.id);
                          setSelectedSalesId(record.recommendedSalesId);
                          const result = await assignmentService.confirmAssignment({
                            customerId: record.customerId,
                            salesId: record.recommendedSalesId!,
                            source: 'AI推荐',
                            reason: `${record.assignmentReason} AI建议由${best?.salesName || '销售'}承接。`
                          });
                          if (!result) {
                            message.warning('当前角色无权分配，或目标销售不可承接该客户');
                            return;
                          }
                          message.success(isReassignmentQueue(record.queueType) ? '已按AI建议完成接管，并生成销售承接任务' : '已按AI推荐完成分配/承接确认，并生成销售承接任务');
                          await load();
                        }}
                      >
                        按AI分配
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <Empty description="暂无待分配客户" />
          )}
        </Card>

        <Card
          title={selected ? `${selected.customerName} · 分配建议` : '分配建议'}
          extra={selected ? <Tag color={queueColor[selected.queueType]}>{selected.queueType}</Tag> : undefined}
          className="assignment-detail-card"
        >
          {selected ? (
            <Space direction="vertical" size={14} style={{ width: '100%' }}>
              <Descriptions size="small" column={1}>
                <Descriptions.Item label="门店">{stores.find((store) => store.id === selected.storeId)?.name}</Descriptions.Item>
                <Descriptions.Item label="当前销售">
                  {selected.currentSalesName || '未分配'}
                  {selected.currentSalesStatus === '停用' ? <Tag color="red">已停用</Tag> : null}
                </Descriptions.Item>
                <Descriptions.Item label="客户价值">{selected.customerValue.toLocaleString()} 元</Descriptions.Item>
              </Descriptions>

              <Alert
                type={isReassignmentQueue(selected.queueType) ? 'warning' : 'info'}
                showIcon
                message={isReassignmentQueue(selected.queueType) ? 'AI接管建议' : 'AI分配依据'}
                description={selected.aiSummary}
              />

              <Space wrap>
                {selected.riskFlags.map((flag) => (
                  <Tag key={flag}>{flag}</Tag>
                ))}
              </Space>

              <List
                dataSource={selected.recommendations}
                locale={{ emptyText: '暂无可推荐销售' }}
                renderItem={(item) => (
                  <List.Item className={item.salesId === selectedSalesId ? 'recommendation-item active' : 'recommendation-item'}>
                    <Space direction="vertical" size={8} style={{ width: '100%' }}>
                      <div className="recommendation-head">
                        <Space>
                          <Typography.Text strong>{item.salesName}</Typography.Text>
                          <Tag color={item.matchScore >= 80 ? 'green' : item.matchScore >= 70 ? 'blue' : 'orange'}>{item.matchScore}分</Tag>
                        </Space>
                        <Button size="small" type={item.salesId === selectedSalesId ? 'primary' : 'default'} onClick={() => setSelectedSalesId(item.salesId)}>
                          选择
                        </Button>
                      </div>
                      <Progress percent={item.matchScore} size="small" showInfo={false} />
                      <div className="assignment-mini-grid">
                        <span>客户 {item.customerCount}</span>
                        <span>待办 {item.activeTaskCount}</span>
                        <span>逾期 {item.overdueTaskCount}</span>
                      </div>
                      <Typography.Paragraph className="small-text muted" ellipsis={{ rows: 2 }}>
                        {item.reasons.join('；')}
                      </Typography.Paragraph>
                      {item.warnings.length ? (
                        <Space wrap size={4}>
                          {item.warnings.map((warning) => (
                            <Tag color="orange" key={warning}>
                              {warning}
                            </Tag>
                          ))}
                        </Space>
                      ) : null}
                    </Space>
                  </List.Item>
                )}
              />

              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <Typography.Text strong>{isReassignmentQueue(selected.queueType) ? '最终接管销售' : '最终承接销售'}</Typography.Text>
                <Select
                  showSearch
                  optionFilterProp="label"
                  value={selectedSalesId}
                  placeholder="选择销售"
                  options={salesOptions}
                  onChange={setSelectedSalesId}
                />
              </Space>

              <Button type="primary" block icon={<CheckCircleOutlined />} disabled={!selectedSalesId} onClick={confirmAssignment}>
                {isReassignmentQueue(selected.queueType) ? '确认接管并生成承接任务' : '确认分配/承接并生成任务'}
              </Button>
            </Space>
          ) : (
            <Empty description="暂无待分配客户" />
          )}
        </Card>
      </div>
    </div>
  );
}
