-- Cuanta: modelo relacional inicial y seguridad por filas (RLS).
-- Ejecutar en un proyecto nuevo de Supabase desde el SQL Editor o con Supabase CLI.

create extension if not exists "pgcrypto";

create type public.environment_kind as enum ('home', 'business');
create type public.member_role as enum ('owner', 'member');
create type public.transaction_kind as enum ('income', 'expense', 'transfer');
create type public.payment_method as enum ('debit', 'credit', 'cash', 'pix');
create type public.schedule_frequency as enum ('once', 'weekly', 'monthly');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  avatar_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.environments (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.profiles(id) on delete restrict default auth.uid(),
  name text not null check (char_length(trim(name)) between 1 and 80),
  kind public.environment_kind not null,
  description text,
  photo_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.environment_members (
  environment_id uuid not null references public.environments(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role public.member_role not null default 'member',
  created_at timestamptz not null default now(),
  primary key (environment_id, user_id)
);

create table public.people (
  id uuid primary key default gen_random_uuid(),
  environment_id uuid not null references public.environments(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 100),
  photo_path text,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  environment_id uuid not null references public.environments(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  nickname text not null check (char_length(trim(nickname)) between 1 and 100),
  bank_name text not null default '',
  account_type text not null default '',
  initial_balance_cents bigint not null default 0,
  description text,
  website_url text,
  account_number text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (website_url is null or website_url ~* '^https?://')
);

create table public.scheduled_transactions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  category text not null check (char_length(trim(category)) between 1 and 80),
  subcategory text,
  kind public.transaction_kind not null check (kind in ('income', 'expense')),
  amount_cents bigint not null check (amount_cents > 0),
  payment_method public.payment_method,
  beneficiary text,
  description text,
  starts_on date not null,
  frequency public.schedule_frequency not null default 'once',
  active boolean not null default true,
  created_by uuid not null references public.profiles(id) on delete restrict default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.scheduled_occurrences (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references public.scheduled_transactions(id) on delete cascade,
  scheduled_for date not null,
  status text not null default 'pending' check (status in ('pending', 'skipped', 'posted')),
  created_at timestamptz not null default now(),
  unique (schedule_id, scheduled_for)
);

create table public.financial_transactions (
  id uuid primary key default gen_random_uuid(),
  environment_id uuid not null references public.environments(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete restrict,
  destination_account_id uuid references public.accounts(id) on delete restrict,
  schedule_occurrence_id uuid unique references public.scheduled_occurrences(id) on delete restrict,
  kind public.transaction_kind not null,
  amount_cents bigint not null check (amount_cents > 0),
  category text not null check (char_length(trim(category)) between 1 and 80),
  subcategory text,
  payment_method public.payment_method,
  beneficiary text,
  description text,
  occurred_on date not null default current_date,
  created_by uuid not null references public.profiles(id) on delete restrict default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index people_environment_id_idx on public.people(environment_id);
create index accounts_environment_id_idx on public.accounts(environment_id);
create index accounts_person_id_idx on public.accounts(person_id);
create index transactions_account_date_idx on public.financial_transactions(account_id, occurred_on desc);
create index transactions_destination_date_idx on public.financial_transactions(destination_account_id, occurred_on desc);
create index schedules_account_id_idx on public.scheduled_transactions(account_id);

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', split_part(coalesce(new.email, ''), '@', 1)));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users for each row execute procedure public.handle_new_user();

create or replace function public.add_environment_owner()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.environment_members (environment_id, user_id, role)
  values (new.id, new.created_by, 'owner');
  return new;
end;
$$;

create trigger on_environment_created
  after insert on public.environments for each row execute procedure public.add_environment_owner();

create or replace function public.is_environment_member(target_environment uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.environment_members
    where environment_id = target_environment and user_id = auth.uid()
  );
$$;

create or replace function public.is_environment_owner(target_environment uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.environment_members
    where environment_id = target_environment and user_id = auth.uid() and role = 'owner'
  );
$$;

create or replace function public.account_environment(target_account uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select environment_id from public.accounts where id = target_account;
$$;

create or replace function public.schedule_environment(target_schedule uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select account.environment_id
  from public.scheduled_transactions schedule
  join public.accounts account on account.id = schedule.account_id
  where schedule.id = target_schedule;
$$;

create or replace function public.protect_last_environment_owner()
returns trigger language plpgsql security definer set search_path = public as $$
declare removes_owner boolean;
begin
  if old.role <> 'owner' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    removes_owner := true;
  else
    removes_owner := new.role is distinct from 'owner'
      or new.environment_id is distinct from old.environment_id
      or new.user_id is distinct from old.user_id;
  end if;

  if not removes_owner then return new; end if;

  -- Serializa cambios de propietarios y permite el borrado en cascada del ambiente.
  perform 1 from public.environments where id = old.environment_id for update;
  if not found then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  if not exists (
    select 1
    from public.environment_members
    where environment_id = old.environment_id
      and role = 'owner'
      and user_id <> old.user_id
  ) then
    raise exception 'El ambiente debe conservar al menos un propietario';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create trigger environment_must_keep_an_owner
  before delete or update of role, environment_id, user_id on public.environment_members
  for each row execute procedure public.protect_last_environment_owner();

create or replace function public.assert_account_matches_person()
returns trigger language plpgsql security definer set search_path = public as $$
declare person_environment uuid;
begin
  select environment_id into person_environment from public.people where id = new.person_id;
  if person_environment is null or person_environment <> new.environment_id then
    raise exception 'La persona debe pertenecer al mismo ambiente que la cuenta';
  end if;
  return new;
end;
$$;

create trigger accounts_match_person
  before insert or update of environment_id, person_id on public.accounts
  for each row execute procedure public.assert_account_matches_person();

create or replace function public.assert_transaction_integrity()
returns trigger language plpgsql security definer set search_path = public as $$
declare source_environment uuid;
declare target_environment uuid;
declare occurrence_account uuid;
declare occurrence_kind public.transaction_kind;
declare occurrence_amount bigint;
declare occurrence_status text;
begin
  select environment_id into source_environment from public.accounts where id = new.account_id;
  if source_environment is null then
    raise exception 'La cuenta de origen no existe';
  end if;
  new.environment_id = source_environment;

  if new.kind = 'transfer' then
    if new.destination_account_id is null or new.destination_account_id = new.account_id then
      raise exception 'Una transferencia necesita una cuenta destino distinta';
    end if;
    select environment_id into target_environment from public.accounts where id = new.destination_account_id;
    if target_environment is distinct from source_environment then
      raise exception 'La cuenta destino debe pertenecer al mismo ambiente';
    end if;
  elsif new.destination_account_id is not null then
    raise exception 'Solo las transferencias pueden tener cuenta destino';
  end if;

  if new.schedule_occurrence_id is not null then
    select schedule.account_id, schedule.kind, schedule.amount_cents, occurrence.status
      into occurrence_account, occurrence_kind, occurrence_amount, occurrence_status
    from public.scheduled_occurrences occurrence
    join public.scheduled_transactions schedule on schedule.id = occurrence.schedule_id
    where occurrence.id = new.schedule_occurrence_id;

    if occurrence_account is null then
      raise exception 'La ocurrencia programada no existe';
    end if;
    if occurrence_account <> new.account_id then
      raise exception 'La ocurrencia debe pertenecer a la misma cuenta y ambiente';
    end if;
    if occurrence_kind <> new.kind or occurrence_amount <> new.amount_cents then
      raise exception 'El movimiento no coincide con su programacion';
    end if;
    if occurrence_status = 'skipped' then
      raise exception 'Una ocurrencia omitida no puede registrarse';
    end if;
  end if;
  return new;
end;
$$;

create trigger transactions_are_consistent
  before insert or update on public.financial_transactions
  for each row execute procedure public.assert_transaction_integrity();

create or replace function public.prevent_posted_schedule_mismatch()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (
    new.account_id is distinct from old.account_id
    or new.kind is distinct from old.kind
    or new.amount_cents is distinct from old.amount_cents
  ) and exists (
    select 1
    from public.scheduled_occurrences occurrence
    join public.financial_transactions tx
      on tx.schedule_occurrence_id = occurrence.id
    where occurrence.schedule_id = old.id
  ) then
    raise exception 'No se puede cambiar la cuenta, tipo o monto de una programacion ya registrada';
  end if;
  return new;
end;
$$;

create trigger posted_schedules_remain_consistent
  before update of account_id, kind, amount_cents on public.scheduled_transactions
  for each row execute procedure public.prevent_posted_schedule_mismatch();

create or replace view public.account_balances
with (security_invoker = true) as
select
  account.id as account_id,
  account.environment_id,
  account.initial_balance_cents
    + coalesce(sum(case
        when tx.account_id = account.id and tx.kind = 'income' then tx.amount_cents
        when tx.account_id = account.id and tx.kind in ('expense', 'transfer') then -tx.amount_cents
        when tx.destination_account_id = account.id and tx.kind = 'transfer' then tx.amount_cents
        else 0
      end), 0) as current_balance_cents
from public.accounts account
left join public.financial_transactions tx
  on tx.account_id = account.id or tx.destination_account_id = account.id
group by account.id;

alter table public.profiles enable row level security;
alter table public.environments enable row level security;
alter table public.environment_members enable row level security;
alter table public.people enable row level security;
alter table public.accounts enable row level security;
alter table public.scheduled_transactions enable row level security;
alter table public.scheduled_occurrences enable row level security;
alter table public.financial_transactions enable row level security;

create policy "Profiles are visible to their owner" on public.profiles
  for select using (id = auth.uid());
create policy "Profiles are editable by their owner" on public.profiles
  for update using (id = auth.uid()) with check (id = auth.uid());

create policy "Members can view environments" on public.environments
  for select using (public.is_environment_member(id));
create policy "Authenticated users create their environments" on public.environments
  for insert with check (created_by = auth.uid());
create policy "Owners update environments" on public.environments
  for update using (public.is_environment_owner(id)) with check (public.is_environment_owner(id));
create policy "Owners delete environments" on public.environments
  for delete using (public.is_environment_owner(id));

create policy "Members can view members" on public.environment_members
  for select using (public.is_environment_member(environment_id));
create policy "Owners manage members" on public.environment_members
  for all using (public.is_environment_owner(environment_id)) with check (public.is_environment_owner(environment_id));

create policy "Members manage people" on public.people
  for all using (public.is_environment_member(environment_id)) with check (public.is_environment_member(environment_id));
create policy "Members manage accounts" on public.accounts
  for all using (public.is_environment_member(environment_id)) with check (public.is_environment_member(environment_id));
create policy "Members manage schedules" on public.scheduled_transactions
  for all using (public.is_environment_member(public.account_environment(account_id))) with check (public.is_environment_member(public.account_environment(account_id)));
create policy "Members manage schedule occurrences" on public.scheduled_occurrences
  for all
  using (public.is_environment_member(public.schedule_environment(schedule_id)))
  with check (public.is_environment_member(public.schedule_environment(schedule_id)));
create policy "Members manage transactions" on public.financial_transactions
  for all using (public.is_environment_member(environment_id)) with check (public.is_environment_member(environment_id));

create trigger profiles_set_updated_at before update on public.profiles
  for each row execute procedure public.set_updated_at();
create trigger environments_set_updated_at before update on public.environments
  for each row execute procedure public.set_updated_at();
create trigger people_set_updated_at before update on public.people
  for each row execute procedure public.set_updated_at();
create trigger accounts_set_updated_at before update on public.accounts
  for each row execute procedure public.set_updated_at();
create trigger schedules_set_updated_at before update on public.scheduled_transactions
  for each row execute procedure public.set_updated_at();
create trigger transactions_set_updated_at before update on public.financial_transactions
  for each row execute procedure public.set_updated_at();

-- Fotos privadas. La carpeta debe empezar con el id del usuario: <auth.uid()>/<archivo>.
insert into storage.buckets (id, name, public) values ('cuanta-media', 'cuanta-media', false)
on conflict (id) do nothing;
create policy "Users upload their own Cuanta media" on storage.objects
  for insert to authenticated with check (bucket_id = 'cuanta-media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Users read their own Cuanta media" on storage.objects
  for select to authenticated using (bucket_id = 'cuanta-media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Users update their own Cuanta media" on storage.objects
  for update to authenticated using (bucket_id = 'cuanta-media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Users delete their own Cuanta media" on storage.objects
  for delete to authenticated using (bucket_id = 'cuanta-media' and (storage.foldername(name))[1] = auth.uid()::text);
