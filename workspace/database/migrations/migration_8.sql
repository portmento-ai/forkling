begin;

alter table app
    add column if not exists live_url text;

commit;
