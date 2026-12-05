-- =============================================================================
-- Firma a distancia · FASES 1 y 2 (docs/DISENO_FIRMA_REMOTA.md §6, §7 y §14)
-- =============================================================================
-- SOLO ADITIVA (la única relajación es `token` → admite nulo):
--   1) contract_remote_signatures pasa a ser el «sobre de firma»: código,
--      estado, token guardado como hash (y cifrado para recordatorios),
--      evidencias (dispositivo, red, ubicación), documento presentado y
--      documento final congelados con su SHA-256 y hash de la cadena.
--   2) firma_eventos: pista de auditoría append-only con hash encadenado.
--      Un trigger rechaza UPDATE y DELETE (también al rol de servicio); solo
--      deja pasar el borrado en cascada (empresa o contrato borrados).
--   3) firma_otp: códigos de un solo uso por correo (hash, caducidad y
--      contador de intentos EN BASE DE DATOS).
--   4) firma_sesiones: sesión de firma de 60 min tras validar el código
--      (la cookie lleva el valor; la base de datos, su hash).
--   5) Bucket privado `firma-documentos` para los PDF congelados.
--   6) RLS: authenticated pasa a solo SELECT en contract_remote_signatures;
--      las tablas nuevas no tienen ninguna política (todo por servidor).
--
-- ORDEN: aplicar ANTES de desplegar el código de las fases 1 y 2 (la página
-- pública busca el sobre por token_hash).
-- =============================================================================

-- 1) El sobre ----------------------------------------------------------------
alter table public.contract_remote_signatures
  alter column token drop not null;

alter table public.contract_remote_signatures
  add column if not exists codigo                       text,
  add column if not exists estado                       text not null default 'enviado',
  add column if not exists token_hash                   text,
  add column if not exists token_cifrado                text,
  add column if not exists verificado_email_at          timestamptz,
  add column if not exists documento_presentado_id      uuid references public.documents(id) on delete set null,
  add column if not exists documento_presentado_sha256  text,
  add column if not exists documento_final_id           uuid references public.documents(id) on delete set null,
  add column if not exists documento_final_sha256       text,
  add column if not exists cadena_sha256                text,
  add column if not exists geo_estado                   text,
  add column if not exists geo_lat                      double precision,
  add column if not exists geo_lng                      double precision,
  add column if not exists geo_precision_m              numeric(10,1),
  add column if not exists geo_leida_at                 timestamptz,
  add column if not exists geo_motivo                   text,
  add column if not exists ip_ciudad                    text,
  add column if not exists ip_pais                      text,
  add column if not exists dispositivo                  jsonb,
  add column if not exists firmante                     jsonb,
  add column if not exists recordatorios_enviados       smallint not null default 0,
  add column if not exists ultimo_recordatorio_at       timestamptz,
  add column if not exists anulado_por                  uuid references auth.users(id) on delete set null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'crs_estado_valido') then
    alter table public.contract_remote_signatures
      add constraint crs_estado_valido check (
        estado in ('enviado', 'abierto', 'verificado', 'firmado', 'caducado', 'anulado')
      );
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crs_geo_estado_valido') then
    alter table public.contract_remote_signatures
      add constraint crs_geo_estado_valido check (
        geo_estado is null
        or geo_estado in ('obtenida', 'denegada', 'no_disponible', 'tiempo_agotado')
      );
  end if;
end $$;

create unique index if not exists uq_crs_token_hash
  on public.contract_remote_signatures(token_hash) where token_hash is not null;
create unique index if not exists uq_crs_codigo
  on public.contract_remote_signatures(company_id, codigo) where codigo is not null;
create index if not exists idx_crs_pendientes
  on public.contract_remote_signatures(expires_at)
  where signed_at is null and cancelled_at is null;

-- Estado de las filas antiguas (en producción, 2026-12-05: 1 fila, ninguna viva).
update public.contract_remote_signatures
   set estado = case
     when signed_at is not null then 'firmado'
     when cancelled_at is not null then 'anulado'
     when expires_at <= now() then 'caducado'
     when opened_at is not null then 'abierto'
     else 'enviado'
   end
 where estado = 'enviado';

comment on column public.contract_remote_signatures.token_hash is
  'SHA-256 (hex) del token del enlace. Los sobres nuevos NO guardan el token en claro (token = null).';
comment on column public.contract_remote_signatures.token_cifrado is
  'Token cifrado con AES-256-GCM (ENCRYPTION_KEY) para poder mandar recordatorios y «Copiar enlace». Nunca en claro.';
comment on column public.contract_remote_signatures.documento_presentado_sha256 is
  'SHA-256 del PDF que se enseñó al firmante (congelado en Storage, bucket firma-documentos).';
comment on column public.contract_remote_signatures.documento_final_sha256 is
  'SHA-256 del PDF final firmado (presentado + hoja de firma + certificado de evidencias). Va en el correo y en la ficha.';
