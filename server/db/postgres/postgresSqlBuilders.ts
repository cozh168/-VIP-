import type {
  Coupon,
  ConversationAnalysisResult,
  CrmMember,
  Customer,
  CustomerTag,
  CustomerTransferRecord,
  FollowNode,
  FollowTask,
  InteractionRecord,
  KnowledgeItem,
  Membership,
  OperationAudit,
  PaymentOrder,
  PointRecord,
  PosOrder,
  ProviderCallbackEvent,
  SalesActionReview,
  ScriptTemplate,
  SmsConsent,
  SmsSendRecord,
  Store,
  StoredValueRecord,
  TicNoteRecord,
  User,
  WecomMessage
} from '../../../src/types';
import type { CoreBusinessWriteBatch } from '../businessWriteRepository';

export interface PostgresStatement {
  text: string;
  values: unknown[];
  table: string;
  id: string;
}

const tenantId = 'tenant-laoyou';

function nullable(value: unknown) {
  return value === undefined || value === null ? null : value;
}

function json(value: unknown) {
  return JSON.stringify(value ?? null);
}

function placeholders(count: number) {
  return Array.from({ length: count }, (_, index) => `$${index + 1}`).join(', ');
}

function buildUpsertStatement(options: {
  table: string;
  conflictTarget?: string;
  columns: string[];
  values: unknown[];
  id: string;
  updateColumns?: string[];
}): PostgresStatement {
  const conflictTarget = options.conflictTarget || 'id';
  const updateColumns = options.updateColumns || options.columns.filter((column) => column !== conflictTarget && column !== 'tenant_id');
  return {
    table: options.table,
    id: options.id,
    values: options.values,
    text: `
      insert into ${options.table}(${options.columns.join(', ')})
      values(${placeholders(options.columns.length)})
      on conflict(${conflictTarget}) do update set
        ${updateColumns.map((column) => `${column} = excluded.${column}`).join(',\n        ')}
    `
  };
}

function buildMirrorCleanupStatement(table: string, ids: string[], keyColumn = 'id'): PostgresStatement {
  return {
    table,
    id: `${table}-mirror-cleanup`,
    values: [tenantId, ids],
    text: `delete from ${table} where tenant_id = $1 and ${keyColumn} <> all($2::varchar[])`
  };
}

export function buildStoreUpsertStatement(store: Store): PostgresStatement {
  const columns = ['id', 'tenant_id', 'name', 'city', 'address', 'manager_id', 'status'];
  return buildUpsertStatement({
    table: 'stores',
    id: store.id,
    columns,
    values: [store.id, tenantId, store.name, nullable(store.city), nullable(store.address), nullable(store.managerId), store.status],
    updateColumns: columns.filter((column) => !['id', 'tenant_id'].includes(column))
  });
}

export function buildUserUpsertStatement(user: User): PostgresStatement {
  const columns = [
    'id',
    'tenant_id',
    'store_id',
    'name',
    'role',
    'role_name',
    'phone',
    'password_hash',
    'status',
    'password_updated_at',
    'password_reset_at',
    'failed_login_count',
    'last_login_at',
    'last_login_failed_at',
    'locked_until',
    'must_change_password',
    'created_at',
    'updated_at'
  ];
  return buildUpsertStatement({
    table: 'users',
    id: user.id,
    columns,
    values: [
      user.id,
      tenantId,
      nullable(user.storeId),
      user.name,
      user.role,
      user.roleName,
      user.phone,
      nullable((user as User & { passwordHash?: string }).passwordHash),
      user.status,
      nullable(user.passwordUpdatedAt),
      nullable(user.passwordResetAt),
      user.failedLoginCount || 0,
      nullable(user.lastLoginAt),
      nullable(user.lastLoginFailedAt),
      nullable(user.lockedUntil),
      Boolean(user.mustChangePassword),
      new Date().toISOString(),
      new Date().toISOString()
    ],
    updateColumns: columns.filter((column) => !['id', 'tenant_id', 'created_at'].includes(column))
  });
}

