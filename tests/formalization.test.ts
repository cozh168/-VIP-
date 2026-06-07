import { describe, expect, it } from 'vitest';
import { parseSimpleCsv } from '../src/utils/csvImport';
import { replaceTemplateVariables } from '../src/utils/template';
import { calculateVipLevel } from '../src/utils/vip';
import { calculateRiskLevel } from '../src/utils/risk';
import { canTransitionTaskStatus, validateTaskCompletion } from '../src/utils/taskStateMachine';
import { validatePaymentTransition } from '../src/utils/paymentStateMachine';
import { maskPhone, canSendCustomerMessage } from '../src/utils/fieldAccess';
import { canAccessRoute, hasPermission } from '../src/utils/permissions';
import { Customer, FollowTask, User } from '../src/types';
import { ApiRequestError, apiFailure, shouldUseBackendApi, unwrapApiResponse } from '../src/services/apiClient';

const baseCustomer: Customer = {
  id: 'c-test',
  name: '测试客户',
  phone: '13800000000',
  storeId: 'store-1',
  source: 'CRM',
  tags: [],
  vipLevel: 'VIP-2W',
  isEnterprise: false,
  totalSpend: 25000,
  consumeCount: 8,
  avgOrderAmount: 500,
  storedValueBalance: 1000,
  points: 300,
  couponCount: 2,
  createdAt: '2026-05-01',
  crmStatus: '已同步',
  wecomStatus: '已绑定',
  riskLevel: '低风险',
  profile: { familyBirthdays: [], attachmentUrls: [] },
  preference: { taste: [], allergies: [], avoidFood: [], favoriteDishes: [], companions: [], serviceRequests: [] }
};

const baseTask: FollowTask = {
  id: 'task-test',
  customerId: 'c-test',
  nodeId: 'node-test',
  source: '销售手动创建',
  status: '待跟进',
  dueAt: '2026-05-31 18:00:00',
  createdAt: '2026-05-30 10:00:00',
  assignedSalesId: 'sales-1',
  storeId: 'store-1',
  priority: '中'
};

const salesUser: User = {
  id: 'sales-1',
  name: '销售',
  role: 'sales',
  roleName: '销售',
  storeId: 'store-1',
  phone: '13800000000',
  status: '在职'
};

describe('正式化核心工具', () => {
  it('话术变量替换保留未知变量', () => {
    const result = replaceTemplateVariables('{客户名}您好，{未知变量}', { 客户名: '王一鸣' });
    expect(result).toBe('王一鸣您好，{未知变量}');
  });

  it('VIP等级按消费和人工标记计算', () => {
    expect(calculateVipLevel({ totalSpend: 58600, storedValueBalance: 0, isEnterprise: false, tags: [] })).toBe('VIP-5W');
    expect(calculateVipLevel({ totalSpend: 12000, storedValueBalance: 0, isEnterprise: true, tags: [] })).toBe('企业VIP');
    expect(calculateVipLevel({ totalSpend: 12000, storedValueBalance: 0, isEnterprise: false, tags: ['老板重点客户'] })).toBe('老板重点客户');
  });

  it('风险等级能识别长期未跟进', () => {
    expect(calculateRiskLevel(baseCustomer, [], [])).toBe('高风险');
  });

  it('任务状态机拦截终态重复完成和缺少下次跟进时间', () => {
    expect(canTransitionTaskStatus('待跟进', '已完成')).toBe(true);
    expect(canTransitionTaskStatus('已完成', '需再跟进')).toBe(false);
    expect(validateTaskCompletion(baseTask, { result: '需再跟进', content: '客户稍后联系' }).ok).toBe(false);
  });

  it('支付状态机禁止正式模式前端模拟成功', () => {
    expect(validatePaymentTransition('pending', 'success', { production: false, source: 'demo_simulation' }).ok).toBe(true);
    expect(validatePaymentTransition('pending', 'success', { production: true, source: 'demo_simulation' }).ok).toBe(false);
    expect(validatePaymentTransition('offline_pending_confirm', 'success', { production: true, source: 'finance_confirm' }).ok).toBe(true);
  });

  it('字段脱敏与按钮权限遵循角色策略', () => {
    expect(maskPhone('13800000000')).toBe('138****0000');
    expect(canSendCustomerMessage(salesUser)).toBe(true);
    expect(hasPermission(salesUser, 'write_follow')).toBe(true);
    expect(canAccessRoute(salesUser, ['boss', 'admin'])).toBe(false);
  });

  it('正式模式必须走后端API，不能因为缺少baseUrl静默回退mock', () => {
    expect(shouldUseBackendApi('demo', '')).toBe(false);
    expect(shouldUseBackendApi('demo', 'http://localhost:8787')).toBe(true);
    expect(shouldUseBackendApi('production', '')).toBe(true);
  });

  it('apiClient错误保留错误码和traceId，便于页面区分无权限和系统错误', async () => {
    await expect(unwrapApiResponse(apiFailure('FORBIDDEN', '无权访问', null))).rejects.toMatchObject({
      name: 'FORBIDDEN',
      errorCode: 'FORBIDDEN',
      message: '无权访问'
    });

    try {
      await unwrapApiResponse(apiFailure('VALIDATION_ERROR', '参数错误', { field: 'customerId' }));
    } catch (error) {
      expect(error).toBeInstanceOf(ApiRequestError);
      expect((error as ApiRequestError).traceId).toMatch(/^trace-/);
      expect((error as ApiRequestError).data).toEqual({ field: 'customerId' });
    }
  });

	  it('parseSimpleCsv reads header rows', () => {
	    const rows = parseSimpleCsv('orderNo,phone,amount\nA001,13800000001,128\n');
	    expect(rows).toHaveLength(1);
	    expect(rows[0].orderNo).toBe('A001');
	    expect(rows[0].phone).toBe('13800000001');
	    const quotedRows = parseSimpleCsv('姓名,历史备注\n"张三","喜欢窗边, 少辣"\n"李四","第一行\n第二行 ""重点"""\n');
	    expect(quotedRows).toHaveLength(2);
	    expect(quotedRows[0]['历史备注']).toBe('喜欢窗边, 少辣');
	    expect(quotedRows[1]['历史备注']).toBe('第一行\n第二行 "重点"');
	  });
	});
