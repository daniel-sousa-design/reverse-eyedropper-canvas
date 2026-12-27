-- Pictures on sites that can't be shown inside the app. Only the link, the title and
-- color measurements are kept, never the picture. A slow reader fills this in.
create extension if not exists pg_cron;
create extension if not exists pg_net;

create table public.linked_pictures (
  id bigint generated always as identity primary key,
  site text not null,
  image_url text not null unique,
  article_url text not null,
  title text not null,
  -- The title and the site's own tags, lower case, with a space around each word.
  words text not null,
  -- Colors as OKLab, four numbers each: lightness, a, b and the share of the picture.
  colors real[],
  tries int not null default 0,
  read_at timestamptz
);
create index linked_pictures_waiting on public.linked_pictures (id) where colors is null;
alter table public.linked_pictures enable row level security;
revoke all on public.linked_pictures from anon, authenticated;
grant select on public.linked_pictures to anon, authenticated;
create policy "anyone reads measured pictures" on public.linked_pictures for select to anon, authenticated using (colors is not null);

-- The best matches for a color. `need` holds word beginnings that all have to be there.
create function public.linked_matches(l real, a real, b real, need text[] default '{}', skip int default 0)
returns table (id bigint, site text, image_url text, title text, colors real[])
language sql stable set search_path = ''
as $$
  select p.id, p.site, p.image_url, p.title, p.colors
  from public.linked_pictures p
  cross join lateral (
    select sum(p.colors[i + 3] * greatest(0, least(1, (0.16 - d.far) / 0.10))) as cover
    from generate_series(1, array_length(p.colors, 1), 4) i
    cross join lateral (
      select sqrt((p.colors[i] - l) ^ 2 + (1.4 * (p.colors[i + 1] - a)) ^ 2 + (1.4 * (p.colors[i + 2] - b)) ^ 2) as far
    ) d
  ) m
  where p.colors is not null and m.cover > 0.08
    and not exists (select 1 from unnest(need) n where strpos(p.words, ' ' || n) = 0)
  order by m.cover desc, p.id
  limit 30 offset greatest(0, least(skip, 3000))
$$;
revoke all on function public.linked_matches from public;
grant execute on function public.linked_matches to anon, authenticated;

create table private.scan_pages (
  id bigint generated always as identity primary key,
  site text not null,
  url text not null unique,
  tag text not null,
  n int not null default 1,
  tries int not null default 0,
  read_at timestamptz
);
create table private.scan_state (
  only_row boolean primary key default true check (only_row),
  last_claim timestamptz not null default 'epoch',
  paused_until timestamptz not null default 'epoch',
  note text not null default ''
);
alter table private.scan_pages enable row level security;
alter table private.scan_state enable row level security;
insert into private.scan_state default values;

select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'scan_secret');

-- Whether something is waiting. The first page of each list is looked at again every week.
create function private.scan_due() returns boolean
language sql stable set search_path = ''
as $$
  select (select paused_until < now() from private.scan_state)
    and (exists (select 1 from public.linked_pictures where colors is null and tries < 2)
      or exists (select 1 from private.scan_pages where (read_at is null and tries < 2) or (n = 1 and read_at < now() - interval '7 days')))
$$;

create function private.scan_tick() returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if private.scan_due() then
    perform net.http_post(
      url := 'https://odglxjfrjaiedhrlrstd.supabase.co/functions/v1/scan',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-scan-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'scan_secret')),
      body := '{}'::jsonb, timeout_milliseconds := 25000);
  end if;
end $$;
revoke all on function private.scan_due(), private.scan_tick() from public;

-- Hands out one thing to read, at most one every 20 seconds.
create function public.scan_claim(p_secret text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  pic public.linked_pictures;
  pg private.scan_pages;
begin
  if p_secret is distinct from (select decrypted_secret from vault.decrypted_secrets where name = 'scan_secret') then
    raise exception 'not allowed';
  end if;
  update private.scan_state set last_claim = now() where last_claim < now() - interval '20 seconds' and paused_until < now();
  if not found then return null; end if;
  -- A few pictures of every list first, so all tags have something early on.
  if (select count(*) from public.linked_pictures where colors is null and tries < 2) < 12 then
    select * into pg from private.scan_pages
      where (read_at is null and tries < 2) or (n = 1 and read_at < now() - interval '7 days')
      order by n, id limit 1;
    if found then
      update private.scan_pages set tries = tries + 1 where id = pg.id;
      return jsonb_build_object('kind', 'page', 'id', pg.id, 'site', pg.site, 'url', pg.url, 'tag', pg.tag, 'n', pg.n);
    end if;
  end if;
  select * into pic from public.linked_pictures where colors is null and tries < 2 order by tries, random() limit 1;
  if not found then return null; end if;
  update public.linked_pictures set tries = tries + 1 where id = pic.id;
  return jsonb_build_object('kind', 'picture', 'id', pic.id, 'url', pic.image_url);
end $$;

create function public.scan_save_page(p_id bigint, p_items jsonb, p_next text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  pg private.scan_pages;
begin
  update private.scan_pages set read_at = now(), tries = 0 where id = p_id returning * into pg;
  insert into public.linked_pictures as t (site, image_url, article_url, title, words)
    select distinct on (i ->> 'image') pg.site, i ->> 'image', i ->> 'article', left(i ->> 'title', 200),
      ' ' || left(i ->> 'words', 400) || ' ' || pg.tag || ' '
    from jsonb_array_elements(p_items) i
  on conflict (image_url) do update set words = t.words || pg.tag || ' ' where strpos(t.words, ' ' || pg.tag || ' ') = 0;
  if p_next is not null then
    insert into private.scan_pages (site, url, tag, n) values (pg.site, p_next, pg.tag, pg.n + 1) on conflict (url) do nothing;
  end if;
end $$;

create function public.scan_save_picture(p_id bigint, p_colors real[]) returns void
language sql security definer set search_path = ''
as $$ update public.linked_pictures set colors = p_colors, read_at = now() where id = p_id $$;

-- When the site says no, everything stops for a while.
create function public.scan_pause(p_hours int, p_note text) returns void
language sql security definer set search_path = ''
as $$ update private.scan_state set paused_until = now() + make_interval(hours => p_hours), note = left(p_note, 300) $$;

revoke all on function public.scan_claim(text), public.scan_save_page(bigint, jsonb, text), public.scan_save_picture(bigint, real[]), public.scan_pause(int, text) from public, anon, authenticated;
grant execute on function public.scan_claim(text), public.scan_save_page(bigint, jsonb, text), public.scan_save_picture(bigint, real[]), public.scan_pause(int, text) to service_role;

insert into private.scan_pages (site, url, tag)
  select 'brandnew', 'https://www.underconsideration.com/brandnew/archives/tag/' || t, t
  from unnest(array['packaging', 'illustration', 'photography', 'typography', 'orange', 'yellow', 'pink', 'purple', 'brown', 'food', 'burger', 'editorial', 'poster', 'red', 'green', 'blue', 'black', 'wordmark']) t;

select cron.schedule('scan', '30 seconds', 'select private.scan_tick()');
-- The scheduler keeps a line per run, which adds up.
select cron.schedule('scan-tidy', '0 4 * * *', $$delete from cron.job_run_details where end_time < now() - interval '2 days'$$);
