-- ============================================================
--  «Что приготовить» · личный аккаунт и синхронизация «Моего»
--  Выполните этот скрипт в Supabase один раз:
--  Project → SQL Editor → New query → вставить → Run.
--  Скрипт безопасно запускать повторно.
-- ============================================================

create table if not exists public.user_state (
  user_id uuid not null references auth.users(id) on delete cascade,
  key text not null,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

grant select, insert, update, delete on public.user_state to authenticated;
revoke all on public.user_state from anon;

alter table public.user_state enable row level security;

drop policy if exists "user_state_select_own" on public.user_state;
create policy "user_state_select_own" on public.user_state
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "user_state_insert_own" on public.user_state;
create policy "user_state_insert_own" on public.user_state
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "user_state_update_own" on public.user_state;
create policy "user_state_update_own" on public.user_state
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "user_state_delete_own" on public.user_state;
create policy "user_state_delete_own" on public.user_state
  for delete to authenticated
  using (user_id = auth.uid());

notify pgrst, 'reload schema';
