-- =====================================================================
-- 2026-12-04 · Paneles y fricciones (E2, G6, A5). SOLO AÑADE: se puede
-- aplicar ANTES del código (el código es tolerante si aún no está).
--
-- 1) registro_acciones_sensibles (G6): quién, cuándo, empresa e IP al
--    exportar datos (CSV, RGPD, correo, comisiones), revelar un IBAN completo
--    y usar «Entrar como». Solo inserta el servidor (service_role); lo leen el
--    admin de SU empresa y el superadmin. No se edita ni se borra desde la app.
-- 2) addresses: geo_intentado_at (A5) para que la cola nocturna no reintente
--    cada noche las mismas direcciones que CartoCiudad no encuentra, y un
--    índice parcial para la cola y la lista «Direcciones sin localizar».
-- =====================================================================

-- 1) Registro de acciones sensibles ------------------------------------------
create table if not exists public.registro_acciones_sensibles (
  id          uuid primary key default gen_random_uuid(),
  -- Empresa afectada (la del usuario; en «Entrar como», la empresa destino).
  company_id  uuid references public.companies(id) on delete cascade,
  -- Quién lo hizo (sin FK: el superadmin puede no tener perfil en la empresa
  -- y el registro tiene que sobrevivir a la baja del usuario).
  user_id     uuid not null,
  accion      text not null check (accion in (
                'exportacion_csv',
                'exportacion_rgpd',
                'exportacion_correo',
                'exportacion_comisiones',
                'iban_revelado',
                'entrar_como'
              )),
  -- Qué en concreto: entidad exportada, filas, cliente, cuenta, destino…
  -- Nunca el dato sensible en sí (ni el IBAN ni el contenido exportado).
  detalle     jsonb not null default '{}'::jsonb,
  ip          text check (ip is null or char_length(ip) <= 64),
  user_agent  text check (user_agent is null or char_length(user_agent) <= 300),
  created_at  timestamptz not null default now()
);

create index if not exists idx_registro_sensible_empresa
  on public.registro_acciones_sensibles (company_id, created_at desc);
create index if not exists idx_registro_sensible_fecha
  on public.registro_acciones_sensibles (created_at desc);

alter table public.registro_acciones_sensibles enable row level security;

drop policy if exists registro_sensible_super on public.registro_acciones_sensibles;
create policy registro_sensible_super on public.registro_acciones_sensibles
  for select to authenticated using (app.is_superadmin());

drop policy if exists registro_sensible_admin on public.registro_acciones_sensibles;
create policy registro_sensible_admin on public.registro_acciones_sensibles
  for select to authenticated
  using (company_id = app.current_company_id() and app.has_role('company_admin'));

-- Solo lectura para la app; escribe únicamente el servidor.
revoke insert, update, delete, truncate on public.registro_acciones_sensibles from authenticated, anon;
grant select on public.registro_acciones_sensibles to authenticated;
grant all on public.registro_acciones_sensibles to service_role;

comment on table public.registro_acciones_sensibles is
  'G6 (2026-12-04): exportaciones, IBAN revelado y «Entrar como». Solo inserta service_role; leen admin de su empresa y superadmin.';

-- 2) Cola de geocodificación ----------------------------------------------------
alter table public.addresses
  add column if not exists geo_intentado_at timestamptz;

comment on column public.addresses.geo_intentado_at is
  'A5 (2026-12-04): último intento automático de geocodificación (cola nocturna). Con geo_source=''none'' marca «no encontrada» y no se reintenta salvo que se edite la dirección.';

create index if not exists idx_addresses_sin_coordenadas
  on public.addresses (company_id, created_at)
  where latitude is null and deleted_at is null;

notify pgrst, 'reload schema';
