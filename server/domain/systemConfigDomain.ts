import { LlmProviderStatus, PermissionPolicy, Role, User } from '../../src/types';
import { FieldPermissionMatrixRow } from '../../src/utils/fieldAccess';
import { allowedAssignmentDecisionRules } from '../../src/utils/assignmentStateMachine';
import { allowedMembershipTransitions } from '../../src/utils/membershipStateMachine';
import { allowedPaymentTransitions } from '../../src/utils/paymentStateMachine';
import { PermissionKey } from '../../src/utils/permissions';
import { allowedTaskStatusTransitions } from '../../src/utils/taskStateMachine';
import { createAudit } from '../audit';
import { requireRoles } from '../auth';
import { getRepositoryStorageInfo, ServerDB } from '../repository';
import { coreExternalProviders, externalProviderMode, getExternalProviderReadiness, type ProviderReadiness } from '../providers/externalProviders';
import { getLlmProviderStatus } from '../providers/llmProvider';
import { getBusinessReadRepositoryStatus, type BusinessReadRepositoryStatus } from '../db/businessReadRepository';
import { getBusinessWriteRepositoryStatus, type BusinessWriteRepositoryStatus } from '../db/businessWriteRepository';
import { type DatabaseBackendConfig } from '../db/databaseConfig';

type SystemConfigErrorCode = 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION_ERROR' | 'STATE_TRANSITION_DENIED';

export type SystemConfigWorkflowResult<T> =
  | {
      ok: true;
      data: T;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: SystemConfigErrorCode;
      message: string;
    };

export interface SystemStatus {
  mode: ServerDB['systemSettings']['mode'];
  isProduction: boolean;
  dataRetentionDays: number;
  auditRetentionDays: number;
  demoWritesEnabled: boolean;
  productionWritePolicy: ServerDB['systemSettings']['productionWritePolicy'];
  storageBackend: 'memory' | 'json' | 'sqlite' | 'postgres';
  storageLocation?: string;
  database: DatabaseBackendConfig;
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
  businessReadRepository: BusinessReadRepositoryStatus;
  businessWriteRepository: BusinessWriteRepositoryStatus;
  dataIngestMode: 'manual' | 'provider';
  externalProviderMode: 'mock' | 'real';
  externalProviderReadiness: ProviderReadiness[];
  externalProviderCount: number;
  llmProvider: LlmProviderStatus;
  coreWorkflowControls: CoreWorkflowControl[];
  integrationCount: number;
  enabledIntegrationCount: number;
  configuredIntegrationCount: number;
  auditCount: number;
  productionReadiness: ProductionReadinessReport;
  goLiveChecklist: GoLiveChecklistReport;
}

export interface ProductionReadinessItem {
  id: string;
  category: '运行模式' | '数据库' | '账号安全' | '仓库实现' | '核心流程' | '第三方接口' | '审计权限';
  status: 'pass' | 'warning' | 'blocker';
  title: string;
  detail: string;
  action?: string;
}

export interface ProductionReadinessReport {
  overall: 'ready' | 'trial_ready' | 'blocked';
  blockerCount: number;
  warningCount: number;
  items: ProductionReadinessItem[];
}

export interface GoLiveChecklistItem {
  id: string;
  stage: '本地门禁' | '目标环境' | '第三方接口' | '运营治理' | '商业化增强';
  status: 'pass' | 'warning' | 'blocker' | 'external_required';
  title: string;
  evidence: string;
  command?: string;
  nextAction?: string;
}

export interface GoLiveChecklistReport {
  overall: 'ready' | 'trial_ready' | 'blocked';
  localGatePassed: boolean;
  externalGatePassed: boolean;
  completedCount: number;
  externalRequiredCount: number;
  blockerCount: number;
  warningCount: number;
  items: GoLiveChecklistItem[];
}

export interface CoreWorkflowControl {
  id: 'task' | 'payment' | 'membership' | 'assignment';
  name: string;
  backendDomain: string;
  stateMachine: string;
  backendEnforced: boolean;
  auditAction: string;
  persistenceBoundary: string;
  protectedRules: string[];
}

const allRoles: Role[] = ['boss', 'admin', 'store_manager', 'sales', 'finance', 'frontdesk', 'system_admin'];
const privilegedConfigRoles: Role[] = ['boss', 'admin', 'system_admin'];
const validDataScopes: PermissionPolicy['dataScope'][] = ['all', 'store', 'own', 'finance', 'frontdesk'];
const validPermissions: PermissionKey[] = [
  'view_all',
  'view_store',
  'view_own',
  'send_message',
  'write_follow',
  'manage_config',
  'manage_knowledge',
  'view_finance',
  'assign_sales',
  'frontdesk_receive'
];

function getDataIngestMode(): 'manual' | 'provider' {
  return process.env.DATA_INGEST_MODE === 'manual' ? 'manual' : 'provider';
}

function isCrmOrPosProvider(provider: string) {
  return provider === 'CRM' || provider === 'POS';
}

