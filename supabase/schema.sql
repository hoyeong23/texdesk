-- TeXDesk database setup for Supabase.
-- Paste this whole file into Supabase > SQL Editor and press Run. It is safe to run again.
--
-- Security model: the tables have row level security switched on and NO policies, so nobody can
-- read or write them directly. Every access goes through the tex_* functions below, and each one
-- checks who is calling (auth.uid()) and what role they have in the project.

-- ------------------------------------------------------------------ tables

create table if not exists public.tex_settings (
  key   text primary key,
  value text not null
);

create table if not exists public.tex_profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  email      text not null,
  name       text not null default '',
  is_admin   boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists tex_profiles_email on public.tex_profiles (lower(email));

create table if not exists public.tex_projects (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(name) between 1 and 120),
  owner_id   uuid not null references public.tex_profiles (id),
  rev        bigint not null default 0,          -- goes up by one with every save
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.tex_profiles (id) on delete set null
);

create table if not exists public.tex_members (
  project_id uuid not null references public.tex_projects (id) on delete cascade,
  user_id    uuid not null references public.tex_profiles (id) on delete cascade,
  role       text not null check (role in ('owner', 'editor', 'viewer')),
  added_at   timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index if not exists tex_members_user on public.tex_members (user_id);

create table if not exists public.tex_files (
  project_id uuid not null references public.tex_projects (id) on delete cascade,
  path       text not null check (char_length(path) between 1 and 400),
  sha        text not null,                      -- content hash; binary files live in Storage as <project_id>/<sha>
  size       integer not null default 0,
  content    text,                               -- null for binary files
  rev        bigint not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.tex_profiles (id) on delete set null,
  primary key (project_id, path)
);

create table if not exists public.tex_history (
  id         bigint generated always as identity primary key,
  project_id uuid not null references public.tex_projects (id) on delete cascade,
  path       text not null,
  action     text not null check (action in ('add', 'update', 'delete')),
  sha        text,
  size       integer not null default 0,
  content    text,                               -- the text after the change (before it, for a delete)
  is_text    boolean not null default true,
  user_id    uuid,
  user_name  text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tex_history_project on public.tex_history (project_id, id desc);
create index if not exists tex_history_path on public.tex_history (project_id, path, id desc);

alter table public.tex_settings enable row level security;
alter table public.tex_profiles enable row level security;
alter table public.tex_projects enable row level security;
alter table public.tex_members  enable row level security;
alter table public.tex_files    enable row level security;
alter table public.tex_history  enable row level security;

revoke all on public.tex_settings, public.tex_profiles, public.tex_projects, public.tex_members, public.tex_files, public.tex_history from anon, authenticated;

-- ------------------------------------------------------------------ sign-up

-- The first person to sign up becomes the administrator. Everybody after that needs the sign-up
-- code the administrator has set; while no code is set, sign-up is closed.
create or replace function public.tex_before_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_code  text;
  v_given text := coalesce(new.raw_user_meta_data ->> 'signup_code', '');
begin
  if exists (select 1 from public.tex_profiles) then
    select value into v_code from public.tex_settings where key = 'signup_code';
    if v_code is null or v_code = '' or v_given <> v_code then
      raise exception 'tex_signup_code_invalid';
    end if;
  end if;
  new.raw_user_meta_data := coalesce(new.raw_user_meta_data, '{}'::jsonb) - 'signup_code';
  return new;
end $$;

create or replace function public.tex_after_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.tex_profiles (id, email, name, is_admin)
  values (
    new.id,
    coalesce(new.email, ''),
    left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'name'), ''), split_part(coalesce(new.email, ''), '@', 1)), 60),
    not exists (select 1 from public.tex_profiles)
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists tex_before_signup on auth.users;
create trigger tex_before_signup before insert on auth.users for each row execute function public.tex_before_signup();
drop trigger if exists tex_after_signup on auth.users;
create trigger tex_after_signup after insert on auth.users for each row execute function public.tex_after_signup();

-- Accounts that existed before this script ran.
insert into public.tex_profiles (id, email, name)
select u.id, coalesce(u.email, ''), left(coalesce(nullif(trim(u.raw_user_meta_data ->> 'name'), ''), split_part(coalesce(u.email, ''), '@', 1)), 60)
from auth.users u
on conflict (id) do nothing;

update public.tex_profiles set is_admin = true
where id = (select id from public.tex_profiles order by created_at, id limit 1)
  and not exists (select 1 from public.tex_profiles where is_admin);

-- ------------------------------------------------------------------ helpers

create or replace function public.tex_role(p_project uuid) returns text
language sql stable security definer set search_path = '' as $$
  select m.role from public.tex_members m where m.project_id = p_project and m.user_id = auth.uid()
