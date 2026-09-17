begin;

alter table app
    add column if not exists database_mode varchar(20) not null default 'personal';

do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'app_database_mode_check') then
        alter table app add constraint app_database_mode_check
            check (database_mode in ('personal', 'collaborative'));
    end if;
end $$;

commit;
