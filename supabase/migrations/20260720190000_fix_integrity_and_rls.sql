-- Corrige integridad y permisos en proyectos que ya ejecutaron la migracion inicial.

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

drop trigger if exists environment_must_keep_an_owner on public.environment_members;
create trigger environment_must_keep_an_owner
  before delete or update of role, environment_id, user_id on public.environment_members
  for each row execute procedure public.protect_last_environment_owner();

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

drop trigger if exists transactions_are_consistent on public.financial_transactions;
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

drop trigger if exists posted_schedules_remain_consistent on public.scheduled_transactions;
create trigger posted_schedules_remain_consistent
  before update of account_id, kind, amount_cents on public.scheduled_transactions
  for each row execute procedure public.prevent_posted_schedule_mismatch();

drop policy if exists "Members view schedule occurrences" on public.scheduled_occurrences;
drop policy if exists "Members manage schedule occurrences" on public.scheduled_occurrences;
create policy "Members manage schedule occurrences" on public.scheduled_occurrences
  for all
  using (public.is_environment_member(public.schedule_environment(schedule_id)))
  with check (public.is_environment_member(public.schedule_environment(schedule_id)));
