import dayjs from 'dayjs';
import { KnowledgeCategory, KnowledgeItem } from '../types';
import { createOperationAudit } from './auditService';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { getDemoRuntime } from './demoRuntime';
import { wait } from './timing';

export interface KnowledgeQuery {
  category?: KnowledgeCategory;
  keyword?: string;
  status?: KnowledgeItem['status'];
}

export async function getKnowledgeItems(query: KnowledgeQuery = {}) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<KnowledgeItem[]>('/api/knowledge-items', { query }));
  const { mockDB } = await getDemoRuntime();
  let list = mockDB.knowledgeItems;
  if (query.category) list = list.filter((item) => item.category === query.category);
  if (query.status) list = list.filter((item) => item.status === query.status);
  if (query.keyword) {
    const keyword = query.keyword.trim();
    list = list.filter((item) => item.title.includes(keyword) || item.content.includes(keyword) || item.tags.some((tag) => tag.includes(keyword)));
  }
  return wait(list);
}

export async function createKnowledgeItem(item: KnowledgeItem) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<KnowledgeItem>('/api/knowledge-items', { method: 'POST', body: item }));
  const { mockDB } = await getDemoRuntime();
  mockDB.knowledgeItems.unshift(item);
  createOperationAudit({
    module: 'AI知识库',
    action: '新增知识',
    targetType: '知识',
    targetId: item.id,
    targetName: item.title,
    after: item.status,
    summary: `新增${item.category}知识：${item.title}`
  });
  return wait(item);
}

export async function updateKnowledgeItem(itemId: string, patch: Partial<KnowledgeItem>) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<KnowledgeItem | null>(`/api/knowledge-items/${itemId}`, { method: 'PATCH', body: patch }));
  const { mockDB } = await getDemoRuntime();
  const target = mockDB.knowledgeItems.find((item) => item.id === itemId);
  if (target) {
    const before = target.status;
    Object.assign(target, patch, { updatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss') });
    createOperationAudit({
      module: 'AI知识库',
      action: '更新知识',
      targetType: '知识',
      targetId: target.id,
      targetName: target.title,
      before,
      after: target.status,
      summary: `更新知识：${target.title}`
    });
  }
  return wait(target || null);
}

export async function disableKnowledgeItem(itemId: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<KnowledgeItem | null>(`/api/knowledge-items/${itemId}/disable`, { method: 'POST' }));
  return updateKnowledgeItem(itemId, {
    status: '已停用',
    disabledAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
  });
}

export async function reviewKnowledgeItem(itemId: string, payload: { decision?: 'approve' | 'reject'; comment?: string }) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<KnowledgeItem>(`/api/knowledge-items/${itemId}/review`, { method: 'POST', body: payload }));
  const { mockDB, mockSession } = await getDemoRuntime();
  const target = mockDB.knowledgeItems.find((item) => item.id === itemId);
  if (!target) throw new Error('知识不存在');
  target.status = payload.decision === 'reject' ? '审核拒绝' : '已启用';
  target.reviewerId = mockSession.currentUser?.id;
  target.reviewedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  target.reviewComment = payload.comment || '审核通过，允许AI建议引用。';
  target.updatedAt = target.reviewedAt;
  if (target.status === '已启用') {
    target.publisherId = mockSession.currentUser?.id;
    target.publishedAt = target.reviewedAt;
  }
  createOperationAudit({
    module: 'AI知识库',
    action: target.status === '已启用' ? '审核通过知识' : '审核拒绝知识',
    targetType: '知识',
    targetId: target.id,
    targetName: target.title,
    after: target.status,
    summary: `${target.status}：${target.title}`
  });
  return wait(target);
}

export async function recordKnowledgeReference(itemId: string, payload: { sourceType?: string; sourceId?: string; reason?: string }) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<KnowledgeItem>(`/api/knowledge-items/${itemId}/reference`, { method: 'POST', body: payload }));
  const { mockDB, mockSession } = await getDemoRuntime();
  const target = mockDB.knowledgeItems.find((item) => item.id === itemId);
  if (!target) throw new Error('知识不存在');
  if (target.status !== '已启用') throw new Error('只有已启用知识可以被AI建议或训练引用');
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  target.usageCount += 1;
  target.referenceCount = (target.referenceCount || 0) + 1;
  target.lastReferencedAt = now;
  target.lastReferencedBy = mockSession.currentUser?.id;
  target.lastReferenceSource = payload.sourceType || 'AI建议';
  target.updatedAt = now;
  target.meta = {
    ...(target.meta || {}),
    recentReferences: [
      `${now} / ${payload.sourceType || 'AI建议'} / ${payload.reason || '模拟引用'}`,
      ...((Array.isArray(target.meta?.recentReferences) ? target.meta?.recentReferences : []) as string[])
    ].slice(0, 20)
  };
  return wait(target);
}

export async function searchKnowledge(keyword: string) {
  return getKnowledgeItems({ keyword });
}

export async function simulateKnowledgeRetrieval(query: string, customerId?: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<KnowledgeItem[]>('/api/knowledge-items/retrieve', { query: { query, customerId } }));
  const { mockDB } = await getDemoRuntime();
  const customer = mockDB.customers.find((item) => item.id === customerId);
  const keywords = new Set([query, ...(customer?.tags || []), ...(customer?.preference.favoriteDishes || [])]);
  const results = mockDB.knowledgeItems
    .filter((item) => item.status === '已启用')
    .map((item) => ({
      item,
      score:
        item.tags.filter((tag) => Array.from(keywords).some((keyword) => tag.includes(keyword) || keyword.includes(tag))).length +
        (item.title.includes(query) || item.content.includes(query) ? 2 : 0)
    }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((row) => row.item);
  results.forEach((item) => {
    item.usageCount += 1;
  });
  return wait(results);
}

export const knowledgeBaseService = {
  getKnowledgeItems,
  createKnowledgeItem,
  updateKnowledgeItem,
  disableKnowledgeItem,
  reviewKnowledgeItem,
  recordKnowledgeReference,
  searchKnowledge,
  simulateKnowledgeRetrieval
};