comment on column public.contract_remote_signatures.cadena_sha256 is
  'Último hash de firma_eventos impreso en el certificado del documento final.';

-- 2) Pista de auditoría -------------------------------------------------------
create table if not exists public.firma_eventos (
  id             bigint generated always as identity primary key,
  company_id     uuid not null references public.companies(id) on delete cascade,
  sobre_id       uuid not null references public.contract_remote_signatures(id) on delete cascade,
  tipo           text not null,
  ocurrido_at    timestamptz not null default now(),
  actor          text not null check (actor in ('sistema', 'empresa', 'firmante')),
  actor_user_id  uuid references auth.users(id) on delete set null,
  ip             text,
  user_agent     text,
  datos          jsonb not null default '{}'::jsonb,
  hash_anterior  text,
  hash           text not null
);

create index if not exists idx_firma_eventos_sobre on public.firma_eventos(sobre_id, id);
create index if not exists idx_firma_eventos_company on public.firma_eventos(company_id, ocurrido_at desc);
-- Una sola continuación por eslabón: si dos inserciones concurrentes parten del
-- mismo hash anterior, una falla y el servidor reintenta (la cadena no se bifurca).
create unique index if not exists uq_firma_eventos_eslabon
  on public.firma_eventos(sobre_id, coalesce(hash_anterior, ''));

comment on table public.firma_eventos is
  'Pista de auditoría de la firma a distancia. Solo inserciones; hash = SHA-256(hash_anterior + JSON canónico del evento). Sin UPDATE ni DELETE.';

create or replace function public.firma_eventos_inmutable()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Solo se deja borrar en cascada (empresa o contrato eliminados): el borrado
  -- en cascada llega desde el trigger de la clave ajena (profundidad > 1).
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return old;
  end if;
  raise exception 'firma_eventos es de solo inserción (% no permitido)', tg_op;
end;
$$;

drop trigger if exists trg_firma_eventos_inmutable on public.firma_eventos;
create trigger trg_firma_eventos_inmutable
  before update or delete on public.firma_eventos
  for each row execute function public.firma_eventos_inmutable();

-- 3) Códigos OTP --------------------------------------------------------------
create table if not exists public.firma_otp (
  id                   uuid primary key default gen_random_uuid(),
  company_id           uuid not null references public.companies(id) on delete cascade,
  sobre_id             uuid not null references public.contract_remote_signatures(id) on delete cascade,
  canal                text not null default 'email' check (canal in ('email')),
  destino_enmascarado  text,
  codigo_hash          text not null,
  expira_at            timestamptz not null,
  intentos             smallint not null default 0,
  usado_at             timestamptz,
  ip                   text,
  creado_at            timestamptz not null default now()
);

create index if not exists idx_firma_otp_sobre on public.firma_otp(sobre_id, creado_at desc);

comment on table public.firma_otp is
  'Códigos de un solo uso de la firma a distancia. Solo el hash (HMAC). Máx. 5 intentos por código y 5 códigos por hora y sobre.';

-- 4) Sesiones de firma --------------------------------------------------------
create table if not exists public.firma_sesiones (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id) on delete cascade,
  sobre_id     uuid not null references public.contract_remote_signatures(id) on delete cascade,
  sesion_hash  text not null unique,
  expira_at    timestamptz not null,
  revocada_at  timestamptz,
  ip           text,
  user_agent   text,
  creado_at    timestamptz not null default now()
);

create index if not exists idx_firma_sesiones_sobre on public.firma_sesiones(sobre_id);

comment on table public.firma_sesiones is
  'Sesión de firma (60 min) abierta al validar el código. La cookie httpOnly lleva el valor; aquí solo su SHA-256.';

-- 5) RLS ----------------------------------------------------------------------
alter table public.firma_eventos  enable row level security;
alter table public.firma_otp      enable row level security;
alter table public.firma_sesiones enable row level security;
-- Sin políticas: authenticated y anon no ven ni escriben nada. Todo pasa por
-- acciones del servidor con el cliente de servicio y company_id explícito.
revoke all on public.firma_eventos  from authenticated, anon;
revoke all on public.firma_otp      from authenticated, anon;
revoke all on public.firma_sesiones from authenticated, anon;

-- contract_remote_signatures: la escritura ya se hace solo por servidor
-- (remote-sign-actions.ts y contracts/actions.ts usan el cliente admin).
drop policy if exists crs_tenant on public.contract_remote_signatures;
drop policy if exists crs_tenant_select on public.contract_remote_signatures;
create policy crs_tenant_select on public.contract_remote_signatures
  for select to authenticated
  using (company_id = app.current_company_id());
revoke insert, update, delete, truncate, trigger, references
  on public.contract_remote_signatures from authenticated, anon;

-- 6) Bucket privado para los PDF congelados -----------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('firma-documentos', 'firma-documentos', false, 20971520, array['application/pdf'])
on conflict (id) do nothing;

notify pgrst, 'reload schema';
