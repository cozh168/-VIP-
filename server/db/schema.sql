-- 老友批萨 VIP销售服务管理系统一期后端数据库草案
-- 目标：先支撑客户入池、VIP分配、跟进、时间线、审计、会员续费和支付短信联动。

create table if not exists app_meta (
  key varchar(120) primary key,
  value text not null
);

create table if not exists app_snapshots (
  id varchar(64) primary key,
  version integer not null,
  data_json text not null,
  created_at timestamp not null,
  updated_at timestamp not null
);

create table if not exists tenants (
  id varchar(64) primary key,
  name varchar(120) not null,
  status varchar(32) not null,
  created_at timestamp not null,
  updated_at timestamp not null
);

create table if not exists system_settings (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  mode varchar(40) not null,
  data_retention_days integer not null,
  audit_retention_days integer not null,
  demo_writes_enabled boolean not null,
  production_write_policy varchar(80) not null,
  updated_at timestamp not null
);

create table if not exists field_permissions (
  role varchar(40) primary key,
  tenant_id varchar(64) not null references tenants(id),
  role_name varchar(80) not null,
  data_scope varchar(120) not null,
  customer_phone varchar(40) not null,
  consumption_amount varchar(40) not null,
  stored_value_and_points varchar(40) not null,
  payment_link varchar(40) not null,
  message_action varchar(40) not null,
  export_data varchar(40) not null,
  config_action varchar(40) not null,
  note text not null,
  updated_at timestamp not null
);

create table if not exists permission_policies (
  role varchar(40) primary key,
  tenant_id varchar(64) not null references tenants(id),
  routes_json jsonb not null,
  permissions_json jsonb not null,
  data_scope varchar(40) not null,
  updated_at timestamp not null
);

create table if not exists stores (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  name varchar(120) not null,
  city varchar(80),
  address varchar(255),
  manager_id varchar(64),
  status varchar(32) not null
);

create table if not exists users (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  store_id varchar(64) references stores(id),
  name varchar(80) not null,
  role varchar(40) not null,
  role_name varchar(80) not null,
  phone varchar(32) not null,
  password_hash varchar(255),
  status varchar(32) not null,
  created_at timestamp not null,
  updated_at timestamp not null
);

create table if not exists customers (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  store_id varchar(64) not null references stores(id),
  sales_id varchar(64) references users(id),
  name varchar(80) not null,
  phone varchar(32) not null,
  member_id varchar(80),
  external_user_id varchar(120),
  source varchar(80),
  vip_level varchar(40) not null,
  manual_vip_level varchar(40),
  risk_level varchar(40) not null,
  is_enterprise boolean not null default false,
  company_name varchar(160),
  total_spend numeric(14,2) not null default 0,
  consume_count integer not null default 0,
  avg_order_amount numeric(14,2) not null default 0,
  stored_value_balance numeric(14,2) not null default 0,
  points integer not null default 0,
  coupon_count integer not null default 0,
  recent_consume_at timestamp,
  wecom_added_at timestamp,
  crm_status varchar(40) not null,
  wecom_status varchar(40) not null,
  profile_json jsonb not null,
  preference_json jsonb not null,
  tags_json jsonb not null,
  created_at timestamp not null,
  updated_at timestamp not null
);

create index if not exists idx_customers_tenant_store on customers(tenant_id, store_id);
create index if not exists idx_customers_sales on customers(sales_id);
create index if not exists idx_customers_phone on customers(phone);
create index if not exists idx_customers_member on customers(member_id);

create table if not exists wecom_contacts (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  customer_id varchar(64) not null references customers(id),
  external_user_id varchar(120) not null,
  added_at timestamp not null,
  added_by varchar(64) not null references users(id),
  status varchar(40) not null
);

create index if not exists idx_wecom_contacts_customer on wecom_contacts(customer_id);
create index if not exists idx_wecom_contacts_external_user on wecom_contacts(external_user_id);

create table if not exists crm_members (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  customer_id varchar(64) references customers(id),
  name varchar(80) not null,
  phone varchar(32) not null,
  member_no varchar(80) not null,
  member_level varchar(80) not null,
  registered_at timestamp not null,
  store_id varchar(64) not null references stores(id),
  source varchar(80) not null,
  is_enterprise boolean not null,
  company_name varchar(160),
  tags_json jsonb not null,
  birthday varchar(20),
  benefits_json jsonb not null,
  stored_card_info text not null,
  history_remark text not null,
  status varchar(40) not null
);

create index if not exists idx_crm_members_customer on crm_members(customer_id);
create index if not exists idx_crm_members_phone on crm_members(phone);

