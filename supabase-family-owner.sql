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

-- Вызывать функцию могут и гости (анонимная сессия устройства), и аккаунты:
-- владелец всё равно проверяется внутри по auth.uid() и created_by семьи.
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
