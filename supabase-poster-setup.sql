-- ============================================================
-- Poster Images - Second Supabase Server Setup SQL
-- Run on project: Frame_fusion_Posters (lcpfwhvolgpepqnmksnn)
-- ============================================================

create table if not exists public.posters (
  id uuid primary key default gen_random_uuid(),
  uploader_name text not null default 'Anonymous',
  title text default '',
  image_url text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_posters_created_at on public.posters(created_at desc);

-- Grant Data API permissions
grant usage on schema public to anon, authenticated;
grant select, insert, delete on public.posters to anon, authenticated;

-- Enable Row Level Security
alter table public.posters enable row level security;

-- Public can upload posters and view posters; admin dashboard can also delete
create policy "Public can read posters"
  on public.posters for select
  to anon, authenticated
  using (true);

create policy "Public can insert posters"
  on public.posters for insert
  to anon, authenticated
  with check (image_url ~ '^https://');

create policy "Allow delete posters"
  on public.posters for delete
  to anon, authenticated
  using (true);

-- Storage bucket: "posters"
insert into storage.buckets (id, name, public)
values ('posters', 'posters', true)
on conflict (id) do nothing;

create policy "Public can view posters bucket"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'posters');

create policy "Public can upload to posters bucket"
  on storage.objects for insert
  to anon, authenticated
  with check (bucket_id = 'posters');

create policy "Allow delete from posters bucket"
  on storage.objects for delete
  to anon, authenticated
  using (bucket_id = 'posters');

-- Enable Realtime for live Poster updates
alter publication supabase_realtime add table public.posters;
