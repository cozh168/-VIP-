export const MAX_CSV_IMPORT_ROWS = 5000;
export const MAX_CSV_IMPORT_BYTES = 2 * 1024 * 1024;

function normalizeCsvText(text: string) {
  return text.replace(/^\uFEFF/, '');
}

function parseCsvRecords(text: string) {
  const records: string[][] = [];
  let current = '';
  let row: string[] = [];
  let quoted = false;

  const pushCell = () => {
    row.push(current.trim());
    current = '';
  };
  const pushRow = () => {
    pushCell();
    if (row.some((cell) => cell !== '')) records.push(row);
    row = [];
  };

  const input = normalizeCsvText(text);
  for (let index = 0; index < input.length; index += 1) {
    const ch = input[index];
    const next = input[index + 1];
    if (ch === '"') {
      if (quoted && next === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (ch === ',' && !quoted) {
      pushCell();
      continue;
    }
    if ((ch === '\n' || ch === '\r') && !quoted) {
      if (ch === '\r' && next === '\n') index += 1;
      pushRow();
      continue;
    }
    current += ch;
  }

  if (quoted) throw new Error('CSV引号未闭合');
  if (current || row.length) pushRow();
  return records;
}

/** 解析 CSV（首行为表头，逗号分隔，支持双引号、转义双引号和字段内换行）。 */
export function parseSimpleCsv(text: string): Record<string, string>[] {
  const records = parseCsvRecords(text);
  if (records.length < 2) return [];
  const headers = records[0].map((header) => header.trim());
  return records.slice(1).map((values) => {
    const row: Record<string, string> = {};
    headers.forEach((header, index) => {
      if (header) row[header] = values[index] ?? '';
    });
    return row;
  });
}

export function csvEscape(value: unknown) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

export function buildImportErrorCsv(errors: Array<{ row: number; reason: string }>) {
  const rows = [['行号', '失败原因'], ...errors.map((item) => [String(item.row), item.reason])];
  return rows.map((row) => row.map(csvEscape).join(',')).join('\n');
}

export function formatCsvFileSizeLimit() {
  return `${Math.round(MAX_CSV_IMPORT_BYTES / 1024 / 1024)}MB`;
}
