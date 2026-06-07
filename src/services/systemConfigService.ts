import { ApiMode, LlmProviderStatus, PermissionPolicy, Role, SyncProvider } from '../types';
import { FieldPermissionMatrixRow, fieldPermissionMatrix, updateFieldPermission } from '../utils/fieldAccess';
import { APP_MODE, isProductionMode } from '../utils/appMode';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { wait } from './timing';

export interface SystemStatus {
  mode: ApiMode;
  isProduction: boolean;
  dataRetentionDays: number;
  auditRetentionDays: number;
  demoWritesEnabled: boolean;
  productionWritePolicy: 'backend_only' | 'mock_adapter_allowed';
  storageBackend: 'memory' | 'json' | 'sqlite' | 'postgres';
  storageLocation?: string;
  database: {
    backend: 'memory' | 'json' | 'sqlite' | 'postgres';
    configured: boolean;
    storageLocation?: string;
    safeLocation?: string;
    adapterStatus: 'active' | 'contract_only' | 'inactive';
    productionReady: boolean;
    reason: string;
  };
  storageHealth?: {
    ok: boolean;
    schemaVersion?: string;
    integrityCheck?: string;
    foreignKeyViolationCount?: number;
    snapshotUpdatedAt?: string;
    coreTableCounts: Record<string, number>;
    checkedAt: string;
    errorMessage?: string;
  };
  businessReadRepository: {
    backend: 'none' | 'sqlite' | 'postgres';
    implementation: 'NoopBusinessReadRepository' | 'SqliteBusinessReadRepository' | 'PostgresSnapshotBusinessReadRepository' | 'PostgresTableBusinessReadRepository';
    enabled: boolean;
    adapterStatus: 'active' | 'contract_only' | 'inactive';
    coreOperationsReadModel: boolean;
    operationalEvidenceReadModel: boolean;
    snapshotPersistence?: boolean;
    limitation?: string;
  };
  businessWriteRepository: {
    backend: 'none' | 'sqlite' | 'postgres';
    implementation: 'NoopBusinessWriteRepository' | 'SqliteBusinessWriteRepository' | 'PostgresSnapshotBusinessWriteRepository' | 'PostgresTableBusinessWriteRepository';
    enabled: boolean;
    adapterStatus: 'active' | 'contract_only' | 'inactive';
    auditWrites: boolean;
    coreBatchWrites: boolean;
    configAssetWrites: boolean;
    snapshotPersistence?: boolean;
    limitation?: string;
  };
  dataIngestMode: 'manual' | 'provider';
  externalProviderMode: 'mock' | 'real';
  llmProvider?: LlmProviderStatus;
  externalProviderReadiness?: Array<{
    provider: SyncProvider;
    tier?: 'core' | 'reserved';
    configured: boolean;
    enabled: boolean;
    mode: 'mock' | 'real';
    runtimeReady: boolean;
    status: 'mock_ready' | 'ready' | 'not_configured';
    message: string;
    envKey: string;
    runtimeSwitchEnabled: boolean;
    adapterRegistered: boolean;
    missingRequirements: string[];
    requiredCapabilities?: string[];
    optionalCapabilities?: string[];
    idempotencyKey?: string;
    evidenceTables?: string[];
  }>;
  externalProviderCount: number;
  coreWorkflowControls: Array<{
    id: 'task' | 'payment' | 'membership' | 'assignment';
    name: string;
    backendDomain: string;
    stateMachine: string;
    backendEnforced: boolean;
    auditAction: string;
    persistenceBoundary: string;
    protectedRules: string[];
  }>;
  integrationCount: number;
  enabledIntegrationCount: number;
  configuredIntegrationCount: number;
  auditCount: number;
  productionReadiness: {
    overall: 'ready' | 'trial_ready' | 'blocked';
    blockerCount: number;
    warningCount: number;
    items: Array<{
      id: string;
      category: '运行模式' | '数据库' | '账号安全' | '仓库实现' | '核心流程' | '第三方接口' | '审计权限';
      status: 'pass' | 'warning' | 'blocker';
      title: string;
      detail: string;
      action?: string;
    }>;
  };
  goLiveChecklist: {
    overall: 'ready' | 'trial_ready' | 'blocked';
    localGatePassed: boolean;
    externalGatePassed: boolean;
    completedCount: number;
    externalRequiredCount: number;
    blockerCount: number;
    warningCount: number;
    items: Array<{
      id: string;
      stage: '本地门禁' | '目标环境' | '第三方接口' | '运营治理' | '商业化增强';
      status: 'pass' | 'warning' | 'blocker' | 'external_required';
      title: string;
      evidence: string;
      command?: string;
      nextAction?: string;
    }>;
  };
}

