import { createServer, IncomingMessage, ServerResponse } from 'node:http';

interface ApiResponse<T> {
  success: boolean;
  data: T | null;
  message?: string;
  errorCode?: string;
  traceId: string;
}

const port = Number(process.env.PROVIDER_PROXY_STUB_PORT || 9091);
const allowNonDryRun = process.env.PROVIDER_PROXY_STUB_ALLOW_NON_DRY_RUN === 'true';

function traceId() {
  return `stub-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function sendJson<T>(res: ServerResponse, status: number, body: ApiResponse<T>) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function requireDryRun(body: Record<string, unknown>, res: ServerResponse) {
  if (allowNonDryRun || body.dryRun === true) return true;
  sendJson(res, 409, {
    success: false,
    data: null,
    errorCode: 'PROVIDER_ERROR',
    message: 'provider proxy stub 只允许 dryRun 请求，避免误触达客户或误创建支付。',
    traceId: traceId()
  });
  return false;
}

function assertIdempotency(body: Record<string, unknown>, res: ServerResponse) {
  if (typeof body.idempotencyKey === 'string' && body.idempotencyKey.length > 0) return true;
  sendJson(res, 409, {
    success: false,
    data: null,
    errorCode: 'IDEMPOTENCY_CONFLICT',
    message: '缺少 idempotencyKey。',
    traceId: traceId()
  });
  return false;
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
  try {
    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, {
        success: true,
        data: { ok: true, provider: url.searchParams.get('provider') || 'unknown', message: 'provider proxy stub ready' },
        traceId: traceId()
      });
      return;
    }

    if (req.method !== 'POST') {
      sendJson(res, 404, { success: false, data: null, message: 'not found', traceId: traceId() });
      return;
    }

    const body = await readJson(req);
    if (!requireDryRun(body, res) || !assertIdempotency(body, res)) return;

    if (url.pathname === '/sync') {
      sendJson(res, 200, {
        success: true,
        data: { ok: true, successCount: 0, failedCount: 0 },
        traceId: traceId()
      });
      return;
    }

    if (url.pathname === '/wecom/send') {
      sendJson(res, 200, {
        success: true,
        data: { providerMessageId: `wecom-stub-${Date.now()}`, status: '已发送' },
        traceId: traceId()
      });
      return;
    }

    if (url.pathname === '/sms/send') {
      sendJson(res, 200, {
        success: true,
        data: { providerMessageId: `sms-stub-${Date.now()}`, status: 'sent', deliveredAt: new Date().toISOString() },
        traceId: traceId()
      });
      return;
    }

    if (url.pathname === '/payment/orders') {
      sendJson(res, 200, {
        success: true,
        data: {
          paymentStatus: 'pending',
          paymentUrl: `https://pay.example.invalid/dry-run/${encodeURIComponent(String(body.orderId || 'order'))}`,
          qrCodeUrl: `https://pay.example.invalid/dry-run/qr/${encodeURIComponent(String(body.orderId || 'order'))}`,
          transactionNo: `dry-run-${Date.now()}`
        },
        traceId: traceId()
      });
      return;
    }

    if (url.pathname === '/payment/status') {
      sendJson(res, 200, {
        success: true,
        data: { paymentStatus: 'pending' },
        traceId: traceId()
      });
      return;
    }

    if (url.pathname === '/conversation/analyze') {
      sendJson(res, 200, {
        success: true,
        data: {
          analysisStatus: 'success',
          taskId: `conversation-stub-${Date.now()}`,
          provider: body.audioUrl ? '通义听悟' : '对话分析',
          customerIntent: '会员权益或服务体验跟进',
          emotion: '中性',
          riskSignals: [],
          objections: [],
          preferences: ['会员权益'],
          nextActions: ['确认权益和下次跟进时间'],
          qualityScore: 82,
          qualityDimensions: [
            { key: 'intent', label: '客户意图识别', score: 84, comment: 'dry-run结构校验' },
            { key: 'close', label: '下一步闭环', score: 80, comment: 'dry-run结构校验' }
          ],
          suggestedTags: ['会员权益'],
          confidence: 78,
          modelVersion: 'provider-proxy-stub-v1',
          rawResultMasked: '{"dryRun":true}'
        },
        traceId: traceId()
      });
      return;
    }

    sendJson(res, 404, { success: false, data: null, message: 'not found', traceId: traceId() });
  } catch (error) {
    sendJson(res, 500, {
      success: false,
      data: null,
      errorCode: 'PROVIDER_ERROR',
      message: error instanceof Error ? error.message : String(error),
      traceId: traceId()
    });
  }
}

createServer(handle).listen(port, '127.0.0.1', () => {
  console.log(`Provider proxy contract stub listening on http://127.0.0.1:${port}`);
  console.log('Use only for local contract development. It rejects non-dryRun requests by default.');
});
