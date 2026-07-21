-- Estado remoto por usuario para la interfaz actual y correccion de la vista de saldos.

create table if not exists public.app_states (
  user_id uuid primary key references auth.users(id) on delete cascade,
  state jsonb not null default '{}'::jsonb check (jsonb_typeof(state) = 'object'),
  updated_at timestamptz not null default now()
);

alter table public.app_states enable row level security;

drop policy if exists "Users read their Cuanta state" on public.app_states;
drop policy if exists "Users create their Cuanta state" on public.app_states;
drop policy if exists "Users update their Cuanta state" on public.app_states;
drop policy if exists "Users delete their Cuanta state" on public.app_states;

create policy "Users read their Cuanta state" on public.app_states
  for select to authenticated using (user_id = auth.uid());
create policy "Users create their Cuanta state" on public.app_states
  for insert to authenticated with check (user_id = auth.uid());
create policy "Users update their Cuanta state" on public.app_states
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "Users delete their Cuanta state" on public.app_states
  for delete to authenticated using (user_id = auth.uid());

grant select, insert, update, delete on public.app_states to authenticated;

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists app_states_set_updated_at on public.app_states;
create trigger app_states_set_updated_at before update on public.app_states
  for each row execute procedure public.set_updated_at();

alter view if exists public.account_balances set (security_invoker = true);