create table if not exists pos_orders (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  order_no varchar(80) not null,
  customer_id varchar(64) not null references customers(id),
  member_id varchar(80),
  phone varchar(32) not null,
  store_id varchar(64) not null references stores(id),
  consumed_at timestamp not null,
  amount numeric(14,2) not null,
  paid_amount numeric(14,2) not null,
  dishes_json jsonb not null,
  guest_unit_price numeric(14,2) not null,
  payment_method varchar(80) not null,
  table_no varchar(40) not null,
  cashier varchar(80) not null
);

create index if not exists idx_pos_orders_customer_time on pos_orders(customer_id, consumed_at desc);
create index if not exists idx_pos_orders_store_time on pos_orders(store_id, consumed_at desc);

create table if not exists coupons (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  customer_id varchar(64) not null references customers(id),
  name varchar(120) not null,
  count integer not null,
  expire_at timestamp not null,
  status varchar(40) not null
);

create index if not exists idx_coupons_customer_expire on coupons(customer_id, expire_at);

create table if not exists point_records (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  customer_id varchar(64) not null references customers(id),
  points integer not null,
  type varchar(40) not null,
  reason text not null,
  created_at timestamp not null
);

create index if not exists idx_point_records_customer_time on point_records(customer_id, created_at desc);

create table if not exists stored_value_records (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  customer_id varchar(64) not null references customers(id),
  amount numeric(14,2) not null,
  balance numeric(14,2) not null,
  type varchar(40) not null,
  created_at timestamp not null
);

create index if not exists idx_stored_value_records_customer_time on stored_value_records(customer_id, created_at desc);

create table if not exists script_templates (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  name varchar(160) not null,
  node_id varchar(64),
  vip_levels_json jsonb not null,
  channel varchar(40) not null,
  content text not null,
  variables_json jsonb not null,
  scene varchar(80),
  provider_template_code varchar(120),
  sign_name varchar(80),
  audit_status varchar(40),
  allow_sales_edit boolean not null,
  need_manager_audit boolean not null,
  enabled boolean not null,
  usage_count integer not null,
  reply_rate numeric(8,4) not null,
  updated_at timestamp not null
);

create table if not exists knowledge_items (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  category varchar(80) not null,
  title varchar(180) not null,
  content text not null,
  source varchar(60) not null,
  status varchar(40) not null,
  applicable_node varchar(120),
  applicable_vip_levels_json jsonb not null,
  applicable_stores_json jsonb not null,
  tags_json jsonb not null,
  usage_count integer not null,
  updated_at timestamp not null,
  version varchar(30) not null default 'v1.0',
  revision integer not null default 1,
  reviewer_id varchar(64),
  reviewed_at timestamp,
  review_comment text,
  publisher_id varchar(64),
  published_at timestamp,
  disabled_by_id varchar(64),
  disabled_at timestamp,
  reference_count integer not null default 0,
  last_referenced_at timestamp,
  last_referenced_by varchar(64),
  last_reference_source varchar(80),
  change_reason text,
  meta_json jsonb not null
);

create table if not exists follow_nodes (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  name varchar(120) not null,
  type varchar(60) not null,
  trigger_condition text not null,
  trigger_days integer,
  enabled boolean not null,
  remind_time varchar(20),
  default_channel varchar(40),
  script_template_id varchar(64),
  auto_generate_task boolean not null,
  required boolean not null,
  allow_skip boolean not null,
  need_manager_audit boolean not null,
  need_ai_suggestion boolean not null,
  version integer not null default 1,
  updated_at timestamp not null
);

create table if not exists follow_tasks (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  customer_id varchar(64) not null references customers(id),
  node_id varchar(64) not null references follow_nodes(id),
  source varchar(80) not null,
  status varchar(40) not null,
  due_at timestamp not null,
  created_at timestamp not null,
  completed_at timestamp,
  assigned_sales_id varchar(64) not null references users(id),
  store_id varchar(64) not null references stores(id),
  priority varchar(20) not null,
  last_interaction_summary text,
  recommended_script_id varchar(64),
  membership_id varchar(64),
  payment_order_id varchar(64),
  sms_template_id varchar(64),
  result varchar(40),
  remark text,
  idempotency_key varchar(160)
);

create unique index if not exists idx_follow_tasks_idempotency on follow_tasks(tenant_id, idempotency_key) where idempotency_key is not null;
create index if not exists idx_follow_tasks_owner_due on follow_tasks(assigned_sales_id, due_at);
create index if not exists idx_follow_tasks_store_status on follow_tasks(store_id, status);

