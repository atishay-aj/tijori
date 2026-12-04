-- Google is now the only way to create a sync account, so the passphrase alone can never fetch anyone's vault.
-- Google sign-up can't carry an invite code, so the code is redeemed right after the first sign-in instead:
-- an account becomes a *member* only by redeeming a valid code, and only members can store a vault.

create table private.members (
  user_id   uuid primary key references auth.users (id) on delete cascade,
  invite_id bigint references private.invite_codes (id) on delete set null,
  joined_at timestamptz not null default now()
);

-- Before-user-created hook: allow Google sign-ups only (email/password sign-up is refused outright).
create or replace function public.hook_before_user_created(event jsonb) returns jsonb
language plpgsql set search_path = '' as $$
begin
  if coalesce(event -> 'user' -> 'app_metadata' ->> 'provider', '') <> 'google' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Sign up with Google.'));
  end if;
  return '{}'::jsonb;
end $$;

-- Is the signed-in user a member? (Only ever answers about the caller.)
create function public.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.members where user_id = auth.uid())
$$;

-- Redeem an invite code for the signed-in user. Returns true once they are a member.
create function public.redeem_invite(code text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  hit private.invite_codes;
begin
  if uid is null then raise exception 'sign in first' using errcode = '28000'; end if;
  if exists (select 1 from private.members where user_id = uid) then return true; end if;
  select * into hit from private.invite_codes
   where code_hash = private.invite_hash(code) and active
     and (expires_at is null or expires_at > now())
     and (uses_left is null or uses_left > 0)
   for update;
  if not found then
    raise exception 'That invite code is not valid or has been used up.' using errcode = 'P0001';
  end if;
  update private.invite_codes
     set used_count = used_count + 1, uses_left = case when uses_left is null then null else uses_left - 1 end
   where id = hit.id;
  insert into private.members (user_id, invite_id) values (uid, hit.id);
  return true;
end $$;

revoke all on function public.is_member() from public, anon;
revoke all on function public.redeem_invite(text) from public, anon;
grant execute on function public.is_member() to authenticated;
grant execute on function public.redeem_invite(text) to authenticated;

-- Only members may create or change a vault. (Reading or deleting your own row needs no membership.)
drop policy "create own vault" on public.vaults;
drop policy "update own vault" on public.vaults;
create policy "members create own vault" on public.vaults for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_member()));
create policy "members update own vault" on public.vaults for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and (select public.is_member()));

-- Admin helper: members and how they joined.
create view private.member_list as
  select u.email, m.joined_at, i.label as invite
    from private.members m join auth.users u on u.id = m.user_id left join private.invite_codes i on i.id = m.invite_id;
