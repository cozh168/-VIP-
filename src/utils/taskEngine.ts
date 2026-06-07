import dayjs from 'dayjs';
import {
  Customer,
  FollowNode,
  FollowTask,
  InteractionRecord,
  KnowledgeItem,
  Membership,
  PaymentOrder,
  PosOrder,
  SmsConsent,
  TicNoteRecord
} from '../types';
import { generateAiSuggestion } from './aiSuggestion';

const inactiveStatuses: FollowTask['status'][] = ['已完成', '已取消'];

export function getFollowTaskIdentity(task: FollowTask) {
  return [
    task.customerId,
    task.nodeId,
    task.membershipId || 'membership-none',
    task.paymentOrderId || 'payment-none',
    task.source
  ].join('|');
}

function statusWeight(status: FollowTask['status']) {
  if (status === '已逾期') return 6;
  if (status === '等待店长处理') return 5;
  if (status === '需再跟进' || status === '无回应') return 4;
  if (status === '待跟进' || status === '等待客户回复') return 3;
  if (status === '客户拒绝') return 2;
  if (status === '已完成') return 1;
  return 0;
}

function priorityWeight(priority: FollowTask['priority']) {
  return priority === '高' ? 3 : priority === '中' ? 2 : 1;
}

function shouldReplaceTask(current: FollowTask, incoming: FollowTask) {
  const currentActive = !inactiveStatuses.includes(current.status);
  const incomingActive = !inactiveStatuses.includes(incoming.status);
  if (currentActive !== incomingActive) return incomingActive;
  const statusDiff = statusWeight(incoming.status) - statusWeight(current.status);
  if (statusDiff !== 0) return statusDiff > 0;
  const priorityDiff = priorityWeight(incoming.priority) - priorityWeight(current.priority);
  if (priorityDiff !== 0) return priorityDiff > 0;
  if (incomingActive) return dayjs(incoming.dueAt).isBefore(dayjs(current.dueAt));
  return dayjs(incoming.completedAt || incoming.dueAt).isAfter(dayjs(current.completedAt || current.dueAt));
}

export function dedupeFollowTasks(tasks: FollowTask[]) {
  const map = new Map<string, FollowTask>();
  tasks.forEach((task) => {
    const key = getFollowTaskIdentity(task);
    const existed = map.get(key);
    if (!existed || shouldReplaceTask(existed, task)) map.set(key, task);
  });
  return Array.from(map.values());
}

