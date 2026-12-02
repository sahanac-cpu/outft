-- Run once in the Supabase SQL editor (project used by the app).
-- Stores website signups. Only the server (service role) can read/write.
create table if not exists public.waitlist (
  id         bigint generated always as identity primary key,
  email      text not null,
  handle     text,
  kind       text not null check (kind in ('waitlist', 'creator')),
  device     text check (device in ('ios', 'android')),
  source     text,
  invited_at timestamptz,
  created_at timestamptz not null default now(),
  unique (email, kind)
);

alter table public.waitlist enable row level security;
-- No policies: anon/authenticated clients cannot touch it; service role bypasses RLS.
