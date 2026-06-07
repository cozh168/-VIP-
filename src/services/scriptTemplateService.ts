import dayjs from 'dayjs';
import { ScriptTemplate } from '../types';
import { replaceTemplateVariables as replaceTemplateVariablesUtil, TemplateContext } from '../utils/template';
import { createOperationAudit } from './auditService';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { buildDemoTemplateContext, getDemoRuntime } from './demoRuntime';
import { wait } from './timing';

export async function getTemplates() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<ScriptTemplate[]>('/api/script-templates'));
  const { mockDB } = await getDemoRuntime();
  return wait(mockDB.scriptTemplates);
}

export async function createTemplate(template: ScriptTemplate) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<ScriptTemplate>('/api/script-templates', { method: 'POST', body: template }));
  const { mockDB } = await getDemoRuntime();
  mockDB.scriptTemplates.unshift(template);
  createOperationAudit({
    module: '话术模板',
    action: '新增话术模板',
    targetType: '模板',
    targetId: template.id,
    targetName: template.name,
    after: template.enabled ? '启用' : '待审核/停用',
    summary: `新增${template.channel}话术模板：${template.name}`
  });
  return wait(template);
}

export async function updateTemplate(templateId: string, patch: Partial<ScriptTemplate>) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<ScriptTemplate | null>(`/api/script-templates/${templateId}`, { method: 'PATCH', body: patch }));
  const { mockDB } = await getDemoRuntime();
  const target = mockDB.scriptTemplates.find((item) => item.id === templateId);
  if (target) {
    const before = target.enabled ? '启用' : '停用';
    Object.assign(target, patch, { updatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss') });
    createOperationAudit({
      module: '话术模板',
      action: '更新话术模板',
      targetType: '模板',
      targetId: target.id,
      targetName: target.name,
      before,
      after: target.enabled ? '启用' : '停用',
      summary: `更新话术模板：${target.name}`
    });
  }
  return wait(target || null);
}

export async function disableTemplate(templateId: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<ScriptTemplate | null>(`/api/script-templates/${templateId}/disable`, { method: 'POST' }));
  return updateTemplate(templateId, { enabled: false });
}

export async function previewTemplate(templateId: string, customerId: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<string>(`/api/script-templates/${templateId}/preview`, { query: { customerId } }));
  const { mockDB } = await getDemoRuntime();
  const template = mockDB.scriptTemplates.find((item) => item.id === templateId);
  if (!template) return wait('');
  return wait(replaceTemplateVariablesUtil(template.content, await buildDemoTemplateContext(customerId)));
}

export function replaceVariables(template: string, context: TemplateContext) {
  return replaceTemplateVariablesUtil(template, context);
}

export const scriptTemplateService = {
  getTemplates,
  createTemplate,
  updateTemplate,
  disableTemplate,
  previewTemplate,
  replaceVariables
};
