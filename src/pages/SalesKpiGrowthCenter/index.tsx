import { Alert, Button, Card, List, Progress, Skeleton, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import MetricCard from '../../components/MetricCard';
import { listCustomersForLookup } from '../../services/lookupService';
import { salesKpiService } from '../../services/salesKpiService';
import { useAuthStore } from '../../store/authStore';
import { Customer, CustomizedTrainingTask, SalesKpiMetricSnapshot, SalesKpiSnapshot } from '../../types';
import { formatMoneyByRole } from '../../utils/fieldAccess';
import { formatPriority } from '../../utils/taskDisplay';
import { getCustomerValueSummary } from '../../utils/vip';
import './SalesKpiGrowthCenter.less';

type KpiSummary = Awaited<ReturnType<typeof salesKpiService.getKpiSummary>>;

const riskColor: Record<SalesKpiSnapshot['riskLevel'], string> = {
  达标: 'green',
  预警: 'orange',
  危险: 'red'
};

const metricStatusColor: Record<SalesKpiMetricSnapshot['status'], string> = {
  达标: 'green',
  预警: 'orange',
  未达标: 'red'
};

export default function SalesKpiGrowthCenter() {
  const navigate = useNavigate();
  const currentUser = useAuthStore((state) => state.currentUser);
  const [summary, setSummary] = useState<KpiSummary | null>(null);
  const [snapshots, setSnapshots] = useState<SalesKpiSnapshot[]>([]);
  const [trainingTasks, setTrainingTasks] = useState<CustomizedTrainingTask[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selectedSalesId, setSelectedSalesId] = useState<string>();
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    setSummary(null);
    setSnapshots([]);
    setTrainingTasks([]);
    const [summaryData, snapshotData, trainingData, customerList] = await Promise.all([
      salesKpiService.getKpiSummary(currentUser),
      salesKpiService.getSalesKpiSnapshots(currentUser),
      salesKpiService.getCustomizedTrainingTasks(currentUser),
      listCustomersForLookup()
    ]);
    setSummary(summaryData);
    setSnapshots(snapshotData);
    setTrainingTasks(trainingData);
    setCustomers(customerList);
    setSelectedSalesId((current) => snapshotData.some((item) => item.salesId === current) ? current : snapshotData[0]?.salesId);
    setLoading(false);
  };

  useEffect(() => {
    void load();
  }, [currentUser?.id]);

  const selected = useMemo(
    () => snapshots.find((item) => item.salesId === selectedSalesId) || snapshots[0],
    [snapshots, selectedSalesId]
  );
  const selectedTrainingTasks = trainingTasks.filter((item) => item.salesId === selected?.salesId);
  const dangerSnapshots = snapshots.filter((item) => item.riskLevel === '危险');
  const warningSnapshots = snapshots.filter((item) => item.riskLevel === '预警');
  const canOpenAiCoach = Boolean(currentUser && ['boss', 'admin', 'store_manager', 'system_admin'].includes(currentUser.role));
  const actionPlan = selected
    ? [
        `今天先补齐 ${selected.topGaps[0]?.label || '最低达成指标'}，不要平均用力。`,
        selected.focusCustomerIds.length ? `优先处理 ${selected.focusCustomerIds.slice(0, 3).map((id) => customers.find((customer) => customer.id === id)?.name).filter(Boolean).join('、')}。` : '暂无重点客户，先检查任务池。',
        selectedTrainingTasks[0] ? `安排一次「${selectedTrainingTasks[0].title}」AI训练。` : '暂不需要新增训练，复盘已完成跟进记录。'
      ]
    : [];

  const columns: ColumnsType<SalesKpiSnapshot> = [
    {
      title: '销售',
      width: 150,
      render: (_, record) => (
        <Space direction="vertical" size={2}>
          <Typography.Text strong>{record.salesName}</Typography.Text>
          <span className="small-text muted">{record.storeName}</span>
        </Space>
      )
    },
    {
      title: 'KPI总分',
      width: 150,
      render: (_, record) => <Progress percent={record.totalScore} size="small" status={record.totalScore < 75 ? 'exception' : 'normal'} />
    },
    {
      title: '预计月底',
      width: 130,
      render: (_, record) => `${record.projectedCompletionRate}%`
    },
    {
      title: '状态',
      width: 90,
      render: (_, record) => <Tag color={riskColor[record.riskLevel]}>{record.riskLevel}</Tag>
    },
    {
      title: '最大差距',
      render: (_, record) => (
        <Space wrap>
          {record.topGaps.slice(0, 3).map((metric) => (
            <Tag color={metricStatusColor[metric.status]} key={metric.key}>
              {metric.label} 差{metric.gap}{metric.unit}
            </Tag>
          ))}
        </Space>
      )
    },
    {
      title: '操作',
      width: 160,
      render: (_, record) => (
        <Space>
          <Button size="small" onClick={() => setSelectedSalesId(record.salesId)}>诊断</Button>
          {canOpenAiCoach && <Button size="small" type="primary" onClick={() => navigate('/ai-coach?tab=training')}>训练</Button>}
        </Space>
      )
    }
  ];

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">销售KPI与成长中心</h1>
          <div className="page-subtitle">本月目标、当前差距、今日补救动作、AI销售教练训练。</div>
        </div>
        <Space>
          <Tag color="blue">统计周期：{selected?.period || '加载中'}</Tag>
          {canOpenAiCoach && <Button type="primary" onClick={() => navigate('/ai-coach?tab=custom')}>进入AI定制训练</Button>}
        </Space>
      </div>

      {loading ? (
        <Card>
          <Skeleton active paragraph={{ rows: 10 }} />
        </Card>
      ) : null}

      {!loading && <div className="metric-grid">
        <MetricCard title="销售人数" value={summary?.salesCount || 0} trend="flat" />
        <MetricCard title="KPI预警/危险" value={(summary?.riskSales || 0)} trend="down" />
        <MetricCard title="平均KPI总分" value={summary?.avgScore || 0} trend="up" />
        <MetricCard title="续费金额差距" value={summary?.renewGap || 0} suffix="元" trend="down" />
        <MetricCard title="需定制训练" value={summary?.trainingCount || 0} trend="down" />
      </div>}

      {!loading && <div className="kpi-layout">
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          <Card
            title="销售KPI达成"
            extra={
              <Space wrap>
                <Tag color="red">危险 {dangerSnapshots.length}</Tag>
                <Tag color="orange">预警 {warningSnapshots.length}</Tag>
              </Space>
            }
          >
            <Table
              rowKey="salesId"
              size="small"
              columns={columns}
              dataSource={snapshots}
              pagination={false}
              rowClassName={(record) => (record.salesId === selected?.salesId ? 'selected-kpi-row' : '')}
              onRow={(record) => ({ onClick: () => setSelectedSalesId(record.salesId) })}
              scroll={{ x: 900 }}
            />
          </Card>

          <Card title="指标口径" extra={<Tag>做了什么 / 怎么做 / 有没有结果</Tag>}>
            <div className="kpi-rule-grid">
              {['做没做：跟进完成率、逾期率、节点完成率', '怎么做：AI跟进评估、画像引用、话术质量、闭环动作', '有没有结果：回复率、复购、续费、支付成功、风险挽回'].map((item) => (
                <div className="kpi-rule-card" key={item}>{item}</div>
              ))}
            </div>
          </Card>
        </Space>

        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          <Card title={selected ? `${selected.salesName} · KPI诊断` : 'KPI诊断'}>
            {selected ? (
              <Space direction="vertical" size={14} style={{ width: '100%' }}>
                <div className="kpi-score-head">
                  <Progress type="circle" percent={selected.totalScore} size={88} strokeColor={selected.totalScore >= 90 ? '#12b76a' : '#b42318'} />
                  <div>
                    <Space>
                      <Typography.Text strong>{selected.salesName}</Typography.Text>
                      <Tag color={riskColor[selected.riskLevel]}>{selected.riskLevel}</Tag>
                    </Space>
                    <div className="small-text muted">预计月底完成率 {selected.projectedCompletionRate}%</div>
                    <div className="small-text muted">{selected.storeName}</div>
                  </div>
                </div>
                <Alert type={selected.riskLevel === '危险' ? 'error' : selected.riskLevel === '预警' ? 'warning' : 'success'} showIcon message={selected.aiDiagnosis} description={selected.managerAction} />
                <div className="kpi-gap-list">
                  {selected.metrics.map((metric) => (
                    <div className="kpi-gap-row" key={metric.key}>
                      <span>{metric.label}</span>
                      <Progress percent={metric.completionRate} size="small" status={metric.status === '未达标' ? 'exception' : 'normal'} />
                      <Space wrap size={4}>
                        <Tag color={metricStatusColor[metric.status]}>{metric.current}{metric.unit}</Tag>
                        <Tag>目标{metric.target}{metric.unit}</Tag>
                        {metric.gap > 0 && <Tag color="red">差{metric.gap}{metric.unit}</Tag>}
                      </Space>
                    </div>
                  ))}
                </div>
              </Space>
            ) : null}
          </Card>

          <Card title="今日管理动作" extra={<Tag color="red">可直接执行</Tag>}>
            {selected ? (
              <List
                size="small"
                dataSource={actionPlan}
                renderItem={(item, index) => (
                  <List.Item>
                    <Space align="start">
                      <span className="kpi-action-index">{index + 1}</span>
                      <Typography.Text>{item}</Typography.Text>
                    </Space>
                  </List.Item>
                )}
              />
            ) : null}
          </Card>

          <Card title="AI定制训练建议">
            <List
              dataSource={selectedTrainingTasks}
              locale={{ emptyText: '暂无定制训练' }}
              renderItem={(item) => (
                <List.Item
                  actions={canOpenAiCoach ? [
                    <Button key="train" size="small" type="primary" onClick={() => navigate('/ai-coach?tab=training')}>
                      开始训练
                    </Button>
                  ] : [<Tag key="sales-view" color="blue">按建议补动作</Tag>]}
                >
                  <Space direction="vertical" size={4}>
                    <Space wrap>
                      <Tag color={item.priority === '高' ? 'red' : item.priority === '中' ? 'orange' : 'blue'}>{formatPriority(item.priority)}</Tag>
                      <Typography.Text strong>{item.title}</Typography.Text>
                    </Space>
                    <span className="small-text muted">{item.customerContext}</span>
                    <span className="small-text muted">训练目标：{item.trainingGoal}</span>
                  </Space>
                </List.Item>
              )}
            />
          </Card>

          <Card title="重点客户">
            <List
              size="small"
              dataSource={selected?.focusCustomerIds.map((id) => customers.find((customer) => customer.id === id)).filter(Boolean) || []}
              renderItem={(customer) => (
                <List.Item actions={[<Button key="detail" size="small" onClick={() => navigate(`/customers/${customer!.id}`)}>客户详情</Button>]}>
                  <Space direction="vertical" size={2}>
                    <Typography.Text strong>{customer!.name}</Typography.Text>
                    <span className="small-text muted">{getCustomerValueSummary(customer!)} / 累计{formatMoneyByRole(customer!.totalSpend, currentUser)} / {customer!.riskLevel}</span>
                  </Space>
                </List.Item>
              )}
            />
          </Card>
        </Space>
      </div>
      }
    </div>
  );
}
