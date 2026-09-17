begin;
alter table "user" add column if not exists auth_sub varchar(255);
create unique index if not exists user_auth_sub_unique on "user"(auth_sub) where auth_sub is not null;
commit;
