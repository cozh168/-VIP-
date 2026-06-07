import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function parseEnvLine(line: string) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  const splitAt = trimmed.indexOf('=');
  if (splitAt <= 0) return null;
  const key = trimmed.slice(0, splitAt).trim();
  let value = trimmed.slice(splitAt + 1).trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  }
  return key ? { key, value } : null;
}

function loadEnvFile(fileName: string, overwrite = false) {
  const filePath = resolve(process.cwd(), fileName);
  if (!existsSync(filePath)) return;
  const content = readFileSync(filePath, 'utf8');
  content.split(/\r?\n/).forEach((line) => {
    const parsed = parseEnvLine(line);
    if (!parsed) return;
    if (!overwrite && process.env[parsed.key] !== undefined) return;
    process.env[parsed.key] = parsed.value;
  });
}

loadEnvFile('.env');
loadEnvFile('.env.local', true);
