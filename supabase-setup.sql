-- ============================================================
--  «Что приготовить» · раздел «Семья»
--  Один раз выполните весь этот скрипт в Supabase:
--  Project → SQL Editor → New query → вставить → Run.
--  Скрипт безопасно запускать повторно.
-- ============================================================

-- 1. Таблицы -------------------------------------------------

create table if not exists public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Семья',
  code text not null unique,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists public.family_members (
  family_id uuid not null references public.families(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  name text not null default 'Участник',
  joined_at timestamptz not null default now(),
  primary key (family_id, user_id)
);

create table if not exists public.family_state (
  family_id uuid not null references public.families(id) on delete cascade,
  key text not null,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (family_id, key)
);

create index if not exists family_members_user_idx on public.family_members (user_id);

-- 2. Доступ к таблицам ---------------------------------------

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.families, public.family_members, public.family_state to authenticated;
revoke all on public.families, public.family_members, public.family_state from anon;

-- 3. Проверка членства (используется в правилах RLS) ----------

create or replace function public.is_family_member(fid uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.family_members m
    where m.family_id = fid and m.user_id = auth.uid()
  );
$$;

revoke all on function public.is_family_member(uuid) from public, anon;
grant execute on function public.is_family_member(uuid) to authenticated;

-- 4. RLS: видно только участникам своей семьи -----------------

alter table public.families enable row level security;
alter table public.family_members enable row level security;
alter table public.family_state enable row level security;

drop policy if exists "families_select_members" on public.families;
create policy "families_select_members" on public.families
  for select to authenticated
  using (public.is_family_member(id));

drop policy if exists "members_select_same" on public.family_members;
create policy "members_select_same" on public.family_members
  for select to authenticated
  using (public.is_family_member(family_id));

drop policy if exists "state_select_members" on public.family_state;
create policy "state_select_members" on public.family_state
  for select to authenticated
  using (public.is_family_member(family_id));

drop policy if exists "state_insert_members" on public.family_state;
create policy "state_insert_members" on public.family_state
  for insert to authenticated
  with check (public.is_family_member(family_id));

drop policy if exists "state_update_members" on public.family_state;
create policy "state_update_members" on public.family_state
  for update to authenticated
  using (public.is_family_member(family_id))
  with check (public.is_family_member(family_id));

drop policy if exists "state_delete_members" on public.family_state;
create policy "state_delete_members" on public.family_state
  for delete to authenticated
  using (public.is_family_member(family_id));

-- 5. Служебная функция: выйти из всех семей -------------------
--    (вызывается только из функций ниже, снаружи недоступна)

create or replace function public._leave_all_families(p_uid uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
begin
  for r in select family_id from public.family_members where user_id = p_uid loop
    delete from public.family_members where family_id = r.family_id and user_id = p_uid;
    if not exists (select 1 from public.family_members where family_id = r.family_id) then
      delete from public.families where id = r.family_id;
    end if;
  end loop;
end;
$$;

revoke all on function public._leave_all_families(uuid) from public, anon, authenticated;

-- 6. Создать семью (возвращает id, name, code) ----------------

create or replace function public.create_family(p_name text default 'Семья', p_member_name text default 'Участник')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_code text;
  v_id uuid;
  v_name text;
  v_member text;
  v_chars constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  i int;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  v_name := left(coalesce(nullif(btrim(p_name), ''), 'Семья'), 40);
  v_member := left(coalesce(nullif(btrim(p_member_name), ''), 'Участник'), 30);

  perform public._leave_all_families(v_uid);

  loop
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_chars, 1 + floor(random() * length(v_chars))::int, 1);
    end loop;
    exit when not exists (select 1 from public.families where code = v_code);
  end loop;

  insert into public.families (name, code, created_by)
  values (v_name, v_code, v_uid)
  returning id into v_id;

  insert into public.family_members (family_id, user_id, name)
  values (v_id, v_uid, v_member);

  return jsonb_build_object('id', v_id, 'name', v_name, 'code', v_code);
end;
$$;

revoke all on function public.create_family(text, text) from public, anon;
grant execute on function public.create_family(text, text) to authenticated;

-- 7. Присоединиться по коду приглашения -----------------------

create or replace function public.join_family(p_code text, p_member_name text default 'Участник')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_code text;
  v_id uuid;
  v_name text;
  v_fcode text;
  v_member text;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;

  v_code := upper(regexp_replace(coalesce(p_code, ''), '\s+', '', 'g'));
  if v_code = '' then raise exception 'code_not_found'; end if;

  select id, name, code into v_id, v_name, v_fcode
  from public.families where code = v_code;
  if v_id is null then raise exception 'code_not_found'; end if;

  v_member := left(coalesce(nullif(btrim(p_member_name), ''), 'Участник'), 30);

  -- уже в этой семье — просто обновим имя
  if exists (select 1 from public.family_members where family_id = v_id and user_id = v_uid) then
    update public.family_members set name = v_member
    where family_id = v_id and user_id = v_uid;
    return jsonb_build_object('id', v_id, 'name', v_name, 'code', v_fcode);
  end if;

  -- один пользователь — одна семья: из предыдущей выходим
  perform public._leave_all_families(v_uid);

  insert into public.family_members (family_id, user_id, name)
  values (v_id, v_uid, v_member);

  return jsonb_build_object('id', v_id, 'name', v_name, 'code', v_fcode);
end;
$$;

revoke all on function public.join_family(text, text) from public, anon;
grant execute on function public.join_family(text, text) to authenticated;

-- 8. Выйти из семьи --------------------------------------------

create or replace function public.leave_family()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  perform public._leave_all_families(v_uid);
end;
$$;

revoke all on function public.leave_family() from public, anon;
grant execute on function public.leave_family() to authenticated;

-- 9. Сообщаем API, что появились новые таблицы и функции ------

-- 9. Личный аккаунт: облачная синхронизация раздела «Моё» ------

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

-- 10. Сообщаем API, что появились новые таблицы и функции ------

notify pgrst, 'reload schema';

-- ============================================================
--  «Что приготовить» · семья привязывается к личному аккаунту
--  Выполните один раз в Supabase: SQL Editor → New query → вставить → Run.
--  Скрипт безопасно запускать повторно.
-- ============================================================

create or replace function public.claim_family(
  p_code text,
  p_old_user uuid default null,
  p_member_name text default 'Участник'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_name text;
  v_code text;
  v_member text;
  v_old_name text;
  v_old_anon boolean := false;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  -- привязывать семью может только постоянный аккаунт, не анонимный
  if coalesce((select u.is_anonymous from auth.users u where u.id = v_uid), false) then
    raise exception 'not_authenticated';
  end if;

  v_code := upper(regexp_replace(coalesce(p_code, ''), '\s+', '', 'g'));
  select id, name, code into v_id, v_name, v_code from public.families where code = v_code;
  if v_id is null then raise exception 'code_not_found'; end if;

  v_member := nullif(btrim(coalesce(p_member_name, '')), '');

  -- переносим членство со старого анонимного пользователя этого же устройства
  if p_old_user is not null and p_old_user <> v_uid then
    select m.name into v_old_name
      from public.family_members m
     where m.family_id = v_id and m.user_id = p_old_user;
    if v_old_name is not null and exists (
      select 1 from auth.users u
       where u.id = p_old_user and coalesce(u.is_anonymous, false)
    ) then
      v_old_anon := true;
    end if;
  end if;

  if v_member is null then
    v_member := coalesce(
      v_old_name,
      (select m.name from public.family_members m where m.family_id = v_id and m.user_id = v_uid),
      'Участник'
    );
  end if;
  v_member := left(v_member, 30);

  -- один пользователь — одна семья: из других семей выходим
  delete from public.family_members m where m.user_id = v_uid and m.family_id <> v_id;

  insert into public.family_members (family_id, user_id, name)
  values (v_id, v_uid, v_member)
  on conflict (family_id, user_id) do update set name = excluded.name;

  if v_old_anon then
    delete from public.family_members where family_id = v_id and user_id = p_old_user;
    update public.family_state set updated_by = v_uid where family_id = v_id and updated_by = p_old_user;
    update public.families set created_by = v_uid where id = v_id and created_by = p_old_user;
  end if;

  -- убираем «призраков»: старые анонимные записи с тем же именем в этой семье
  -- (кроме стандартного «Участник», чтобы случайно не удалить другого гостя)
  if v_member not in ('Участник', 'Участница') then
    delete from public.family_members m
     where m.family_id = v_id
       and m.user_id <> v_uid
       and m.name = v_member
       and exists (
         select 1 from auth.users u
          where u.id = m.user_id and coalesce(u.is_anonymous, false)
       );
  end if;

  return jsonb_build_object('id', v_id, 'name', v_name, 'code', v_code, 'member_name', v_member);
end;
$$;

revoke all on function public.claim_family(text, uuid, text) from public, anon;
grant execute on function public.claim_family(text, uuid, text) to authenticated;

notify pgrst, 'reload schema';


-- ============================================================
--  «Что приготовить» · владелец семьи может удалять участников
--  Выполните один раз в Supabase: SQL Editor → New query → вставить → Run.
--  Скрипт безопасно запускать повторно.
-- ============================================================

-- 1. Удалить участника из своей семьи (только владелец семьи) ----

create or replace function public.remove_family_member(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_fid uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if p_user_id is null then raise exception 'member_not_found'; end if;
  if p_user_id = v_uid then raise exception 'cannot_remove_self'; end if;

  select id into v_fid
  from public.families
  where created_by = v_uid
  order by created_at asc
  limit 1;
  if v_fid is null then raise exception 'not_owner'; end if;

  delete from public.family_members
  where family_id = v_fid and user_id = p_user_id;
  if not found then raise exception 'member_not_found'; end if;

  return jsonb_build_object('removed', p_user_id, 'family_id', v_fid);
end;
$$;

revoke all on function public.remove_family_member(uuid) from public;
grant execute on function public.remove_family_member(uuid) to anon, authenticated;

-- 2. Если семью покидает владелец, а участники остались —
--    владельцем становится самый первый из оставшихся участников ----

create or replace function public._leave_all_families(p_uid uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_new uuid;
begin
  for r in select family_id from public.family_members where user_id = p_uid loop
    delete from public.family_members where family_id = r.family_id and user_id = p_uid;
    select user_id into v_new
    from public.family_members
    where family_id = r.family_id
    order by joined_at asc
    limit 1;
    if v_new is null then
      delete from public.families where id = r.family_id;
    else
      update public.families set created_by = v_new
      where id = r.family_id and created_by = p_uid;
    end if;
  end loop;
end;
$$;

revoke all on function public._leave_all_families(uuid) from public, anon, authenticated;

notify pgrst, 'reload schema';

