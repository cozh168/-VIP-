alter table users add column if not exists password_updated_at timestamp;
alter table users add column if not exists password_reset_at timestamp;
alter table users add column if not exists failed_login_count integer not null default 0;
alter table users add column if not exists last_login_at timestamp;
alter table users add column if not exists last_login_failed_at timestamp;
alter table users add column if not exists locked_until timestamp;
alter table users add column if not exists must_change_password boolean not null default false;

create index if not exists idx_users_locked_until on users(locked_until);