export function generateFollowTasks(
  customers: Customer[],
  nodes: FollowNode[],
  interactions: InteractionRecord[],
  ticNotes: TicNoteRecord[],
  orders: PosOrder[] = [],
  memberships: Membership[] = [],
  payments: PaymentOrder[] = [],
  smsConsents: SmsConsent[] = [],
  knowledgeItems: KnowledgeItem[] = []
): FollowTask[] {
  const enabledNodes = nodes.filter((node) => node.enabled && node.autoGenerateTask);
  const tasks: FollowTask[] = [];

  customers
    .filter((customer) => customer.vipLevel !== '非VIP' && customer.salesId)
    .forEach((customer) => {
      const lastInteraction = interactions
        .filter((item) => item.customerId === customer.id)
        .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf())[0];

      enabledNodes.forEach((node) => {
        if (node.type === '企微添加' && customer.wecomAddedAt && node.triggerDays !== undefined) {
          const dueAt = dayjs(customer.wecomAddedAt).add(node.triggerDays, 'day').hour(18).minute(0);
          if (Math.abs(dueAt.diff(dayjs(), 'day')) <= 7) {
            tasks.push(buildTask(customer, node, dueAt.format('YYYY-MM-DD HH:mm:ss'), '企微添加时间触发'));
          }
        }

        if (node.type === '生日' && customer.profile.birthday) {
          const birthday = dayjs(`${dayjs().year()}-${dayjs(customer.profile.birthday).format('MM-DD')}`).hour(11);
          if (birthday.diff(dayjs(), 'day') >= 0 && birthday.diff(dayjs(), 'day') <= 7) {
            tasks.push(buildTask(customer, node, birthday.format('YYYY-MM-DD HH:mm:ss'), '生日触发'));
          }
        }

        if (node.type === '结婚纪念日' && customer.profile.weddingAnniversary) {
          const date = dayjs(`${dayjs().year()}-${dayjs(customer.profile.weddingAnniversary).format('MM-DD')}`).hour(11);
          if (date.diff(dayjs(), 'day') >= 0 && date.diff(dayjs(), 'day') <= 10) {
            tasks.push(buildTask(customer, node, date.format('YYYY-MM-DD HH:mm:ss'), '结婚纪念日触发'));
          }
        }

        if (node.type === '家人生日' && customer.profile.familyBirthdays.length) {
          customer.profile.familyBirthdays.forEach((birthday) => {
            const date = dayjs(`${dayjs().year()}-${dayjs(birthday.date).format('MM-DD')}`).hour(11);
            if (date.diff(dayjs(), 'day') >= 0 && date.diff(dayjs(), 'day') <= 7) {
              tasks.push(buildTask(customer, node, date.format('YYYY-MM-DD HH:mm:ss'), '家人生日触发', `${birthday.relation}${birthday.name}生日关怀`));
            }
          });
        }

        if (node.type === '企业纪念日' && customer.profile.companyAnniversary) {
          const date = dayjs(`${dayjs().year()}-${dayjs(customer.profile.companyAnniversary).format('MM-DD')}`).hour(11);
          if (date.diff(dayjs(), 'day') >= 0 && date.diff(dayjs(), 'day') <= 14) {
            tasks.push(buildTask(customer, node, date.format('YYYY-MM-DD HH:mm:ss'), '企业纪念日触发'));
          }
        }

        if (node.type === '节假日') {
          const holidays = [`${dayjs().year()}-06-01`, `${dayjs().year()}-09-17`, `${dayjs().year()}-10-01`, `${dayjs().year()}-12-25`];
          const nextHoliday = holidays.map((item) => dayjs(item).hour(11)).find((date) => date.diff(dayjs(), 'day') >= 0 && date.diff(dayjs(), 'day') <= 7);
          if (nextHoliday) tasks.push(buildTask(customer, node, nextHoliday.format('YYYY-MM-DD HH:mm:ss'), '节假日触发'));
        }

        if (node.type === '长期未跟进') {
          const days = lastInteraction ? dayjs().diff(dayjs(lastInteraction.createdAt), 'day') : 999;
          if (days >= (node.triggerDays || 30)) {
            tasks.push(buildTask(customer, node, dayjs().add(1, 'day').hour(18).format('YYYY-MM-DD HH:mm:ss'), '客户逾期未跟进触发'));
          }
        }

        if (node.type === '消费下降') {
          const customerOrders = orders
            .filter((order) => order.customerId === customer.id)
            .sort((a, b) => dayjs(b.consumedAt).valueOf() - dayjs(a.consumedAt).valueOf());
          const recentTwoLow = customerOrders.slice(0, 2).length === 2 && customerOrders.slice(0, 2).every((order) => order.amount < customer.avgOrderAmount * 0.7);
          if (recentTwoLow) tasks.push(buildTask(customer, node, dayjs().hour(18).format('YYYY-MM-DD HH:mm:ss'), '消费下降触发'));
        }

        if (node.type === '差评回访' && (customer.tags.includes('差评回访') || customer.tags.includes('服务风险'))) {
          tasks.push(buildTask(customer, node, dayjs().hour(18).format('YYYY-MM-DD HH:mm:ss'), '差评触发'));
        }

        if (node.type === '储值维护' && customer.storedValueBalance >= 10000 && dayjs().diff(dayjs(customer.recentConsumeAt), 'day') >= 30) {
          tasks.push(buildTask(customer, node, dayjs().hour(18).format('YYYY-MM-DD HH:mm:ss'), '储值客户维护触发'));
        }

        if (node.type === '券包到期') {
          const couponBenefit = memberships
            .filter((membership) => membership.customerId === customer.id)
            .flatMap((membership) => membership.benefits)
            .find((benefit) => benefit.benefitType === '券包' && dayjs(benefit.validTo).diff(dayjs(), 'day') >= 0 && dayjs(benefit.validTo).diff(dayjs(), 'day') <= 7);
          if (couponBenefit) tasks.push(buildTask(customer, node, dayjs(couponBenefit.validTo).hour(18).format('YYYY-MM-DD HH:mm:ss'), '券包到期触发', `${couponBenefit.name}即将到期`));
        }
      });

      ticNotes
        .filter((item) => item.customerId === customer.id && item.followUpTime)
        .forEach((note) => {
          const node = enabledNodes.find((item) => item.type === 'TicNote下次跟进');
          if (node && dayjs(note.followUpTime).diff(dayjs(), 'day') <= 7) {
            tasks.push(buildTask(customer, node, note.followUpTime!, 'TicNote提取', note.summary));
          }
        });
    });

  return dedupeFollowTasks(tasks).map((task) => ({
    ...task,
    aiSuggestion: generateAiSuggestion(
      customers.find((customer) => customer.id === task.customerId)!,
      orders,
      interactions,
      ticNotes,
      knowledgeItems,
      task,
      memberships,
      payments,
      smsConsents
    )
  }));
}

function buildTask(
  customer: Customer,
  node: FollowNode,
  dueAt: string,
  source: FollowTask['source'],
  lastInteractionSummary?: string
): FollowTask {
  return {
    id: `task-gen-${customer.id}-${node.id}-${dayjs(dueAt).format('MMDDHHmm')}`,
    customerId: customer.id,
    nodeId: node.id,
    source,
    status: dayjs(dueAt).isBefore(dayjs()) ? '已逾期' : '待跟进',
    dueAt,
    createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    assignedSalesId: customer.salesId || '',
    storeId: customer.storeId,
    priority: customer.riskLevel === '高风险' ? '高' : customer.riskLevel === '中风险' ? '中' : '低',
    lastInteractionSummary,
    recommendedScriptId: node.scriptTemplateId,
    aiSuggestion: generateAiSuggestion(customer, [], [], [], [], undefined)
  };
}