const permissionPolicies: PermissionPolicy[] = [
  { role: 'boss', routes: ['*'], permissions: ['view_all', 'manage_config', 'manage_knowledge', 'view_finance', 'assign_sales'], dataScope: 'all' },
  { role: 'admin', routes: ['*'], permissions: ['view_all', 'manage_config', 'manage_knowledge', 'view_finance', 'assign_sales'], dataScope: 'all' },
  { role: 'store_manager', routes: ['/workbench', '/vip-customers', '/assignments', '/tasks', '/communications', '/reports', '/frontdesk'], permissions: ['view_store', 'manage_knowledge', 'assign_sales'], dataScope: 'store' },
  { role: 'sales', routes: ['/workbench', '/vip-customers', '/tasks', '/communications', '/membership-payments', '/sms', '/ai-assistant'], permissions: ['view_own', 'send_message', 'write_follow'], dataScope: 'own' },
  { role: 'finance', routes: ['/workbench', '/membership-payments', '/pos-sync', '/reports'], permissions: ['view_all', 'view_finance'], dataScope: 'finance' },
  { role: 'frontdesk', routes: ['/workbench', '/frontdesk'], permissions: ['view_store', 'frontdesk_receive'], dataScope: 'frontdesk' },
  { role: 'system_admin', routes: ['*'], permissions: ['view_all', 'manage_config', 'manage_knowledge', 'assign_sales'], dataScope: 'all' }
];

