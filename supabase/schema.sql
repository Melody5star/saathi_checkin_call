-- Saathi Check-in Call: Supabase schema
-- Run in the Supabase SQL editor once. The server uses the service-role key,
-- so Row Level Security stays ON with no public policies (nothing is readable
-- from the browser directly; the dashboard reads through the server).

create extension if not exists "pgcrypto";

create table if not exists parents (
  id uuid primary key default gen_random_uuid(),
  phone text unique not null,              -- E.164
  name text not null,                      -- how Saathi greets them, e.g. "Kamla-ji"
  preferred_language text default 'hi',    -- 'hi' | 'en'
  family_name text,                        -- e.g. "Priya"
  family_phone text,                       -- E.164; gets SMS + warm transfer
  call_time time,                          -- local time for the daily call
  timezone text default 'America/New_York',
  consent_recorded_at timestamptz,         -- family consent captured at onboarding
  notes text,                              -- free-form context: "knee pain, lives with daughter"
  is_demo boolean default false,
  created_at timestamptz default now()
);

create table if not exists medications (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid references parents(id) on delete cascade,
  name text not null,                      -- "Amlodipine 5mg"
  schedule text,                           -- "after breakfast"
  active boolean default true
);

create table if not exists calls (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid references parents(id) on delete set null,
  call_sid text unique,
  persona text,                            -- judge persona key, if a demo call
  status text default 'queued',            -- queued | in-progress | completed | no-answer | voicemail | handed-off | failed
  started_at timestamptz default now(),
  ended_at timestamptz,
  summary text,                            -- the 3-line family summary
  languages_used text[] default '{}',
  avg_first_token_ms integer,
  p90_first_token_ms integer
);

create table if not exists call_turns (
  id bigint generated always as identity primary key,
  call_id uuid references calls(id) on delete cascade,
  speaker text not null,                   -- 'parent' | 'saathi' | 'system'
  text text not null,
  lang text,
  first_token_ms integer,
  interrupted boolean default false,
  created_at timestamptz default now()
);

create table if not exists medication_events (
  id bigint generated always as identity primary key,
  call_id uuid references calls(id) on delete cascade,
  parent_id uuid references parents(id) on delete cascade,
  medication text not null,
  status text not null check (status in ('taken','not_taken','unsure')),
  note text,
  created_at timestamptz default now()
);

create table if not exists wellbeing (
  id bigint generated always as identity primary key,
  call_id uuid references calls(id) on delete cascade,
  parent_id uuid references parents(id) on delete cascade,
  sleep text, food text, mood text, pain text,
  note text,
  created_at timestamptz default now()
);

create table if not exists alerts (
  id bigint generated always as identity primary key,
  call_id uuid references calls(id) on delete cascade,
  parent_id uuid references parents(id) on delete cascade,
  severity text not null check (severity in ('urgent','concern')),
  reason text not null,
  family_notified boolean default false,
  handed_off boolean default false,
  created_at timestamptz default now()
);

create index if not exists calls_parent_started on calls(parent_id, started_at desc);
create index if not exists turns_call on call_turns(call_id, id);

alter table parents enable row level security;
alter table medications enable row level security;
alter table calls enable row level security;
alter table call_turns enable row level security;
alter table medication_events enable row level security;
alter table wellbeing enable row level security;
alter table alerts enable row level security;
