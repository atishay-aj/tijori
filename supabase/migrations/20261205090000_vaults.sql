-- Tijori sync: one encrypted vault per user. The server only ever sees ciphertext:
-- `header` holds salts, nonces and the *wrapped* data key; `data` holds the AES-256-GCM sealed portfolio.
-- Nothing here can be decrypted without the user's passphrase or recovery key, which never leave their device.

create table public.vaults (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  header     jsonb  not null,
  data       jsonb  not null,
  version    bigint not null check (version > 0),
  updated_at timestamptz not null default now(),
  -- sanity limits: the shapes the app writes, and a size cap so the table can't be used as free storage
  constraint vault_header_shape check (header ? 'format' and header ? 'wrap' and header ? 'rwrap' and header ? 'kdf'),
  constraint vault_data_shape check (data ? 'iv' and data ? 'ct' and jsonb_typeof(data -> 'ct') = 'string'),
  constraint vault_size check (pg_column_size(data) < 2000000 and pg_column_size(header) < 20000)
);

comment on table public.vaults is 'End-to-end encrypted Tijori vaults. Ciphertext only.';

-- Each save must move the version forward by exactly one, so two devices can never silently overwrite each other.
create function public.vaults_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.version <> 1 then raise exception 'new vault must start at version 1' using errcode = '23514'; end if;
  elsif new.version <> old.version + 1 then
    raise exception 'version conflict' using errcode = '40001';
  end if;
  new.user_id := auth.uid();
  new.updated_at := now();
  return new;
end $$;

create trigger vaults_guard before insert or update on public.vaults
  for each row execute function public.vaults_guard();

alter table public.vaults enable row level security;
alter table public.vaults force row level security;

create policy "read own vault"   on public.vaults for select to authenticated using (user_id = (select auth.uid()));
create policy "create own vault" on public.vaults for insert to authenticated with check (user_id = (select auth.uid()));
create policy "update own vault" on public.vaults for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "delete own vault" on public.vaults for delete to authenticated using (user_id = (select auth.uid()));

-- Signed-out visitors (the public anon key) get nothing at all.
revoke all on public.vaults from anon, public;
grant select, insert, update, delete on public.vaults to authenticated;