export function buildFollowNodeUpsertStatement(node: FollowNode): PostgresStatement {
  const columns = [
    'id', 'tenant_id', 'name', 'type', 'trigger_condition', 'trigger_days', 'enabled',
    'remind_time', 'default_channel', 'script_template_id', 'auto_generate_task',
    'required', 'allow_skip', 'need_manager_audit', 'need_ai_suggestion', 'version', 'updated_at'
  ];
  return buildUpsertStatement({
    table: 'follow_nodes',
    id: node.id,
    columns,
    values: [
      node.id,
      tenantId,
      node.name,
      node.type,
      node.triggerCondition,
      nullable(node.triggerDays),
      node.enabled,
      node.remindTime,
      node.defaultChannel,
      nullable(node.scriptTemplateId),
      node.autoGenerateTask,
      node.required,
      node.allowSkip,
      node.needManagerAudit,
      node.needAiSuggestion,
      1,
      new Date().toISOString()
    ],
    updateColumns: columns.filter((column) => !['id', 'tenant_id'].includes(column))
  });
}

export function buildScriptTemplateUpsertStatement(template: ScriptTemplate): PostgresStatement {
  const columns = [
    'id', 'tenant_id', 'name', 'node_id', 'vip_levels_json', 'channel', 'content',
    'variables_json', 'scene', 'provider_template_code', 'sign_name', 'audit_status',
    'allow_sales_edit', 'need_manager_audit', 'enabled', 'usage_count', 'reply_rate', 'updated_at'
  ];
  return buildUpsertStatement({
    table: 'script_templates',
    id: template.id,
    columns,
    values: [
      template.id,
      tenantId,
      template.name,
      nullable(template.nodeId),
      json(template.vipLevels),
      template.channel,
      template.content,
      json(template.variables),
      nullable(template.scene),
      nullable(template.providerTemplateCode),
      nullable(template.signName),
      nullable(template.auditStatus),
      template.allowSalesEdit,
      template.needManagerAudit,
      template.enabled,
      template.usageCount,
      template.replyRate,
      template.updatedAt
    ],
    updateColumns: columns.filter((column) => !['id', 'tenant_id'].includes(column))
  });
}

export function buildKnowledgeItemUpsertStatement(item: KnowledgeItem): PostgresStatement {
  const columns = [
    'id', 'tenant_id', 'category', 'title', 'content', 'source', 'status',
    'applicable_node', 'applicable_vip_levels_json', 'applicable_stores_json',
    'tags_json', 'usage_count', 'updated_at', 'version', 'revision',
    'reviewer_id', 'reviewed_at', 'review_comment', 'publisher_id',
    'published_at', 'disabled_by_id', 'disabled_at', 'reference_count',
    'last_referenced_at', 'last_referenced_by', 'last_reference_source',
    'change_reason', 'meta_json'
  ];
  return buildUpsertStatement({
    table: 'knowledge_items',
    id: item.id,
    columns,
    values: [
      item.id,
      tenantId,
      item.category,
      item.title,
      item.content,
      item.source,
      item.status,
      nullable(item.applicableNode),
      json(item.applicableVipLevels || []),
      json(item.applicableStores || []),
      json(item.tags),
      item.usageCount,
      item.updatedAt,
      item.version || 'v1.0',
      item.revision || 1,
      nullable(item.reviewerId),
      nullable(item.reviewedAt),
      nullable(item.reviewComment),
      nullable(item.publisherId),
      nullable(item.publishedAt),
      nullable(item.disabledById),
      nullable(item.disabledAt),
      item.referenceCount || item.usageCount || 0,
      nullable(item.lastReferencedAt),
      nullable(item.lastReferencedBy),
      nullable(item.lastReferenceSource),
      nullable(item.changeReason),
      json(item.meta || {})
    ],
    updateColumns: columns.filter((column) => !['id', 'tenant_id'].includes(column))
  });
}

export function buildCustomerUpsertStatement(customer: Customer): PostgresStatement {
  const columns = [
    'id', 'tenant_id', 'store_id', 'sales_id', 'name', 'phone', 'member_id', 'external_user_id', 'source',
    'vip_level', 'manual_vip_level', 'risk_level', 'is_enterprise', 'company_name', 'total_spend',
    'consume_count', 'avg_order_amount', 'stored_value_balance', 'points', 'coupon_count',
    'recent_consume_at', 'wecom_added_at', 'crm_status', 'wecom_status', 'profile_json',
    'preference_json', 'tags_json', 'created_at', 'updated_at'
  ];
  return buildUpsertStatement({
    table: 'customers',
    id: customer.id,
    columns,
    values: [
      customer.id,
      tenantId,
      customer.storeId,
      nullable(customer.salesId),
      customer.name,
      customer.phone,
      nullable(customer.memberId),
      nullable(customer.externalUserId),
      customer.source,
      customer.vipLevel,
      nullable(customer.manualVipLevel),
      customer.riskLevel,
      customer.isEnterprise,
      nullable(customer.companyName),
      customer.totalSpend,
      customer.consumeCount,
      customer.avgOrderAmount,
      customer.storedValueBalance,
      customer.points,
      customer.couponCount,
      nullable(customer.recentConsumeAt),
      nullable(customer.wecomAddedAt),
      customer.crmStatus,
      customer.wecomStatus,
      json(customer.profile),
      json(customer.preference),
      json(customer.tags),
      customer.createdAt,
      new Date().toISOString()
    ],
    updateColumns: columns.filter((column) => !['id', 'tenant_id', 'created_at'].includes(column))
  });
}

