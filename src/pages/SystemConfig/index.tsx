import { useEffect, useState } from 'react';
import { Alert, Card, Descriptions, Progress, Select, Space, Spin, Switch, Table, Tabs, Tag, Typography, message } from 'antd';
import { getOperationAudits } from '../../services/auditService';
import { getIntegrationStatus, saveIntegrationConfig } from '../../services/integrationService';
import { getFieldPermissionRows, getPermissionPolicies, getSystemStatus, SystemStatus, updatePermissionPolicy, updateSystemFieldPermission } from '../../services/systemConfigService';
import { OperationAudit, PermissionPolicy, SyncConfig } from '../../types';
import { formatDateTime } from '../../utils/date';
import { FieldPermissionMatrixRow } from '../../utils/fieldAccess';
import { APP_MODE, isProductionMode } from '../../utils/appMode';
import './SystemConfig.less';

const permissionRiskLabels: Record<string, string> = {
  customerPhone: '手机号完整可见',
  paymentLink: '支付链接可查看',
  messageAction: '允许客户触达',
  exportData: '允许导出数据',
  configAction: '允许修改配置'
};

export default function SystemConfig() {
  const [syncConfigs, setSyncConfigs] = useState<SyncConfig[]>([]);
  const [audits, setAudits] = useState<OperationAudit[]>([]);
  const [permissionRows, setPermissionRows] = useState<FieldPermissionMatrixRow[]>([]);
  const [permissionPolicies, setPermissionPolicies] = useState<PermissionPolicy[]>([]);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [loading, setLoading] = useState(true);

  const reloadConfig = async () => {
    setLoading(true);
    try {
      const [status, configs, rows, policies, auditRows] = await Promise.all([
        getSystemStatus(),
        getIntegrationStatus(),
        getFieldPermissionRows(),
        getPermissionPolicies(),
        getOperationAudits()
      ]);
      setSystemStatus(status);
      setSyncConfigs(configs);
      setPermissionRows(rows);
      setPermissionPolicies(policies);
      setAudits(auditRows);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '系统配置加载失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void reloadConfig();
  }, []);

  const toggleSync = async (id: string, enabled: boolean) => {
    const target = syncConfigs.find((config) => config.id === id);
    if (!target) return;
    const previous = target.enabled;
    setSyncConfigs((list) => list.map((config) => (config.id === id ? { ...config, enabled } : config)));
    try {
      const next = await saveIntegrationConfig(target.provider, { enabled });
      if (next) setSyncConfigs((list) => list.map((config) => (config.id === id ? next : config)));
      setAudits(await getOperationAudits());
      message.success(enabled ? '同步任务已启用' : '同步任务已停用');
    } catch (error) {
      setSyncConfigs((list) => list.map((config) => (config.id === id ? { ...config, enabled: previous } : config)));
      message.error(error instanceof Error ? error.message : '同步开关保存失败');
    }
  };

  const updatePermission = async <K extends keyof FieldPermissionMatrixRow>(role: FieldPermissionMatrixRow['role'], key: K, value: FieldPermissionMatrixRow[K]) => {
    const previousRows = permissionRows;
    setPermissionRows((rows) => rows.map((row) => (row.role === role ? { ...row, [key]: value } : row)));
    try {
      const row = await updateSystemFieldPermission(role, { [key]: value } as Partial<FieldPermissionMatrixRow>);
      if (row) setPermissionRows((rows) => rows.map((item) => (item.role === role ? row : item)));
      setAudits(await getOperationAudits());
      message.success('字段权限已更新');
    } catch (error) {
      setPermissionRows(previousRows);
      message.error(error instanceof Error ? error.message : '字段权限保存失败');
    }
  };

  const updateRolePolicy = async (role: PermissionPolicy['role'], patch: Partial<PermissionPolicy>) => {
    const previousPolicies = permissionPolicies;
    setPermissionPolicies((rows) => rows.map((row) => (row.role === role ? { ...row, ...patch } : row)));
    try {
      const row = await updatePermissionPolicy(role, patch);
      if (row) setPermissionPolicies((rows) => rows.map((item) => (item.role === role ? row : item)));
      setAudits(await getOperationAudits());
      message.success('角色权限已更新');
    } catch (error) {
      setPermissionPolicies(previousPolicies);
      message.error(error instanceof Error ? error.message : '角色权限保存失败');
    }
  };

  const enabledSyncCount = syncConfigs.filter((item) => item.enabled).length;
  const configuredSyncCount = syncConfigs.filter((item) => item.configured).length;
  const syncPercent = syncConfigs.length ? Math.round((enabledSyncCount / syncConfigs.length) * 100) : 0;
  const touchableRows = permissionRows.filter((item) => item.messageAction === '可触达');
  const fullPhoneRows = permissionRows.filter((item) => item.customerPhone === '完整');
  const paymentLinkRows = permissionRows.filter((item) => item.paymentLink === '可查看复制');
  const exportRows = permissionRows.filter((item) => item.exportData !== '不可导出');
  const configRows = permissionRows.filter((item) => item.configAction === '可配置');
  const blockedAudits = audits.filter((item) => item.result === '拦截').length;
  const failedAudits = audits.filter((item) => item.result === '失败').length;
  const recentAudits = audits.slice(0, 6);
  const notConfigured = syncConfigs.filter((item) => !item.configured);
  const disabledConfigured = syncConfigs.filter((item) => item.configured && !item.enabled);
  const currentMode = systemStatus?.mode || APP_MODE;
  const currentProduction = systemStatus?.isProduction ?? isProductionMode();
  const storageHealth = systemStatus?.storageHealth;
  const coreTableTotal = storageHealth
    ? Object.values(storageHealth.coreTableCounts).reduce((sum, value) => sum + value, 0)
    : 0;
  const storageBackendLabel = systemStatus?.storageBackend === 'sqlite'
    ? 'SQLite数据库'
    : systemStatus?.storageBackend === 'postgres'
      ? 'PostgreSQL生产库'
    : systemStatus?.storageBackend === 'json'
      ? 'JSON试点仓库'
      : '内存仓库';
  const readRepositoryLabel = systemStatus?.businessReadRepository.enabled
    ? `读取端口：${systemStatus.businessReadRepository.backend === 'sqlite' ? 'SQLite表级读模型' : systemStatus.businessReadRepository.backend === 'postgres' ? 'PostgreSQL核心表级读模型' : systemStatus.businessReadRepository.backend}`
    : systemStatus?.businessReadRepository.backend === 'postgres'
      ? '读取端口：PostgreSQL DAO待接入'
    : '读取端口：未启用表级读模型';
  const writeRepositoryLabel = systemStatus?.businessWriteRepository.enabled
    ? `写入端口：${systemStatus.businessWriteRepository.backend === 'sqlite' ? 'SQLite表级写入' : systemStatus.businessWriteRepository.backend === 'postgres' ? 'PostgreSQL核心表级写入+同事务持久化' : systemStatus.businessWriteRepository.backend}`
    : systemStatus?.businessWriteRepository.backend === 'postgres'
      ? '写入端口：PostgreSQL DAO待接入'
    : '写入端口：未启用表级写入';
  const dataIngestLabel = systemStatus?.dataIngestMode === 'manual' ? '手工/CSV数据模式' : '真实接口数据模式';
  const externalProviderLabel = systemStatus?.externalProviderMode === 'real' ? '真实Provider' : 'Mock Provider';
	  const providerReadiness = systemStatus?.externalProviderReadiness || [];
	  const coreProviderReadiness = providerReadiness.filter((item) => (item.tier || 'core') === 'core');
	  const reservedProviderReadiness = providerReadiness.filter((item) => item.tier === 'reserved');
	  const providerReadyCount = coreProviderReadiness.filter((item) => item.status === 'ready').length;
	  const providerMockReadyCount = coreProviderReadiness.filter((item) => item.status === 'mock_ready').length;
	  const providerNotReadyCount = coreProviderReadiness.filter((item) => item.status === 'not_configured').length;
  const providerAdapterMissingCount = providerReadiness.filter((item) => item.mode === 'real' && item.missingRequirements?.includes('adapter')).length;
  const llmProvider = systemStatus?.llmProvider;
  const workflowControls = systemStatus?.coreWorkflowControls || [];
  const workflowReadyCount = workflowControls.filter((item) => item.backendEnforced).length;
  const productionReadiness = systemStatus?.productionReadiness;
  const goLiveChecklist = systemStatus?.goLiveChecklist;
  const readinessAlertType = productionReadiness?.overall === 'ready' ? 'success' : productionReadiness?.overall === 'trial_ready' ? 'warning' : 'error';
  const readinessTitle =
    productionReadiness?.overall === 'ready'
      ? '生产就绪：可进入客户试点交付'
      : productionReadiness?.overall === 'trial_ready'
        ? '试点就绪：仍有正式上线前置项'
        : '未就绪：存在上线阻塞项';

  const permissionRisks = [
    { key: 'messageAction', title: permissionRiskLabels.messageAction, count: touchableRows.length, roles: touchableRows.map((item) => item.roleName), tone: 'blue' },
    { key: 'exportData', title: permissionRiskLabels.exportData, count: exportRows.length, roles: exportRows.map((item) => item.roleName), tone: 'orange' },
    { key: 'paymentLink', title: permissionRiskLabels.paymentLink, count: paymentLinkRows.length, roles: paymentLinkRows.map((item) => item.roleName), tone: 'purple' },
    { key: 'customerPhone', title: permissionRiskLabels.customerPhone, count: fullPhoneRows.length, roles: fullPhoneRows.map((item) => item.roleName), tone: 'red' },
    { key: 'configAction', title: permissionRiskLabels.configAction, count: configRows.length, roles: configRows.map((item) => item.roleName), tone: 'green' }
  ];

  const businessTerms = [
    { label: '客户档案', value: 'POS、CRM、企业微信、TicNote、手工资料合并后的唯一客户主档案' },
    { label: 'CRM会员', value: '来自会员系统，含会员编号、等级、权益、储值、积分和券包' },
    { label: 'VIP客户', value: '达到高价值规则后进入专属销售服务池，并生成承接任务' },
    { label: '会员权益', value: '可续费、可到期提醒的权益包、券包、储值权益或企业权益' }
  ];

  const processTerms = [
    { label: '入池', value: '客户主数据合并、VIP识别、待确认客户池' },
    { label: '分配', value: '店长分配或AI建议分配，记录销售承接' },
    { label: '服务', value: '节点任务、AI建议、企微/短信/电话触达' },
    { label: '复盘', value: '完成率、逾期、回复、续费、跟进评估和培训' }
  ];

  const overview = (
    <div className="system-config-overview">
      <Alert
        className="system-mode-alert"
        type={currentProduction ? 'success' : 'warning'}
        showIcon
        message={`当前运行模式：${currentProduction ? '正式模式' : '演示模式'}`}
        description={
          <Space direction="vertical" size={2}>
            <span>
              {currentProduction
                ? '正式模式下前端不会模拟支付成功，不直接写入正式业务状态；所有业务变更应由后端接口、支付回调和审计链路完成。'
                : '演示模式使用本地 Mock Adapter 驱动页面交互，适合试点演示和业务验收，不代表正式数据源。'}
            </span>
            <span>当前数据仓库：{storageBackendLabel}{systemStatus?.storageLocation ? `（${systemStatus.storageLocation}）` : ''}</span>
            <span>数据接入模式：{dataIngestLabel}{systemStatus?.dataIngestMode === 'manual' ? '；CRM/POS接口已预留，待授权参数后启用真实同步。' : '；CRM/POS由真实provider联调验收。'}</span>
            <span>业务仓库：{readRepositoryLabel}；{writeRepositoryLabel}</span>
            {systemStatus?.database && (
              <span>
                数据库适配：{systemStatus.database.adapterStatus === 'active' ? '已接入' : systemStatus.database.adapterStatus === 'contract_only' ? '仅迁移契约' : '未启用'}；
                {systemStatus.database.reason}
              </span>
            )}
            {storageHealth && (
              <span>
                数据库校验：{storageHealth.ok ? '通过' : '异常'}{storageHealth.foreignKeyViolationCount === undefined ? '' : `，外键异常 ${storageHealth.foreignKeyViolationCount}`}，
                快照时间 {storageHealth.snapshotUpdatedAt ? formatDateTime(storageHealth.snapshotUpdatedAt) : '未生成'}
                {storageHealth.errorMessage ? `；${storageHealth.errorMessage}` : ''}
              </span>
            )}
	            <span>
	              外部接口模式：{externalProviderLabel}；
	              {coreProviderReadiness.length ? `真实接口可用 ${providerReadyCount} / Mock ${providerMockReadyCount} / 未配置 ${providerNotReadyCount}` : 'POS、CRM、企微、TicNote、短信、支付'}
	              {reservedProviderReadiness.length ? `；预留接口 ${reservedProviderReadiness.length} 个` : ''}
	            </span>
            {llmProvider && (
              <span>
                AI模型：{llmProvider.runtimeReady ? `${llmProvider.provider} ${llmProvider.model}` : '规则引擎兜底'}；
                {llmProvider.message}
              </span>
            )}
          </Space>
        }
      />
      {productionReadiness && (
        <Alert
          className="system-mode-alert"
          type={readinessAlertType}
          showIcon
          message={readinessTitle}
          description={
            <Space direction="vertical" size={6} style={{ width: '100%' }}>
              <span>阻塞项 {productionReadiness.blockerCount} 个，风险提醒 {productionReadiness.warningCount} 个。</span>
              <div className="system-readiness-list">
                {productionReadiness.items.map((item) => (
                  <div key={item.id} className="system-readiness-item">
                    <Tag color={item.status === 'pass' ? 'green' : item.status === 'warning' ? 'orange' : 'red'}>{item.category}</Tag>
                    <strong>{item.title}</strong>
                    <span>{item.detail}</span>
                    {item.action && <Typography.Text type="secondary">下一步：{item.action}</Typography.Text>}
                  </div>
                ))}
              </div>
            </Space>
          }
        />
      )}
      {goLiveChecklist && (
        <Card
          className="system-status-card"
          title="交付验收清单"
          extra={
            <Space wrap>
              <Tag color={goLiveChecklist.localGatePassed ? 'green' : 'orange'}>本地门禁 {goLiveChecklist.localGatePassed ? '通过' : '待处理'}</Tag>
              <Tag color={goLiveChecklist.externalGatePassed ? 'green' : 'red'}>外部验证 {goLiveChecklist.externalRequiredCount}</Tag>
              <Tag color={goLiveChecklist.blockerCount ? 'red' : 'green'}>阻塞 {goLiveChecklist.blockerCount}</Tag>
            </Space>
          }
        >
          <div className="system-readiness-list">
            {goLiveChecklist.items.map((item) => (
              <div key={item.id} className="system-readiness-item">
                <Space wrap>
                  <Tag color={item.status === 'pass' ? 'green' : item.status === 'warning' ? 'orange' : item.status === 'external_required' ? 'blue' : 'red'}>
                    {item.status === 'external_required' ? '需目标环境' : item.status}
                  </Tag>
                  <Tag>{item.stage}</Tag>
                  <strong>{item.title}</strong>
                </Space>
                <span>{item.evidence}</span>
                {item.command && <Typography.Text code>{item.command}</Typography.Text>}
                {item.nextAction && <Typography.Text type="secondary">下一步：{item.nextAction}</Typography.Text>}
              </div>
            ))}
          </div>
        </Card>
      )}
      <div className="system-status-grid">
        <Card className="system-status-card">
          <div className="system-status-title">接口同步</div>
          <div className="system-status-content">
            <Progress type="dashboard" size={116} percent={syncPercent} strokeColor="#155eef" />
            <div>
              <div className="system-status-value">{enabledSyncCount} / {syncConfigs.length}</div>
              <div className="system-status-note">已启用同步接口</div>
              <Space wrap>
                <Tag color="blue">已配置 {configuredSyncCount}</Tag>
                <Tag color={notConfigured.length ? 'orange' : 'green'}>未配置 {notConfigured.length}</Tag>
                <Tag color={disabledConfigured.length ? 'red' : 'green'}>已停用 {disabledConfigured.length}</Tag>
                <Tag color={systemStatus?.dataIngestMode === 'manual' ? 'gold' : 'green'}>{dataIngestLabel}</Tag>
                <Tag color={systemStatus?.externalProviderMode === 'real' ? 'green' : 'gold'}>{externalProviderLabel}</Tag>
	                {providerReadiness.length > 0 && <Tag color={providerNotReadyCount ? 'orange' : 'green'}>真实Provider {providerReadyCount}/{coreProviderReadiness.length}</Tag>}
	                {providerMockReadyCount > 0 && <Tag color="gold">Mock {providerMockReadyCount}</Tag>}
                {providerAdapterMissingCount > 0 && <Tag color="red">Adapter缺失 {providerAdapterMissingCount}</Tag>}
                {llmProvider && <Tag color={llmProvider.runtimeReady ? 'green' : 'orange'}>AI {llmProvider.runtimeReady ? '百炼已接入' : '规则兜底'}</Tag>}
              </Space>
            </div>
          </div>
        </Card>
        <Card className="system-status-card">
          <div className="system-status-title">AI模型</div>
          <div className="system-risk-list compact">
            <div className="system-risk-row">
              <span>运行状态</span>
              <Tag color={llmProvider?.runtimeReady ? 'green' : 'orange'}>{llmProvider?.runtimeReady ? '真实模型' : '规则兜底'}</Tag>
            </div>
            <div className="system-risk-row">
              <span>模型</span>
              <Tag color="blue">{llmProvider?.model || '-'}</Tag>
            </div>
            <div className="system-risk-row">
              <span>密钥</span>
              <Tag color={llmProvider?.apiKeyMasked ? 'green' : 'red'}>{llmProvider?.apiKeyMasked || '未配置'}</Tag>
            </div>
          </div>
          <Typography.Text type="secondary">
            {llmProvider?.endpointMasked || '未启用百炼OpenAI兼容接口'}
          </Typography.Text>
        </Card>
        <Card className="system-status-card">
          <div className="system-status-title">权限边界</div>
          <div className="system-risk-list compact">
            {permissionRisks.map((item) => (
              <div key={item.key} className="system-risk-row">
                <span>{item.title}</span>
                <Tag color={item.tone}>{item.count} 个角色</Tag>
              </div>
            ))}
          </div>
        </Card>
        <Card className="system-status-card">
          <div className="system-status-title">审计状态</div>
          <div className="system-audit-summary">
            <div>
              <strong>{recentAudits.length}</strong>
              <span>最近操作</span>
            </div>
            <div>
              <strong>{blockedAudits}</strong>
              <span>拦截</span>
            </div>
            <div>
              <strong>{failedAudits}</strong>
              <span>失败</span>
            </div>
          </div>
          <Typography.Text type="secondary">权限、接口、支付和短信变更都会写入审计。</Typography.Text>
        </Card>
        <Card className="system-status-card">
          <div className="system-status-title">数据库校验</div>
          {storageHealth ? (
            <>
              <div className="system-audit-summary">
                <div>
                  <strong>{storageHealth.ok ? '正常' : '异常'}</strong>
                  <span>完整性</span>
                </div>
                <div>
                  <strong>{storageHealth.foreignKeyViolationCount}</strong>
                  <span>外键异常</span>
                </div>
                <div>
                  <strong>{coreTableTotal}</strong>
                  <span>核心行数</span>
                </div>
              </div>
              <Typography.Text type="secondary">
                Schema {storageHealth.schemaVersion || '-'} · integrity_check: {storageHealth.integrityCheck}
              </Typography.Text>
              <br />
              <Typography.Text type="secondary">
                {readRepositoryLabel} · {writeRepositoryLabel}
              </Typography.Text>
            </>
          ) : (
            <Typography.Text type="secondary">
              当前为{storageBackendLabel}，{systemStatus?.database.reason || '未启用 SQLite 业务表校验。'}
            </Typography.Text>
          )}
        </Card>
        <Card className="system-status-card">
          <div className="system-status-title">核心流程</div>
          <div className="system-workflow-list">
            {workflowControls.map((item) => (
              <div key={item.id} className="system-workflow-row">
                <div>
                  <strong>{item.name}</strong>
                  <span>{item.protectedRules.length}条规则 · {item.persistenceBoundary}</span>
                </div>
                <Tag color={item.backendEnforced ? 'green' : 'orange'}>{item.backendEnforced ? '后端约束' : '待接入'}</Tag>
              </div>
            ))}
          </div>
          <Typography.Text type="secondary">
            已后端化 {workflowReadyCount}/{workflowControls.length || 4}：任务、支付、会员、分配。
          </Typography.Text>
        </Card>
      </div>

      <div className="system-main-grid">
        <Card title="同步开关" className="system-panel">
          <div className="system-sync-list">
            {syncConfigs.map((config) => (
              <div key={config.id} className="system-sync-item">
                <div>
                  <div className="system-sync-name">
                    {config.provider}
                    <Tag color={config.configured ? 'green' : 'orange'}>{config.configured ? '已配置' : '未配置'}</Tag>
                  </div>
                  <div className="system-sync-meta">{config.endpoint} · {config.syncFrequency}</div>
                  <div className="system-sync-meta">最近同步：{config.lastSyncAt ? formatDateTime(config.lastSyncAt) : '未同步'}</div>
                </div>
                <Switch checked={config.enabled} onChange={(checked) => toggleSync(config.id, checked)} />
              </div>
            ))}
          </div>
        </Card>
        <Card title="关键权限" className="system-panel">
          <div className="system-permission-cards">
            {permissionRisks.map((item) => (
              <div key={item.key} className="system-permission-card">
                <div>
                  <span>{item.title}</span>
                  <Tag color={item.tone}>{item.count}</Tag>
                </div>
                <p>{item.roles.join('、') || '无'}</p>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <div className="system-main-grid">
        <Card title="最近审计" className="system-panel">
          <div className="system-audit-list">
            {recentAudits.map((audit) => (
              <div key={audit.id} className="system-audit-item">
                <div>
                  <Tag color={audit.result === '成功' ? 'green' : audit.result === '拦截' ? 'orange' : 'red'}>{audit.result}</Tag>
                  <strong>{audit.action}</strong>
                </div>
                <p>{audit.operatorName} · {audit.module} · {formatDateTime(audit.createdAt)}</p>
                <span>{audit.summary}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card
          title="业务口径"
          className="system-panel"
          extra={<Tag color={currentProduction ? 'green' : 'orange'}>APP_MODE={currentMode}</Tag>}
        >
          <div className="system-term-list">
            {[...businessTerms, ...processTerms].map((term) => (
              <div key={term.label} className="system-term-item">
                <strong>{term.label}</strong>
                <span>{term.value}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );

  const permissionMatrix = (
    <Card title="字段权限矩阵">
      <Table
        rowKey="role"
        size="small"
        dataSource={permissionRows}
        pagination={false}
        scroll={{ x: 1200 }}
        columns={[
          { title: '角色', dataIndex: 'roleName', fixed: 'left', width: 110 },
          { title: '数据范围', dataIndex: 'dataScope', width: 150 },
          {
            title: '手机号',
            dataIndex: 'customerPhone',
            width: 130,
            render: (value, record) => (
              <Select size="small" value={value} style={{ width: 110 }} options={['完整', '脱敏', '不可见'].map((item) => ({ label: item, value: item }))} onChange={(next) => updatePermission(record.role, 'customerPhone', next)} />
            )
          },
          {
            title: '消费金额',
            dataIndex: 'consumptionAmount',
            width: 130,
            render: (value, record) => (
              <Select size="small" value={value} style={{ width: 110 }} options={['完整', '按权限隐藏'].map((item) => ({ label: item, value: item }))} onChange={(next) => updatePermission(record.role, 'consumptionAmount', next)} />
            )
          },
          {
            title: '储值/积分/券包',
            dataIndex: 'storedValueAndPoints',
            width: 150,
            render: (value, record) => (
              <Select size="small" value={value} style={{ width: 120 }} options={['完整', '按权限隐藏'].map((item) => ({ label: item, value: item }))} onChange={(next) => updatePermission(record.role, 'storedValueAndPoints', next)} />
            )
          },
          {
            title: '支付链接',
            dataIndex: 'paymentLink',
            width: 130,
            render: (value, record) => (
              <Select size="small" value={value} style={{ width: 110 }} options={['可查看复制', '不可查看'].map((item) => ({ label: item, value: item }))} onChange={(next) => updatePermission(record.role, 'paymentLink', next)} />
            )
          },
          {
            title: '客户触达',
            dataIndex: 'messageAction',
            width: 120,
            render: (value, record) => (
              <Select size="small" value={value} style={{ width: 100 }} options={['可触达', '不可触达'].map((item) => ({ label: item, value: item }))} onChange={(next) => updatePermission(record.role, 'messageAction', next)} />
            )
          },
          {
            title: '导出',
            dataIndex: 'exportData',
            width: 130,
            render: (value, record) => (
              <Select size="small" value={value} style={{ width: 110 }} options={['可导出', '不可导出', '仅本店导出'].map((item) => ({ label: item, value: item }))} onChange={(next) => updatePermission(record.role, 'exportData', next)} />
            )
          },
          {
            title: '配置',
            dataIndex: 'configAction',
            width: 120,
            render: (value, record) => (
              <Select size="small" value={value} style={{ width: 100 }} options={['可配置', '不可配置'].map((item) => ({ label: item, value: item }))} onChange={(next) => updatePermission(record.role, 'configAction', next)} />
            )
          },
          { title: '说明', dataIndex: 'note', ellipsis: true }
        ]}
      />
    </Card>
  );

  const rolePermissionMatrix = (
    <Card title="角色权限矩阵">
      <Table
        rowKey="role"
        size="small"
        dataSource={permissionPolicies}
        pagination={false}
        scroll={{ x: 1000 }}
        columns={[
          {
            title: '角色',
            dataIndex: 'role',
            width: 130,
            fixed: 'left',
            render: (value) => permissionRows.find((item) => item.role === value)?.roleName || value
          },
          {
            title: '数据范围',
            dataIndex: 'dataScope',
            width: 150,
            render: (value, record) => (
              <Select
                size="small"
                value={value}
                style={{ width: 130 }}
                options={[
                  { label: '全集团', value: 'all' },
                  { label: '本门店', value: 'store' },
                  { label: '本人客户', value: 'own' },
                  { label: '财务数据', value: 'finance' },
                  { label: '前台接待', value: 'frontdesk' }
                ]}
                onChange={(next) => updateRolePolicy(record.role, { dataScope: next as PermissionPolicy['dataScope'] })}
              />
            )
          },
          {
            title: '功能权限',
            dataIndex: 'permissions',
            render: (values: string[]) => (
              <Space wrap size={4}>
                {values.map((item) => <Tag key={item}>{item}</Tag>)}
              </Space>
            )
          },
          {
            title: '可访问路由',
            dataIndex: 'routes',
            ellipsis: true,
            render: (values: string[]) => values.includes('*') ? '全部路由' : values.join('、')
          }
        ]}
      />
    </Card>
  );

  const auditTable = (
    <Card title="操作审计">
      <Table
        rowKey="id"
        size="small"
        dataSource={audits.slice(0, 12)}
        pagination={false}
        columns={[
          { title: '时间', dataIndex: 'createdAt', render: formatDateTime },
          { title: '模块', dataIndex: 'module', render: (value) => <Tag color="blue">{value}</Tag> },
          { title: '动作', dataIndex: 'action' },
          { title: '操作人', dataIndex: 'operatorName' },
          { title: '对象', render: (_, record) => `${record.targetType}${record.targetName ? ` / ${record.targetName}` : ''}` },
          { title: '结果', dataIndex: 'result', render: (value) => <Tag color={value === '成功' ? 'green' : value === '拦截' ? 'orange' : 'red'}>{value}</Tag> },
          { title: '摘要', dataIndex: 'summary', ellipsis: true }
        ]}
      />
    </Card>
  );

  const businessDefinitions = (
    <div className="system-definition-grid">
      <Card title="核心业务口径">
        <Descriptions size="small" column={1}>
          {businessTerms.map((item) => (
            <Descriptions.Item key={item.label} label={item.label}>{item.value}</Descriptions.Item>
          ))}
        </Descriptions>
      </Card>
      <Card title="业务闭环">
        <Descriptions size="small" column={1}>
          {processTerms.map((item) => (
            <Descriptions.Item key={item.label} label={item.label}>{item.value}</Descriptions.Item>
          ))}
        </Descriptions>
      </Card>
    </div>
  );

  return (
    <div className="page system-config-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">系统配置</h1>
          <div className="page-subtitle">接口状态、字段权限、同步开关和操作审计</div>
        </div>
      </div>
      <Spin spinning={loading}>
        <Tabs
          className="system-config-tabs"
          items={[
            { key: 'overview', label: '配置总览', children: overview },
            { key: 'permissions', label: '字段权限', children: permissionMatrix },
            { key: 'rolePermissions', label: '角色权限', children: rolePermissionMatrix },
            { key: 'audits', label: '操作审计', children: auditTable },
            { key: 'definitions', label: '业务口径', children: businessDefinitions }
          ]}
        />
      </Spin>
    </div>
  );
}
