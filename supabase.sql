-- ResQLink shared event log. Run once in Supabase → SQL editor.
create table if not exists public.events (
  id   text primary key,
  ts   bigint not null,
  data jsonb  not null
);
create index if not exists events_ts_idx on public.events (ts);

alter table public.events enable row level security;

-- DEMO POLICIES: anyone with the anon key can read and append. Fine for a prototype with synthetic data.
-- For real use, replace with Supabase Auth + per-role policies (volunteers must not read the vulnerable registry or phone numbers).
drop policy if exists "demo read"   on public.events;
drop policy if exists "demo append" on public.events;
create policy "demo read"   on public.events for select using (true);
create policy "demo append" on public.events for insert with check (true);
-- No update/delete policy on purpose: the log is append-only (doubles as the audit trail).