function buildCustomerDeleteStatement(customerId: string): PostgresStatement {
  return {
    table: 'customers',
    id: `customer-delete-${customerId}`,
    values: [tenantId, customerId],
    text: 'delete from customers where tenant_id = $1 and id = $2'
  };
}

export function buildCrmMemberUpsertStatement(member: CrmMember): PostgresStatement {
  const columns = [
    'id', 'tenant_id', 'customer_id', 'name', 'phone', 'member_no', 'member_level',
    'registered_at', 'store_id', 'source', 'is_enterprise', 'company_name',
    'tags_json', 'birthday', 'benefits_json', 'stored_card_info', 'history_remark', 'status'
  ];
  return buildUpsertStatement({
    table: 'crm_members',
    id: member.id,
    columns,
    values: [
      member.id,
      tenantId,
      nullable(member.customerId),
      member.name,
      member.phone,
      member.memberNo,
      member.memberLevel,
      member.registeredAt,
      member.storeId,
      member.source,
      member.isEnterprise,
      nullable(member.companyName),
      json(member.tags),
      nullable(member.birthday),
      json(member.benefits),
      member.storedCardInfo,
      member.historyRemark,
      member.status
    ],
    updateColumns: columns.filter((column) => !['id', 'tenant_id'].includes(column))
  });
}

export function buildPosOrderUpsertStatement(order: PosOrder): PostgresStatement {
  const columns = [
    'id', 'tenant_id', 'order_no', 'customer_id', 'member_id', 'phone', 'store_id',
    'consumed_at', 'amount', 'paid_amount', 'dishes_json', 'guest_unit_price',
    'payment_method', 'table_no', 'cashier'
  ];
  return buildUpsertStatement({
    table: 'pos_orders',
    id: order.id,
    columns,
    values: [
      order.id,
      tenantId,
      order.orderNo,
      order.customerId,
      nullable(order.memberId),
      order.phone,
      order.storeId,
      order.consumedAt,
      order.amount,
      order.paidAmount,
      json(order.dishes),
      order.guestUnitPrice,
      order.paymentMethod,
      order.tableNo,
      order.cashier
    ],
    updateColumns: columns.filter((column) => !['id', 'tenant_id'].includes(column))
  });
}

export function buildCouponUpsertStatement(coupon: Coupon): PostgresStatement {
  const columns = ['id', 'tenant_id', 'customer_id', 'name', 'count', 'expire_at', 'status'];
  return buildUpsertStatement({
    table: 'coupons',
    id: coupon.id,
    columns,
    values: [coupon.id, tenantId, coupon.customerId, coupon.name, coupon.count, coupon.expireAt, coupon.status],
    updateColumns: columns.filter((column) => !['id', 'tenant_id'].includes(column))
  });
}

export function buildPointRecordUpsertStatement(record: PointRecord): PostgresStatement {
  const columns = ['id', 'tenant_id', 'customer_id', 'points', 'type', 'reason', 'created_at'];
  return buildUpsertStatement({
    table: 'point_records',
    id: record.id,
    columns,
    values: [record.id, tenantId, record.customerId, record.points, record.type, record.reason, record.createdAt],
    updateColumns: columns.filter((column) => !['id', 'tenant_id'].includes(column))
  });
}

export function buildStoredValueRecordUpsertStatement(record: StoredValueRecord): PostgresStatement {
  const columns = ['id', 'tenant_id', 'customer_id', 'amount', 'balance', 'type', 'created_at'];
  return buildUpsertStatement({
    table: 'stored_value_records',
    id: record.id,
    columns,
    values: [record.id, tenantId, record.customerId, record.amount, record.balance, record.type, record.createdAt],
    updateColumns: columns.filter((column) => !['id', 'tenant_id'].includes(column))
  });
}

