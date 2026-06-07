import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export interface PostgresMigration {
  id: string;
  description: string;
  fileUrl: URL;
  acceptedChecksums?: string[];
}

export const postgresMigrations: PostgresMigration[] = [
  {
    id: '001_initial_core_schema',
    description: '客户、任务、互动、会员、支付、短信、接口证据、审计等核心业务表',
    fileUrl: new URL('../schema.sql', import.meta.url),
    acceptedChecksums: ['7ad1ab0e21688a6b1ed1d3a693e8be3e9c1a22be711f6c5f20470759e3fa56e0']
  },
  {
    id: '002_user_account_security',
    description: '员工账号密码重置、登录失败锁定和强制改密字段',
    fileUrl: new URL('./002_user_account_security.sql', import.meta.url)
  },
  {
    id: '003_conversation_analysis_results',
    description: '通义听悟和对话分析结果表',
    fileUrl: new URL('./003_conversation_analysis_results.sql', import.meta.url)
  }
];

export function getPostgresMigrationPlan() {
  return postgresMigrations.map((migration) => {
    const sql = fs.readFileSync(migration.fileUrl, 'utf8');
    return {
      id: migration.id,
      description: migration.description,
      file: fileURLToPath(migration.fileUrl),
      checksum: crypto.createHash('sha256').update(sql).digest('hex'),
      acceptedChecksums: migration.acceptedChecksums || [],
      bytes: Buffer.byteLength(sql)
    };
  });
}

export function printPostgresMigrationPlan() {
  const plan = getPostgresMigrationPlan();
  console.log('PostgreSQL migration plan');
  plan.forEach((item, index) => {
    console.log(`${index + 1}. ${item.id}`);
    console.log(`   ${item.description}`);
    console.log(`   file: ${item.file}`);
    console.log(`   sha256: ${item.checksum}`);
    console.log(`   bytes: ${item.bytes}`);
  });
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  printPostgresMigrationPlan();
}
