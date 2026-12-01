create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (username = lower(username) and username ~ '^[a-z0-9._-]{3,30}$'),
  full_name text not null check (char_length(full_name) between 2 and 100),
  role text not null check (role in ('asesor', 'admin')),
  active boolean not null default true,
  must_change_password boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.attendance_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id),
  site text not null check (site in (
    'Bogotá - Carrera 3 No. 18-32, Oficina Principal',
    'Bogotá - Calle 57 No. 8-69 Local 46-48 y 50, Sede Chapinero',
    'Barranquilla - Calle 70 No. 53-74, oficina 301A, piso 3, Edificio Centro Financiero',
    'Bucaramanga - Carrera 29 No. 45-45, oficina 703',
    'Cali - Calle 13A No. 100-35, local 4, Edificio Torre Empresarial',
    'Medellín - Calle 52 No. 47-42, oficina 1002',
    'Cartagena - Carrera 32 No. 9-45, oficina 901 y 902, edificio Banco del Estado',
    'Sincelejo - Calle 23 No. 19 - 18',
    'Montería - Calle 31 No. 4-47 - Piso 5'
  )),
  action text not null check (action in ('Entrada', 'Salida')),
  created_at timestamptz not null default now(),
  latitude double precision,
  longitude double precision,
  accuracy double precision,
  location_status text not null check (location_status in ('Registrada', 'No disponible')),
  constraint attendance_location_valid check (
    (
      location_status = 'Registrada'
      and latitude between -90 and 90
      and longitude between -180 and 180
      and accuracy >= 0
    )
    or (
      location_status = 'No disponible'
      and latitude is null
      and longitude is null
      and accuracy is null
    )
  )
);

create index if not exists attendance_records_user_created_idx
  on public.attendance_records (user_id, created_at desc);
create index if not exists attendance_records_created_idx
  on public.attendance_records (created_at desc);

create or replace function public.current_profile_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role
  from public.profiles
  where id = (select auth.uid())
    and active = true
    and must_change_password = false
  limit 1
$$;

create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and active = true
      and must_change_password = false
  )
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and role = 'admin'
      and active = true
      and must_change_password = false
  )
$$;

create or replace function public.set_attendance_timestamp()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  attendance_day date;
begin
  new.created_at = now();
  attendance_day := (new.created_at at time zone 'America/Bogota')::date;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(new.user_id::text),
    pg_catalog.hashtext(new.action || ':' || attendance_day::text)
  );
  if exists (
    select 1
    from public.attendance_records
    where user_id = new.user_id
      and action = new.action
      and (created_at at time zone 'America/Bogota')::date = attendance_day
  ) then
    raise exception 'Ya registraste % para hoy.', lower(new.action)
      using errcode = '23505';
  end if;
  return new;
end
$$;

drop trigger if exists attendance_server_timestamp on public.attendance_records;
create trigger attendance_server_timestamp
before insert on public.attendance_records
for each row execute function public.set_attendance_timestamp();

alter table public.profiles enable row level security;
alter table public.attendance_records enable row level security;

drop policy if exists "profiles_read_self_or_admin" on public.profiles;
create policy "profiles_read_self_or_admin"
on public.profiles for select
to authenticated
using (id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists "attendance_read_self_or_admin" on public.attendance_records;
create policy "attendance_read_self_or_admin"
on public.attendance_records for select
to authenticated
using (
  (select public.is_active_user())
  and (
    user_id = (select auth.uid())
    or (select public.is_admin())
  )
);

drop policy if exists "advisors_insert_own_attendance" on public.attendance_records;
create policy "advisors_insert_own_attendance"
on public.attendance_records for insert
to authenticated
with check (
  user_id = (select auth.uid())
  and (select public.current_profile_role()) = 'asesor'
);

revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant select, insert, update on public.profiles to service_role;
revoke all on public.attendance_records from anon, authenticated;
grant select, insert on public.attendance_records to authenticated;
revoke all on function public.current_profile_role() from public, anon;
revoke all on function public.is_active_user() from public, anon;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.current_profile_role() to authenticated;
grant execute on function public.is_active_user() to authenticated;
grant execute on function public.is_admin() to authenticated;
