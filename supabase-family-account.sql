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
