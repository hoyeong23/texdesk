-- TeXDesk: comments on selected text, who is in a project right now, the project chat, and the administrator's usage figures.
-- Run this after schema.sql (Supabase > SQL Editor > paste > Run). It is safe to run again.
--
-- Same security model as schema.sql: row level security with no policies, so the tables are only
-- reachable through the functions below, and each function checks the caller's role in the project.

-- ------------------------------------------------------------------ tables

-- A comment is attached to a stretch of text. The text itself (quote) plus a little of what comes
-- before and after it is stored, so the comment can be found again after the file has changed.
create table if not exists public.tex_comments (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.tex_projects (id) on delete cascade,
  parent_id   uuid references public.tex_comments (id) on delete cascade,   -- set on replies
  path        text not null,
  pos         integer not null default 0,
  quote       text not null default '',
  prefix      text not null default '',
  suffix      text not null default '',
  body        text not null check (char_length(body) between 1 and 4000),
  author_id   uuid references public.tex_profiles (id) on delete set null,
  author_name text not null default '',
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by text
);
create index if not exists tex_comments_project on public.tex_comments (project_id, created_at);

-- Goes up whenever a comment is added, changed or removed, so browsers know when to reload the list.
alter table public.tex_projects add column if not exists comment_rev bigint not null default 0;
-- The chat was last emptied up to this message id. Browsers that still show older messages drop them when they see it.
alter table public.tex_projects add column if not exists chat_cleared bigint not null default 0;

-- Where each member's cursor is. Rows are overwritten every few seconds and are worthless after a
-- restart, hence unlogged.
create unlogged table if not exists public.tex_presence (
  project_id uuid not null references public.tex_projects (id) on delete cascade,
  user_id    uuid not null references public.tex_profiles (id) on delete cascade,
  path       text,
  anchor     integer,
  head       integer,
  seen_at    timestamptz not null default now(),
  primary key (project_id, user_id)
);

-- The members' chat. Ids only ever go up, so "anything after the last one I have" is all a browser needs to ask.
create table if not exists public.tex_chat (
  id          bigint generated always as identity primary key,
  project_id  uuid not null references public.tex_projects (id) on delete cascade,
  author_id   uuid references public.tex_profiles (id) on delete set null,
  author_name text not null default '',
  body        text not null check (char_length(body) between 1 and 2000),
  created_at  timestamptz not null default now()
);
create index if not exists tex_chat_project on public.tex_chat (project_id, id);

alter table public.tex_comments enable row level security;
alter table public.tex_presence enable row level security;
alter table public.tex_chat enable row level security;
revoke all on public.tex_comments, public.tex_presence, public.tex_chat from anon, authenticated;

-- ------------------------------------------------------------------ presence

-- Called every few seconds by each open editor: records where the caller is and returns who else is
-- here, together with the comment counter, the id of the newest chat message and how far the chat was emptied.
create or replace function public.tex_pulse(p_project uuid, p_path text default null, p_anchor integer default null, p_head integer default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  perform public.tex_require(p_project, 'viewer');
  insert into public.tex_presence (project_id, user_id, path, anchor, head, seen_at)
  values (p_project, v_me, left(p_path, 400), p_anchor, p_head, now())
  on conflict (project_id, user_id) do update
    set path = excluded.path, anchor = excluded.anchor, head = excluded.head, seen_at = excluded.seen_at;
  return jsonb_build_object(
    'comments', (select p.comment_rev from public.tex_projects p where p.id = p_project),
    'chat', (select coalesce(max(c.id), 0) from public.tex_chat c where c.project_id = p_project),
    'chat_cleared', (select p.chat_cleared from public.tex_projects p where p.id = p_project),
    'peers', (
      select coalesce(jsonb_agg(jsonb_build_object('id', s.user_id, 'name', coalesce(nullif(f.name, ''), f.email),
                                                   'path', s.path, 'anchor', s.anchor, 'head', s.head) order by f.name), '[]'::jsonb)
      from public.tex_presence s join public.tex_profiles f on f.id = s.user_id
      where s.project_id = p_project and s.user_id <> v_me and s.seen_at > now() - interval '12 seconds'));
end $$;

-- Called when an editor closes, so the others do not have to wait for the timeout.
create or replace function public.tex_leave(p_project uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.tex_presence where project_id = p_project and user_id = auth.uid()
$$;

-- ------------------------------------------------------------------ comments

create or replace function public.tex_comments(p_project uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.tex_require(p_project, 'viewer');
  return jsonb_build_object(
    'rev', (select p.comment_rev from public.tex_projects p where p.id = p_project),
    'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'id', c.id, 'parent', c.parent_id, 'path', c.path, 'pos', c.pos, 'quote', c.quote, 'prefix', c.prefix, 'suffix', c.suffix,
          'body', c.body, 'author_id', c.author_id, 'author', coalesce(nullif(f.name, ''), nullif(c.author_name, ''), f.email, ''),
          'at', c.created_at, 'resolved_at', c.resolved_at, 'resolved_by', c.resolved_by)
        order by c.created_at, c.id), '[]'::jsonb)
      from public.tex_comments c left join public.tex_profiles f on f.id = c.author_id
      where c.project_id = p_project));
