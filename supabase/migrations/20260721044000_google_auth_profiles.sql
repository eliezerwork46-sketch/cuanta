-- Completa el perfil de cada identidad creada por correo o por OAuth.
-- auth.users sigue siendo la fuente privada y oficial de autenticacion.

alter table public.profiles
  add column if not exists email text,
  add column if not exists auth_provider text not null default 'email',
  add column if not exists avatar_url text;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name, email, auth_provider, avatar_url)
  values (
    new.id,
    coalesce(
      new.raw_user_meta_data ->> 'full_name',
      new.raw_user_meta_data ->> 'name',
      split_part(coalesce(new.email, ''), '@', 1)
    ),
    new.email,
    coalesce(new.raw_app_meta_data ->> 'provider', 'email'),
    coalesce(
      new.raw_user_meta_data ->> 'avatar_url',
      new.raw_user_meta_data ->> 'picture'
    )
  )
  on conflict (id) do update set
    display_name = excluded.display_name,
    email = excluded.email,
    auth_provider = excluded.auth_provider,
    avatar_url = excluded.avatar_url,
    updated_at = now();

  return new;
end;
$$;

update public.profiles as profile
set
  email = auth_user.email,
  auth_provider = coalesce(auth_user.raw_app_meta_data ->> 'provider', 'email'),
  avatar_url = coalesce(
    auth_user.raw_user_meta_data ->> 'avatar_url',
    auth_user.raw_user_meta_data ->> 'picture'
  ),
  updated_at = now()
from auth.users as auth_user
where profile.id = auth_user.id;

revoke all on public.profiles from anon;
grant select, update on public.profiles to authenticated;
