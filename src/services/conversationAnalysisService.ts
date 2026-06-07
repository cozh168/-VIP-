import { ConversationAnalysisResult, PageResult } from '../types';
import { apiRequest, isBackendApiEnabled, toList, unwrapApiResponse } from './apiClient';
import { getDemoRuntime } from './demoRuntime';
import { wait } from './timing';

export type ConversationAnalysisApplyAction = 'task' | 'tag' | 'knowledge' | 'review';

export async function analyzeTicNoteRecord(recordId: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<ConversationAnalysisResult>(`/api/ticnote/records/${recordId}/analyze`, { method: 'POST' }));
  const { mockDB } = await getDemoRuntime();
  const record = mockDB.ticNoteRecords.find((item) => item.id === recordId);
  if (!record) throw new Error('TicNote记录不存在');
  const existed = mockDB.conversationAnalysisResults.find((item) => item.sourceType === 'TicNote' && item.sourceId === record.id);
  const now = new Date().toISOString();
  const result: ConversationAnalysisResult = {
    id: existed?.id || `conv-demo-${record.id}`,
    sourceType: 'TicNote',
    sourceId: record.id,
    customerId: record.customerId,
    salesId: record.caller,
    provider: '规则兜底',
    analysisStatus: 'success',
    customerIntent: record.sentiment === '消极' ? '服务风险，需要店长复盘' : '常规服务跟进',
    emotion: record.sentiment,
    riskSignals: record.sentiment === '消极' ? ['通话情绪消极'] : [],
    objections: record.sentiment === '消极' ? ['客户对体验不满'] : [],
    preferences: record.keywords,
    nextActions: [record.nextAction || '继续维护'],
    qualityScore: record.sentiment === '消极' ? 64 : 78,
    qualityDimensions: [
      { key: 'intent', label: '客户意图识别', score: 78, comment: 'demo规则识别' },
      { key: 'close', label: '下一步闭环', score: record.nextAction ? 82 : 60, comment: record.nextAction || '需要补充下一步' }
    ],
    suggestedTags: record.keywords,
    confidence: 62,
    modelVersion: 'rule-conversation-analysis-v1.0',
    rawResultMasked: '{"mode":"demo"}',
    createdAt: existed?.createdAt || now,
    updatedAt: now
  };
  if (existed) Object.assign(existed, result);
  else mockDB.conversationAnalysisResults.unshift(result);
  return wait(result);
}

export async function batchAnalyzeConversations(limit = 20) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<ConversationAnalysisResult[]>('/api/conversation-analysis/batch-analyze', { method: 'POST', body: { limit } }));
  const { mockDB } = await getDemoRuntime();
  const analyzed: ConversationAnalysisResult[] = [];
  for (const record of mockDB.ticNoteRecords.slice(0, limit)) {
    analyzed.push(await analyzeTicNoteRecord(record.id));
  }
  return wait(analyzed);
}

export async function getConversationAnalysisResults(query: { customerId?: string; sourceType?: string; status?: string } = {}) {
  if (isBackendApiEnabled()) {
    const data = await unwrapApiResponse(apiRequest<ConversationAnalysisResult[] | PageResult<ConversationAnalysisResult>>('/api/conversation-analysis/results', { query }));
    return toList(data);
  }
  const { mockDB } = await getDemoRuntime();
  let list = mockDB.conversationAnalysisResults;
  if (query.customerId) list = list.filter((item) => item.customerId === query.customerId);
  if (query.sourceType) list = list.filter((item) => item.sourceType === query.sourceType);
  if (query.status) list = list.filter((item) => item.analysisStatus === query.status);
  return wait(list);
}

export async function applyConversationAnalysisResult(resultId: string, action: ConversationAnalysisApplyAction) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<unknown>(`/api/conversation-analysis/results/${resultId}/apply`, { method: 'POST', body: { action } }));
  const { mockDB } = await getDemoRuntime();
  const result = mockDB.conversationAnalysisResults.find((item) => item.id === resultId);
  if (result) result.updatedAt = new Date().toISOString();
  return wait(result || null);
}

export const conversationAnalysisService = {
  analyzeTicNoteRecord,
  batchAnalyzeConversations,
  getConversationAnalysisResults,
  applyConversationAnalysisResult
};
