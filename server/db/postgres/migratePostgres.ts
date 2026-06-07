import { createRequire } from 'node:module';
import '../../env';
import { getPostgresMigrationPlan, postgresMigrations } from './migrationPlan';

const require = createRequire(import.meta.url);

async function createPgClient(connectionString: string) {
  try {
    const { Client } = require('pg') as { Client: new (config: { connectionString: string }) => any };
    return new Client({ connectionString });
  } catch {
    throw new Error('缺少 pg 依赖，无法执行 PostgreSQL migration。请先安装 pg，或在部署镜像中加入 pg。');
  }
}

export async function runPostgresMigrations(connectionString = process.env.DATABASE_URL) {
  if (!connectionString || !/^postgres(ql)?:\/\//.test(connectionString)) {
    throw new Error('请设置 PostgreSQL DATABASE_URL，例如 postgres://user:password@host:5432/laoyou_vip');
  }

  const client = await createPgClient(connectionString);
  await client.connect();
  try {
    await client.query(`
      create table if not exists schema_migrations (
        id varchar(120) primary key,
        description text not null,
        checksum varchar(128) not null,
        applied_at timestamp not null default now()
      )
    `);

    const plan = getPostgresMigrationPlan();
    for (const migration of postgresMigrations) {
      const item = plan.find((entry) => entry.id === migration.id);
      if (!item) throw new Error(`Migration plan missing ${migration.id}`);
      const existing = await client.query('select checksum from schema_migrations where id = $1', [migration.id]);
      if (existing.rowCount) {
        const knownChecksums = new Set([item.checksum, ...((item as { acceptedChecksums?: string[] }).acceptedChecksums || [])]);
        if (!knownChecksums.has(existing.rows[0].checksum)) {
          throw new Error(`Migration ${migration.id} checksum changed after apply`);
        }
        console.log(`skip ${migration.id}`);
        continue;
      }

      const sql = await import('node:fs/promises').then((fs) => fs.readFile(migration.fileUrl, 'utf8'));
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query(
          'insert into schema_migrations(id, description, checksum) values($1, $2, $3)',
          [migration.id, migration.description, item.checksum]
        );
        await client.query('commit');
        console.log(`applied ${migration.id}`);
      } catch (error) {
        await client.query('rollback');
        throw error;
      }
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1]?.endsWith('migratePostgres.ts')) {
  runPostgresMigrations().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
