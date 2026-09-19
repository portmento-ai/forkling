begin;

alter table app
    add column if not exists cloudflare_worker_name varchar(100);

create unique index if not exists app_cloudflare_worker_name_key
    on app (cloudflare_worker_name)
    where cloudflare_worker_name is not null;

alter table app_version
    add column if not exists cloudflare_version_id varchar(100),
    add column if not exists cloudflare_deployment_id varchar(100),
    add column if not exists cloudflare_deployed_at timestamptz;

create unique index if not exists app_version_cloudflare_version_id_key
    on app_version (cloudflare_version_id)
    where cloudflare_version_id is not null;

commit;
