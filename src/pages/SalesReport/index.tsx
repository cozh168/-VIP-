import { DownloadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Collapse, Drawer, Empty, List, Progress, Skeleton, Space, Table, Tag, Typography, message } from 'antd';
import { Column, Line, Pie } from '@ant-design/charts';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import CustomerValueTags from '../../components/CustomerValueTags';
import MetricCard from '../../components/MetricCard';
import PageErrorState from '../../components/PageErrorState';
import StatusBadge from '../../components/StatusBadge';
import { useAuthStore } from '../../store/authStore';
import { aiCoachService } from '../../services/aiCoachService';
import { ApiRequestError } from '../../services/apiClient';
import { dataGovernanceService } from '../../services/dataGovernanceService';
import { reportService } from '../../services/reportService';
import { DrilldownQuery, NodeCompletionMetric, ReportData, ReportDrilldownResult, SalesActionReview, SalesCapabilityProfile } from '../../types';
import { formatMoneyByRole } from '../../utils/fieldAccess';
import { downloadTextFile } from '../../utils/download';
import { getCustomerValueSummary } from '../../utils/vip';
import './SalesReport.less';

function percentValue(value?: number | string) {
  if (typeof value === 'number') return value;
  if (!value) return 0;
  const parsed = Number(String(value).replace('%', ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

export default function SalesReport() {
  const navigate = useNavigate();
  const currentUser = useAuthStore((state) => state.currentUser);
  const [report, setReport] = useState<ReportData | null>(null);
  const [nodeMetrics, setNodeMetrics] = useState<NodeCompletionMetric[]>([]);
  const [coachProfiles, setCoachProfiles] = useState<SalesCapabilityProfile[]>([]);
  const [coachReviews, setCoachReviews] = useState<SalesActionReview[]>([]);
  const [drilldown, setDrilldown] = useState<ReportDrilldownResult | null>(null);
  const [drilldownQuery, setDrilldownQuery] = useState<DrilldownQuery | null>(null);
  const [drilldownOpen, setDrilldownOpen] = useState(false);
  const [drilldownLoading, setDrilldownLoading] = useState(false);
  const [drilldownExporting, setDrilldownExporting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const reportPromise =
        currentUser?.role === 'store_manager' && currentUser.storeId
          ? reportService.getStoreReport(currentUser.storeId)
          : currentUser?.role === 'sales'
            ? reportService.getSalesReport(currentUser.id)
            : reportService.getBossReport();

      if (currentUser?.role === 'finance') {
        const reportData = await reportPromise;
        setReport(reportData);
        setNodeMetrics([]);
        setCoachProfiles([]);
        setCoachReviews([]);
        return;
      }

      const [reportData, metricData, profileData, reviewData] = await Promise.all([
        reportPromise,
        aiCoachService.getNodeCompletionMetrics(),
        aiCoachService.getSalesCapabilityProfiles(),
        aiCoachService.getSalesActionReviews()
      ]);
      setReport(reportData);
      setNodeMetrics(metricData);
      setCoachProfiles(profileData);
      setCoachReviews(reviewData);
    } catch (error) {
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  }, [currentUser]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  if (loading && !report) {
    return (
      <div className="page sales-report-page">
        <Card>
          <Skeleton active paragraph={{ rows: 10 }} />
        </Card>
      </div>
    );
  }

  if (loadError && !report) {
    return (
      <div className="page sales-report-page">
        <PageErrorState error={loadError} onRetry={() => void loadReport()} />
      </div>
    );
  }

  if (!report) {
    return (
      <div className="page sales-report-page">
        <Empty description="暂无报表数据" />
      </div>
    );
  }
  const isFinanceView = currentUser?.role === 'finance';
  const metricByKey = (key: string) => report.metrics.find((metric) => metric.key === key);
  const renewalByLabel = (label: string) => report.renewalMetrics?.find((metric) => metric.label === label);
  const openDrilldown = async (query: DrilldownQuery) => {
    setDrilldownQuery(query);
    setDrilldownOpen(true);
    setDrilldownLoading(true);
    try {
      const result = await reportService.getReportDrilldown(query);
      setDrilldown(result);
    } finally {
      setDrilldownLoading(false);
    }
  };
  const exportCurrentDrilldown = async () => {
    if (!drilldownQuery) {
      message.warning('请先打开一个责任链指标');
      return;
    }
    setDrilldownExporting(true);
    try {
      const result = await dataGovernanceService.exportReportDrilldown(drilldownQuery);
      if (!result?.content) {
        message.warning('当前模式不支持后端报表责任链导出，请切换到联调/正式模式');
        return;
      }
      downloadTextFile(result.content, result.fileName || `report-drilldown-${Date.now()}.csv`, result.mimeType);
      message.success(`报表责任链已导出，并写入审计水印：${result.rowCount}条`);
    } catch (error) {
      if (error instanceof ApiRequestError) message.warning(error.message || '报表责任链导出被权限策略拦截');
      else message.error('报表责任链导出失败');
    } finally {
      setDrilldownExporting(false);
    }
  };

  if (isFinanceView) {
    const financeMetrics = [
      metricByKey('renewAmount'),
      metricByKey('paymentSuccess'),
      renewalByLabel('线下待确认订单数'),
      renewalByLabel('支付失败订单数'),
      renewalByLabel('本月即将到期会员数'),
      renewalByLabel('券包即将过期客户数'),
      metricByKey('smsConversion'),
      metricByKey('repurchase')
    ]
      .filter(Boolean)
      .map((metric) => ({
        key: metric!.label,
        label: metric!.label,
        value: metric!.value,
        trend: ('trend' in metric! ? metric!.trend || 'flat' : 'flat') as 'up' | 'down' | 'flat'
      }));

    return (
      <div className="page sales-report-page">
        <div className="page-header">
          <div>
            <h1 className="page-title">财务报表</h1>
            <div className="page-subtitle">续费金额、支付成功、线下确认、储值积分与POS核对。</div>
          </div>
        </div>

        <Card title="财务处理入口" extra={<Tag color="purple">{currentUser?.roleName || '财务'}</Tag>}>
          <div className="report-command-grid finance-command-grid">
            <button className="report-command-card tone-red" type="button" onClick={() => navigate('/membership-payments')}>
              <span>先确认收款</span>
              <strong>{renewalByLabel('线下待确认订单数')?.value ?? 0}</strong>
              <em>线下转账、门店收银等支付需要财务确认后才更新会员权益。</em>
              <small>去续费中心</small>
            </button>
            <button className="report-command-card tone-orange" type="button" onClick={() => navigate('/membership-payments')}>
              <span>先看失败支付</span>
              <strong>{renewalByLabel('支付失败订单数')?.value ?? 0}</strong>
              <em>支付失败客户需要销售重新协助，不由财务直接触达客户。</em>
              <small>看支付记录</small>
            </button>
            <button className="report-command-card tone-blue" type="button" onClick={() => navigate('/pos-sync')}>
              <span>先核对POS</span>
              <strong>{report.consumptionTrend.reduce((sum, item) => sum + item.orders, 0)}</strong>
              <em>核对近14天订单、储值、积分、券包和收银数据同步状态。</em>
              <small>去POS导入</small>
            </button>
          </div>
        </Card>

        <Card title="支付与续费结果">
          <div className="metric-grid">
            {financeMetrics.map((metric) => (
              <MetricCard key={metric.key} title={metric.label} value={metric.value} trend={metric.trend} />
            ))}
          </div>
        </Card>

        <div className="two-column-grid">
          <Card title="支付渠道金额">
            <Column data={report.paymentChannelDistribution || []} xField="channel" yField="amount" height={260} label={{ text: 'amount' }} />
          </Card>
          <Card title="近14天消费金额">
            <Line data={report.consumptionTrend} xField="date" yField="amount" height={260} smooth />
          </Card>
        </div>

        <div className="two-column-grid">
          <Card title="支付渠道明细">
            <Table
              rowKey="channel"
              size="small"
              pagination={false}
              dataSource={report.paymentChannelDistribution || []}
              columns={[
                { title: '渠道', dataIndex: 'channel' },
                { title: '订单数', dataIndex: 'count' },
                { title: '金额', dataIndex: 'amount', render: (value) => formatMoneyByRole(value, currentUser) }
              ]}
            />
          </Card>
          <Card title="短信与支付转化">
            <List
              dataSource={report.smsMetrics || []}
              renderItem={(item) => (
                <List.Item>
                  <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                    <span>{item.label}</span>
                    <strong>{item.value}</strong>
                  </Space>
                </List.Item>
              )}
            />
          </Card>
        </div>
      </div>
    );
  }

  const priorityMetricKeys = ['todayNewCustomers', 'todayNewMembers', 'todayNewVip', 'todayDue', 'completionRate', 'overdue', 'renewAmount', 'paymentSuccess'];
  const priorityMetrics = priorityMetricKeys
    .map((key) => report.metrics.find((metric) => metric.key === key))
    .filter(Boolean);
  const lowScoreReviews = coachReviews.filter((review) => review.score < 75).slice(0, 4);
  const completionMetric = report.metrics.find((metric) => metric.key === 'completionRate');
  const replyMetric = report.metrics.find((metric) => metric.key === 'replyRate');
  const paymentMetric = report.metrics.find((metric) => metric.key === 'paymentSuccess');
  const overdueMetric = report.metrics.find((metric) => metric.key === 'overdue');
  const highRiskMetric = report.metrics.find((metric) => metric.key === 'highRisk');
  const weakSales = [...report.salesRanking].filter((item) => item.overdue > 0 || (item.qualityScore || 0) < 75).sort((a, b) => (b.overdue - a.overdue) || ((a.qualityScore || 0) - (b.qualityScore || 0)));
  const weakProfile = [...coachProfiles].sort((a, b) => a.totalScore - b.totalScore)[0];
  const weakNode = [...nodeMetrics].filter((item) => item.overdueCount > 0 || item.completionRate < 80).sort((a, b) => b.overdueCount - a.overdueCount || a.completionRate - b.completionRate)[0];
  const firstRiskCustomer = report.riskCustomers[0];
  const actionCards = [
    {
      title: '先督办销售',
      value: weakSales[0]?.salesName || '暂无',
      desc: weakSales[0] ? `逾期 ${weakSales[0].overdue}，综合分 ${weakSales[0].qualityScore ?? '-'}` : '当前无明显销售执行异常',
      tone: weakSales[0] ? 'red' : 'green',
      action: '看KPI',
      onClick: () => weakSales[0] ? openDrilldown({ metricKey: 'overdue', scope: 'task', salesId: weakSales[0].salesId }) : navigate('/sales-kpi')
    },
    {
      title: '先处理客户',
      value: firstRiskCustomer?.name || '暂无',
      desc: firstRiskCustomer ? `${getCustomerValueSummary(firstRiskCustomer)} / ${firstRiskCustomer.riskLevel} / ${firstRiskCustomer.tags.slice(0, 2).join('、')}` : '当前无高风险客户',
      tone: firstRiskCustomer ? 'orange' : 'green',
      action: '客户作战页',
      onClick: () => firstRiskCustomer ? openDrilldown({ metricKey: 'highRisk', scope: 'customer', customerId: firstRiskCustomer.id }) : navigate('/vip-customers')
    },
    {
      title: '先补节点',
      value: weakNode?.nodeName || '暂无',
      desc: weakNode ? `完成率 ${weakNode.completionRate}% / 逾期 ${weakNode.overdueCount}` : '关键节点暂无明显积压',
      tone: weakNode ? 'orange' : 'green',
      action: '看任务',
      onClick: () => openDrilldown({ metricKey: 'overdue', scope: 'task' })
    },
    {
      title: '先安排训练',
      value: weakProfile?.salesName || '暂无',
      desc: weakProfile ? `AI跟进评估 ${weakProfile.totalScore}，短板：${weakProfile.weaknesses.slice(0, 2).join('、')}` : '暂无训练短板',
      tone: weakProfile && weakProfile.totalScore < 80 ? 'red' : 'blue',
      action: 'AI教练',
      onClick: () => navigate('/ai-coach')
    }
  ];

  return (
    <div className="page sales-report-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">销售行为报表</h1>
          <div className="page-subtitle">执行异常、责任人、处理动作、经营结果。</div>
        </div>
      </div>

      <Card title="管理诊断" extra={<Tag color="blue">{currentUser?.roleName || '当前视角'}</Tag>}>
        <div className="report-command-grid">
          {actionCards.map((item) => (
            <button className={`report-command-card tone-${item.tone}`} key={item.title} type="button" onClick={item.onClick}>
              <span>{item.title}</span>
              <strong>{item.value}</strong>
              <em>{item.desc}</em>
              <small>{item.action}</small>
            </button>
          ))}
        </div>
      </Card>

      <Card title="责任链下钻" extra={<Tag color="purple">{'指标 -> 责任人 -> 证据 -> 审计'}</Tag>}>
        <Space wrap>
          <Button onClick={() => openDrilldown({ metricKey: 'overdue', scope: 'task' })}>逾期任务</Button>
          <Button onClick={() => openDrilldown({ metricKey: 'highRisk', scope: 'customer' })}>高风险客户</Button>
          <Button onClick={() => openDrilldown({ metricKey: 'paymentFailed', scope: 'payment' })}>支付失败订单</Button>
          <Button onClick={() => openDrilldown({ metricKey: 'offlinePending', scope: 'payment' })}>线下待确认订单</Button>
          <Button onClick={() => openDrilldown({ metricKey: 'completionRate', scope: 'sales' })}>销售责任链</Button>
          <Button onClick={() => openDrilldown({ metricKey: 'storeComparison', scope: 'store' })}>门店责任链</Button>
        </Space>
      </Card>

      <div className="report-health-grid">
        <Card title="执行健康度">
          <div className="report-health-content">
            <Progress type="dashboard" percent={percentValue(completionMetric?.value)} strokeColor="#b42318" trailColor="#f2f4f7" />
            <div>
              <Typography.Text strong>任务完成率 {completionMetric?.value || '0%'}</Typography.Text>
              <span>逾期任务：{overdueMetric?.value || 0} / 高风险客户：{highRiskMetric?.value || 0}</span>
              <Alert
                showIcon
                type={percentValue(completionMetric?.value) >= 80 ? 'success' : 'warning'}
                message={percentValue(completionMetric?.value) >= 80 ? '执行节奏基本正常' : '需要店长或老板介入督办'}
              />
            </div>
          </div>
        </Card>
        <Card title="触达与支付">
          <div className="report-mini-bars">
            <div>
              <span>客户回复率</span>
              <Progress percent={percentValue(replyMetric?.value)} size="small" />
            </div>
            <div>
              <span>支付成功率</span>
              <Progress percent={percentValue(paymentMetric?.value)} size="small" />
            </div>
            <div>
              <span>续费金额</span>
              <strong>{report.metrics.find((metric) => metric.key === 'renewAmount')?.value || 0}</strong>
            </div>
          </div>
        </Card>
      </div>

      <Card title="执行结果">
        <div className="metric-grid">
          {priorityMetrics.map((metric) => (
            <MetricCard key={metric!.key} title={metric!.label} value={metric!.value} trend={metric!.trend} />
          ))}
        </div>
      </Card>
      <div className="metric-grid">
        {report.metrics.filter((metric) => !priorityMetricKeys.includes(metric.key)).slice(0, 4).map((metric) => (
          <MetricCard key={metric.key} title={metric.label} value={metric.value} trend={metric.trend} />
        ))}
      </div>
      <Collapse
        className="report-detail-collapse"
        defaultActiveKey={['trend', 'responsibility']}
        items={[
          {
            key: 'trend',
            label: '经营趋势与门店对比',
            children: (
              <div className="two-column-grid">
                <Card title="客户消费趋势">
                  <Line data={report.consumptionTrend} xField="date" yField="amount" height={260} smooth />
                </Card>
                <Card title="门店维护效果对比">
                  <Column data={report.storeComparison} xField="store" yField="completionRate" height={260} label={{ text: 'completionRate' }} />
                </Card>
              </div>
            )
          },
          {
            key: 'responsibility',
            label: '责任链与执行复盘',
            children: (
              <div className="two-column-grid">
                <Card title="销售排行">
                  <Table
                    rowKey="salesId"
                    dataSource={report.salesRanking}
                    pagination={{ pageSize: 6 }}
                    columns={[
                      { title: '销售', dataIndex: 'salesName' },
                      { title: '综合分', dataIndex: 'qualityScore', render: (value) => <Tag color={value >= 80 ? 'green' : value >= 60 ? 'orange' : 'red'}>{value ?? '-'}</Tag> },
                      { title: '完成数', dataIndex: 'completed' },
                      { title: '逾期数', dataIndex: 'overdue', render: (value) => <Tag color={value > 0 ? 'red' : 'green'}>{value}</Tag> },
                      { title: '回复率', dataIndex: 'replyRate', render: (value) => <Progress percent={value} size="small" /> },
                      { title: '续费转化', dataIndex: 'renewalRate', render: (value) => <Progress percent={value || 0} size="small" /> }
                    ]}
                  />
                </Card>
                <Card title="低分跟进复盘">
                  <List
                    dataSource={lowScoreReviews}
                    locale={{ emptyText: '暂无低分跟进' }}
                    renderItem={(review) => (
                      <List.Item>
                        <Space direction="vertical" size={4}>
                          <Space>
                            <Tag color="red">{review.score}</Tag>
                            <strong>{review.nodeName}</strong>
                          </Space>
                          <span className="small-text muted">做了什么：{review.actionSummary}</span>
                          <span className="small-text muted">AI建议：{review.aiAdvice}</span>
                        </Space>
                      </List.Item>
                    )}
                  />
                </Card>
              </div>
            )
          },
          {
            key: 'nodes',
            label: '节点、风险客户与训练',
            children: (
              <div className="two-column-grid">
                <Space direction="vertical" size={16}>
                  <Card title="关键服务节点完成率">
                    <Table
                      rowKey="nodeId"
                      size="small"
                      pagination={{ pageSize: 6 }}
                      dataSource={nodeMetrics.slice(0, 8)}
                      columns={[
                        { title: '节点', dataIndex: 'nodeName', ellipsis: true },
                        { title: '应做', dataIndex: 'dueCount' },
                        { title: '完成', dataIndex: 'completedCount' },
                        { title: '逾期', dataIndex: 'overdueCount', render: (value) => <Tag color={value > 0 ? 'red' : 'green'}>{value}</Tag> },
                        { title: '完成率', dataIndex: 'completionRate', render: (value) => <Progress percent={value} size="small" /> }
                      ]}
                    />
                  </Card>
                  <Card title="高风险客户列表">
                    <List
                      dataSource={report.riskCustomers}
                      renderItem={(customer) => (
                        <List.Item actions={[<Button size="small" onClick={() => navigate(`/customers/${customer.id}`)} key="customer">作战页</Button>]}>
                          <Space direction="vertical" size={4}>
                            <Space>
                              <strong>{customer.name}</strong>
                              <CustomerValueTags customer={customer} compact />
                              <StatusBadge status={customer.riskLevel} />
                            </Space>
                            <Space wrap>
                              {customer.tags.slice(0, 4).map((tag) => <Tag key={tag}>{tag}</Tag>)}
                            </Space>
                          </Space>
                        </List.Item>
                      )}
                    />
                  </Card>
                </Space>
                <Space direction="vertical" size={16}>
                  <Card title="AI销售教练建议">
                    <List
                      dataSource={coachProfiles.slice(0, 4)}
                      renderItem={(profile) => (
                        <List.Item actions={[<Button size="small" onClick={() => navigate('/ai-coach')} key="coach">训练</Button>]}>
                          <Space direction="vertical" size={6} style={{ width: '100%' }}>
                            <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                              <strong>{profile.salesName}</strong>
                              <Progress percent={profile.totalScore} size="small" style={{ width: 120 }} />
                            </Space>
                            <Space wrap>
                              {profile.weaknesses.slice(0, 2).map((item) => <Tag color="orange" key={item}>{item}</Tag>)}
                            </Space>
                            <span className="small-text muted">训练：{profile.aiTrainingPlan.join('、')}</span>
                          </Space>
                        </List.Item>
                      )}
                    />
                  </Card>
                  <Card title="消费VIP等级分布">
                    <Pie data={report.vipLevelDistribution} angleField="count" colorField="level" height={260} />
                  </Card>
                </Space>
              </div>
            )
          },
          {
            key: 'payment',
            label: '续费、短信与支付明细',
            children: (
              <div className="two-column-grid">
                <Space direction="vertical" size={16}>
                  <Card title="续费与支付指标">
                    <div className="responsive-grid">
                      {report.renewalMetrics?.map((item) => (
                        <div className="section-card" key={item.label}>
                          <span className="small-text muted">{item.label}</span>
                          <div style={{ fontSize: 22, fontWeight: 700 }}>{item.value}</div>
                        </div>
                      ))}
                    </div>
                  </Card>
                  <Card title="支付渠道分布">
                    <Table
                      rowKey="channel"
                      size="small"
                      pagination={{ pageSize: 6 }}
                      dataSource={report.paymentChannelDistribution || []}
                      columns={[
                        { title: '渠道', dataIndex: 'channel' },
                        { title: '订单数', dataIndex: 'count' },
                        { title: '金额', dataIndex: 'amount', render: (value) => formatMoneyByRole(value, currentUser) }
                      ]}
                    />
                  </Card>
                </Space>
                <Space direction="vertical" size={16}>
                  <Card title="短信触达指标">
                    <List
                      dataSource={report.smsMetrics || []}
                      renderItem={(item) => (
                        <List.Item>
                          <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                            <span>{item.label}</span>
                            <strong>{item.value}</strong>
                          </Space>
                        </List.Item>
                      )}
                    />
                  </Card>
                  <Card title="话术模板使用效果">
                    <Table
                      rowKey="template"
                      size="small"
                      pagination={{ pageSize: 6 }}
                      dataSource={report.templateEffect}
                      columns={[
                        { title: '模板', dataIndex: 'template' },
                        { title: '使用', dataIndex: 'usage' },
                        { title: '回复率', dataIndex: 'replyRate', render: (value) => `${value}%` }
                      ]}
                    />
                  </Card>
                </Space>
              </div>
            )
          }
        ]}
      />
      <Drawer
        title={drilldown?.summary?.title || '报表责任链'}
        open={drilldownOpen}
        onClose={() => setDrilldownOpen(false)}
        width={760}
        extra={
          <Button icon={<DownloadOutlined />} loading={drilldownExporting} onClick={exportCurrentDrilldown}>
            导出责任链
          </Button>
        }
      >
        {drilldownLoading ? (
          <Card loading />
        ) : drilldown?.chains?.length ? (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <div className="report-chain-summary">
              <div><span>下钻记录</span><strong>{drilldown.total}</strong></div>
              <div><span>逾期任务</span><strong>{drilldown.summary?.overdueTasks || 0}</strong></div>
              <div><span>店长处理</span><strong>{drilldown.summary?.waitingManagerTasks || 0}</strong></div>
              <div><span>证据/审计</span><strong>{drilldown.summary?.evidenceCount || 0}</strong></div>
            </div>
            <List
              dataSource={drilldown.chains}
              renderItem={(chain) => (
                <List.Item className="report-chain-item">
                  <Space direction="vertical" size={10} style={{ width: '100%' }}>
                    <Space wrap>
                      <Tag color={chain.priority === '高' ? 'red' : chain.priority === '中' ? 'orange' : 'blue'}>优先级{chain.priority}</Tag>
                      {chain.storeName && <Tag>{chain.storeName}</Tag>}
                      {chain.salesName && <Tag color="blue">销售：{chain.salesName}</Tag>}
                      {chain.customerName && <Tag color="purple">{chain.customerName}</Tag>}
                      {chain.taskStatus && <StatusBadge status={chain.taskStatus} />}
                      {chain.paymentStatus && <Tag color={chain.paymentStatus === 'failed' ? 'red' : chain.paymentStatus === 'success' ? 'green' : 'orange'}>{chain.paymentStatus}</Tag>}
                    </Space>
                    <div>
                      <Typography.Text strong>{chain.issue}</Typography.Text>
                      <div className="small-text muted">下一步：{chain.nextAction}</div>
                      {chain.taskDueAt && <div className="small-text muted">截止：{chain.taskDueAt}</div>}
                    </div>
                    <div className="report-chain-evidence">
                      {[...chain.evidence, ...chain.audits].slice(0, 6).map((item) => (
                        <div key={`${item.type}-${item.id}`}>
                          <span>{item.type}</span>
                          <strong>{item.summary}</strong>
                          <small>{item.time} {item.status ? ` / ${item.status}` : ''}</small>
                        </div>
                      ))}
                    </div>
                    <Space>
                      <Button size="small" type="primary" onClick={() => navigate(chain.route)}>
                        进入处理页
                      </Button>
                      {chain.taskId && <Button size="small" onClick={() => navigate('/tasks')}>查看任务</Button>}
                      {chain.paymentId && <Button size="small" onClick={() => navigate('/membership-payments')}>查看支付</Button>}
                    </Space>
                  </Space>
                </List.Item>
              )}
            />
          </Space>
        ) : (
          <Empty description="当前指标暂无可下钻责任链" />
        )}
      </Drawer>
    </div>
  );
}
