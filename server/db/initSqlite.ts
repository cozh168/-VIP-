import fs from 'node:fs';
import { mockDB } from '../../src/mock/data';
import { createRepository, getRepositoryStorageInfo, persistRepository } from '../repository';
import { resolveSqliteFileFromEnv } from '../db/databaseConfig';

const targetFile = process.argv[2];
if (targetFile && !process.env.SERVER_SQLITE_FILE) process.env.SERVER_SQLITE_FILE = targetFile;
if (!process.env.SERVER_SQLITE_FILE && !process.env.DATABASE_URL) {
  process.env.SERVER_SQLITE_FILE = './data/laoyou-vip.sqlite';
}

const sqliteFile = resolveSqliteFileFromEnv();
if (sqliteFile && fs.existsSync(sqliteFile)) {
  fs.unlinkSync(sqliteFile);
  const journal = `${sqliteFile}-journal`;
  const wal = `${sqliteFile}-wal`;
  if (fs.existsSync(journal)) fs.unlinkSync(journal);
  if (fs.existsSync(wal)) fs.unlinkSync(wal);
}

const db = createRepository(mockDB);
persistRepository(db);

const storage = getRepositoryStorageInfo();
console.log(`SQLite repository initialized: ${storage.storageLocation}`);
console.log(`Seeded customers: ${db.customers.length}`);
console.log(`Seeded follow tasks: ${db.followTasks.length}`);
console.log(`Seeded audit records: ${db.operationAudits.length}`);
