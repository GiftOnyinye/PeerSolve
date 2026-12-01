\set ON_ERROR_STOP on

-- Local PostgreSQL compatibility only. This is not a Supabase migration.
-- It refuses non-local databases and refuses to replace existing objects.
begin;

do $preflight$
begin
  if current_database() <> 'peersolve_local' then
    raise exception 'Refusing setup outside database peersolve_local';
  end if;
  if session_user <> 'postgres' or current_user <> 'postgres' then
    raise exception 'Connect directly as local database role postgres';
  end if;
  if inet_server_addr() is null or inet_client_addr() is null
    or inet_server_port() is distinct from 5432
    or inet_server_addr() not in ('127.0.0.1'::inet, '::1'::inet)
    or inet_client_addr() not in ('127.0.0.1'::inet, '::1'::inet) then
    raise exception 'Refusing non-loopback connection; connect to local PostgreSQL on port 5432';
  end if;
  if current_setting('server_version_num')::integer < 180000
    or current_setting('server_version_num')::integer >= 190000 then
    raise exception 'This compatibility layer is intended for PostgreSQL 18';
  end if;

  if exists (select 1 from pg_catalog.pg_roles where rolname in ('anon', 'authenticated')) then
    raise exception 'Role anon or authenticated already exists; refusing to alter existing roles';
  end if;
  if exists (select 1 from pg_catalog.pg_namespace where nspname = 'auth')
    or pg_catalog.to_regclass('auth.users') is not null
    or pg_catalog.to_regprocedure('auth.uid()') is not null then
    raise exception 'Auth schema, table, or function already exists; refusing to alter existing objects';
  end if;
end;
$preflight$;

create role anon
  nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
create role authenticated
  nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;

create schema auth authorization postgres;
revoke all on schema auth from public;

-- Only the columns used by the local signup-profile trigger and fixture setup.
-- This is a test shim, not a replacement for Supabase Auth's auth.users table.
create table auth.users (
  id uuid primary key,
  email text unique,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create function auth.uid()
returns uuid
language sql
stable
set search_path = ''
as $function$
  select coalesce(
    nullif(pg_catalog.current_setting('request.jwt.claim.sub', true), ''),
    nullif(
      nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'sub',
      ''
    )
  )::pg_catalog.uuid
$function$;

grant usage on schema auth to anon, authenticated;
revoke all on table auth.users from public, anon, authenticated;
revoke execute on function auth.uid() from public;
grant execute on function auth.uid() to anon, authenticated;

-- Recreate the narrow Supabase-style public-schema defaults needed by these
-- local tests. The production security migration then revokes trusted writes.
grant usage on schema public to anon, authenticated;
alter default privileges for role postgres in schema public
  grant select, insert, update, delete on tables to anon, authenticated;

-- Verify the required objects and grants before committing the transaction.
do $verify$
declare
  postgres_oid oid := (select oid from pg_catalog.pg_roles where rolname = 'postgres');
  anon_oid oid := (select oid from pg_catalog.pg_roles where rolname = 'anon');
  authenticated_oid oid := (select oid from pg_catalog.pg_roles where rolname = 'authenticated');
begin
  if (select count(*) from pg_catalog.pg_roles where rolname in ('anon', 'authenticated')) <> 2
    or exists (
      select 1 from pg_catalog.pg_roles
      where rolname in ('anon', 'authenticated')
        and (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls)
    ) then
    raise exception 'Compatibility roles were not created with restricted attributes';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'auth' and c.relname = 'users' and c.relkind = 'r'
      and c.relowner = postgres_oid
  ) then
    raise exception 'Local auth.users shim is missing or has the wrong owner';
  end if;
  if not pg_catalog.has_function_privilege('anon', 'auth.uid()', 'EXECUTE')
    or not pg_catalog.has_function_privilege('authenticated', 'auth.uid()', 'EXECUTE') then
    raise exception 'Auth roles cannot execute auth.uid()';
  end if;
  if pg_catalog.has_table_privilege('anon', 'auth.users', 'SELECT')
    or pg_catalog.has_table_privilege('authenticated', 'auth.users', 'SELECT') then
    raise exception 'Auth roles unexpectedly have direct access to auth.users';
  end if;
  if not exists (
    select 1
    from pg_catalog.pg_default_acl d
    join pg_catalog.pg_namespace n on n.oid = d.defaclnamespace
    cross join lateral pg_catalog.aclexplode(d.defaclacl) a
    where d.defaclrole = postgres_oid and n.nspname = 'public'
      and d.defaclobjtype = 'r'
      and a.grantee in (anon_oid, authenticated_oid)
      and a.privilege_type = 'SELECT'
  ) then
    raise exception 'Local public-table default grants are missing';
  end if;
end;
$verify$;

commit;
\echo 'Local compatibility objects installed in peersolve_local. No PeerSolve migrations were applied.'
