import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import { FollowTask } from '../src/types';
import { summarizeTodayTasks } from '../src/utils/todayWorkbenchMetrics';

function task(partial: Partial<FollowTask> & Pick<FollowTask, 'id' | 'status'>): FollowTask {
  return {
    id: partial.id,
    customerId: partial.customerId || 'customer-1',
    nodeId: partial.nodeId || 'node-day1',
    source: partial.source || '服务节点',
    status: partial.status,
    dueAt: partial.dueAt || dayjs().format('YYYY-MM-DD HH:mm:ss'),
    createdAt: partial.createdAt || dayjs().format('YYYY-MM-DD HH:mm:ss'),
    assignedSalesId: partial.assignedSalesId || 'u-sales-1',
    storeId: partial.storeId || 'store-001',
    priority: partial.priority || '中'
  };
}

describe('summarizeTodayTasks', () => {
  it('matches sales workbench today metrics', () => {
    const today = dayjs().format('YYYY-MM-DD HH:mm:ss');
    const yesterday = dayjs().subtract(1, 'day').format('YYYY-MM-DD HH:mm:ss');
    const metrics = summarizeTodayTasks([
      task({ id: 't1', status: '待跟进', dueAt: today }),
      task({ id: 't2', status: '已逾期', dueAt: today }),
      task({ id: 't3', status: '已完成', dueAt: today }),
      task({ id: 't4', status: '已取消', dueAt: today }),
      task({ id: 't5', status: '待跟进', dueAt: yesterday })
    ]);
    expect(metrics.todayRequired).toBe(3);
    expect(metrics.todayUnfinished).toBe(2);
    expect(metrics.todayCompleted).toBe(1);
    expect(metrics.progressPercent).toBe(33);
  });
});
