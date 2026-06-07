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