create table if not exists task_generation_runs (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  generation_type varchar(40) not null,
  trigger_source varchar(40) not null,
  status varchar(40) not null,
  operator_id varchar(64) not null references users(id),
  operator_role varchar(40) not null,
  store_id varchar(64) references stores(id),
  scope varchar(40) not null,
  candidate_count integer not null,
  generated_count integer not null,
  skipped_duplicate_count integer not null,
  skipped_out_of_scope_count integer not null,
  missing_node_count integer not null,
  idempotency_keys_json jsonb not null,
  started_at timestamp not null,
  finished_at timestamp not null,
  error_message text
);

create index if not exists idx_task_generation_runs_type_time on task_generation_runs(generation_type, started_at desc);
create index if not exists idx_task_generation_runs_store_time on task_generation_runs(store_id, started_at desc);

create table if not exists scheduler_locks (
  key varchar(80) primary key,
  tenant_id varchar(64) not null references tenants(id),
  owner_id varchar(160) not null,
  owner_type varchar(40) not null,
  status varchar(40) not null,
  locked_at timestamp not null,
  expires_at timestamp not null,
  released_at timestamp,
  last_error text
);

create index if not exists idx_scheduler_locks_status_expire on scheduler_locks(status, expires_at);

create table if not exists task_generation_retry_jobs (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  job_type varchar(60) not null,
  status varchar(40) not null,
  trigger_source varchar(40) not null,
  attempts integer not null,
  max_attempts integer not null,
  next_run_at timestamp not null,
  last_run_at timestamp,
  last_error text,
  source_owner_id varchar(160),
  created_at timestamp not null,
  updated_at timestamp not null
);

create index if not exists idx_task_generation_retry_jobs_due on task_generation_retry_jobs(status, next_run_at);

create table if not exists interactions (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  customer_id varchar(64) not null references customers(id),
  task_id varchar(64) references follow_tasks(id),
  sales_id varchar(64) not null references users(id),
  channel varchar(40) not null,
  type varchar(40) not null,
  summary text not null,
  content text not null,
  result varchar(40),
  related_id varchar(64),
  created_at timestamp not null
);

create index if not exists idx_interactions_customer_time on interactions(customer_id, created_at desc);

create table if not exists wecom_messages (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  customer_id varchar(64) not null references customers(id),
  sales_id varchar(64) not null references users(id),
  content text not null,
  template_id varchar(64),
  status varchar(40) not null,
  reply_content text,
  failed_reason text,
  sent_at timestamp not null,
  read_at timestamp,
  replied_at timestamp
);

create index if not exists idx_wecom_messages_customer_time on wecom_messages(customer_id, sent_at desc);

create table if not exists ticnote_records (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  record_id varchar(120) not null,
  customer_id varchar(64) references customers(id),
  call_time timestamp not null,
  caller varchar(80) not null,
  callee varchar(80) not null,
  duration integer not null,
  transcript text not null,
  summary text not null,
  sentiment varchar(40) not null,
  keywords_json jsonb not null,
  next_action text not null,
  follow_up_time timestamp,
  related_task_id varchar(64) references follow_tasks(id),
  audio_url varchar(255),
  sync_status varchar(40) not null
);

create index if not exists idx_ticnote_customer_time on ticnote_records(customer_id, call_time desc);

create table if not exists conversation_analysis_results (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  source_type varchar(40) not null,
  source_id varchar(64) not null,
  customer_id varchar(64) references customers(id),
  sales_id varchar(64) references users(id),
  store_id varchar(64) references stores(id),
  provider varchar(40) not null,
  analysis_status varchar(40) not null,
  provider_task_id varchar(120),
  customer_intent text not null,
  emotion varchar(40) not null,
  risk_signals_json jsonb not null,
  objections_json jsonb not null,
  preferences_json jsonb not null,
  next_actions_json jsonb not null,
  quality_score integer not null,
  quality_dimensions_json jsonb not null,
  suggested_tags_json jsonb not null,
  suggested_task_json jsonb,
  suggested_knowledge_json jsonb,
  confidence integer not null,
  model_version varchar(120) not null,
  raw_result_masked text,
  failure_reason text,
  applied_task_id varchar(64) references follow_tasks(id),
  applied_knowledge_id varchar(64) references knowledge_items(id),
  applied_review_id varchar(64),
  created_at timestamp not null,
  updated_at timestamp not null,
  unique(source_type, source_id)
);

create index if not exists idx_conversation_analysis_customer_time on conversation_analysis_results(customer_id, created_at desc);
create index if not exists idx_conversation_analysis_status on conversation_analysis_results(analysis_status);
create index if not exists idx_conversation_analysis_store_time on conversation_analysis_results(store_id, created_at desc);

