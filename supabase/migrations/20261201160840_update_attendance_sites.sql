begin;

alter table public.attendance_records
  drop constraint if exists attendance_records_site_check;

alter table public.attendance_records
  add constraint attendance_records_site_check
  check (site in (
    'Bogotá - Carrera 3 No. 18-32, Oficina Principal',
    'Bogotá - Calle 57 No. 8-69 Local 46-48 y 50, Sede Chapinero',
    'Barranquilla - Calle 70 No. 53-74, oficina 301A, piso 3, Edificio Centro Financiero',
    'Bucaramanga - Carrera 29 No. 45-45, oficina 703',
    'Cali - Calle 13A No. 100-35, local 4, Edificio Torre Empresarial',
    'Medellín - Calle 52 No. 47-42, oficina 1002',
    'Cartagena - Carrera 32 No. 9-45, oficina 901 y 902, edificio Banco del Estado',
    'Sincelejo - Calle 23 No. 19 - 18',
    'Montería - Calle 31 No. 4-47 - Piso 5',
    'Bogotá (Sede principal) - Carrera 3 No. 18-32',
    'Barranquilla - Calle 70 # 53-74, Piso 3',
    'Cartagena - Carrera 32 No. 9-35 / 9-45',
    'Montería - Calle 31 No. 4-47, Piso 5',
    'Riohacha - Calle 3 # 6-11',
    'Santa Marta - Carrera 3 No. 14-16, Local 102',
    'Sincelejo (Centro) - Calle 23 No. 19-18',
    'Sincelejo (CECAR) - Carretera Troncal de Occidente, km 1, vía Corozal, CECAR Bloque A',
    'San Andrés - Carrera 3A # 3-12'
  ));

commit;
