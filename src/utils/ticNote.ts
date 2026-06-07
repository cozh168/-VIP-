import dayjs from 'dayjs';
import { InteractionRecord, KnowledgeItem, TicNoteRecord } from '../types';

export function createInteractionFromTicNote(ticNote: TicNoteRecord): InteractionRecord {
  return {
    id: `interaction-${ticNote.recordId}`,
    customerId: ticNote.customerId || 'pending',
    taskId: ticNote.relatedTaskId,
    salesId: ticNote.caller,
    channel: 'TicNote听记',
    type: 'TicNote摘要',
    summary: ticNote.summary,
    content: `${ticNote.summary}\n客户意向：${ticNote.nextAction}\n关键词：${ticNote.keywords.join('、')}`,
    result: ticNote.sentiment === '消极' ? '需要店长处理' : '成功跟进',
    createdAt: ticNote.callTime,
    relatedId: ticNote.id
  };
}

export function createKnowledgeFromTicNote(ticNote: TicNoteRecord): KnowledgeItem {
  return {
    id: `knowledge-${ticNote.recordId}`,
    category: 'TicNote语音摘要知识库',
    title: `听记沉淀：${ticNote.keywords.slice(0, 2).join('、') || ticNote.recordId}`,
    content: `通话摘要：${ticNote.summary}\n客户意向：${ticNote.nextAction}\n客户情绪：${ticNote.sentiment}`,
    source: 'TicNote沉淀',
    status: '待审核',
    tags: ticNote.keywords,
    usageCount: 0,
    updatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    version: 'v1.0',
    revision: 1,
    referenceCount: 0,
    changeReason: 'TicNote听记沉淀为知识候选，等待店长审核',
    meta: {
      recordId: ticNote.recordId,
      sentiment: ticNote.sentiment,
      followUpTime: ticNote.followUpTime || ''
    }
  };
}