create table if not exists customer_transfers (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  customer_id varchar(64) not null references customers(id),
  from_sales_id varchar(64) not null references users(id),
  to_sales_id varchar(64) not null references users(id),
  reason text not null,
  transferred_at timestamp not null,
  approved_by varchar(64) not null references users(id)
);

create index if not exists idx_customer_transfers_customer on customer_transfers(customer_id);

create table if not exists memberships (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  customer_id varchar(64) not null references customers(id),
  membership_type varchar(80) not null,
  membership_name varchar(120) not null,
  vip_level varchar(40) not null,
  start_at timestamp not null,
  expire_at timestamp not null,
  status varchar(40) not null,
  benefits_json jsonb not null,
  auto_remind boolean not null,
  last_renew_at timestamp,
  assigned_sales_id varchar(64) references users(id),
  store_id varchar(64) not null references stores(id),
  created_at timestamp not null,
  updated_at timestamp not null
);

create table if not exists payment_orders (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  customer_id varchar(64) not null references customers(id),
  membership_id varchar(64) references memberships(id),
  order_type varchar(60) not null,
  product_name varchar(160) not null,
  amount numeric(14,2) not null,
  discount_amount numeric(14,2) not null default 0,
  actual_amount numeric(14,2) not null,
  payment_channel varchar(60) not null,
  payment_status varchar(60) not null,
  payment_url varchar(255),
  qr_code_url varchar(255),
  transaction_no varchar(120),
  created_at timestamp not null,
  paid_at timestamp,
  expired_at timestamp not null,
  refund_status varchar(60),
  operator_id varchar(64) not null references users(id),
  store_id varchar(64) not null references stores(id),
  remark text
);

create index if not exists idx_payment_customer_status on payment_orders(customer_id, payment_status);

create table if not exists sms_send_records (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  customer_id varchar(64) not null references customers(id),
  task_id varchar(64) references follow_tasks(id),
  template_id varchar(64),
  phone_masked varchar(32) not null,
  content text not null,
  variables_json jsonb not null,
  sender_id varchar(64) not null references users(id),
  store_id varchar(64) not null references stores(id),
  status varchar(40) not null,
  provider_message_id varchar(120),
  failure_reason text,
  sent_at timestamp,
  delivered_at timestamp,
  created_at timestamp not null
);

create table if not exists sms_config (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  provider varchar(80) not null,
  sign_name varchar(80) not null,
  access_key_masked varchar(120) not null,
  callback_url varchar(255),
  daily_limit integer not null,
  single_customer_daily_limit integer not null,
  enabled boolean not null,
  status varchar(40) not null,
  last_test_at timestamp,
  last_sync_at timestamp,
  updated_at timestamp not null
);

create table if not exists sms_templates (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  template_name varchar(160) not null,
  provider_template_code varchar(120),
  scene varchar(80) not null,
  content text not null,
  variables_json jsonb not null,
  sign_name varchar(80) not null,
  audit_status varchar(40) not null,
  enabled boolean not null,
  created_at timestamp not null,
  updated_at timestamp not null
);

create table if not exists sms_consents (
  customer_id varchar(64) primary key references customers(id),
  tenant_id varchar(64) not null references tenants(id),
  phone varchar(32) not null,
  sms_allowed boolean not null,
  unsubscribed boolean not null,
  blacklisted boolean not null,
  last_consent_at timestamp,
  unsubscribe_at timestamp,
  reason text,
  updated_at timestamp not null
);

create table if not exists sync_configs (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  provider varchar(60) not null,
  configured boolean not null,
  endpoint varchar(255) not null,
  sync_frequency varchar(80) not null,
  last_sync_at timestamp,
  masked_credential varchar(160),
  enabled boolean not null,
  field_mappings_json jsonb not null,
  updated_at timestamp not null
);

create table if not exists sync_logs (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  provider varchar(60) not null,
  started_at timestamp not null,
  finished_at timestamp not null,
  status varchar(40) not null,
  success_count integer not null,
  failed_count integer not null,
  error_message text
);

create table if not exists provider_request_logs (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  provider varchar(60) not null,
  direction varchar(20) not null,
  operation varchar(120) not null,
  endpoint varchar(255) not null,
  method varchar(20) not null,
  status varchar(40) not null,
  http_status integer,
  request_id varchar(120),
  trace_id varchar(120),
  duration_ms integer not null,
  request_summary text not null,
  response_summary text,
  error_message text,
  created_at timestamp not null
);