export function buildFollowTaskUpsertStatement(task: FollowTask): PostgresStatement {
  const columns = [
    'id', 'tenant_id', 'customer_id', 'node_id', 'source', 'status', 'due_at', 'created_at', 'completed_at',
    'assigned_sales_id', 'store_id', 'priority', 'last_interaction_summary', 'recommended_script_id',
    'membership_id', 'payment_order_id', 'sms_template_id', 'result', 'remark', 'idempotency_key'
  ];
  return buildUpsertStatement({
    table: 'follow_tasks',
    id: task.id,
    columns,
    values: [
      task.id,
      tenantId,
      task.customerId,
      task.nodeId,
      task.source,
      task.status,
      task.dueAt,
      task.createdAt,
      nullable(task.completedAt),
      task.assignedSalesId,
      task.storeId,
      task.priority,
      nullable(task.lastInteractionSummary),
      nullable(task.recommendedScriptId),
      nullable(task.membershipId),
      nullable(task.paymentOrderId),
      nullable(task.smsTemplateId),
      nullable(task.result),
      nullable(task.remark),
      nullable((task as FollowTask & { idempotencyKey?: string }).idempotencyKey)
    ],
    updateColumns: columns.filter((column) => !['id', 'tenant_id', 'created_at'].includes(column))
  });
}

export function buildInteractionUpsertStatement(interaction: InteractionRecord): PostgresStatement {
  const columns = ['id', 'tenant_id', 'customer_id', 'task_id', 'sales_id', 'channel', 'type', 'summary', 'content', 'result', 'related_id', 'created_at'];
  return buildUpsertStatement({
    table: 'interactions',
    id: interaction.id,
    columns,
    values: [
      interaction.id,
      tenantId,
      interaction.customerId,
      nullable(interaction.taskId),
      interaction.salesId,
      interaction.channel,
      interaction.type,
      interaction.summary,
      interaction.content,
      nullable(interaction.result),
      nullable(interaction.relatedId),
      interaction.createdAt
    ],
    updateColumns: columns.filter((column) => !['id', 'tenant_id'].includes(column))
  });
}

export function buildCustomerTransferUpsertStatement(transfer: CustomerTransferRecord): PostgresStatement {
  const columns = ['id', 'tenant_id', 'customer_id', 'from_sales_id', 'to_sales_id', 'reason', 'transferred_at', 'approved_by'];
  return buildUpsertStatement({
    table: 'customer_transfers',
    id: transfer.id,
    columns,
    values: [transfer.id, tenantId, transfer.customerId, transfer.fromSalesId, transfer.toSalesId, transfer.reason, transfer.transferredAt, transfer.approvedBy]
  });
}

export function buildMembershipUpsertStatement(membership: Membership): PostgresStatement {
  const columns = [
    'id', 'tenant_id', 'customer_id', 'membership_type', 'membership_name', 'vip_level', 'start_at',
    'expire_at', 'status', 'benefits_json', 'auto_remind', 'last_renew_at', 'assigned_sales_id',
    'store_id', 'created_at', 'updated_at'
  ];
  return buildUpsertStatement({
    table: 'memberships',
    id: membership.id,
    columns,
    values: [
      membership.id,
      tenantId,
      membership.customerId,
      membership.membershipType,
      membership.membershipName,
      membership.vipLevel,
      membership.startAt,
      membership.expireAt,
      membership.status,
      json(membership.benefits),
      membership.autoRemind,
      nullable(membership.lastRenewAt),
      nullable(membership.assignedSalesId),
      membership.storeId,
      membership.createdAt,
      membership.updatedAt
    ],
    updateColumns: columns.filter((column) => !['id', 'tenant_id', 'created_at'].includes(column))
  });
}

export function buildPaymentOrderUpsertStatement(order: PaymentOrder): PostgresStatement {
  const columns = [
    'id', 'tenant_id', 'customer_id', 'membership_id', 'order_type', 'product_name', 'amount',
    'discount_amount', 'actual_amount', 'payment_channel', 'payment_status', 'payment_url',
    'qr_code_url', 'transaction_no', 'created_at', 'paid_at', 'expired_at', 'refund_status',
    'operator_id', 'store_id', 'remark'
  ];
  return buildUpsertStatement({
    table: 'payment_orders',
    id: order.id,
    columns,
    values: [
      order.id,
      tenantId,
      order.customerId,
      nullable(order.membershipId),
      order.orderType,
      order.productName,
      order.amount,
      order.discountAmount,
      order.actualAmount,
      order.paymentChannel,
      order.paymentStatus,
      nullable(order.paymentUrl),
      nullable(order.qrCodeUrl),
      nullable(order.transactionNo),
      order.createdAt,
      nullable(order.paidAt),
      order.expiredAt,
      nullable(order.refundStatus),
      order.operatorId,
      order.storeId,
      nullable(order.remark)
    ],
    updateColumns: columns.filter((column) => !['id', 'tenant_id', 'created_at'].includes(column))
  });
}

