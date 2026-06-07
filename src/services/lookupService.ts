import { Customer, FollowTask } from '../types';
import { isBackendApiEnabled } from './apiClient';
import { customerService } from './customerService';
import { followTaskService } from './followTaskService';

/** 下拉/关联选择场景：后端模式限制单次加载条数，避免全量拉取。 */
export const LOOKUP_PAGE_SIZE = 200;

export async function listCustomersForLookup(): Promise<Customer[]> {
  if (isBackendApiEnabled()) {
    const page = await customerService.getCustomersPage({ page: 1, pageSize: LOOKUP_PAGE_SIZE });
    return page.list;
  }
  return customerService.getCustomers();
}

export async function listTasksForLookup(): Promise<FollowTask[]> {
  if (isBackendApiEnabled()) {
    const page = await followTaskService.getTasksPage({ page: 1, pageSize: LOOKUP_PAGE_SIZE });
    return page.list;
  }
  return followTaskService.getTasks();
}
