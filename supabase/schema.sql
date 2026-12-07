-- AltEdge schema (v2: trial + subscriptions + social). Paste into Supabase > SQL Editor and run once.

create extension if not exists pgcrypto;

-- ============ users, access & billing ============
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  email text not null,
  handle text not null,
  display_name text,
  avatar_url text,
  bio text check (char_length(bio) <= 280),
  -- standard = trial then paid; comped = free access you granted; banned = no access
  access text not null default 'standard' check (access in ('standard', 'comped', 'banned')),
  trial_ends_at timestamptz not null default (now() + interval '48 hours'),
  terms_version text,
  terms_accepted_at timestamptz,
  age_confirmed_at timestamptz,
  stripe_customer_id text unique,
  sub_status text,
  sub_plan text,
  sub_period_end timestamptz,
  sub_cancel_at_period_end boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists profiles_handle_uniq on public.profiles (lower(handle));

-- Emails you approve ahead of time get free access the moment they sign up.
create table if not exists public.allowlist (
  email text primary key,
  note text,
  added_at timestamptz not null default now()
);

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  base text;
  h text;
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  base := lower(regexp_replace(coalesce(meta->>'handle', split_part(new.email, '@', 1)), '[^a-zA-Z0-9_]', '', 'g'));
  if char_length(base) < 3 then base := 'user' || base; end if;
  base := left(base, 20);
  h := base;
  while exists (select 1 from public.profiles where lower(handle) = h) loop
    h := left(base, 15) || floor(random() * 100000)::text;
  end loop;
  insert into public.profiles (id, email, handle, display_name, access, terms_version, terms_accepted_at, age_confirmed_at)
  values (
    new.id,
    lower(new.email),
    h,
    coalesce(nullif(meta->>'display_name', ''), h),
    case when exists (select 1 from public.allowlist where email = lower(new.email)) then 'comped' else 'standard' end,
    meta->>'terms_version',
    case when meta->>'terms_version' is not null then now() end,
    case when meta->>'age_confirmed' = 'true' then now() end
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Trial, paid or comped (admins are comped by the app).
create or replace function public.has_access() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.access <> 'banned'
      and (p.access = 'comped' or p.trial_ends_at > now() or p.sub_status in ('active', 'trialing', 'past_due'))
  );
$$;

-- ============ daily analysis & picks ============
create table if not exists public.slate_pool (
  slate_date date not null,
  sport text not null,
  legs jsonb not null,
  events int not null default 0,
  notes jsonb,
  generated_at timestamptz not null default now(),
  primary key (slate_date, sport)
);

-- source = 'official' (2 per tier, public record) or 'tailored' (private to its owner unless posted)
create table if not exists public.tickets (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('official', 'tailored')),
  origin text, -- 'engine' | 'builder' | 'assistant'
  user_id uuid references public.profiles on delete cascade,
  slate_date date not null,
  sport text not null,
  tier text not null,
  ticket_no int not null default 0,
  legs_count int not null,
  american_odds int not null,
  decimal_odds numeric not null,
  model_prob numeric not null,
  implied_prob numeric not null,
  edge numeric not null,
  summary text,
  request jsonb,
  fingerprint text,
  status text not null default 'pending' check (status in ('pending', 'won', 'lost', 'push')),
  settled_decimal numeric,
  created_at timestamptz not null default now(),
  graded_at timestamptz
);
create unique index if not exists tickets_official_uniq on public.tickets (slate_date, sport, tier, ticket_no) where source = 'official';
create unique index if not exists tickets_tailored_uniq on public.tickets (user_id, slate_date, fingerprint) where source = 'tailored';
create index if not exists tickets_status_idx on public.tickets (status, slate_date);
create index if not exists tickets_user_idx on public.tickets (user_id, created_at desc);

create table if not exists public.legs (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets on delete cascade,
  position int not null,
  sport text not null,
  odds_event_id text,
  espn_event_id text,
  commence_time timestamptz not null,
  matchup text,
  home_team jsonb,
  away_team jsonb,
  market_key text,
  market_label text,
  selection text not null,
  line_type text,
  subject_type text not null,
  subject_name text not null,
  subject_espn_id text,
  stat_key text not null,
  side text not null,
  line numeric not null,
  price int not null,
  book text,
  pricing text not null default 'book', -- 'book' (real sportsbook price) or 'model' (target price)
  model_prob numeric,
  implied_prob numeric,
  edge numeric,
  projection numeric,
  streak int,
  hit_l10 text,
  h2h text,
  reasons jsonb,
  flags jsonb,
  result text not null default 'pending' check (result in ('pending', 'won', 'lost', 'push', 'void')),
  actual numeric,
  graded_at timestamptz
);
create index if not exists legs_pending_idx on public.legs (result, commence_time);
create index if not exists legs_ticket_idx on public.legs (ticket_id);

-- ============ social ============
-- A post shares one of the author's own app-built tickets. One post per ticket.
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  ticket_id uuid not null unique references public.tickets on delete cascade,
  caption text check (char_length(caption) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists posts_created_idx on public.posts (created_at desc);
create index if not exists posts_user_idx on public.posts (user_id, created_at desc);

create table if not exists public.likes (
  post_id uuid not null references public.posts on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists comments_post_idx on public.comments (post_id, created_at);

create table if not exists public.follows (
  follower_id uuid not null references public.profiles on delete cascade,
  followee_id uuid not null references public.profiles on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index if not exists follows_followee_idx on public.follows (followee_id);

create table if not exists public.app_state (
  key text primary key,
  value jsonb,
  updated_at timestamptz not null default now()
);

-- Public bucket for profile pictures (uploads go through the server).
insert into storage.buckets (id, name, public) values ('avatars', 'avatars', true) on conflict (id) do nothing;

-- ============ row level security ============
-- Every write and every social read goes through the server with the service-role key.
-- Browsers can only read their own profile, their own tickets, and official tickets while they have access.
alter table public.profiles enable row level security;
alter table public.allowlist enable row level security;
alter table public.slate_pool enable row level security;
alter table public.tickets enable row level security;
alter table public.legs enable row level security;
alter table public.posts enable row level security;
alter table public.likes enable row level security;
alter table public.comments enable row level security;
alter table public.follows enable row level security;
alter table public.app_state enable row level security;

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles for select using (id = auth.uid());

drop policy if exists "members read pool" on public.slate_pool;
create policy "members read pool" on public.slate_pool for select using (public.has_access());

drop policy if exists "members read tickets" on public.tickets;
create policy "members read tickets" on public.tickets for select
  using (user_id = auth.uid() or (source = 'official' and public.has_access()));

drop policy if exists "members read legs" on public.legs;
create policy "members read legs" on public.legs for select
  using (exists (
    select 1 from public.tickets t
    where t.id = ticket_id and (t.user_id = auth.uid() or (t.source = 'official' and public.has_access()))
  ));