export function buildSmsSendRecordUpsertStatement(record: SmsSendRecord): PostgresStatement {
  const columns = [
    'id', 'tenant_id', 'customer_id', 'task_id', 'template_id', 'phone_masked', 'content',
    'variables_json', 'sender_id', 'store_id', 'status', 'provider_message_id',
    'failure_reason', 'sent_at', 'delivered_at', 'created_at'
  ];
  return buildUpsertStatement({
    table: 'sms_send_records',
    id: record.id,
    columns,
    values: [
      record.id,
      tenantId,
      record.customerId,
      nullable(record.taskId),
      nullable(record.templateId),
      record.phoneMasked,
      record.content,
      json(record.variables),
      record.senderId,
      record.storeId,
      record.status,
      nullable(record.providerMessageId),
      nullable(record.failureReason),
      nullable(record.sentAt),
      nullable(record.deliveredAt),
      record.createdAt
    ],
    updateColumns: columns.filter((column) => !['id', 'tenant_id', 'created_at'].includes(column))
  });
}

export function buildSmsConsentUpsertStatement(consent: SmsConsent): PostgresStatement {
  const columns = ['customer_id', 'tenant_id', 'phone', 'sms_allowed', 'unsubscribed', 'blacklisted', 'last_consent_at', 'unsubscribe_at', 'reason', 'updated_at'];
  return buildUpsertStatement({
    table: 'sms_consents',
    conflictTarget: 'customer_id',
    id: consent.customerId,
    columns,
    values: [
      consent.customerId,
      tenantId,
      consent.phone,
      consent.smsAllowed,
      consent.unsubscribed,
      consent.blacklisted,
      nullable(consent.lastConsentAt),
      nullable(consent.unsubscribeAt),
      nullable(consent.reason),
      new Date().toISOString()
    ],
    updateColumns: columns.filter((column) => !['customer_id', 'tenant_id'].includes(column))
  });
}

export function buildWecomMessageUpsertStatement(message: WecomMessage): PostgresStatement {
  const columns = ['id', 'tenant_id', 'customer_id', 'sales_id', 'content', 'template_id', 'status', 'reply_content', 'failed_reason', 'sent_at', 'read_at', 'replied_at'];
  return buildUpsertStatement({
    table: 'wecom_messages',
    id: message.id,
    columns,
    values: [
      message.id,
      tenantId,
      message.customerId,
      message.salesId,
      message.content,
      nullable(message.templateId),
      message.status,
      nullable(message.replyContent),
      nullable(message.failedReason),
      message.sentAt,
      nullable(message.readAt),
      nullable(message.repliedAt)
    ],
    updateColumns: columns.filter((column) => !['id', 'tenant_id'].includes(column))
  });
}

export function buildTicNoteRecordUpsertStatement(record: TicNoteRecord): PostgresStatement {
  const columns = [
    'id', 'tenant_id', 'record_id', 'customer_id', 'call_time', 'caller', 'callee',
    'duration', 'transcript', 'summary', 'sentiment', 'keywords_json', 'next_action',
    'follow_up_time', 'related_task_id', 'audio_url', 'sync_status'
  ];
  return buildUpsertStatement({
    table: 'ticnote_records',
    id: record.id,
    columns,
    values: [
      record.id,
      tenantId,
      record.recordId,
      nullable(record.customerId),
      record.callTime,
      record.caller,
      record.callee,
      record.duration,
      record.transcript,
      record.summary,
      record.sentiment,
      json(record.keywords),
      record.nextAction,
      nullable(record.followUpTime),
      nullable(record.relatedTaskId),
      nullable(record.audioUrl),
      record.syncStatus
    ],
    updateColumns: columns.filter((column) => !['id', 'tenant_id'].includes(column))
  });
}

