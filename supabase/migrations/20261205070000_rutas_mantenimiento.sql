-- =============================================================================
-- Rutas de mantenimiento por zonas · FASE 2 (docs/DISENO_RUTAS_MANTENIMIENTO.md §7)
-- =============================================================================
-- SOLO ADITIVA:
--   1) Técnico habitual opcional por zona (service_zones.technician_user_id).
--   2) Parámetros del planificador por empresa (company_settings.rutas_mant_*).
--   3) Propuestas de ruta (borrador → aplicada → deshecha / descartada) y una
--      fila por visita con la foto previa para controlar cambios y «Deshacer».
--
-- Decisiones de Mario (2026-12-04): ventana 45 días antes / 30 después del
-- vencimiento; capacidad por jornada (horas) con duración de la visita y
-- desplazamientos estimados; reparto por carga; las visitas quedan «Por
-- confirmar» hasta que confirma el cliente.
--
-- RLS: igual que service_zones, solo superadministrador. La aplicación lee y
-- escribe con el cliente admin filtrando SIEMPRE por company_id.
-- =============================================================================

-- 1) Técnico habitual de la zona (opcional; preferido, no exclusivo).
alter table public.service_zones
  add column if not exists technician_user_id uuid references auth.users(id) on delete set null;

comment on column public.service_zones.technician_user_id is
  'Técnico habitual de la zona para el planificador de rutas de mantenimiento. Opcional: si no tiene hueco, se reparte por carga.';

-- 2) Parámetros del planificador (valores por defecto de la propuesta).
alter table public.company_settings
  add column if not exists rutas_mant_adelanto_dias    int not null default 45,
  add column if not exists rutas_mant_retraso_dias     int not null default 30,
  add column if not exists rutas_mant_jornada_min      int not null default 480,
  add column if not exists rutas_mant_minutos_visita   int not null default 40,
  add column if not exists rutas_mant_velocidad_kmh    int not null default 40,
  add column if not exists rutas_mant_factor_carretera numeric(4,2) not null default 1.30;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'company_settings_rutas_mant_rangos') then
    alter table public.company_settings
      add constraint company_settings_rutas_mant_rangos check (
        rutas_mant_adelanto_dias between 0 and 180
        and rutas_mant_retraso_dias between 0 and 180
        and rutas_mant_jornada_min between 60 and 900
        and rutas_mant_minutos_visita between 5 and 480
        and rutas_mant_velocidad_kmh between 5 and 120
        and rutas_mant_factor_carretera between 1.00 and 3.00
      );
  end if;
end $$;

comment on column public.company_settings.rutas_mant_adelanto_dias is
  'Planificador de rutas: días que se puede ADELANTAR un mantenimiento respecto a su vencimiento.';
comment on column public.company_settings.rutas_mant_retraso_dias is
  'Planificador de rutas: días que se puede RETRASAR un mantenimiento respecto a su vencimiento.';
comment on column public.company_settings.rutas_mant_jornada_min is
  'Planificador de rutas: minutos de jornada cuando el técnico no tiene horario ni la empresa horario comercial ese día.';
comment on column public.company_settings.rutas_mant_minutos_visita is
  'Planificador de rutas: minutos de una visita de mantenimiento (primera máquina de la parada).';
comment on column public.company_settings.rutas_mant_velocidad_kmh is
  'Planificador de rutas: velocidad media para estimar desplazamientos.';
comment on column public.company_settings.rutas_mant_factor_carretera is
  'Planificador de rutas: factor que pasa la distancia en línea recta a distancia por carretera.';

-- 3) Propuestas.
create table if not exists public.rutas_mant_propuestas (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id) on delete cascade,
  periodo_desde date not null,
  periodo_hasta date not null,          -- exclusiva
  estado        text not null default 'borrador'
                check (estado in ('borrador','aplicada','deshecha','descartada')),
  parametros    jsonb not null default '{}'::jsonb,
  creada_por    uuid references auth.users(id) on delete set null,
  aplicada_por  uuid references auth.users(id) on delete set null,
  aplicada_at   timestamptz,
  deshecha_por  uuid references auth.users(id) on delete set null,
  deshecha_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists idx_rutas_mant_propuestas_company
  on public.rutas_mant_propuestas(company_id, estado, created_at desc);

