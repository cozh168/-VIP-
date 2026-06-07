import dayjs from 'dayjs';
import { FollowResult, FollowTask, FollowTaskStatus } from '../types';

export const terminalTaskStatuses: FollowTaskStatus[] = ['已完成', '已取消'];

export const followResultOptions: FollowResult[] = ['成功跟进', '需再跟进', '无回应', '客户拒绝', '等待客户回复', '需要店长处理'];

export const resultStatusMap: Record<FollowResult, FollowTaskStatus> = {
  成功跟进: '已完成',
  需再跟进: '需再跟进',
  无回应: '无回应',
  客户拒绝: '客户拒绝',
  等待客户回复: '等待客户回复',
  需要店长处理: '等待店长处理'
};

export const allowedTaskStatusTransitions: Record<FollowTaskStatus, FollowTaskStatus[]> = {
  待跟进: ['已完成', '已逾期', '需再跟进', '无回应', '客户拒绝', '已取消', '等待客户回复', '等待店长处理'],
  已逾期: ['已完成', '需再跟进', '无回应', '客户拒绝', '已取消', '等待客户回复', '等待店长处理'],
  需再跟进: ['待跟进', '已完成', '已逾期', '无回应', '客户拒绝', '已取消', '等待客户回复', '等待店长处理'],
  无回应: ['待跟进', '已完成', '需再跟进', '已取消', '等待店长处理'],
  客户拒绝: ['需再跟进', '已取消', '等待店长处理'],
  等待客户回复: ['待跟进', '已完成', '需再跟进', '无回应', '客户拒绝', '已取消', '已逾期'],
  等待店长处理: ['待跟进', '已完成', '需再跟进', '已取消'],
  已完成: [],
  已取消: []
};

export function canTransitionTaskStatus(from: FollowTaskStatus, to: FollowTaskStatus) {
  if (from === to) return true;
  return allowedTaskStatusTransitions[from]?.includes(to) ?? false;
}

export function getAllowedFollowResults(status: FollowTaskStatus) {
  if (terminalTaskStatuses.includes(status)) return [];
  return followResultOptions.filter((result) => canTransitionTaskStatus(status, resultStatusMap[result]));
}

export function followResultRequiresNextTime(result?: FollowResult) {
  return result === '需再跟进' || result === '无回应';
}

export function validateTaskCompletion(
  task: FollowTask,
  payload: { result: FollowResult; content?: string; nextFollowTime?: string }
) {
  const nextStatus = resultStatusMap[payload.result];
  if (terminalTaskStatuses.includes(task.status)) {
    return { ok: false, nextStatus, reason: `终态任务不能重复处理：${task.status}` };
  }
  if (!canTransitionTaskStatus(task.status, nextStatus)) {
    return { ok: false, nextStatus, reason: `不允许从“${task.status}”流转到“${nextStatus}”` };
  }
  if (followResultRequiresNextTime(payload.result) && (!payload.nextFollowTime || !dayjs(payload.nextFollowTime).isValid() || !dayjs(payload.nextFollowTime).isAfter(dayjs()))) {
    return { ok: false, nextStatus, reason: `选择“${payload.result}”时必须填写晚于当前时间的下次跟进时间` };
  }
  if (payload.result === '需要店长处理' && (payload.content || '').trim().length < 8) {
    return { ok: false, nextStatus, reason: '转交店长必须填写明确原因，便于店长判断处理动作' };
  }
  return { ok: true, nextStatus };
}