export function buildConversationAnalysisResultUpsertStatement(result: ConversationAnalysisResult): PostgresStatement {
  const columns = [
    'id', 'tenant_id', 'source_type', 'source_id', 'customer_id', 'sales_id', 'store_id',
    'provider', 'analysis_status', 'provider_task_id', 'customer_intent', 'emotion',
    'risk_signals_json', 'objections_json', 'preferences_json', 'next_actions_json',
    'quality_score', 'quality_dimensions_json', 'suggested_tags_json',
    'suggested_task_json', 'suggested_knowledge_json', 'confidence', 'model_version',
    'raw_result_masked', 'failure_reason', 'applied_task_id', 'applied_knowledge_id',
    'applied_review_id', 'created_at', 'updated_at'
  ];
  return buildUpsertStatement({
    table: 'conversation_analysis_results',
    id: result.id,
    columns,
    values: [
      result.id,
      tenantId,
      result.sourceType,
      result.sourceId,
      nullable(result.customerId),
      nullable(result.salesId),
      nullable(result.storeId),
      result.provider,
      result.analysisStatus,
      nullable(result.providerTaskId),
      result.customerIntent,
      result.emotion,
      json(result.riskSignals),
      json(result.objections),
      json(result.preferences),
      json(result.nextActions),
      result.qualityScore,
      json(result.qualityDimensions),
      json(result.suggestedTags),
      json(result.suggestedTask),
      json(result.suggestedKnowledge),
      result.confidence,
      result.modelVersion,
      nullable(result.rawResultMasked),
      nullable(result.failureReason),
      nullable(result.appliedTaskId),
      nullable(result.appliedKnowledgeId),
      nullable(result.appliedReviewId),
      result.createdAt,
      result.updatedAt
    ],
    updateColumns: columns.filter((column) => !['id', 'tenant_id', 'created_at'].includes(column))
  });
}

export function buildCustomerTagUpsertStatement(tag: CustomerTag): PostgresStatement {
  const columns = [
    'id', 'tenant_id', 'customer_id', 'category', 'name', 'value', 'source',
    'confidence', 'editable', 'used_by_ai', 'updated_at', 'description'
  ];
  return buildUpsertStatement({
    table: 'customer_tags',
    id: tag.id,
    columns,
    values: [
      tag.id,
      tenantId,
      tag.customerId,
      tag.category,
      tag.name,
      tag.value,
      tag.source,
      tag.confidence,
      tag.editable,
      tag.usedByAi,
      tag.updatedAt,
      nullable(tag.description)
    ],
    updateColumns: columns.filter((column) => !['id', 'tenant_id'].includes(column))
  });
}

export function buildSalesActionReviewUpsertStatement(review: SalesActionReview): PostgresStatement {
  const columns = [
    'id', 'tenant_id', 'task_id', 'customer_id', 'sales_id', 'store_id', 'action_type',
    'channel', 'node_name', 'action_summary', 'how', 'why', 'ai_advice', 'score',
    'dimensions_json', 'problems_json', 'suggestions_json', 'cited_knowledge_ids_json',
    'created_at', 'training_scenario_id', 'review_status', 'rubric_version', 'model_version',
    'evidence_time_range', 'confidence', 'reviewer_id', 'reviewed_at', 'review_comment',
    'appeal_status', 'appeal_reason', 'appealed_at', 'appeal_handled_at'
  ];
  return buildUpsertStatement({
    table: 'sales_action_reviews',
    id: review.id,
    columns,
    values: [
      review.id,
      tenantId,
      nullable(review.taskId),
      review.customerId,
      review.salesId,
      review.storeId,
      review.actionType,
      review.channel,
      review.nodeName,
      review.actionSummary,
      review.how,
      review.why,
      review.aiAdvice,
      review.score,
      json(review.dimensions),
      json(review.problems),
      json(review.suggestions),
      json(review.citedKnowledgeIds),
      review.createdAt,
      nullable(review.trainingScenarioId),
      review.reviewStatus,
      review.rubricVersion,
      review.modelVersion,
      review.evidenceTimeRange,
      review.confidence,
      nullable(review.reviewerId),
      nullable(review.reviewedAt),
      nullable(review.reviewComment),
      review.appealStatus,
      nullable(review.appealReason),
      nullable(review.appealedAt),
      nullable(review.appealHandledAt)
    ],
    updateColumns: columns.filter((column) => !['id', 'tenant_id', 'created_at'].includes(column))
  });
}