const fieldValueOptions: {
  [K in Exclude<keyof FieldPermissionMatrixRow, 'role' | 'roleName' | 'dataScope' | 'note'>]: Array<FieldPermissionMatrixRow[K]>;
} = {
  customerPhone: ['完整', '脱敏', '不可见'],
  consumptionAmount: ['完整', '按权限隐藏'],
  storedValueAndPoints: ['完整', '按权限隐藏'],
  paymentLink: ['可查看复制', '不可查看'],
  messageAction: ['可触达', '不可触达'],
  exportData: ['可导出', '不可导出', '仅本店导出'],
  configAction: ['可配置', '不可配置']
};

function canManageSystemConfig(user: User | null) {
  return requireRoles(user, privilegedConfigRoles);
}

function parseRole(value?: string): Role | undefined {
  return allRoles.includes(value as Role) ? (value as Role) : undefined;
}

function blockedAudit(db: ServerDB, user: User, action: string, summary: string, targetId?: string, before?: string, after?: string) {
  createAudit(db, user, {
    module: '系统配置',
    action,
    targetType: '系统',
    targetId,
    before,
    after,
    summary,
    result: '拦截'
  });
}

function sanitizeFieldPermissionPatch(patch: Partial<FieldPermissionMatrixRow>) {
  const sanitized: Partial<FieldPermissionMatrixRow> = {};
  const record = patch as Record<string, unknown>;

  Object.entries(fieldValueOptions).forEach(([key, options]) => {
    const value = record[key];
    if (options.includes(value as never)) {
      Object.assign(sanitized, { [key]: value });
    }
  });

  if (typeof patch.dataScope === 'string' && patch.dataScope.trim()) sanitized.dataScope = patch.dataScope.trim();
  if (typeof patch.note === 'string') sanitized.note = patch.note.trim().slice(0, 120);

  return sanitized;
}

function sanitizePermissionPolicyPatch(patch: Partial<PermissionPolicy>) {
  const sanitized: Partial<PermissionPolicy> = {};
  if (Array.isArray(patch.routes)) {
    sanitized.routes = [...new Set(patch.routes.map(String).map((item) => item.trim()).filter(Boolean))];
  }
  if (Array.isArray(patch.permissions)) {
    sanitized.permissions = [
      ...new Set(
        patch.permissions
          .map(String)
          .filter((item): item is PermissionKey => validPermissions.includes(item as PermissionKey))
      )
    ];
  }
  if (patch.dataScope && validDataScopes.includes(patch.dataScope)) sanitized.dataScope = patch.dataScope;
  return sanitized;
}

function keepsConfigAccess(role: Role, policy: PermissionPolicy) {
  if (!privilegedConfigRoles.includes(role)) return true;
  return policy.routes.includes('*') && policy.permissions.includes('manage_config') && policy.dataScope === 'all';
}

function buildCoreWorkflowControls(): CoreWorkflowControl[] {
  return [
    {
      id: 'task',
      name: '跟进任务状态机',
      backendDomain: 'server/domain/followTaskDomain.ts',
      stateMachine: `allowedTaskStatusTransitions:${Object.keys(allowedTaskStatusTransitions).length}`,
      backendEnforced: true,
      auditAction: '任务状态流转拦截 / 完成/更新跟进 / 店长督办处理',
      persistenceBoundary: 'persistCoreBusinessBatch(followTasks, interactions, smsSendRecords, wecomMessages)',
      protectedRules: [
        '已完成或已取消任务不能重复处理',
        '需再跟进必须填写晚于当前时间的下次跟进时间',
        '需要店长处理必须填写明确原因',
        '短信或企微provider失败时不更新任务完成状态',
        '店长督办、退回、处理和取消必须走后端审计'
      ]
    },
    {
      id: 'payment',
      name: '支付订单状态机',
      backendDomain: 'server/domain/paymentDomain.ts',
      stateMachine: `allowedPaymentTransitions:${Object.keys(allowedPaymentTransitions).length}`,
      backendEnforced: true,
      auditAction: '创建支付订单 / 财务确认线下支付 / 支付回调 / 支付状态流转拦截',
      persistenceBoundary: 'persistCoreBusinessBatch(paymentOrders, memberships, interactions, providerCallbackEvents)',
      protectedRules: [
        '正式模式禁止前端模拟支付成功',
        '线上支付成功只能来自后端provider回调',
        '线下支付成功必须由财务确认',
        '支付成功后才更新会员权益状态和有效期'
      ]
    },
    {
      id: 'membership',
      name: '会员权益状态机',
      backendDomain: 'server/domain/membershipDomain.ts',
      stateMachine: `allowedMembershipTransitions:${Object.keys(allowedMembershipTransitions).length}`,
      backendEnforced: true,
      auditAction: '创建会员权益 / 更新会员权益 / 会员状态流转拦截 / 手动登记续费',
      persistenceBoundary: 'persistCoreBusinessBatch(memberships, interactions)',
      protectedRules: [
        '非VIP不能创建专属权益包',
        '销售不能绕过支付订单手动续费',
        '会员身份字段不可通过普通更新改写',
        '取消或冻结等终止状态不能被任意恢复'
      ]
    },
    {
      id: 'assignment',
      name: 'VIP客户分配状态机',
      backendDomain: 'server/domain/assignmentDomain.ts',
      stateMachine: `validateAssignmentDecision:${allowedAssignmentDecisionRules.length}`,
      backendEnforced: true,
      auditAction: '客户分配 / 销售转交 / 客户分配拦截',
      persistenceBoundary: 'persistCoreBusinessBatch(customers, customerTransfers, followTasks, interactions)',
      protectedRules: [...allowedAssignmentDecisionRules]
    }
  ];
}

