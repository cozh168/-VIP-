import dayjs from 'dayjs';
import { FollowTask, TaskGenerationRun, TaskGenerationType, User } from '../../src/types';
import { generateAiSuggestion } from '../../src/utils/aiSuggestion';
import { dedupeFollowTasks, generateFollowTasks, getFollowTaskIdentity } from '../../src/utils/taskEngine';
import { terminalTaskStatuses } from '../../src/utils/taskStateMachine';
import { createAudit } from '../audit';
import { canAccessCustomer, isManagerRole, requireRoles } from '../auth';
import { ServerDB } from '../repository';

export type TaskGenerationWorkflowResult =
  | {
      ok: true;
      tasks: FollowTask[];
      run: TaskGenerationRun;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'FORBIDDEN';
      message: string;
    };

export interface TaskGenerationWorkflowOptions {
  triggerSource?: TaskGenerationRun['triggerSource'];
}

export type ScheduledTaskGenerationWorkflowResult =
  | {
      ok: true;
      service: TaskGenerationWorkflowResult & { ok: true };
      membership: TaskGenerationWorkflowResult & { ok: true };
      totalGenerated: number;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'NOT_FOUND' | 'FORBIDDEN';
      message: string;
    };

export type TaskGenerationRunsWorkflowResult =
  | {
      ok: true;
      runs: TaskGenerationRun[];
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'FORBIDDEN';
      message: string;
    };

function customerForMembership(db: ServerDB, membershipCustomerId: string) {
  return db.customers.find((customer) => customer.id === membershipCustomerId);
}

function activeTaskIdentitySet(tasks: FollowTask[]) {
  return new Set(tasks.filter((task) => !terminalTaskStatuses.includes(task.status)).map(getFollowTaskIdentity));
}

function insertGeneratedTasks(db: ServerDB, tasks: FollowTask[]) {
  const existed = activeTaskIdentitySet(db.followTasks);
  const inserted: FollowTask[] = [];
  tasks.forEach((task) => {
    const identity = getFollowTaskIdentity(task);
    if (!existed.has(identity)) {
      db.followTasks.unshift(task);
      existed.add(identity);
      inserted.push(task);
    }
  });
  db.followTasks = dedupeFollowTasks(db.followTasks);
  return inserted;
}

function generationStatus(generatedCount: number, skippedDuplicateCount: number, missingNodeCount: number): TaskGenerationRun['status'] {
  if (generatedCount > 0 && (skippedDuplicateCount > 0 || missingNodeCount > 0)) return 'partial_success';
  if (generatedCount > 0) return 'success';
  return 'skipped';
}

function createTaskGenerationRun(
  db: ServerDB,
  user: User,
  params: {
    generationType: TaskGenerationType;
    candidateCount: number;
    generatedCandidatesCount: number;
    inserted: FollowTask[];
    skippedOutOfScopeCount?: number;
    missingNodeCount?: number;
    skippedDuplicateCount?: number;
    triggerSource?: TaskGenerationRun['triggerSource'];
    startedAt: string;
    errorMessage?: string;
  }
) {
  const skippedDuplicateCount = params.skippedDuplicateCount ?? Math.max(params.generatedCandidatesCount - params.inserted.length, 0);
  const finishedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const run: TaskGenerationRun = {
    id: `task-gen-run-${params.generationType}-${Date.now()}-${(db.taskGenerationRuns || []).length + 1}`,
    generationType: params.generationType,
    triggerSource: params.triggerSource || 'manual',
    status: generationStatus(params.inserted.length, skippedDuplicateCount, params.missingNodeCount || 0),
    operatorId: user.id,
    operatorRole: user.role,
    storeId: user.storeId,
    scope: user.role === 'store_manager' ? 'store' : 'all',
    candidateCount: params.candidateCount,
    generatedCount: params.inserted.length,
    skippedDuplicateCount,
    skippedOutOfScopeCount: params.skippedOutOfScopeCount || 0,
    missingNodeCount: params.missingNodeCount || 0,
    idempotencyKeys: params.inserted.map(getFollowTaskIdentity),
    startedAt: params.startedAt,
    finishedAt,
    errorMessage: params.errorMessage
  };
  db.taskGenerationRuns = [run, ...(db.taskGenerationRuns || [])].slice(0, 500);
  return run;
}

export function getTaskGenerationRunsWorkflow(db: ServerDB, user: User): TaskGenerationRunsWorkflowResult {
  if (!isManagerRole(user)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看任务生成运行日志' };
  }
  const runs = (db.taskGenerationRuns || [])
    .filter((run) => user.role !== 'store_manager' || run.storeId === user.storeId)
    .sort((a, b) => dayjs(b.startedAt).valueOf() - dayjs(a.startedAt).valueOf());
  return { ok: true, runs };
}

export function generateServiceFollowTasksWorkflow(db: ServerDB, user: User, options: TaskGenerationWorkflowOptions = {}): TaskGenerationWorkflowResult {
  if (!requireRoles(user, ['boss', 'admin', 'store_manager', 'system_admin'])) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能生成服务节点任务' };
  }
  const startedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const customers = db.customers.filter((customer) => canAccessCustomer(user, customer) && customer.vipLevel !== '非VIP');
  const generated = generateFollowTasks(
    customers,
    db.followNodes,
    db.interactions,
    db.ticNoteRecords,
    db.posOrders,
    db.memberships,
    db.paymentOrders,
    db.smsConsents,
    db.knowledgeItems
  );
  const inserted = insertGeneratedTasks(db, generated);
  const run = createTaskGenerationRun(db, user, {
    generationType: 'service_nodes',
    candidateCount: customers.length,
    generatedCandidatesCount: generated.length,
    inserted,
    triggerSource: options.triggerSource,
    startedAt
  });
  createAudit(db, user, {
    module: '跟进任务',
    action: '生成服务节点任务',
    targetType: '任务',
    after: `${inserted.length}个`,
    summary: `系统已按当前角色数据范围生成服务节点、会员到期、支付和沟通任务；本次新增${inserted.length}个，重复跳过${run.skippedDuplicateCount}个`,
    storeId: user.storeId
  });
  return { ok: true, tasks: inserted, run };
}