$$;

create or replace function public.tex_is_member(p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.tex_role(p_project) is not null
$$;

create or replace function public.tex_can_edit(p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.tex_role(p_project) in ('owner', 'editor'), false)
$$;

create or replace function public.tex_is_owner(p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.tex_role(p_project) = 'owner', false)
$$;

-- Raises unless the caller has at least the given role, and returns the caller's role.
create or replace function public.tex_require(p_project uuid, p_need text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text;
begin
  if auth.uid() is null then raise exception 'tex_not_signed_in'; end if;
  v_role := public.tex_role(p_project);
  if v_role is null then raise exception 'tex_not_member'; end if;
  if p_need = 'owner' and v_role <> 'owner' then raise exception 'tex_owner_only'; end if;
  if p_need = 'editor' and v_role = 'viewer' then raise exception 'tex_read_only'; end if;
  return v_role;
end $$;

-- The project a Storage object belongs to: objects are named <project_id>/<sha>.
create or replace function public.tex_storage_project(p_name text) returns uuid
language sql immutable set search_path = '' as $$
  select case when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then split_part(p_name, '/', 1)::uuid end
$$;

-- ------------------------------------------------------------------ account

-- Shown on the sign-up form before anyone is signed in.
create or replace function public.tex_signup_info() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'first', not exists (select 1 from public.tex_profiles),
    'open', exists (select 1 from public.tex_settings where key = 'signup_code' and value <> ''))
$$;

create or replace function public.tex_me() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'email', p.email, 'name', p.name, 'is_admin', p.is_admin)
  from public.tex_profiles p where p.id = auth.uid()
$$;

create or replace function public.tex_set_name(p_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'tex_not_signed_in'; end if;
  if char_length(trim(coalesce(p_name, ''))) not between 1 and 60 then raise exception 'tex_bad_name'; end if;
  update public.tex_profiles set name = trim(p_name) where id = auth.uid();
end $$;

create or replace function public.tex_admin_info() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.tex_profiles where id = auth.uid() and is_admin) then raise exception 'tex_admin_only'; end if;
  return jsonb_build_object(
    'signup_code', coalesce((select value from public.tex_settings where key = 'signup_code'), ''),
    'users', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'email', p.email, 'name', p.name, 'is_admin', p.is_admin, 'created_at', p.created_at) order by p.created_at), '[]'::jsonb)
              from public.tex_profiles p));
end $$;

create or replace function public.tex_admin_set_code(p_code text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.tex_profiles where id = auth.uid() and is_admin) then raise exception 'tex_admin_only'; end if;
  if char_length(coalesce(p_code, '')) > 100 then raise exception 'tex_bad_name'; end if;
  insert into public.tex_settings (key, value) values ('signup_code', trim(coalesce(p_code, '')))
  on conflict (key) do update set value = excluded.value;
end $$;

-- ------------------------------------------------------------------ projects and members

create or replace function public.tex_projects() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'role', m.role, 'owner', o.name, 'updated_at', p.updated_at,
      'members', (select count(*) from public.tex_members x where x.project_id = p.id))
    order by p.updated_at desc), '[]'::jsonb)
  from public.tex_members m
  join public.tex_projects p on p.id = m.project_id
  join public.tex_profiles o on o.id = p.owner_id
  where m.user_id = auth.uid()
$$;

create or replace function public.tex_create_project(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if auth.uid() is null or not exists (select 1 from public.tex_profiles where id = auth.uid()) then raise exception 'tex_not_signed_in'; end if;
  if char_length(trim(coalesce(p_name, ''))) not between 1 and 120 then raise exception 'tex_bad_name'; end if;
  insert into public.tex_projects (name, owner_id, updated_by) values (trim(p_name), auth.uid(), auth.uid()) returning id into v_id;
  insert into public.tex_members (project_id, user_id, role) values (v_id, auth.uid(), 'owner');
  return v_id;
end $$;

create or replace function public.tex_rename_project(p_project uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.tex_require(p_project, 'owner');
  if char_length(trim(coalesce(p_name, ''))) not between 1 and 120 then raise exception 'tex_bad_name'; end if;
  update public.tex_projects set name = trim(p_name) where id = p_project;
end $$;

create or replace function public.tex_delete_project(p_project uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.tex_require(p_project, 'owner');
  delete from public.tex_projects where id = p_project;
end $$;

create or replace function public.tex_project(p_project uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := public.tex_require(p_project, 'viewer');
begin
  return (
    select jsonb_build_object(
      'id', p.id, 'name', p.name, 'role', v_role, 'rev', p.rev,
      'members', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'email', u.email, 'role', m.role)
                                           order by (m.role = 'owner') desc, u.name), '[]'::jsonb)
                  from public.tex_members m join public.tex_profiles u on u.id = m.user_id
                  where m.project_id = p.id))
    from public.tex_projects p where p.id = p_project);