function buildProductionReadinessReport(db: ServerDB, options: {
  storage: ReturnType<typeof getRepositoryStorageInfo>;
  businessReadRepository: BusinessReadRepositoryStatus;
  businessWriteRepository: BusinessWriteRepositoryStatus;
  externalProviderMode: 'mock' | 'real';
  externalProviderReadiness: ProviderReadiness[];
  llmProvider: LlmProviderStatus;
  coreWorkflowControls: CoreWorkflowControl[];
}): ProductionReadinessReport {
  const items: ProductionReadinessItem[] = [];
  const add = (item: ProductionReadinessItem) => items.push(item);
  const modeIsProduction = db.systemSettings.mode === 'production';
  const manualDataMode = getDataIngestMode() === 'manual';

  add({
    id: 'app-mode',
    category: '运行模式',
    status: modeIsProduction ? 'pass' : 'warning',
    title: modeIsProduction ? '已启用正式运行模式' : '当前仍是演示运行模式',
    detail: modeIsProduction ? '生产写入策略和外部provider门禁按正式模式生效。' : '演示模式适合业务验收，不代表正式部署状态。',
    action: modeIsProduction ? undefined : '部署试点环境时设置 APP_MODE=production 和 VITE_APP_MODE=production。'
  });

  const allowTrialDatabase = process.env.ALLOW_TRIAL_DATABASE_IN_PRODUCTION === 'true';
  const sqlitePhase1Trial =
    modeIsProduction &&
    allowTrialDatabase &&
    options.storage.database.backend === 'sqlite' &&
    !options.storage.database.productionReady;

  add({
    id: 'database',
    category: '数据库',
    status: options.storage.database.productionReady ? 'pass' : sqlitePhase1Trial ? 'warning' : 'blocker',
    title: options.storage.database.productionReady
      ? '生产数据库已配置'
      : sqlitePhase1Trial
        ? 'SQLite 试点库（阶段一允许）'
        : '生产数据库未达标',
    detail: sqlitePhase1Trial
      ? `${options.storage.database.reason} 当前为阶段一交付形态，可继续业务验收；正式商用前需切换 PostgreSQL。`
      : options.storage.database.reason,
    action: options.storage.database.productionReady
      ? undefined
      : sqlitePhase1Trial
        ? '正式商用前配置 DATABASE_URL（PostgreSQL）并执行 db:postgres:migrate。'
        : '正式上线需要配置 PostgreSQL DATABASE_URL，并完成 migration；试点可设置 ALLOW_TRIAL_DATABASE_IN_PRODUCTION=true 使用 SQLite。'
  });

  add({
    id: 'session-secret',
    category: '账号安全',
    status: process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32 ? 'pass' : modeIsProduction ? 'blocker' : 'warning',
    title: process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32 ? '会话密钥已配置' : '会话密钥未配置或过短',
    detail: '生产登录 token 依赖 SESSION_SECRET 做 HMAC 签名。',
    action: '生产环境设置长度不少于32位的 SESSION_SECRET。'
  });

  if (process.env.BOOTSTRAP_ADMIN_PASSWORD) {
    add({
      id: 'bootstrap-password',
      category: '账号安全',
      status: 'warning',
      title: '首次初始化密码仍在环境变量中',
      detail: 'BOOTSTRAP_ADMIN_PASSWORD 只应用于首次初始化老板/管理员/系统管理员密码。',
      action: '初始化完成后移除 BOOTSTRAP_ADMIN_PASSWORD，并改用正式账号密码管理流程。'
    });
  }

  add({
    id: 'business-read-repository',
    category: '仓库实现',
    status: options.businessReadRepository.adapterStatus === 'active' ? 'pass' : options.businessReadRepository.adapterStatus === 'contract_only' ? 'warning' : 'blocker',
    title: options.businessReadRepository.adapterStatus === 'active'
      ? '表级读取仓库已接入'
      : options.businessReadRepository.coreOperationsReadModel || options.businessReadRepository.operationalEvidenceReadModel
        ? '核心表级读取已部分接入'
        : '表级读取仓库尚未完全接入',
    detail: options.businessReadRepository.limitation || `${options.businessReadRepository.backend} / ${options.businessReadRepository.implementation}`,
    action: options.businessReadRepository.adapterStatus === 'active' ? undefined : '大型客户大数据量上线前，继续补PostgreSQL报表聚合、复杂分页和更多纯表级DAO。'
  });

  add({
    id: 'business-write-repository',
    category: '仓库实现',
    status: options.businessWriteRepository.adapterStatus === 'active' ? 'pass' : options.businessWriteRepository.adapterStatus === 'contract_only' ? 'warning' : 'blocker',
    title: options.businessWriteRepository.adapterStatus === 'active'
      ? '表级写入仓库已接入'
      : options.businessWriteRepository.coreBatchWrites || options.businessWriteRepository.auditWrites || options.businessWriteRepository.configAssetWrites
        ? '核心表级写入已部分接入'
        : '表级写入仓库尚未完全接入',
    detail: options.businessWriteRepository.limitation || `${options.businessWriteRepository.backend} / ${options.businessWriteRepository.implementation}`,
    action: options.businessWriteRepository.adapterStatus === 'active' ? undefined : '大型客户大数据量上线前，继续补PostgreSQL报表聚合、复杂分页和更多纯表级DAO。'
  });

  const missingWorkflowControls = options.coreWorkflowControls.filter((item) => !item.backendEnforced || item.protectedRules.length === 0);
  add({
    id: 'core-workflow-controls',
    category: '核心流程',
    status: missingWorkflowControls.length ? 'blocker' : 'pass',
    title: missingWorkflowControls.length ? '核心业务状态机缺少后端约束' : '核心业务状态机已后端执行',
    detail: options.coreWorkflowControls
      .map((item) => `${item.name}：${item.protectedRules.length}条规则，${item.auditAction}`)
      .join('；'),
    action: missingWorkflowControls.length ? '补齐任务、支付、会员和客户分配的后端状态机、审计和持久化边界。' : undefined
  });

  const coreProviderReadiness = options.externalProviderReadiness.filter((item) => item.tier === 'core');
  const notConfiguredProviders = coreProviderReadiness.filter((item) => item.status === 'not_configured' && !(manualDataMode && isCrmOrPosProvider(item.provider)));
  const reservedManualProviders = manualDataMode
    ? coreProviderReadiness.filter((item) => item.status === 'not_configured' && isCrmOrPosProvider(item.provider))
    : [];
  add({
    id: 'external-providers',
    category: '第三方接口',
    status: notConfiguredProviders.length || reservedManualProviders.length ? 'warning' : 'pass',
    title: reservedManualProviders.length ? 'CRM/POS接口预留，当前使用手工数据模式' : notConfiguredProviders.length ? '外部接口尚未全部配置' : '外部接口运行态已配置',
    detail: reservedManualProviders.length
      ? `DATA_INGEST_MODE=manual；${reservedManualProviders.map((item) => item.provider).join('、')} 接口预留，待授权参数；当前用客户新增、CRM会员CSV导入、POS消费CSV导入跑核心销售闭环。${notConfiguredProviders.length ? `其他未配置接口：${notConfiguredProviders.map((item) => item.provider).join('、')}。` : ''}`
      : notConfiguredProviders.length
        ? `核心接口未配置：${notConfiguredProviders.map((item) => item.provider).join('、')}。系统仍可用手工录入和导入跑核心销售闭环。`
        : 'POS、CRM、企微、TicNote、短信、支付 6 个核心 provider 已进入可联调状态。',
    action: reservedManualProviders.length
      ? '客户提供CRM/POS授权参数后，将 DATA_INGEST_MODE 改为 provider，打开 REAL_CRM_PROVIDER_ENABLED / REAL_POS_PROVIDER_ENABLED 并做真实接口联调。'
      : notConfiguredProviders.length
        ? '按第三方接口联调清单逐个替换provider实现并配置密钥引用。'
        : undefined
  });

  add({
    id: 'llm-provider',
    category: '第三方接口',
    status: options.llmProvider.runtimeReady ? 'pass' : 'warning',
    title: options.llmProvider.runtimeReady ? '大模型API已接入' : '大模型API未启用真实Provider',
    detail: options.llmProvider.runtimeReady
      ? `${options.llmProvider.provider} ${options.llmProvider.model} 可用于AI助手、销售建议和训练建议。`
      : `${options.llmProvider.message}。规则引擎仍可兜底，但正式销售训练建议建议接入真实大模型。`,
    action: options.llmProvider.runtimeReady ? undefined : '配置 REAL_LLM_PROVIDER_ENABLED=true、BAILIAN_API_KEY、BAILIAN_OPENAI_BASE_URL 和 BAILIAN_MODEL。'
  });

  add({
    id: 'audit-permission',
    category: '审计权限',
    status: db.fieldPermissions.length && db.permissionPolicies.length ? 'pass' : 'blocker',
    title: db.fieldPermissions.length && db.permissionPolicies.length ? '字段权限和角色权限已加载' : '权限矩阵缺失',
    detail: `字段权限 ${db.fieldPermissions.length} 条，角色权限 ${db.permissionPolicies.length} 条，审计记录 ${db.operationAudits.length} 条。`,
    action: db.fieldPermissions.length && db.permissionPolicies.length ? undefined : '恢复字段权限矩阵和角色权限矩阵后再进入试点。'
  });

  const blockerCount = items.filter((item) => item.status === 'blocker').length;
  const warningCount = items.filter((item) => item.status === 'warning').length;
  return {
    overall: blockerCount > 0 ? 'blocked' : warningCount > 0 ? 'trial_ready' : 'ready',
    blockerCount,
    warningCount,
    items
  };
}