-- Una sola propuesta en borrador por empresa (dos personas no se pisan).
create unique index if not exists uq_rutas_mant_propuestas_borrador
  on public.rutas_mant_propuestas(company_id) where estado = 'borrador';

drop trigger if exists trg_rutas_mant_propuestas_updated on public.rutas_mant_propuestas;
create trigger trg_rutas_mant_propuestas_updated
  before update on public.rutas_mant_propuestas
  for each row execute function app.set_updated_at();

-- Una fila por visita. Las visitas de una misma parada comparten parada_clave.
create table if not exists public.rutas_mant_paradas (
  id                     uuid primary key default gen_random_uuid(),
  company_id             uuid not null references public.companies(id) on delete cascade,
  propuesta_id           uuid not null references public.rutas_mant_propuestas(id) on delete cascade,
  maintenance_job_id     uuid not null references public.maintenance_jobs(id) on delete cascade,
  parada_clave           text not null,
  customer_id            uuid,
  address_id             uuid,
  service_zone_id        uuid references public.service_zones(id) on delete set null,
  grupo_nombre           text,
  cp                     text,
  municipio_clave        text,
  -- Punto usado para ordenar (real o aproximado por CP). NO se copia a addresses.
  lat                    double precision,
  lng                    double precision,
  aproximada             boolean not null default false,
  vencimiento            date not null,
  technician_user_id     uuid references auth.users(id) on delete set null,
  fecha                  date,              -- null = «No cabe» o quitada
  franja                 text check (franja in ('manana','tarde')),
  orden                  int,
  km_desde_anterior      numeric(7,2),
  minutos_desplazamiento int,
  fijada                 boolean not null default false,
  excluida               boolean not null default false,
  fecha_fija             boolean not null default false,  -- confirmada o elegida por el cliente
  motivo                 text,
  -- Foto de la visita al calcular: control de cambios y «Deshacer».
  scheduled_at_previo    timestamptz,
  technician_previo      uuid,
  status_previo          text,
  -- Lo que escribió «Aplicar».
  resultado              text check (resultado in ('aplicada','saltada','deshecha','no_deshecha')),
  scheduled_at_aplicado  timestamptz,
  technician_aplicado    uuid,
  aplicada_at            timestamptz,
  created_at             timestamptz not null default now(),
  unique (propuesta_id, maintenance_job_id)
);

create index if not exists idx_rutas_mant_paradas_propuesta
  on public.rutas_mant_paradas(propuesta_id, fecha, technician_user_id);
create index if not exists idx_rutas_mant_paradas_company
  on public.rutas_mant_paradas(company_id, propuesta_id);

alter table public.rutas_mant_propuestas enable row level security;
alter table public.rutas_mant_paradas    enable row level security;

drop policy if exists rutas_mant_propuestas_super on public.rutas_mant_propuestas;
create policy rutas_mant_propuestas_super on public.rutas_mant_propuestas
  for all to authenticated
  using (app.is_superadmin()) with check (app.is_superadmin());

drop policy if exists rutas_mant_paradas_super on public.rutas_mant_paradas;
create policy rutas_mant_paradas_super on public.rutas_mant_paradas
  for all to authenticated
  using (app.is_superadmin()) with check (app.is_superadmin());

comment on table public.rutas_mant_propuestas is
  'Propuestas del planificador de rutas de mantenimiento (fase 2). Se aplican y se deshacen desde /mantenimientos/rutas/propuesta.';
comment on table public.rutas_mant_paradas is
  'Una fila por visita de una propuesta de ruta: día, técnico, orden y la foto previa de la visita para aplicar y deshacer.';

notify pgrst, 'reload schema';
