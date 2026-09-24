begin;
alter table app add column if not exists forked_from_app_id bigint references app(id);
create index if not exists app_forked_from_app_id_idx on app(forked_from_app_id);
commit;
