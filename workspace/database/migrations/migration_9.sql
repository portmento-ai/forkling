begin;

-- `capability_grant` becomes the record of which integrations an app has asked
-- for, not only the ones that were approved: the bridge upserts a 'requested'
-- row on every integration request and the Integrations panel reads status here.
alter table capability_grant
    add column if not exists provider varchar(100),
    add column if not exists status varchar(32) not null default 'requested',
    add column if not exists created_at timestamptz not null default now(),
    add column if not exists last_requested_at timestamptz,
    add column if not exists status_changed_at timestamptz;

-- Migration 1's table check forces a connection on every integration grant,
-- which a requested-but-unapproved row cannot satisfy. Postgres auto-named it,
-- so it is matched by definition rather than by name, and the named checks this
-- migration adds are excluded so a re-run does not churn them. Migration 1
-- itself re-runs harmlessly: `create table if not exists` does not re-add
-- constraints to a table that already exists.
do $$
declare doomed text;
begin
    for doomed in
        select conname from pg_constraint
        where conrelid = 'capability_grant'::regclass and contype = 'c'
          and position('integration_connection_id' in pg_get_constraintdef(oid)) > 0
          and conname <> 'capability_grant_connection_status_check'
          and conname <> 'capability_grant_shape_check'
    loop
        execute 'alter table capability_grant drop constraint ' || quote_ident(doomed);
    end loop;
end $$;

-- Every pre-existing row is an approval of one specific connection.
update capability_grant grant_row
set provider = connection.provider
from integration_connection connection
where connection.id = grant_row.integration_connection_id
  and grant_row.provider is null;

-- Keyed on the default status so a re-run cannot resurrect a revoked row.
update capability_grant
set status = 'granted', status_changed_at = coalesce(status_changed_at, now())
where status = 'requested'
  and (integration_connection_id is not null or grant_type = 'internet_access');

-- One row per (instance, provider) from here on. The old schema allowed an
-- instance to hold grants for two connections of the same provider; the lowest
-- id wins because it is the approval the runtime was already picking.
do $$
declare removed bigint;
begin
    with ranked as (
        select id, row_number() over (
            partition by app_user_instance_id, provider order by id) as position
        from capability_grant
        where grant_type = 'integration' and provider is not null
    )
    delete from capability_grant where id in (select id from ranked where position > 1);
    get diagnostics removed = row_count;
    if removed > 0 then
        -- No placeholder in this message: psycopg would read it as a bind
        -- parameter, and `migrate.py` executes this file through psycopg.
        raise notice 'capability_grant: duplicate provider grants were removed';
    end if;
end $$;

-- `capability_grant_integration_unique` from migration 1 is left in place: it is
-- redundant once this index holds, and dropping it here would only have it
-- recreated the next time migration 1 runs.
create unique index if not exists capability_grant_integration_provider_unique
    on capability_grant(app_user_instance_id, provider)
    where grant_type = 'integration';

create index if not exists capability_grant_provider_idx
    on capability_grant(provider)
    where grant_type = 'integration';

do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'capability_grant_status_check') then
        alter table capability_grant add constraint capability_grant_status_check
            check (status in ('requested', 'granted', 'revoked'));
    end if;
    if not exists (select 1 from pg_constraint where conname = 'capability_grant_shape_check') then
        alter table capability_grant add constraint capability_grant_shape_check
            check ((grant_type = 'integration' and provider is not null)
                or (grant_type = 'internet_access' and provider is null
                    and integration_connection_id is null));
    end if;
    -- A granted integration names the connection it granted; anything else has none.
    if not exists (select 1 from pg_constraint where conname = 'capability_grant_connection_status_check') then
        alter table capability_grant add constraint capability_grant_connection_status_check
            check (grant_type <> 'integration'
                or (status = 'granted' and integration_connection_id is not null)
                or (status <> 'granted' and integration_connection_id is null));
    end if;
end $$;

commit;