end $$;

-- Any member, read-only ones included, may comment. With p_parent the comment is a reply.
create or replace function public.tex_add_comment(
  p_project uuid, p_path text, p_pos integer, p_quote text, p_prefix text, p_suffix text, p_body text, p_parent uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_parent public.tex_comments;
  v_id uuid;
  v_body text := btrim(coalesce(p_body, ''));
begin
  perform public.tex_require(p_project, 'viewer');
  if v_body = '' or char_length(v_body) > 4000 then raise exception 'tex_bad_comment'; end if;
  if (select count(*) from public.tex_comments where project_id = p_project) >= 3000 then raise exception 'tex_too_many_comments'; end if;
  if p_parent is not null then
    select * into v_parent from public.tex_comments where id = p_parent and project_id = p_project and parent_id is null;
    if v_parent.id is null then raise exception 'tex_comment_gone'; end if;
    insert into public.tex_comments (project_id, parent_id, path, body, author_id, author_name)
    values (p_project, v_parent.id, v_parent.path, v_body, v_me, (select name from public.tex_profiles where id = v_me))
    returning id into v_id;
  else
    if coalesce(p_path, '') = '' or char_length(p_path) > 400 then raise exception 'tex_bad_comment'; end if;
    insert into public.tex_comments (project_id, path, pos, quote, prefix, suffix, body, author_id, author_name)
    values (p_project, p_path, greatest(coalesce(p_pos, 0), 0), left(coalesce(p_quote, ''), 1000), left(coalesce(p_prefix, ''), 80),
            left(coalesce(p_suffix, ''), 80), v_body, v_me, (select name from public.tex_profiles where id = v_me))
    returning id into v_id;
  end if;
  update public.tex_projects set comment_rev = comment_rev + 1 where id = p_project;
  return v_id;
end $$;

-- The author, or anyone who may edit the project, can mark a comment as resolved or open it again.
create or replace function public.tex_resolve_comment(p_id uuid, p_resolved boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_item public.tex_comments;
  v_role text;
begin
  select * into v_item from public.tex_comments where id = p_id;
  if v_item.id is null then raise exception 'tex_comment_gone'; end if;
  v_role := public.tex_require(v_item.project_id, 'viewer');
  if v_role = 'viewer' and v_item.author_id is distinct from auth.uid() then raise exception 'tex_read_only'; end if;
  update public.tex_comments
     set resolved_at = case when p_resolved then now() end,
         resolved_by = case when p_resolved then (select coalesce(nullif(name, ''), email) from public.tex_profiles where id = auth.uid()) end
   where id = p_id;
  update public.tex_projects set comment_rev = comment_rev + 1 where id = v_item.project_id;
end $$;

-- The author or the project owner can delete a comment; its replies go with it.
create or replace function public.tex_delete_comment(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_item public.tex_comments;
  v_role text;
begin
  select * into v_item from public.tex_comments where id = p_id;
  if v_item.id is null then return; end if;
  v_role := public.tex_require(v_item.project_id, 'viewer');
  if v_role <> 'owner' and v_item.author_id is distinct from auth.uid() then raise exception 'tex_not_yours'; end if;
  delete from public.tex_comments where id = p_id;
  update public.tex_projects set comment_rev = comment_rev + 1 where id = v_item.project_id;
end $$;

-- When the commented text itself is edited, the editor that made the change stores the new wording,
-- so the comment stays attached.
create or replace function public.tex_anchor_comment(p_id uuid, p_pos integer, p_quote text, p_prefix text, p_suffix text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_item public.tex_comments;
begin
  select * into v_item from public.tex_comments where id = p_id and parent_id is null;
  if v_item.id is null then return; end if;
  perform public.tex_require(v_item.project_id, 'editor');
  update public.tex_comments
     set pos = greatest(coalesce(p_pos, 0), 0), quote = left(coalesce(p_quote, ''), 1000),
         prefix = left(coalesce(p_prefix, ''), 80), suffix = left(coalesce(p_suffix, ''), 80)
   where id = p_id;
  update public.tex_projects set comment_rev = comment_rev + 1 where id = v_item.project_id;
end $$;

-- ------------------------------------------------------------------ chat

-- The messages after p_after, oldest first; at most the newest 200 of them.
create or replace function public.tex_chat(p_project uuid, p_after bigint default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.tex_require(p_project, 'viewer');
  return (
    select coalesce(jsonb_agg(x.item order by x.id), '[]'::jsonb)
    from (
      select c.id, jsonb_build_object(
          'id', c.id, 'author_id', c.author_id, 'author', coalesce(nullif(f.name, ''), nullif(c.author_name, ''), f.email, ''),
          'body', c.body, 'at', c.created_at) as item
      from public.tex_chat c left join public.tex_profiles f on f.id = c.author_id
      where c.project_id = p_project and c.id > coalesce(p_after, 0)
      order by c.id desc limit 200) x);
end $$;

-- Any member, read-only ones included, may write. Only the newest 2000 messages of a project are kept.
create or replace function public.tex_send_chat(p_project uuid, p_body text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_body text := btrim(coalesce(p_body, ''));
  v_id bigint;
begin
  perform public.tex_require(p_project, 'viewer');
  if v_body = '' or char_length(v_body) > 2000 then raise exception 'tex_bad_chat'; end if;
  insert into public.tex_chat (project_id, author_id, author_name, body)
  values (p_project, v_me, (select name from public.tex_profiles where id = v_me), v_body)
  returning id into v_id;
  delete from public.tex_chat
   where project_id = p_project
     and id <= (select c.id from public.tex_chat c where c.project_id = p_project order by c.id desc offset 2000 limit 1);
  return v_id;
end $$;

-- The owner empties the chat for everybody. Returns the id up to which messages are gone; a message that
-- arrives while this runs has a higher id and stays.
create or replace function public.tex_clear_chat(p_project uuid) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_upto bigint;
begin
  perform public.tex_require(p_project, 'owner');
  select coalesce(max(c.id), 0) into v_upto from public.tex_chat c where c.project_id = p_project;
  delete from public.tex_chat where project_id = p_project and id <= v_upto;
  update public.tex_projects set chat_cleared = greatest(chat_cleared, v_upto) where id = p_project
  returning chat_cleared into v_upto;
  return v_upto;
end $$;

-- ------------------------------------------------------------------ how much room is used (administrator only)

-- database_bytes is what Supabase counts against the database limit. Figures and other binary files
-- live in Storage; every distinct file ever saved is still there, so the history is counted too.
create or replace function public.tex_admin_usage() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.tex_profiles where id = auth.uid() and is_admin) then raise exception 'tex_admin_only'; end if;
  return jsonb_build_object(
    'database_bytes', pg_database_size(current_database()),
    'text_bytes', (select coalesce(sum(f.size), 0) from public.tex_files f where f.content is not null),
    'history_bytes', (select coalesce(sum(octet_length(h.content)), 0) from public.tex_history h where h.content is not null),
    'storage_bytes', (
      select coalesce(sum(o.size), 0) from (
        select f.project_id, f.sha, max(f.size) as size from public.tex_files f where f.content is null group by 1, 2
        union
        select h.project_id, h.sha, max(h.size) from public.tex_history h where not h.is_text and h.sha is not null group by 1, 2
      ) o),
    'projects', (select count(*) from public.tex_projects),
    'members', (select count(*) from public.tex_profiles));
end $$;

-- ------------------------------------------------------------------ who may call what

do $$
declare
  v_fn regprocedure;
begin
  for v_fn in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('tex_pulse', 'tex_leave', 'tex_comments', 'tex_add_comment', 'tex_resolve_comment', 'tex_delete_comment', 'tex_anchor_comment', 'tex_chat', 'tex_send_chat', 'tex_clear_chat', 'tex_admin_usage')
  loop
    execute format('revoke all on function %s from public, anon', v_fn);
    execute format('grant execute on function %s to authenticated', v_fn);
  end loop;
end $$;