export function buildProviderCallbackEventUpsertStatement(event: ProviderCallbackEvent): PostgresStatement {
  const columns = ['id', 'tenant_id', 'provider', 'event_type', 'event_id', 'related_id', 'status', 'signature_status', 'raw_payload_masked', 'processed_at', 'error_message'];
  return buildUpsertStatement({
    table: 'provider_callback_events',
    id: event.id,
    columns,
    values: [
      event.id,
      tenantId,
      event.provider,
      event.eventType,
      nullable(event.eventId),
      nullable(event.relatedId),
      event.status,
      event.signatureStatus,
      event.rawPayloadMasked,
      event.processedAt,
      nullable(event.errorMessage)
    ]
  });
}

export function buildOperationAuditInsertStatement(audit: OperationAudit): PostgresStatement {
  const columns = [
    'id', 'tenant_id', 'module', 'action', 'operator_id', 'operator_name', 'operator_role',
    'operator_role_name', 'store_id', 'target_type', 'target_id', 'target_name',
    'before_value', 'after_value', 'summary', 'result', 'ip', 'user_agent', 'created_at'
  ];
  return buildUpsertStatement({
    table: 'operation_audits',
    id: audit.id,
    columns,
    values: [
      audit.id,
      tenantId,
      audit.module,
      audit.action,
      audit.operatorId,
      audit.operatorName,
      audit.operatorRole,
      audit.operatorRoleName,
      nullable(audit.storeId),
      audit.targetType,
      nullable(audit.targetId),
      nullable(audit.targetName),
      nullable(audit.before),
      nullable(audit.after),
      audit.summary,
      audit.result,
      nullable(audit.ip),
      nullable(audit.userAgent),
      audit.createdAt
    ],
    updateColumns: columns.filter((column) => !['id', 'tenant_id', 'created_at'].includes(column))
  });
}

export function buildPostgresCoreBusinessWriteStatements(batch: CoreBusinessWriteBatch): PostgresStatement[] {
  return [
    ...(batch.customers || []).map(buildCustomerUpsertStatement),
    ...(batch.crmMembers || []).map(buildCrmMemberUpsertStatement),
    ...(batch.posOrders || []).map(buildPosOrderUpsertStatement),
    ...(batch.followTasks || []).map(buildFollowTaskUpsertStatement),
    ...(batch.interactions || []).map(buildInteractionUpsertStatement),
    ...(batch.customerTransfers || []).map(buildCustomerTransferUpsertStatement),
    ...(batch.memberships || []).map(buildMembershipUpsertStatement),
    ...(batch.paymentOrders || []).map(buildPaymentOrderUpsertStatement),
    ...(batch.smsSendRecords || []).map(buildSmsSendRecordUpsertStatement),
    ...(batch.smsConsents || []).map(buildSmsConsentUpsertStatement),
    ...(batch.wecomMessages || []).map(buildWecomMessageUpsertStatement),
    ...(batch.ticNoteRecords || []).map(buildTicNoteRecordUpsertStatement),
    ...(batch.customerTags || []).map(buildCustomerTagUpsertStatement),
    ...(batch.salesActionReviews || []).map(buildSalesActionReviewUpsertStatement),
    ...(batch.conversationAnalysisResults || []).map(buildConversationAnalysisResultUpsertStatement),
    ...(batch.providerCallbackEvents || []).map(buildProviderCallbackEventUpsertStatement),
    ...(batch.deletedCustomerIds || []).map(buildCustomerDeleteStatement)
  ];
}

