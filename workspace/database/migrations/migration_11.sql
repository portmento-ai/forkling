begin;

alter table "user"
  alter column auth_sub type varchar(255)
  using auth_sub::text;

commit;