function buildGoLiveChecklistReport(db: ServerDB, options: {
  storage: ReturnType<typeof getRepositoryStorageInfo>;
  productionReadiness: ProductionReadinessReport;
  businessReadRepository: BusinessReadRepositoryStatus;
  businessWriteRepository: BusinessWriteRepositoryStatus;
  externalProviderMode: 'mock' | 'real';
  externalProviderReadiness: ProviderReadiness[];
  llmProvider: LlmProviderStatus;
  coreWorkflowControls: CoreWorkflowControl[];
}): GoLiveChecklistReport {
  const items: GoLiveChecklistItem[] = [];
  const add = (item: GoLiveChecklistItem) => items.push(item);
  const coreProviders = options.externalProviderReadiness.filter((item) => item.tier === 'core');
  const allCoreProvidersReady = coreProviders.length >= 6 && coreProviders.every((item) => item.status === 'ready' && item.runtimeReady);
  const manualDataMode = getDataIngestMode() === 'manual';
  const stateMachinesReady = options.coreWorkflowControls.every((item) => item.backendEnforced && item.protectedRules.length > 0);
  const activeUsers = db.users.filter((user) => user.status === '在职');
  const accountPasswordReady = activeUsers.length > 0 && activeUsers.every((user) => Boolean((user as User & { passwordHash?: string }).passwordHash));
  const sensitiveFieldAuditReady = db.operationAudits.some((audit) => audit.action.includes('查看敏感字段'));
  const exportAuditReady = db.operationAudits.some((audit) => audit.action.includes('导出') || audit.action.includes('复制支付链接'));
  const aiSuggestionReady = db.knowledgeItems.some((item) => item.referenceCount > 0 || item.usageCount > 0) && db.salesActionReviews.every((review) => Boolean(review.modelVersion && review.rubricVersion && review.reviewStatus && review.appealStatus));
  const knowledgeGovernanceReady = db.knowledgeItems.length > 0 && db.knowledgeItems.every((item) => Boolean(item.version && item.revision && typeof item.referenceCount === 'number'));
  const taskGenerationReady = db.taskGenerationRuns.length > 0 && db.taskGenerationRetryJobs.length >= 0;
  const rehearsalPassed = Boolean(process.env.POSTGRES_REHEARSAL_PASSED_AT);
  const productionSmokePassed = Boolean(process.env.PRODUCTION_SMOKE_PASSED_AT);
  const loadTestPassed = Boolean(process.env.LOAD_TEST_PASSED_AT);
  const targetGoLivePassed = Boolean(process.env.TARGET_GO_LIVE_CHECK_PASSED_AT);

  add({
    id: 'local-go-live-check',
    stage: '本地门禁',
    status: 'pass',
    title: '本地一键交付门禁已配置',
    evidence: 'package.json 保留 go-live:check，覆盖类型检查、服务端测试、正式扫描、环境预检、provider契约dry-run、前端测试、PostgreSQL plan、构建、E2E和核心API负载dry-run。',
    command: 'npm run go-live:check',
    nextAction: '每次交付前必须在当前分支重新执行并保存输出。'
  });

  add({
    id: 'release-evidence-package',
    stage: '本地门禁',
    status: 'pass',
    title: '交付证据包生成入口已配置',
    evidence: 'package.json 保留 release:evidence，可把本地门禁、目标PostgreSQL、真实provider、生产smoke和负载冒烟的通过标记汇总成 reports/release-evidence.md/json。',
    command: 'npm run release:evidence',
    nextAction: '交付前在执行 go-live:check、目标环境rehearsal、provider契约、production smoke 和 load 后生成证据包并归档。'
  });

  add({
    id: 'target-go-live-check',
    stage: '目标环境',
    status: targetGoLivePassed ? 'pass' : 'external_required',
    title: targetGoLivePassed ? '目标环境严格验收已标记通过' : '目标环境严格验收待执行',
    evidence: targetGoLivePassed ? `TARGET_GO_LIVE_CHECK_PASSED_AT=${process.env.TARGET_GO_LIVE_CHECK_PASSED_AT}` : '本地门禁不能替代目标环境验收；严格验收会强制检查生产模式、PostgreSQL、真实provider、smoke和负载冒烟。',
    command: 'npm run go-live:target-check',
    nextAction: targetGoLivePassed ? undefined : '在预生产或客户目标环境执行严格验收，并保存 release evidence 报告。'
  });

  add({
    id: 'production-readiness',
    stage: '本地门禁',
    status: options.productionReadiness.blockerCount > 0 ? 'blocker' : options.productionReadiness.warningCount > 0 ? 'warning' : 'pass',
    title: '系统运行状态门禁',
    evidence: `productionReadiness=${options.productionReadiness.overall}，阻塞${options.productionReadiness.blockerCount}，风险${options.productionReadiness.warningCount}。`,
    nextAction: options.productionReadiness.blockerCount > 0 ? '先处理 productionReadiness 中的 blocker 项。' : undefined
  });

  add({
    id: 'postgres-target-rehearsal',
    stage: '目标环境',
    status: rehearsalPassed ? 'pass' : 'external_required',
    title: rehearsalPassed ? '目标 PostgreSQL 演练已标记通过' : '目标 PostgreSQL 演练待执行',
    evidence: rehearsalPassed ? `POSTGRES_REHEARSAL_PASSED_AT=${process.env.POSTGRES_REHEARSAL_PASSED_AT}` : options.storage.database.reason,
    command: 'npm run env:production-check && DATABASE_URL=postgres://... SESSION_SECRET=... npm run db:postgres:rehearsal',
    nextAction: rehearsalPassed ? undefined : '在客户目标环境执行 migration、备份、恢复和生产 smoke 演练。'
  });

  add({
    id: 'repository-boundary',
    stage: '目标环境',
    status: options.businessReadRepository.enabled && options.businessWriteRepository.enabled ? 'pass' : 'blocker',
    title: '业务读写仓库边界',
    evidence: `read=${options.businessReadRepository.adapterStatus}/${options.businessReadRepository.implementation}，write=${options.businessWriteRepository.adapterStatus}/${options.businessWriteRepository.implementation}`,
    nextAction: options.businessReadRepository.enabled && options.businessWriteRepository.enabled ? undefined : '正式试点必须启用后端业务读写仓库，禁止依赖前端状态。'
  });

  add({
    id: 'production-smoke',
    stage: '目标环境',
    status: productionSmokePassed ? 'pass' : 'external_required',
    title: productionSmokePassed ? '生产 smoke 已标记通过' : '生产 smoke 待目标环境执行',
    evidence: productionSmokePassed ? `PRODUCTION_SMOKE_PASSED_AT=${process.env.PRODUCTION_SMOKE_PASSED_AT}` : '本地只能验证脚本存在；真实账号、真实数据库和真实provider状态需要目标环境执行。',
    command: 'npm run smoke:production',
    nextAction: productionSmokePassed ? undefined : '目标环境部署后，用真实管理员账号执行 smoke 并保存报告。'
  });

  add({
    id: 'provider-integration',
    stage: '第三方接口',
    status: allCoreProvidersReady ? 'pass' : manualDataMode ? 'warning' : 'external_required',
    title: allCoreProvidersReady ? '6个核心 provider 已联调就绪' : manualDataMode ? 'CRM/POS接口预留，当前使用手工/CSV数据模式' : '6个核心 provider 仍需真实联调',
    evidence: manualDataMode
      ? `DATA_INGEST_MODE=manual；CRM/POS接口预留，待授权参数；真实provider状态保留：${coreProviders.map((item) => `${item.provider}:${item.status}`).join('、') || '未返回核心provider状态'}`
      : coreProviders.map((item) => `${item.provider}:${item.status}`).join('、') || '未返回核心provider状态',
    command: 'PROVIDER_CONTRACT_STRICT=true *_PROVIDER_PROXY_URL=... npm run provider:contract-check && EXTERNAL_PROVIDER_MODE=real REAL_*_PROVIDER_ENABLED=true npm run smoke:production',
    nextAction: allCoreProvidersReady ? undefined : manualDataMode ? '客户提供CRM/POS授权参数、门店/终端映射和接口权限后，将 DATA_INGEST_MODE 改为 provider，再按 provider readiness 做真实联调验收。' : '按 POS、CRM、企业微信、TicNote、短信、支付顺序接入 HTTP proxy adapter，先跑契约自检，再确认系统请求日志。'
  });

  add({
    id: 'core-state-machines',
    stage: '运营治理',
    status: stateMachinesReady ? 'pass' : 'blocker',
    title: '核心业务状态机后端约束',
    evidence: options.coreWorkflowControls.map((item) => `${item.id}:${item.backendEnforced ? 'backend' : 'missing'}:${item.protectedRules.length}`).join('、'),
    nextAction: stateMachinesReady ? undefined : '补齐任务、支付、会员、分配的后端状态机和审计。'
  });

  add({
    id: 'account-lifecycle',
    stage: '运营治理',
    status: accountPasswordReady ? 'pass' : 'warning',
    title: '生产账号生命周期',
    evidence: `在职账号 ${activeUsers.length} 个，密码哈希已配置 ${activeUsers.filter((user) => Boolean((user as User & { passwordHash?: string }).passwordHash)).length} 个。`,
    nextAction: accountPasswordReady ? '大型客户商用前继续接入 MFA/SSO 和离职禁用流程。' : '试点账号必须完成密码初始化，禁止角色模拟登录进入生产。'
  });

  add({
    id: 'audit-governance',
    stage: '运营治理',
    status: db.operationAudits.length > 0 && sensitiveFieldAuditReady ? (exportAuditReady ? 'pass' : 'warning') : 'blocker',
    title: '审计与敏感字段治理',
    evidence: `审计记录 ${db.operationAudits.length} 条，敏感字段查看审计 ${sensitiveFieldAuditReady ? '有' : '无'}，导出/复制审计 ${exportAuditReady ? '有' : '待验证'}。`,
    nextAction: exportAuditReady ? undefined : '上线前至少验证一次敏感导出、支付链接复制和越权拦截审计。'
  });

  add({
    id: 'ai-and-knowledge-governance',
    stage: '运营治理',
    status: aiSuggestionReady && knowledgeGovernanceReady && options.llmProvider.runtimeReady ? 'pass' : 'warning',
    title: 'AI建议、质检和知识库治理',
    evidence: `AI质检 ${db.salesActionReviews.length} 条，知识 ${db.knowledgeItems.length} 条，知识版本字段 ${knowledgeGovernanceReady ? '完整' : '不完整'}，大模型 ${options.llmProvider.status}。`,
    nextAction: aiSuggestionReady && knowledgeGovernanceReady && options.llmProvider.runtimeReady ? '上线后继续补真实样本抽检和模型评估。' : '补齐AI质检复核、知识版本、引用追踪和大模型API后再用于绩效问责。'
  });

  add({
    id: 'task-generation-scheduler',
    stage: '运营治理',
    status: taskGenerationReady ? 'pass' : 'warning',
    title: '后端任务生成和补偿',
    evidence: `任务生成运行记录 ${db.taskGenerationRuns.length} 条，重试队列 ${db.taskGenerationRetryJobs.length} 条。`,
    nextAction: taskGenerationReady ? undefined : '执行一次后端任务生成调度，确认运行日志、幂等键和失败重试。'
  });

  add({
    id: 'load-test',
    stage: '目标环境',
    status: loadTestPassed ? 'pass' : 'external_required',
    title: loadTestPassed ? '性能压测已标记通过' : '大数据量性能压测待执行',
    evidence: loadTestPassed ? `LOAD_TEST_PASSED_AT=${process.env.LOAD_TEST_PASSED_AT}` : '本地测试不能证明大型餐饮客户真实订单、聊天和听记数据量下的性能。',
    command: 'PRODUCTION_LOAD_BASE_URL=https://... PRODUCTION_LOAD_USER_ID=... PRODUCTION_LOAD_PASSWORD=... npm run load:production',
    nextAction: '导入目标规模客户、订单、互动和TicNote样本，执行生产负载冒烟并保存报告。'
  });

  add({
    id: 'saas-commercialization',
    stage: '商业化增强',
    status: 'warning',
    title: 'SaaS订阅和多租户商业化仍属二期',
    evidence: '当前已保留 tenant_id 和餐饮会员续费能力，但未实现软件租户套餐、订阅、停服和白标。',
    nextAction: '若要卖给多家餐饮集团，二期补租户套餐、软件订阅订单、功能开关、客户成功看板和白标。'
  });

  const blockerCount = items.filter((item) => item.status === 'blocker').length;
  const warningCount = items.filter((item) => item.status === 'warning').length;
  const externalRequiredCount = items.filter((item) => item.status === 'external_required').length;
  const completedCount = items.filter((item) => item.status === 'pass').length;
  const localGatePassed = blockerCount === 0 && items.filter((item) => item.stage === '本地门禁').every((item) => item.status === 'pass' || item.status === 'warning');
  const externalGatePassed = externalRequiredCount === 0;
  return {
    overall: blockerCount > 0 ? 'blocked' : externalRequiredCount > 0 || warningCount > 0 ? 'trial_ready' : 'ready',
    localGatePassed,
    externalGatePassed,
    completedCount,
    externalRequiredCount,
    blockerCount,
    warningCount,
    items
  };
}