export function buildPostgresSnapshotMirrorStatements(
  data: CoreBusinessWriteBatch & {
    stores?: Store[];
    users?: User[];
    followNodes?: FollowNode[];
    scriptTemplates?: ScriptTemplate[];
    knowledgeItems?: KnowledgeItem[];
    crmMembers?: CrmMember[];
    posOrders?: PosOrder[];
    coupons?: Coupon[];
    pointRecords?: PointRecord[];
    storedValueRecords?: StoredValueRecord[];
    ticNoteRecords?: TicNoteRecord[];
    conversationAnalysisResults?: ConversationAnalysisResult[];
    operationAudits?: OperationAudit[];
  }
): PostgresStatement[] {
  return [
    ...(data.stores || []).map(buildStoreUpsertStatement),
    ...(data.users || []).map(buildUserUpsertStatement),
    ...(data.followNodes || []).map(buildFollowNodeUpsertStatement),
    ...(data.scriptTemplates || []).map(buildScriptTemplateUpsertStatement),
    ...(data.knowledgeItems || []).map(buildKnowledgeItemUpsertStatement),
    ...(data.customers || []).map(buildCustomerUpsertStatement),
    ...(data.crmMembers || []).map(buildCrmMemberUpsertStatement),
    ...(data.posOrders || []).map(buildPosOrderUpsertStatement),
    ...(data.coupons || []).map(buildCouponUpsertStatement),
    ...(data.pointRecords || []).map(buildPointRecordUpsertStatement),
    ...(data.storedValueRecords || []).map(buildStoredValueRecordUpsertStatement),
    ...(data.memberships || []).map(buildMembershipUpsertStatement),
    ...(data.followTasks || []).map(buildFollowTaskUpsertStatement),
    ...(data.interactions || []).map(buildInteractionUpsertStatement),
    ...(data.ticNoteRecords || []).map(buildTicNoteRecordUpsertStatement),
    ...(data.conversationAnalysisResults || []).map(buildConversationAnalysisResultUpsertStatement),
    ...(data.customerTags || []).map(buildCustomerTagUpsertStatement),
    ...(data.salesActionReviews || []).map(buildSalesActionReviewUpsertStatement),
    ...(data.customerTransfers || []).map(buildCustomerTransferUpsertStatement),
    ...(data.paymentOrders || []).map(buildPaymentOrderUpsertStatement),
    ...(data.smsSendRecords || []).map(buildSmsSendRecordUpsertStatement),
    ...(data.smsConsents || []).map(buildSmsConsentUpsertStatement),
    ...(data.wecomMessages || []).map(buildWecomMessageUpsertStatement),
    ...(data.providerCallbackEvents || []).map(buildProviderCallbackEventUpsertStatement),
    ...(data.operationAudits || []).map(buildOperationAuditInsertStatement)
  ];
}

export function buildPostgresSnapshotMirrorCleanupStatements(
  data: CoreBusinessWriteBatch & {
    crmMembers?: CrmMember[];
    posOrders?: PosOrder[];
    coupons?: Coupon[];
    pointRecords?: PointRecord[];
    storedValueRecords?: StoredValueRecord[];
    ticNoteRecords?: TicNoteRecord[];
    operationAudits?: OperationAudit[];
  }
): PostgresStatement[] {
  return [
    buildMirrorCleanupStatement('operation_audits', (data.operationAudits || []).map((item) => item.id)),
    buildMirrorCleanupStatement('provider_callback_events', (data.providerCallbackEvents || []).map((item) => item.id)),
    buildMirrorCleanupStatement('wecom_messages', (data.wecomMessages || []).map((item) => item.id)),
    buildMirrorCleanupStatement('sms_send_records', (data.smsSendRecords || []).map((item) => item.id)),
    buildMirrorCleanupStatement('payment_orders', (data.paymentOrders || []).map((item) => item.id)),
    buildMirrorCleanupStatement('interactions', (data.interactions || []).map((item) => item.id)),
    buildMirrorCleanupStatement('conversation_analysis_results', (data.conversationAnalysisResults || []).map((item) => item.id)),
    buildMirrorCleanupStatement('ticnote_records', (data.ticNoteRecords || []).map((item) => item.id)),
    buildMirrorCleanupStatement('sales_action_reviews', (data.salesActionReviews || []).map((item) => item.id)),
    buildMirrorCleanupStatement('customer_tags', (data.customerTags || []).map((item) => item.id)),
    buildMirrorCleanupStatement('customer_transfers', (data.customerTransfers || []).map((item) => item.id)),
    buildMirrorCleanupStatement('sms_consents', (data.smsConsents || []).map((item) => item.customerId), 'customer_id'),
    buildMirrorCleanupStatement('crm_members', (data.crmMembers || []).map((item) => item.id)),
    buildMirrorCleanupStatement('pos_orders', (data.posOrders || []).map((item) => item.id)),
    buildMirrorCleanupStatement('coupons', (data.coupons || []).map((item) => item.id)),
    buildMirrorCleanupStatement('point_records', (data.pointRecords || []).map((item) => item.id)),
    buildMirrorCleanupStatement('stored_value_records', (data.storedValueRecords || []).map((item) => item.id)),
    buildMirrorCleanupStatement('memberships', (data.memberships || []).map((item) => item.id)),
    buildMirrorCleanupStatement('customers', (data.customers || []).map((item) => item.id))
  ];
}