function membershipNodeId(daysLeft: number) {
  if (daysLeft < 0) return daysLeft <= -30 ? 'node-member-expired-30' : 'node-member-expired-7';
  if (daysLeft <= 1) return 'node-member-expire-1';
  if (daysLeft <= 7) return 'node-member-expire-7';
  if (daysLeft <= 15) return 'node-member-expire-15';
  return 'node-member-expire-30';
}

export function generateMembershipExpiryTasksWorkflow(db: ServerDB, user: User, options: TaskGenerationWorkflowOptions = {}): TaskGenerationWorkflowResult {
  if (!isManagerRole(user)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '只有管理角色可以批量生成会员到期任务' };
  }

  const startedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const generated: FollowTask[] = [];
  const activeIdentities = activeTaskIdentitySet(db.followTasks);
  let candidateCount = 0;
  let skippedOutOfScopeCount = 0;
  let missingNodeCount = 0;
  let skippedDuplicateCount = 0;
  db.memberships.forEach((membership) => {
    const customer = customerForMembership(db, membership.customerId);
    if (!customer?.salesId) return;
    const daysLeft = dayjs(membership.expireAt).diff(dayjs(), 'day');
    if (daysLeft > 30 || daysLeft < -30) return;
    candidateCount += 1;
    if (!canAccessCustomer(user, customer)) {
      skippedOutOfScopeCount += 1;
      return;
    }
    const nodeId = membershipNodeId(daysLeft);
    const node = db.followNodes.find((item) => item.id === nodeId);
    if (!node) {
      missingNodeCount += 1;
      return;
    }
    const task: FollowTask = {
      id: `task-srv-renew-${Date.now()}-${generated.length}`,
      customerId: customer.id,
      nodeId,
      source: '会员到期触发',
      status: daysLeft < 0 ? '已逾期' : '待跟进',
      dueAt: dayjs().hour(daysLeft <= 7 ? 12 : 18).minute(0).second(0).format('YYYY-MM-DD HH:mm:ss'),
      createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
      assignedSalesId: customer.salesId,
      storeId: customer.storeId,
      priority: customer.totalSpend > 50000 || daysLeft <= 7 ? '高' : '中',
      recommendedScriptId: node.scriptTemplateId,
      membershipId: membership.id,
      recommendedRenewalPlan: membership.membershipName,
      aiSuggestion: generateAiSuggestion(customer, db.posOrders, db.interactions, db.ticNoteRecords, db.knowledgeItems, undefined, db.memberships, db.paymentOrders, db.smsConsents)
    };
    if (!activeIdentities.has(getFollowTaskIdentity(task))) {
      activeIdentities.add(getFollowTaskIdentity(task));
      generated.push(task);
    } else {
      skippedDuplicateCount += 1;
    }
  });

  const inserted = insertGeneratedTasks(db, generated);
  const run = createTaskGenerationRun(db, user, {
    generationType: 'membership_expiry',
    candidateCount,
    generatedCandidatesCount: generated.length,
    inserted,
    skippedDuplicateCount,
    skippedOutOfScopeCount,
    missingNodeCount,
    triggerSource: options.triggerSource,
    startedAt
  });
  createAudit(db, user, {
    module: '跟进任务',
    action: '生成会员到期任务',
    targetType: '任务',
    after: `${inserted.length}个`,
    summary: `生成${inserted.length}条会员到期任务，重复跳过${run.skippedDuplicateCount}条，缺少节点${missingNodeCount}条`,
    storeId: user.storeId
  });
  return { ok: true, tasks: inserted, run };
}

function resolveSchedulerOperator(db: ServerDB) {
  return (
    db.users.find((user) => user.role === 'system_admin' && user.status === '在职') ||
    db.users.find((user) => user.role === 'admin' && user.status === '在职') ||
    db.users.find((user) => user.role === 'boss' && user.status === '在职')
  );
}

export function runScheduledTaskGenerationWorkflow(db: ServerDB): ScheduledTaskGenerationWorkflowResult {
  const operator = resolveSchedulerOperator(db);
  if (!operator) {
    return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '缺少可用于调度任务的管理员账号' };
  }
  const service = generateServiceFollowTasksWorkflow(db, operator, { triggerSource: 'scheduler' });
  if (!service.ok) return service;
  const membership = generateMembershipExpiryTasksWorkflow(db, operator, { triggerSource: 'scheduler' });
  if (!membership.ok) return membership;
  createAudit(db, operator, {
    module: '跟进任务',
    action: '调度生成任务',
    targetType: '任务',
    after: `新增${service.tasks.length + membership.tasks.length}个`,
    summary: `后端调度已执行任务生成：服务节点新增${service.tasks.length}个，会员到期新增${membership.tasks.length}个`,
    result: '成功'
  });
  return {
    ok: true,
    service,
    membership,
    totalGenerated: service.tasks.length + membership.tasks.length
  };
}
