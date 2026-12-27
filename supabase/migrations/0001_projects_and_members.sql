create schema if not exists private;

-- Only people listed here can save projects online. Everyone else uses their browser.
create table private.members (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table private.members enable row level security;

create function private.is_member() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from private.members where user_id = (select auth.uid())) $$;

revoke all on function private.is_member() from public;
grant usage on schema private to authenticated;
grant execute on function private.is_member() to authenticated;

create table public.projects (
  id uuid primary key,
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) <= 200),
  doc jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index projects_owner_updated_idx on public.projects (owner, updated_at desc);
alter table public.projects enable row level security;
revoke all on public.projects from anon;
grant select, insert, update, delete on public.projects to authenticated;

create policy "members read their projects" on public.projects for select to authenticated
  using (owner = (select auth.uid()) and (select private.is_member()));
create policy "members add their projects" on public.projects for insert to authenticated
  with check (owner = (select auth.uid()) and (select private.is_member()));
create policy "members change their projects" on public.projects for update to authenticated
  using (owner = (select auth.uid()) and (select private.is_member()))
  with check (owner = (select auth.uid()) and (select private.is_member()));
create policy "members delete their projects" on public.projects for delete to authenticated
  using (owner = (select auth.uid()) and (select private.is_member()));
