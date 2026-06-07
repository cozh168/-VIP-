import { expect, Page, request as playwrightRequest, test } from '@playwright/test';

const apiBase = 'http://127.0.0.1:8790';
const tokenKey = 'laoyou-vip-api-token';

test.describe.configure({ mode: 'serial' });

async function loginByApi(role: string, userId?: string) {
  const context = await playwrightRequest.newContext();
  try {
    const response = await context.post(`${apiBase}/api/auth/login`, {
      data: { role, userId }
    });
    expect(response.ok()).toBeTruthy();
    const body = await response.json();
    return body.data.token as string;
  } finally {
    await context.dispose();
  }
}

async function apiGet<T>(token: string, path: string) {
  const context = await playwrightRequest.newContext({
    extraHTTPHeaders: { authorization: `Bearer ${token}` }
  });
  try {
    const response = await context.get(`${apiBase}${path}`);
    expect(response.ok()).toBeTruthy();
    const body = await response.json();
    return body.data as T;
  } finally {
    await context.dispose();
  }
}

async function apiPost<T>(token: string, path: string, data?: object) {
  const context = await playwrightRequest.newContext({
    extraHTTPHeaders: { authorization: `Bearer ${token}` }
  });
  try {
    const response = await context.post(`${apiBase}${path}`, { data });
    expect(response.ok()).toBeTruthy();
    const body = await response.json();
    return body.data as T;
  } finally {
    await context.dispose();
  }
}

async function openAs(page: Page, token: string, path: string) {
  await page.addInitScript(
    ({ key, value }) => {
      window.localStorage.clear();
      window.localStorage.setItem(key, value);
    },
    { key: tokenKey, value: token }
  );
  await page.goto(path);
}

test('销售登录后进入今日工作台', async ({ page }) => {
  const token = await loginByApi('sales', 'u-sales-1');
  await openAs(page, token, '/workbench');
  await expect(page.locator('.header-module').filter({ hasText: '今日工作台' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /销售工作台|今日工作台|店长工作台|集团经营工作台|集团运营工作台/ })).toBeVisible();
});

test('销售完成跟进后客户详情显示互动时间线', async ({ page }) => {
  const token = await loginByApi('sales', 'u-sales-1');
  const tasks = await apiGet<Array<{ id: string; status: string; customerId: string }>>(token, '/api/follow-tasks');
  const task = tasks.find((item) => !['已完成', '已取消'].includes(item.status));
  expect(task).toBeTruthy();

  const content = `E2E销售跟进验证 ${Date.now()}`;
  const result = await apiPost<{ task: { status: string }; interaction: { customerId: string; content: string } }>(
    token,
    `/api/follow-tasks/${task!.id}/complete`,
    { result: '成功跟进', channel: '电话', content }
  );
  expect(result.task.status).toBe('已完成');
  expect(result.interaction.content).toContain(content);

  await openAs(page, token, `/customers/${task!.customerId}`);
  await expect(page.getByText('客户互动与待办优先区')).toBeVisible();
  await page.getByText('沟通时间线与历史记录').click();
  await page.getByText('客户互动时间线').click();
  await expect(page.getByText(content)).toBeVisible();
});

test('店长可以确认VIP客户分配并留下后端状态', async ({ page }) => {
  const token = await loginByApi('store_manager', 'u-manager-1');
  await openAs(page, token, '/assignments');
  await expect(page.getByRole('heading', { name: '客户分配与承接' })).toBeVisible();

  const candidates = await apiGet<Array<{ customerId: string; recommendedSalesId?: string; assignmentReason: string }>>(token, '/api/assignments/candidates');
  const candidate = candidates.find((item) => item.recommendedSalesId);
  expect(candidate).toBeTruthy();

  const assigned = await apiPost<{ customer: { id: string; salesId?: string }; task?: { source: string } }>(
    token,
    '/api/assignments/confirm',
    {
      customerId: candidate!.customerId,
      salesId: candidate!.recommendedSalesId,
      source: 'AI推荐',
      reason: `${candidate!.assignmentReason} E2E店长确认分配。`
    }
  );
  expect(assigned.customer.salesId).toBe(candidate!.recommendedSalesId);
  expect(['老板或店长指派', '销售转交承接']).toContain(assigned.task?.source);
});

test('财务只能进入续费支付视角，不能进入销售跟进任务', async ({ page }) => {
  const token = await loginByApi('finance', 'u-finance-1');
  await openAs(page, token, '/membership-payments');
  await expect(page.getByRole('heading', { name: '会员续费' })).toBeVisible();
  await expect(page.getByText('财务待确认')).toBeVisible();

  await page.goto('/tasks');
  await expect(page.getByText('当前角色无权访问')).toBeVisible();

  await page.goto('/reports');
  await expect(page.getByRole('heading', { name: '财务报表' })).toBeVisible();
  await expect(page.getByText('当前角色无权查看')).not.toBeVisible();
});

test('前台只能查看到店识别，不可进入短信触达中心', async ({ page }) => {
  const token = await loginByApi('frontdesk', 'u-front-1');
  await openAs(page, token, '/frontdesk');
  await expect(page.getByRole('heading', { name: '到店识别' })).toBeVisible();
  await expect(page.getByText('接待提醒')).toBeVisible();

  await page.goto('/sms');
  await expect(page.getByText('当前角色无权访问')).toBeVisible();
});

test('老板可以进入审计中心查看关键操作', async ({ page }) => {
  const token = await loginByApi('boss', 'u-boss');
  await openAs(page, token, '/audits');
  await expect(page.getByRole('heading', { name: '审计中心' })).toBeVisible();
  await expect(page.getByText('关键操作流水')).toBeVisible();
});

test('销售访问非本人客户详情时显示后端越权错误态', async ({ page }) => {
  const salesToken = await loginByApi('sales', 'u-sales-1');
  const bossToken = await loginByApi('boss', 'u-boss');
  const customerPage = await apiGet<{ list: Array<{ id: string; salesId?: string }> }>(bossToken, '/api/customers?pageSize=100');
  const target = customerPage.list.find((customer) => customer.salesId && customer.salesId !== 'u-sales-1');
  expect(target).toBeTruthy();

  await openAs(page, salesToken, `/customers/${target!.id}`);
  await expect(page.getByText('当前角色无权查看')).toBeVisible();
  await expect(page.getByText(/TraceId：(trace|srv)-/)).toBeVisible();
});
