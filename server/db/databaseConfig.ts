import path from 'node:path';

export type DatabaseBackend = 'memory' | 'json' | 'sqlite' | 'postgres';
export type DatabaseAdapterStatus = 'active' | 'contract_only' | 'inactive';

export interface DatabaseBackendConfig {
  backend: DatabaseBackend;
  configured: boolean;
  storageLocation?: string;
  safeLocation?: string;
  adapterStatus: DatabaseAdapterStatus;
  productionReady: boolean;
  reason: string;
}

export function resolveAppMode() {
  return process.env.APP_MODE === 'production' || process.env.VITE_APP_MODE === 'production' || process.env.NODE_ENV === 'production'
    ? 'production'
    : 'demo';
}

function resolveDatabaseUrlBackend(url: string): DatabaseBackend | undefined {
  if (/^sqlite:\/\//.test(url) || /^sqlite:/.test(url)) return 'sqlite';
  if (/^postgres(ql)?:\/\//.test(url)) return 'postgres';
  return undefined;
}

function resolveDatabaseUrlPath(url: string) {
  if (url.startsWith('sqlite://')) return url.replace(/^sqlite:\/\//, '');
  if (url.startsWith('sqlite:')) return url.replace(/^sqlite:/, '');
  return undefined;
}

export function maskDatabaseUrl(url: string) {
  try {
    const parsed = new URL(url);
    if (parsed.password) parsed.password = '****';
    if (parsed.username) parsed.username = parsed.username ? `${parsed.username}` : '';
    return parsed.toString();
  } catch {
    return url.replace(/:\/\/([^:/@]+):([^@]+)@/, '://$1:****@');
  }
}

export function resolveSqliteFileFromEnv() {
  if (process.env.SERVER_SQLITE_FILE) return path.resolve(process.env.SERVER_SQLITE_FILE);
  if (process.env.DATABASE_URL && resolveDatabaseUrlBackend(process.env.DATABASE_URL) === 'sqlite') {
    const sqlitePath = resolveDatabaseUrlPath(process.env.DATABASE_URL);
    return sqlitePath ? path.resolve(sqlitePath) : undefined;
  }
  return undefined;
}

export function resolveJsonDataFileFromEnv() {
  return process.env.SERVER_DATA_FILE ? path.resolve(process.env.SERVER_DATA_FILE) : undefined;
}

export function getDatabaseBackendConfig(): DatabaseBackendConfig {
  const sqliteFile = resolveSqliteFileFromEnv();
  if (sqliteFile) {
    return {
      backend: 'sqlite',
      configured: true,
      storageLocation: sqliteFile,
      safeLocation: sqliteFile,
      adapterStatus: 'active',
      productionReady: false,
      reason: 'SQLite试点仓库已启用，可用于联调和受控试点，不建议作为大型客户生产数据库。'
    };
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl && resolveDatabaseUrlBackend(databaseUrl) === 'postgres') {
    return {
      backend: 'postgres',
      configured: true,
      storageLocation: databaseUrl,
      safeLocation: maskDatabaseUrl(databaseUrl),
      adapterStatus: 'active',
      productionReady: true,
      reason: 'PostgreSQL生产数据库已启用，业务数据通过后端生产仓库持久化。'
    };
  }

  const dataFile = resolveJsonDataFileFromEnv();
  if (dataFile) {
    return {
      backend: 'json',
      configured: true,
      storageLocation: dataFile,
      safeLocation: dataFile,
      adapterStatus: 'active',
      productionReady: false,
      reason: 'JSON文件仓库仅用于开发和试点联调，不具备生产事务、并发和备份能力。'
    };
  }

  return {
    backend: 'memory',
    configured: false,
    adapterStatus: 'inactive',
    productionReady: false,
    reason: '当前使用内存仓库，服务重启后数据会丢失。'
  };
}

export function getProductionStartupCheck() {
  const mode = resolveAppMode();
  const database = getDatabaseBackendConfig();
  const allowTrialDatabase = process.env.ALLOW_TRIAL_DATABASE_IN_PRODUCTION === 'true';

  if (mode !== 'production') {
    return { allowed: true, database, warnings: [] as string[] };
  }

  if (database.backend === 'memory' || database.backend === 'json') {
    return {
      allowed: false,
      database,
      warnings: [] as string[],
      message: '生产模式禁止使用内存或JSON文件仓库。请配置生产数据库，或显式使用SQLite试点并设置 ALLOW_TRIAL_DATABASE_IN_PRODUCTION=true。'
    };
  }

  if (database.backend === 'sqlite' && !allowTrialDatabase) {
    return {
      allowed: false,
      database,
      warnings: [] as string[],
      message: '生产模式默认禁止使用SQLite试点仓库。若是受控试点，请设置 ALLOW_TRIAL_DATABASE_IN_PRODUCTION=true；正式上线请接入PostgreSQL DAO。'
    };
  }

  if (database.backend === 'postgres' && database.adapterStatus !== 'active') {
    return {
      allowed: false,
      database,
      warnings: [] as string[],
      message: '已配置PostgreSQL，但当前版本尚未接入PostgreSQL表级DAO，不能以生产模式启动。'
    };
  }

  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
    return {
      allowed: false,
      database,
      warnings: [] as string[],
      message: '生产模式必须配置长度不少于32位的 SESSION_SECRET，用于签名登录会话。'
    };
  }

  return {
    allowed: true,
    database,
    warnings: database.productionReady ? [] : [database.reason]
  };
}