end $$;

-- Gives another registered member access. Only the owner can invite.
create or replace function public.tex_invite(p_project uuid, p_email text, p_role text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user public.tex_profiles;
begin
  perform public.tex_require(p_project, 'owner');
  if p_role not in ('editor', 'viewer') then raise exception 'tex_bad_role'; end if;
  select * into v_user from public.tex_profiles where lower(email) = lower(trim(coalesce(p_email, '')));
  if v_user.id is null then raise exception 'tex_user_not_found'; end if;
  if v_user.id = auth.uid() then raise exception 'tex_is_owner'; end if;
  insert into public.tex_members (project_id, user_id, role) values (p_project, v_user.id, p_role)
  on conflict (project_id, user_id) do update set role = excluded.role;
  return jsonb_build_object('id', v_user.id, 'name', v_user.name, 'email', v_user.email, 'role', p_role);
end $$;

-- The owner removes anyone else; other members can remove themselves (leave).
create or replace function public.tex_remove_member(p_project uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_role text := public.tex_require(p_project, 'viewer');
begin
  if p_user = auth.uid() then
    if v_role = 'owner' then raise exception 'tex_is_owner'; end if;
  elsif v_role <> 'owner' then
    raise exception 'tex_owner_only';
  end if;
  delete from public.tex_members where project_id = p_project and user_id = p_user and role <> 'owner';
end $$;

-- ------------------------------------------------------------------ files

-- Cheap check used for polling: has anything been saved since I last looked?
create or replace function public.tex_rev(p_project uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select p.rev from public.tex_projects p where p.id = p_project and public.tex_is_member(p_project)
$$;

-- The whole project at one moment. Text is included only for files whose hash the caller does not have.
create or replace function public.tex_snapshot(p_project uuid, p_have text[] default '{}') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := public.tex_require(p_project, 'viewer');
begin
  return (
    select jsonb_build_object(
      'rev', p.rev, 'name', p.name, 'role', v_role,
      'author', (select u.name from public.tex_profiles u where u.id = p.updated_by),
      'files', (select coalesce(jsonb_agg(
                    jsonb_build_object('path', f.path, 'sha', f.sha, 'size', f.size, 'text', f.content is not null)
                    || case when f.content is not null and not (f.sha = any (coalesce(p_have, '{}')))
                            then jsonb_build_object('content', f.content) else '{}'::jsonb end
                  order by f.path), '[]'::jsonb)
                from public.tex_files f where f.project_id = p.id))
    from public.tex_projects p where p.id = p_project);
end $$;

-- Text of a file by hash, for the rare case the snapshot left it out and the browser cache lost it.
create or replace function public.tex_text(p_project uuid, p_sha text) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.tex_require(p_project, 'viewer');
  return (select f.content from public.tex_files f where f.project_id = p_project and f.sha = p_sha and f.content is not null limit 1);
end $$;

-- Saves a set of changes on top of revision p_base. If somebody else saved in the meantime nothing
-- is written and ok=false comes back: the browser then pulls, merges and tries again.
-- p_changes: [{"path": "...", "deleted": true} | {"path": "...", "sha": "...", "size": 1, "content": "text" | null}]
create or replace function public.tex_commit(p_project uuid, p_base bigint, p_changes jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_rev    bigint;
  v_name   text;
  v_change jsonb;
  v_path   text;
  v_old    public.tex_files;
  v_last   public.tex_history;
  v_action text;
  v_text   text;
  v_sha    text;
  v_size   integer;
begin
  perform public.tex_require(p_project, 'editor');
  if jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) = 0 or jsonb_array_length(p_changes) > 500 then
    raise exception 'tex_bad_changes';
  end if;

  select rev into v_rev from public.tex_projects where id = p_project for update;
  if v_rev <> p_base then
    return jsonb_build_object('ok', false, 'rev', v_rev);
  end if;
  v_rev := v_rev + 1;
  select name into v_name from public.tex_profiles where id = v_uid;

  for v_change in select * from jsonb_array_elements(p_changes) loop
    v_path := v_change ->> 'path';
    if v_path is null or char_length(v_path) not between 1 and 400
       or v_path ~ '(^/|/$|//|\\|[\u0001-\u001f])' or v_path ~ '(^|/)\.\.?(/|$)' then
      raise exception 'tex_bad_path';
    end if;

    v_old := null;
    select * into v_old from public.tex_files where project_id = p_project and path = v_path;

    if coalesce((v_change ->> 'deleted')::boolean, false) then
      if v_old.path is null then continue; end if;
      delete from public.tex_files where project_id = p_project and path = v_path;
      insert into public.tex_history (project_id, path, action, sha, size, content, is_text, user_id, user_name)
      values (p_project, v_path, 'delete', v_old.sha, v_old.size, v_old.content, v_old.content is not null, v_uid, coalesce(v_name, ''));
      continue;
    end if;

    v_text := v_change ->> 'content';
    v_sha := v_change ->> 'sha';
    v_size := coalesce((v_change ->> 'size')::integer, 0);
    if v_sha is null or v_sha !~ '^[0-9a-f]{40}$' then raise exception 'tex_bad_changes'; end if;
    if v_text is not null and octet_length(v_text) > 5242880 then raise exception 'tex_file_too_large'; end if;
    if v_old.path is not null and v_old.sha = v_sha then continue; end if;

    insert into public.tex_files (project_id, path, sha, size, content, rev, updated_at, updated_by)
    values (p_project, v_path, v_sha, v_size, v_text, v_rev, now(), v_uid)
    on conflict (project_id, path) do update
      set sha = excluded.sha, size = excluded.size, content = excluded.content, rev = excluded.rev,
          updated_at = excluded.updated_at, updated_by = excluded.updated_by;

    -- History: one entry per person per file per ten minutes, so typing does not flood it.
    v_action := case when v_old.path is null then 'add' else 'update' end;
    v_last := null;
    select * into v_last from public.tex_history where project_id = p_project and path = v_path order by id desc limit 1;
    if v_action = 'update' and v_last.id is not null and v_last.action = 'update' and v_last.user_id = v_uid
       and v_last.created_at > now() - interval '10 minutes' then
      update public.tex_history set sha = v_sha, size = v_size, content = v_text, is_text = v_text is not null, updated_at = now()
      where id = v_last.id;
    else
      insert into public.tex_history (project_id, path, action, sha, size, content, is_text, user_id, user_name)
      values (p_project, v_path, v_action, v_sha, v_size, v_text, v_text is not null, v_uid, coalesce(v_name, ''));
      delete from public.tex_history h
      where h.project_id = p_project and h.path = v_path
        and h.id < (select x.id from public.tex_history x where x.project_id = p_project and x.path = v_path order by x.id desc offset 150 limit 1);
    end if;
  end loop;

  update public.tex_projects set rev = v_rev, updated_at = now(), updated_by = v_uid where id = p_project;
  return jsonb_build_object('ok', true, 'rev', v_rev);
end $$;

create or replace function public.tex_history(p_project uuid, p_limit integer default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.tex_require(p_project, 'viewer');
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', h.id, 'path', h.path, 'action', h.action, 'size', h.size, 'text', h.is_text, 'user', h.user_name, 'at', h.updated_at)
      order by h.id desc), '[]'::jsonb)
    from (select * from public.tex_history where project_id = p_project order by id desc limit least(greatest(coalesce(p_limit, 100), 1), 500)) h);
end $$;

create or replace function public.tex_history_item(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_item public.tex_history;
begin
  select * into v_item from public.tex_history where id = p_id;
  if v_item.id is null then raise exception 'tex_not_member'; end if;
  perform public.tex_require(v_item.project_id, 'viewer');
  return jsonb_build_object('id', v_item.id, 'path', v_item.path, 'action', v_item.action, 'sha', v_item.sha,
                            'text', v_item.is_text, 'content', v_item.content, 'user', v_item.user_name, 'at', v_item.updated_at);
end $$;

-- ------------------------------------------------------------------ who may call what

do $$
declare
  v_fn regprocedure;
begin
  for v_fn in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'tex\_%'
  loop
    execute format('revoke all on function %s from public, anon', v_fn);
    execute format('grant execute on function %s to authenticated', v_fn);
  end loop;
end $$;

grant execute on function public.tex_signup_info() to anon;
grant usage on schema public to anon, authenticated;

-- ------------------------------------------------------------------ storage for figures and other binary files

insert into storage.buckets (id, name, public, file_size_limit)
values ('texdesk', 'texdesk', false, 52428800)
on conflict (id) do nothing;

drop policy if exists "texdesk members read" on storage.objects;
create policy "texdesk members read" on storage.objects for select to authenticated
  using (bucket_id = 'texdesk' and public.tex_is_member(public.tex_storage_project(name)));

drop policy if exists "texdesk editors upload" on storage.objects;
create policy "texdesk editors upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'texdesk' and public.tex_can_edit(public.tex_storage_project(name)));

drop policy if exists "texdesk owners delete" on storage.objects;
create policy "texdesk owners delete" on storage.objects for delete to authenticated
  using (bucket_id = 'texdesk' and public.tex_is_owner(public.tex_storage_project(name)));
