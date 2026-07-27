-- Alinea las funciones nuevas de Cuanta con el esquema que ya existe en produccion.

alter type public.scheduled_frequency add value if not exists 'once';

alter table public.accounts
  add column if not exists archived_at timestamptz;

alter table public.scheduled_movements
  add column if not exists active boolean not null default true;

alter table public.financial_transactions
  add column if not exists schedule_occurrence_id uuid
    references public.scheduled_occurrences(id) on delete restrict;

create unique index if not exists financial_transactions_schedule_occurrence_idx
  on public.financial_transactions(schedule_occurrence_id)
  where schedule_occurrence_id is not null;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.is_environment_member(target_environment uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.environment_members member
    where member.environment_id = target_environment
      and member.user_id = auth.uid()
  );
$$;

create or replace function public.assert_scheduled_movement_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  source_environment uuid;
  target_environment uuid;
begin
  select environment_id into source_environment
  from public.accounts
  where id = new.account_id;

  if source_environment is null or source_environment is distinct from new.environment_id then
    raise exception 'La cuenta de origen no pertenece al ambiente';
  end if;

  if new.kind = 'transfer' then
    if new.destination_account_id is null or new.destination_account_id = new.account_id then
      raise exception 'Una transferencia programada necesita un destino distinto';
    end if;
    select environment_id into target_environment
    from public.accounts
    where id = new.destination_account_id;
    if target_environment is distinct from source_environment then
      raise exception 'La cuenta destino debe pertenecer al mismo ambiente';
    end if;
  elsif new.destination_account_id is not null then
    raise exception 'Solo una transferencia puede tener cuenta destino';
  end if;
  return new;
end;
$$;

drop trigger if exists scheduled_movements_are_consistent on public.scheduled_movements;
create trigger scheduled_movements_are_consistent
  before insert or update on public.scheduled_movements
  for each row execute procedure public.assert_scheduled_movement_integrity();

create table if not exists public.budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  environment_id uuid not null references public.environments(id) on delete cascade,
  category text not null check (char_length(trim(category)) between 1 and 80),
  period_kind text not null default 'monthly' check (period_kind in ('monthly', 'annual')),
  starts_on date not null,
  amount_cents integer not null check (amount_cents > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, environment_id, category, period_kind, starts_on)
);

create table if not exists public.saved_analysis_views (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  name text not null check (char_length(trim(name)) between 1 and 80),
  config jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.budgets enable row level security;
alter table public.saved_analysis_views enable row level security;

drop policy if exists "Members manage budgets" on public.budgets;
create policy "Members manage budgets" on public.budgets
  for all to authenticated
  using (user_id = auth.uid() and public.is_environment_member(environment_id))
  with check (user_id = auth.uid() and public.is_environment_member(environment_id));

drop policy if exists "Users manage saved analysis views" on public.saved_analysis_views;
create policy "Users manage saved analysis views" on public.saved_analysis_views
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update, delete on public.budgets to authenticated;
grant select, insert, update, delete on public.saved_analysis_views to authenticated;

drop trigger if exists budgets_set_updated_at on public.budgets;
create trigger budgets_set_updated_at
  before update on public.budgets
  for each row execute procedure public.set_updated_at();

drop trigger if exists saved_analysis_views_set_updated_at on public.saved_analysis_views;
create trigger saved_analysis_views_set_updated_at
  before update on public.saved_analysis_views
  for each row execute procedure public.set_updated_at();

create index if not exists budgets_environment_period_idx
  on public.budgets(environment_id, starts_on desc);
create index if not exists transactions_environment_date_idx
  on public.financial_transactions(environment_id, occurred_on desc);
create index if not exists transactions_category_date_idx
  on public.financial_transactions(category, occurred_on desc);
create index if not exists transactions_beneficiary_date_idx
  on public.financial_transactions(beneficiary, occurred_on desc);

create or replace function public.cuanta_analysis_summary(
  target_environment uuid,
  date_from date,
  date_to date
)
returns table (
  income_cents bigint,
  expense_cents bigint,
  net_cents bigint,
  transfer_cents bigint,
  transaction_count bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    coalesce(sum(case when kind = 'income' then amount_cents else 0 end), 0)::bigint,
    coalesce(sum(case when kind = 'expense' then amount_cents else 0 end), 0)::bigint,
    coalesce(sum(case when kind = 'income' then amount_cents when kind = 'expense' then -amount_cents else 0 end), 0)::bigint,
    coalesce(sum(case when kind = 'transfer' then amount_cents else 0 end), 0)::bigint,
    count(*)::bigint
  from public.financial_transactions
  where environment_id = target_environment
    and occurred_on between date_from and date_to
    and public.is_environment_member(environment_id);
$$;

create or replace function public.cuanta_analysis_breakdown(
  target_environment uuid,
  date_from date,
  date_to date,
  group_by_field text default 'category'
)
returns table (label text, amount_cents bigint, transaction_count bigint)
language sql
stable
security invoker
set search_path = public
as $$
  select
    case group_by_field
      when 'beneficiary' then coalesce(nullif(trim(beneficiary), ''), 'Sin beneficiario')
      when 'payment_method' then coalesce(payment_method::text, 'Sin metodo')
      else coalesce(nullif(trim(category), ''), 'Sin categoria')
    end as label,
    sum(case when kind = 'expense' then amount_cents else 0 end)::bigint,
    count(*)::bigint
  from public.financial_transactions
  where environment_id = target_environment
    and occurred_on between date_from and date_to
    and public.is_environment_member(environment_id)
  group by 1
  order by 2 desc;
$$;

grant execute on function public.cuanta_analysis_summary(uuid, date, date) to authenticated;
grant execute on function public.cuanta_analysis_breakdown(uuid, date, date, text) to authenticated;