create index if not exists idx_provider_request_logs_provider_time on provider_request_logs(provider, created_at desc);
create index if not exists idx_provider_request_logs_request on provider_request_logs(request_id);

create table if not exists provider_callback_events (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  provider varchar(60) not null,
  event_type varchar(60) not null,
  event_id varchar(120),
  related_id varchar(120),
  status varchar(40) not null,
  signature_status varchar(40) not null,
  raw_payload_masked text not null,
  processed_at timestamp not null,
  error_message text
);

create index if not exists idx_provider_callback_events_provider_time on provider_callback_events(provider, processed_at desc);
create index if not exists idx_provider_callback_events_related on provider_callback_events(related_id);

create table if not exists data_mapping_versions (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  provider varchar(60) not null,
  version integer not null,
  mapping_rules_json jsonb not null,
  change_summary text not null,
  created_by varchar(64) not null references users(id),
  created_at timestamp not null,
  active boolean not null
);

create unique index if not exists idx_data_mapping_versions_provider_version on data_mapping_versions(tenant_id, provider, version);
create index if not exists idx_data_mapping_versions_provider_active on data_mapping_versions(provider, active);

create table if not exists customer_tags (
  id varchar(96) primary key,
  tenant_id varchar(64) not null references tenants(id),
  customer_id varchar(64) not null references customers(id),
  category varchar(60) not null,
  name varchar(120) not null,
  value text not null,
  source varchar(60) not null,
  confidence integer not null,
  editable boolean not null,
  used_by_ai boolean not null,
  updated_at timestamp not null,
  description text
);

create index if not exists idx_customer_tags_customer on customer_tags(customer_id);

create table if not exists training_scenarios (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  name varchar(160) not null,
  category varchar(80) not null,
  difficulty varchar(40) not null,
  target text not null,
  opening text not null,
  recommended_script text not null,
  score_dimensions_json jsonb not null,
  enabled boolean not null,
  updated_at timestamp not null
);

create table if not exists sales_capability_profiles (
  sales_id varchar(64) primary key references users(id),
  tenant_id varchar(64) not null references tenants(id),
  sales_name varchar(80) not null,
  store_id varchar(64) references stores(id),
  total_score integer not null,
  review_count integer not null,
  dimensions_json jsonb not null,
  strengths_json jsonb not null,
  weaknesses_json jsonb not null,
  ai_training_plan_json jsonb not null,
  updated_at timestamp not null
);

create index if not exists idx_sales_capability_profiles_store on sales_capability_profiles(store_id);

create table if not exists sales_action_reviews (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  task_id varchar(64) references follow_tasks(id),
  customer_id varchar(64) not null references customers(id),
  sales_id varchar(64) not null references users(id),
  store_id varchar(64) not null references stores(id),
  action_type varchar(60) not null,
  channel varchar(40) not null,
  node_name varchar(160) not null,
  action_summary text not null,
  how text not null,
  why text not null,
  ai_advice text not null,
  score integer not null,
  dimensions_json jsonb not null,
  problems_json jsonb not null,
  suggestions_json jsonb not null,
  cited_knowledge_ids_json jsonb not null,
  created_at timestamp not null,
  training_scenario_id varchar(64),
  review_status varchar(40) not null default '待复核',
  rubric_version varchar(80) not null default 'sales-review-rubric-v1.0',
  model_version varchar(80) not null default 'rule-ai-coach-review-v1.2',
  evidence_time_range varchar(120) not null default '',
  confidence integer not null default 70,
  reviewer_id varchar(64),
  reviewed_at timestamp,
  review_comment text,
  appeal_status varchar(40) not null default '未申诉',
  appeal_reason text,
  appealed_at timestamp,
  appeal_handled_at timestamp
);

create index if not exists idx_sales_reviews_sales_time on sales_action_reviews(sales_id, created_at desc);
create index if not exists idx_sales_reviews_customer on sales_action_reviews(customer_id);

create table if not exists operation_audits (
  id varchar(64) primary key,
  tenant_id varchar(64) not null references tenants(id),
  module varchar(60) not null,
  action varchar(120) not null,
  operator_id varchar(64) not null,
  operator_name varchar(80) not null,
  operator_role varchar(40) not null,
  operator_role_name varchar(80) not null,
  store_id varchar(64),
  target_type varchar(60) not null,
  target_id varchar(64),
  target_name varchar(160),
  before_value text,
  after_value text,
  summary text not null,
  result varchar(40) not null,
  ip varchar(64),
  user_agent varchar(255),
  created_at timestamp not null
);

create index if not exists idx_audits_module_time on operation_audits(module, created_at desc);
create index if not exists idx_audits_target on operation_audits(target_type, target_id);