export function getSystemStatusWorkflow(db: ServerDB, user: User): SystemConfigWorkflowResult<SystemStatus> {
  if (!canManageSystemConfig(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看系统配置' };
  const storage = getRepositoryStorageInfo();
  const businessReadRepository = getBusinessReadRepositoryStatus();
  const businessWriteRepository = getBusinessWriteRepositoryStatus();
  const externalProviderModeValue = externalProviderMode();
  const externalProviderReadiness = getExternalProviderReadiness(db);
  const llmProvider = getLlmProviderStatus();
  const coreWorkflowControls = buildCoreWorkflowControls();
  const productionReadiness = buildProductionReadinessReport(db, {
    storage,
    businessReadRepository,
    businessWriteRepository,
    externalProviderMode: externalProviderModeValue,
    externalProviderReadiness,
    llmProvider,
    coreWorkflowControls
  });
  const goLiveChecklist = buildGoLiveChecklistReport(db, {
    storage,
    productionReadiness,
    businessReadRepository,
    businessWriteRepository,
    externalProviderMode: externalProviderModeValue,
    externalProviderReadiness,
    llmProvider,
    coreWorkflowControls
  });
  return {
    ok: true,
    data: {
      mode: db.systemSettings.mode,
      isProduction: db.systemSettings.mode === 'production',
      dataRetentionDays: db.systemSettings.dataRetentionDays,
      auditRetentionDays: db.systemSettings.auditRetentionDays,
      demoWritesEnabled: db.systemSettings.demoWritesEnabled,
      productionWritePolicy: db.systemSettings.productionWritePolicy,
      storageBackend: storage.storageBackend,
      storageLocation: storage.storageLocation,
      database: storage.database,
      storageHealth: storage.storageHealth,
      businessReadRepository,
      businessWriteRepository,
      dataIngestMode: getDataIngestMode(),
      externalProviderMode: externalProviderModeValue,
      externalProviderReadiness,
      externalProviderCount: coreExternalProviders.length,
      llmProvider,
      coreWorkflowControls,
      integrationCount: db.syncConfigs.length,
      enabledIntegrationCount: db.syncConfigs.filter((item) => item.enabled).length,
      configuredIntegrationCount: db.syncConfigs.filter((item) => item.configured).length,
      auditCount: db.operationAudits.length,
      productionReadiness,
      goLiveChecklist
    }
  };
}

export function getFieldPermissionsWorkflow(db: ServerDB, user: User): SystemConfigWorkflowResult<FieldPermissionMatrixRow[]> {
  if (!canManageSystemConfig(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看字段权限' };
  return { ok: true, data: db.fieldPermissions };
}

export function updateFieldPermissionWorkflow(
  db: ServerDB,
  user: User,
  roleValue: string,
  patch: Partial<FieldPermissionMatrixRow> | Record<string, unknown>
): SystemConfigWorkflowResult<FieldPermissionMatrixRow> {
  if (!canManageSystemConfig(user)) {
    blockedAudit(db, user, '调整字段权限拦截', '当前角色不能修改字段权限', roleValue);
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能修改字段权限' };
  }
  const role = parseRole(roleValue);
  if (!role) return { ok: false, httpStatus: 400, errorCode: 'VALIDATION_ERROR', message: '角色不存在' };
  const target = db.fieldPermissions.find((item) => item.role === role);
  if (!target) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '字段权限不存在' };

  const sanitized = sanitizeFieldPermissionPatch(patch as Partial<FieldPermissionMatrixRow>);
  if (Object.keys(sanitized).length === 0) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '没有可更新的字段权限项' };
  }

  if (privilegedConfigRoles.includes(role) && sanitized.configAction === '不可配置') {
    blockedAudit(db, user, '调整字段权限拦截', '不能关闭核心管理角色的系统配置能力', role, target.configAction, sanitized.configAction);
    return { ok: false, httpStatus: 409, errorCode: 'STATE_TRANSITION_DENIED', message: '不能关闭核心管理角色的系统配置能力' };
  }

  const before = JSON.stringify(target);
  Object.assign(target, sanitized, { role: target.role, roleName: target.roleName });
  createAudit(db, user, {
    module: '系统配置',
    action: '调整字段权限',
    targetType: '系统',
    targetId: role,
    targetName: target.roleName,
    before,
    after: JSON.stringify(target),
    summary: `${target.roleName}字段权限已更新`
  });
  return { ok: true, data: target };
}

export function getPermissionPoliciesWorkflow(db: ServerDB, user: User): SystemConfigWorkflowResult<PermissionPolicy[]> {
  if (!canManageSystemConfig(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看角色权限' };
  return { ok: true, data: db.permissionPolicies };
}

export function updatePermissionPolicyWorkflow(
  db: ServerDB,
  user: User,
  roleValue: string,
  patch: Partial<PermissionPolicy> | Record<string, unknown>
): SystemConfigWorkflowResult<PermissionPolicy> {
  if (!canManageSystemConfig(user)) {
    blockedAudit(db, user, '调整角色权限拦截', '当前角色不能修改角色权限', roleValue);
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能修改角色权限' };
  }
  const role = parseRole(roleValue);
  if (!role) return { ok: false, httpStatus: 400, errorCode: 'VALIDATION_ERROR', message: '角色不存在' };
  const target = db.permissionPolicies.find((item) => item.role === role);
  if (!target) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '角色权限不存在' };

  const sanitized = sanitizePermissionPolicyPatch(patch as Partial<PermissionPolicy>);
  if (Object.keys(sanitized).length === 0) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '没有可更新的角色权限项' };
  }
  const nextPolicy: PermissionPolicy = { ...target, ...sanitized, role: target.role };
  if (!nextPolicy.routes.length || !nextPolicy.permissions.length) {
    blockedAudit(db, user, '调整角色权限拦截', '角色菜单和权限不能为空', role, JSON.stringify(target), JSON.stringify(nextPolicy));
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '角色菜单和权限不能为空' };
  }
  if (!keepsConfigAccess(role, nextPolicy)) {
    blockedAudit(db, user, '调整角色权限拦截', '不能移除核心管理角色的全局配置权限', role, JSON.stringify(target), JSON.stringify(nextPolicy));
    return { ok: false, httpStatus: 409, errorCode: 'STATE_TRANSITION_DENIED', message: '不能移除核心管理角色的全局配置权限' };
  }

  const before = JSON.stringify(target);
  Object.assign(target, nextPolicy);
  createAudit(db, user, {
    module: '系统配置',
    action: '调整角色权限',
    targetType: '系统',
    targetId: role,
    before,
    after: JSON.stringify(target),
    summary: `${role}角色权限策略已更新`
  });
  return { ok: true, data: target };
}
