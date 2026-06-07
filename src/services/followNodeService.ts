import { FollowNode } from '../types';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { getDemoRuntime } from './demoRuntime';
import { wait } from './timing';

export async function getFollowNodes() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<FollowNode[]>('/api/follow-nodes'));
  const { mockDB } = await getDemoRuntime();
  return wait(mockDB.followNodes);
}

export async function createFollowNode(node: FollowNode) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<FollowNode>('/api/follow-nodes', { method: 'POST', body: node }));
  const { mockDB } = await getDemoRuntime();
  mockDB.followNodes.unshift(node);
  return wait(node);
}

export async function updateFollowNode(nodeId: string, patch: Partial<FollowNode>) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<FollowNode | null>(`/api/follow-nodes/${nodeId}`, { method: 'PATCH', body: patch }));
  const { mockDB } = await getDemoRuntime();
  const target = mockDB.followNodes.find((node) => node.id === nodeId);
  if (target) Object.assign(target, patch);
  return wait(target || null);
}

export const followNodeService = {
  getFollowNodes,
  createFollowNode,
  updateFollowNode
};
