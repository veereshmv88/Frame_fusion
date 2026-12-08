-- ============================================================
-- Sticker Creator - Complete Supabase Setup SQL
-- Run this entire script in your Supabase Dashboard -> SQL Editor
-- ============================================================

-- 1. CREATE TABLES
-- ------------------------------------------------------------
create table if not exists public.quotes (
  id uuid primary key default gen_random_uuid(),
  text text not null,
  category text not null check (category in ('Funny', 'Motivational', 'Club Theme', 'Love', 'Custom')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.stickers (
  id uuid primary key default gen_random_uuid(),
  creator_name text not null default 'Anonymous',
  usn text default '',
  quote_id uuid references public.quotes(id) on delete set null,
  image_url text not null,
  thumb_url text default '',
  device_id text default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_stickers_quote_id on public.stickers(quote_id);
create index if not exists idx_stickers_created_at on public.stickers(created_at desc);
create index if not exists idx_stickers_device_created on public.stickers(device_id, created_at desc);
create index if not exists idx_quotes_active_cat on public.quotes(is_active, category);

create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  event_name text not null default 'Club Sticker Studio',
  theme_color text not null default '#6c5ce7',
  logo_url text default '',
  creation_open boolean not null default true
);

-- 2. GRANT DATA API PERMISSIONS & ENABLE ROW LEVEL SECURITY (RLS)
-- ------------------------------------------------------------
grant usage on schema public to anon, authenticated;

grant select on public.settings to anon, authenticated;
grant insert, update on public.settings to authenticated;

grant select on public.quotes to anon, authenticated;
grant insert, update, delete on public.quotes to authenticated;

grant insert on public.stickers to anon, authenticated;
grant select, delete on public.stickers to authenticated;

alter table public.quotes enable row level security;
alter table public.stickers enable row level security;
alter table public.settings enable row level security;

-- Quotes Policies:
-- Public (anon + authenticated) can read active quotes; logged-in admin can manage all quotes
create policy "Public can read active quotes"
  on public.quotes for select
  to anon, authenticated
  using (is_active = true);

create policy "Admin can select all quotes"
  on public.quotes for select
  to authenticated
  using (true);

create policy "Admin can insert quotes"
  on public.quotes for insert
  to authenticated
  with check (true);

create policy "Admin can update quotes"
  on public.quotes for update
  to authenticated
  using (true)
  with check (true);

create policy "Admin can delete quotes"
  on public.quotes for delete
  to authenticated
  using (true);

-- Stickers Policies:
-- Public can insert stickers when creation is open; admin can view, insert, and delete all stickers
create policy "Public can insert stickers"
  on public.stickers for insert
  to anon, authenticated
  with check (
    exists (select 1 from public.settings where id = 1 and creation_open = true)
  );

create policy "Admin can view all stickers"
  on public.stickers for select
  to authenticated
  using (true);

create policy "Admin can delete stickers"
  on public.stickers for delete
  to authenticated
  using (true);

create policy "Admin can insert stickers anytime"
  on public.stickers for insert
  to authenticated
  with check (true);

-- Settings Policies:
-- Public can read settings; logged-in admin can update/insert settings
create policy "Public can read settings"
  on public.settings for select
  to anon, authenticated
  using (true);

create policy "Admin can update settings"
  on public.settings for update
  to authenticated
  using (true)
  with check (true);

create policy "Admin can insert settings"
  on public.settings for insert
  to authenticated
  with check (true);

-- 3. CREATE STORAGE BUCKETS & POLICIES
-- ------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('stickers', 'stickers', true)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('event-assets', 'event-assets', true)
on conflict (id) do nothing;

-- Stickers Bucket: public read + public upload, only admin can delete
create policy "Public can view stickers bucket"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'stickers');

create policy "Public can upload to stickers bucket"
  on storage.objects for insert
  to anon, authenticated
  with check (bucket_id = 'stickers');

create policy "Admin can delete from stickers bucket"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'stickers');

-- Event Assets Bucket (for event logo): public read, only admin can insert/update/delete
create policy "Public can view event-assets bucket"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'event-assets');

create policy "Admin can upload event-assets"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'event-assets');

create policy "Admin can update event-assets"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'event-assets')
  with check (bucket_id = 'event-assets');

create policy "Admin can delete event-assets"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'event-assets');

-- 4. ENABLE REALTIME FOR LIVE ADMIN GALLERY & INSTANT CREATION_OPEN TOGGLE
-- ------------------------------------------------------------
alter publication supabase_realtime add table public.stickers;
alter publication supabase_realtime add table public.settings;

-- 5. STATS RPC & RATE-LIMIT TRIGGER (150+ CONCURRENT USERS)
-- ------------------------------------------------------------
create or replace function public.get_sticker_stats()
returns table (
  total_stickers bigint,
  most_used_quote text,
  most_used_count bigint
)
language sql
security invoker
set search_path = ''
as $$
  with counts as (
    select q.text, count(s.id) as cnt
    from public.stickers s
    join public.quotes q on q.id = s.quote_id
    group by q.text
    order by cnt desc
    limit 1
  )
  select
    (select count(*) from public.stickers) as total_stickers,
    coalesce((select text from counts), 'None yet') as most_used_quote,
    coalesce((select cnt from counts), 0) as most_used_count;
$$;

grant execute on function public.get_sticker_stats() to authenticated;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.enforce_sticker_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  recent_count int;
begin
  if new.image_url is null or new.image_url !~ '^https://' then
    raise exception 'Invalid sticker image URL.';
  end if;

  if coalesce(new.device_id, '') <> '' then
    select count(*) into recent_count
    from public.stickers
    where device_id = new.device_id
      and created_at > now() - interval '1 minute';

    if recent_count >= 5 then
      raise exception 'Rate limit exceeded: please wait a minute before submitting more stickers.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_sticker_rate_limit on public.stickers;
create trigger trg_sticker_rate_limit
  before insert on public.stickers
  for each row
  execute function private.enforce_sticker_rate_limit();

-- 5. SEED DATA (Default Settings + 10 Sample Quotes)
-- ------------------------------------------------------------
insert into public.settings (id, event_name, theme_color, logo_url, creation_open)
values (1, 'Club Sticker Studio', '#6c5ce7', '', true)
on conflict (id) do nothing;

insert into public.quotes (text, category, is_active) values
  ('Main Character Energy', 'Funny', true),
  ('Powered by Coffee & Chaos', 'Funny', true),
  ('I Came, I Saw, I Made a Sticker', 'Funny', true),
  ('Stay Curious, Keep Building', 'Motivational', true),
  ('Dream Big, Create Bigger', 'Motivational', true),
  ('Club Vibes Only ✨', 'Club Theme', true),
  ('Making Memories Tonight', 'Club Theme', true),
  ('Good Vibes & Great Friends', 'Love', true),
  ('Made With Love ❤️', 'Love', true),
  ('100% Certified Awesome', 'Custom', true);