export async function getSystemStatus() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SystemStatus>('/api/system/status'));
  return wait<SystemStatus>({
    mode: APP_MODE,
    isProduction: isProductionMode(),
    dataRetentionDays: 1095,
    auditRetentionDays: 1825,
    demoWritesEnabled: !isProductionMode(),
    productionWritePolicy: isProductionMode() ? 'backend_only' : 'mock_adapter_allowed',
    storageBackend: 'memory',
    database: {
      backend: 'memory',
      configured: false,
      adapterStatus: 'inactive',
      productionReady: false,
      reason: '当前使用内存仓库，服务重启后数据会丢失。'
    },
    businessReadRepository: {
      backend: 'none',
      implementation: 'NoopBusinessReadRepository',
      enabled: false,
      adapterStatus: 'inactive',
      coreOperationsReadModel: false,
      operationalEvidenceReadModel: false
    },
    businessWriteRepository: {
      backend: 'none',
      implementation: 'NoopBusinessWriteRepository',
      enabled: false,
      adapterStatus: 'inactive',
      auditWrites: false,
      coreBatchWrites: false,
      configAssetWrites: false
    },
    dataIngestMode: 'manual',
    externalProviderMode: 'mock',
    llmProvider: {
      provider: '规则引擎',
      enabled: false,
      configured: false,
      runtimeReady: false,
      mode: 'fallback',
      status: 'fallback',
      model: 'rule-ai-coach',
      message: '演示模式使用规则引擎生成AI建议',
      missingRequirements: ['REAL_LLM_PROVIDER_ENABLED', 'BAILIAN_API_KEY'],
      lastCheckedAt: new Date().toISOString()
    },
    externalProviderReadiness: [],
    externalProviderCount: 6,
    coreWorkflowControls: [
      {
        id: 'task',
        name: '跟进任务状态机',
        backendDomain: 'server/domain/followTaskDomain.ts',
        stateMachine: 'allowedTaskStatusTransitions',
        backendEnforced: false,
        auditAction: '演示模式未启用后端状态机门禁',
        persistenceBoundary: 'demo-memory',
        protectedRules: ['正式部署后由后端约束任务完成、延期、店长处理和后续任务生成']
      },
      {
        id: 'payment',
        name: '支付订单状态机',
        backendDomain: 'server/domain/paymentDomain.ts',
        stateMachine: 'allowedPaymentTransitions',
        backendEnforced: false,
        auditAction: '演示模式未启用正式支付门禁',
        persistenceBoundary: 'demo-memory',
        protectedRules: ['正式部署后禁止前端模拟支付成功']
      },
      {
        id: 'membership',
        name: '会员权益状态机',
        backendDomain: 'server/domain/membershipDomain.ts',
        stateMachine: 'allowedMembershipTransitions',
        backendEnforced: false,
        auditAction: '演示模式未启用正式权益门禁',
        persistenceBoundary: 'demo-memory',
        protectedRules: ['正式部署后会员续费必须经过支付或财务确认']
      },
      {
        id: 'assignment',
        name: 'VIP客户分配状态机',
        backendDomain: 'server/domain/assignmentDomain.ts',
        stateMachine: 'validateAssignmentDecision',
        backendEnforced: false,
        auditAction: '演示模式未启用正式分配门禁',
        persistenceBoundary: 'demo-memory',
        protectedRules: ['正式部署后非VIP不可分配，店长只能分配本店客户给本店在职销售']
      }
    ],
    integrationCount: 0,
    enabledIntegrationCount: 0,
    configuredIntegrationCount: 0,
    auditCount: 0,
    productionReadiness: {
      overall: 'blocked',
      blockerCount: 1,
      warningCount: 1,
      items: [
        {
          id: 'demo-mode',
          category: '运行模式',
          status: 'warning',
          title: '当前是演示模式',
          detail: '演示模式用于业务验收，不代表正式部署。'
        },
        {
          id: 'database',
          category: '数据库',
          status: 'blocker',
          title: '未启用生产数据库',
          detail: '本地演示未连接PostgreSQL。'
        }
      ]
    },
    goLiveChecklist: {
      overall: 'blocked',
      localGatePassed: false,
      externalGatePassed: false,
      completedCount: 1,
      externalRequiredCount: 2,
      blockerCount: 1,
      warningCount: 1,
      items: [
        {
          id: 'local-go-live-check',
          stage: '本地门禁',
          status: 'pass',
          title: '本地一键交付门禁已配置',
          evidence: '演示环境只展示门禁说明，真实结果以后端 /api/system/status 为准。',
          command: 'npm run go-live:check'
        },
        {
          id: 'database',
          stage: '目标环境',
          status: 'blocker',
          title: '未启用生产数据库',
          evidence: '本地演示未连接PostgreSQL。',
          nextAction: '配置 DATABASE_URL 并执行 PostgreSQL 演练。'
        },
        {
          id: 'provider-integration',
          stage: '第三方接口',
          status: 'external_required',
          title: '第三方接口待联调',
          evidence: '演示模式未接真实 POS/CRM/企微/TicNote/短信/支付。'
        }
      ]
    }
  });
}

export async function getFieldPermissionRows() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<FieldPermissionMatrixRow[]>('/api/system/field-permissions'));
  return wait([...fieldPermissionMatrix]);
}

export async function updateSystemFieldPermission(role: Role, patch: Partial<FieldPermissionMatrixRow>) {
  if (isBackendApiEnabled()) {
    const row = await unwrapApiResponse(apiRequest<FieldPermissionMatrixRow>(`/api/system/field-permissions/${role}`, { method: 'PATCH', body: patch }));
    updateFieldPermission(role, row);
    return row;
  }
  const row = updateFieldPermission(role, patch);
  return wait(row || null);
}

export async function getPermissionPolicies() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<PermissionPolicy[]>('/api/system/permission-policies'));
  return wait([...permissionPolicies]);
}

export async function updatePermissionPolicy(role: Role, patch: Partial<PermissionPolicy>) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<PermissionPolicy>(`/api/system/permission-policies/${role}`, { method: 'PATCH', body: patch }));
  const target = permissionPolicies.find((item) => item.role === role);
  if (target) Object.assign(target, patch, { role });
  return wait(target || null);
}

export const systemConfigService = {
  getSystemStatus,
  getFieldPermissionRows,
  updateSystemFieldPermission,
  getPermissionPolicies,
  updatePermissionPolicy
};
