begin;

alter table app
    add column if not exists neon_project_id varchar(128),
    add column if not exists neon_connection_uri text;

commit;
