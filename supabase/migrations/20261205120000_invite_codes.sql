-- Invite-only sign-up. A new sync account can be created only with a valid invite code, checked inside
-- Supabase Auth by a "before user created" hook, so without a code no account (and no vault row) can exist.
-- Codes are stored only as SHA-256 hashes, in a schema the public API cannot reach.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.invite_codes (
  id         bigint generated always as identity primary key,
  label      text not null,                         -- who it is for, e.g. 'family', 'Rahul'
  code_hash  text not null unique,                  -- sha256 of the normalised code (upper case, no spaces/dashes)
  uses_left  int check (uses_left is null or uses_left >= 0),  -- null = unlimited
  expires_at timestamptz,                           -- null = never
  active     boolean not null default true,
  used_count int not null default 0,
  created_at timestamptz not null default now()
);

-- Same normalisation as the app: case, spaces and dashes don't matter.
create function private.invite_hash(code text) returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(upper(regexp_replace(coalesce(code, ''), '[^A-Za-z0-9]', '', 'g')), 'UTF8')), 'hex')
$$;

-- Admin helper, run from the SQL editor: select private.add_invite('family', 'MY-CODE', uses => 5, valid_for => '30 days');
create function private.add_invite(label text, code text, uses int default null, valid_for interval default null)
returns text language sql set search_path = '' as $$
  insert into private.invite_codes (label, code_hash, uses_left, expires_at)
  values (label, private.invite_hash(code), uses, case when valid_for is null then null else now() + valid_for end)
  returning 'added invite for ' || label
$$;

create function public.hook_before_user_created(event jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  code text := event -> 'user' -> 'user_metadata' ->> 'invite';
  hit  private.invite_codes;
begin
  if coalesce(trim(code), '') = '' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'An invite code is needed to create a sync account.'));
  end if;
  select * into hit from private.invite_codes
   where code_hash = private.invite_hash(code) and active
     and (expires_at is null or expires_at > now())
     and (uses_left is null or uses_left > 0)
   for update;
  if not found then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'That invite code is not valid or has been used up.'));
  end if;
  update private.invite_codes
     set used_count = used_count + 1, uses_left = case when uses_left is null then null else uses_left - 1 end
   where id = hit.id;
  return '{}'::jsonb;
end $$;

-- Only Supabase Auth may run the hook or touch the codes.
grant usage on schema private to supabase_auth_admin;
grant select, update on private.invite_codes to supabase_auth_admin;
grant execute on function private.invite_hash(text) to supabase_auth_admin;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
revoke execute on function public.hook_before_user_created(jsonb) from public, anon, authenticated;
revoke execute on function private.add_invite(text, text, int, interval) from public, anon, authenticated;
revoke execute on function private.invite_hash(text) from public, anon, authenticated;
