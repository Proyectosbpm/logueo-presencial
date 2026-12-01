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
