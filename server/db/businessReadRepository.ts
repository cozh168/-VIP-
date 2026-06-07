import { getDatabaseBackendConfig } from './databaseConfig';
import {
  loadSqliteCoreOperationsReadModel,
  loadSqliteOperationalEvidenceReadModel,
  resolveSqliteFile,
  type SqliteCoreOperationsReadModel,
  type SqliteOperationalEvidenceReadModel
} from './sqliteRepository';
import { loadPostgresCoreOperationsReadModel, loadPostgresOperationalEvidenceReadModel } from './postgres/postgresReadRepository';

export type CoreOperationsReadModel = SqliteCoreOperationsReadModel;
export type OperationalEvidenceReadModel = SqliteOperationalEvidenceReadModel;
export type BusinessRepositoryBackend = 'none' | 'sqlite' | 'postgres';

export interface BusinessReadRepositoryStatus {
  backend: BusinessRepositoryBackend;
  implementation: 'NoopBusinessReadRepository' | 'SqliteBusinessReadRepository' | 'PostgresSnapshotBusinessReadRepository' | 'PostgresTableBusinessReadRepository';
  enabled: boolean;
  adapterStatus: 'active' | 'contract_only' | 'inactive';
  coreOperationsReadModel: boolean;
  operationalEvidenceReadModel: boolean;
  snapshotPersistence?: boolean;
  limitation?: string;
}

interface BusinessReadRepository {
  loadCoreOperations(): CoreOperationsReadModel | undefined;
  loadOperationalEvidence(): OperationalEvidenceReadModel | undefined;
  loadCoreOperationsAsync(): Promise<CoreOperationsReadModel | undefined>;
  loadOperationalEvidenceAsync(): Promise<OperationalEvidenceReadModel | undefined>;
}

class NoopBusinessReadRepository implements BusinessReadRepository {
  loadCoreOperations() {
    return undefined;
  }

  loadOperationalEvidence() {
    return undefined;
  }

  async loadCoreOperationsAsync() {
    return undefined;
  }

  async loadOperationalEvidenceAsync() {
    return undefined;
  }
}

class SqliteBusinessReadRepository implements BusinessReadRepository {
  loadCoreOperations() {
    return loadSqliteCoreOperationsReadModel();
  }

  loadOperationalEvidence() {
    return loadSqliteOperationalEvidenceReadModel();
  }

  async loadCoreOperationsAsync() {
    return loadSqliteCoreOperationsReadModel();
  }

  async loadOperationalEvidenceAsync() {
    return loadSqliteOperationalEvidenceReadModel();
  }
}

class PostgresTableBusinessReadRepository implements BusinessReadRepository {
  loadCoreOperations() {
    return undefined;
  }

  loadOperationalEvidence() {
    return undefined;
  }

  async loadCoreOperationsAsync() {
    return loadPostgresCoreOperationsReadModel();
  }

  async loadOperationalEvidenceAsync() {
    return loadPostgresOperationalEvidenceReadModel();
  }
}

function getBusinessReadRepository(): BusinessReadRepository {
  const database = getDatabaseBackendConfig();
  if (database.backend === 'postgres') return new PostgresTableBusinessReadRepository();
  return resolveSqliteFile() ? new SqliteBusinessReadRepository() : new NoopBusinessReadRepository();
}

export function getBusinessReadRepositoryStatus(): BusinessReadRepositoryStatus {
  const enabled = Boolean(resolveSqliteFile());
  const database = getDatabaseBackendConfig();
  if (database.backend === 'postgres') {
    return {
      backend: 'postgres',
      implementation: 'PostgresTableBusinessReadRepository',
      enabled: true,
      adapterStatus: 'contract_only',
      coreOperationsReadModel: true,
      operationalEvidenceReadModel: true,
      snapshotPersistence: true,
      limitation: '当前PostgreSQL已接入核心表级读取模型，客户、任务、会员、支付、短信、审计和接口证据可直接查表；任务生成已接原子调度锁，高频分页、报表聚合和更多纯表级DAO仍需继续拆分。'
    };
  }
  return {
    backend: enabled ? 'sqlite' : 'none',
    implementation: enabled ? 'SqliteBusinessReadRepository' : 'NoopBusinessReadRepository',
    enabled,
    adapterStatus: enabled ? 'active' : 'inactive',
    coreOperationsReadModel: enabled,
    operationalEvidenceReadModel: enabled
  };
}

export function loadBusinessCoreOperationsReadModel() {
  return getBusinessReadRepository().loadCoreOperations();
}

export function loadBusinessOperationalEvidenceReadModel() {
  return getBusinessReadRepository().loadOperationalEvidence();
}

export function loadBusinessCoreOperationsReadModelAsync() {
  return getBusinessReadRepository().loadCoreOperationsAsync();
}

export function loadBusinessOperationalEvidenceReadModelAsync() {
  return getBusinessReadRepository().loadOperationalEvidenceAsync();
}
