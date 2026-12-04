-- =============================================================================
-- Valoración del servicio + reseña + referido (investigación 2026-12-03, B3/B4)
-- y «Me lo quedo» en la bolsa de leads (A4).
--
-- Solo AÑADE (aditiva e idempotente): se puede aplicar ANTES de desplegar el
-- código. El código tolera que no esté aplicada (sin tabla no se pide
-- valoración; sin columna el «Me lo quedo» está apagado).
--
-- Escritura de `valoraciones`: solo el servidor (service_role) — al cerrar el
-- trabajo y desde la página pública /valorar/[token], que valida el token.
-- authenticated solo LEE las de su empresa.
-- =============================================================================

-- 1) Ajustes por empresa ------------------------------------------------------
alter table public.company_settings
  add column if not exists leads_bolsa_autoservicio boolean not null default false;

-- [decide] Activado por defecto (lo pidió Mario); sin URL de Google hasta que
-- la empresa la ponga en Configuración → Valoraciones.
alter table public.company_settings
  add column if not exists valoracion_activa boolean not null default true;

alter table public.company_settings
  add column if not exists google_resenas_url text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'company_settings_google_resenas_url_https'
      and conrelid = 'public.company_settings'::regclass
  ) then
    alter table public.company_settings
      add constraint company_settings_google_resenas_url_https
      check (google_resenas_url is null or google_resenas_url ~ '^https://[^\s]+$');
  end if;
end $$;

-- 2) Valoraciones -------------------------------------------------------------
create table if not exists public.valoraciones (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references public.companies(id) on delete cascade,
  customer_id        uuid not null references public.customers(id) on delete cascade,
  -- Trabajo valorado: una instalación o una visita de mantenimiento.
  tipo_trabajo       text not null check (tipo_trabajo in ('installation', 'maintenance')),
  trabajo_id         uuid not null,
  -- Credencial del enlace público (24 bytes aleatorios en base64url = 192 bits).
  token              text not null,
  expires_at         timestamptz not null,
  envio_estado       text not null default 'pendiente'
                     check (envio_estado in ('pendiente', 'enviada', 'sin_correo', 'sin_consentimiento', 'fallida')),
  envio_error        text,
  enviada_at         timestamptz,
  -- Respuesta del cliente (una sola).
  respondida_at      timestamptz,
  nota               smallint check (nota between 1 and 5),
  comentario         text check (comentario is null or char_length(comentario) <= 2000),
  resena_pulsada_at  timestamptz,
  referidos_creados  smallint not null default 0 check (referidos_creados between 0 and 3),
  aviso_oficina_at   timestamptz,
  created_at         timestamptz not null default now(),
  constraint valoraciones_respuesta_completa
    check ((respondida_at is null) = (nota is null))
);

-- Una sola petición por trabajo (idempotencia del enganche del cierre).
create unique index if not exists uniq_valoraciones_trabajo
  on public.valoraciones (tipo_trabajo, trabajo_id);
create unique index if not exists uniq_valoraciones_token
  on public.valoraciones (token);
create index if not exists idx_valoraciones_cliente
  on public.valoraciones (company_id, customer_id, created_at desc);

alter table public.valoraciones enable row level security;

drop policy if exists valoraciones_super on public.valoraciones;
create policy valoraciones_super on public.valoraciones
  for all to authenticated using (app.is_superadmin()) with check (app.is_superadmin());

drop policy if exists valoraciones_select on public.valoraciones;
create policy valoraciones_select on public.valoraciones
  for select to authenticated
  using (company_id = app.current_company_id());

revoke insert, update, delete on public.valoraciones from authenticated, anon;
grant select on public.valoraciones to authenticated;
grant all on public.valoraciones to service_role;

notify pgrst, 'reload schema';
