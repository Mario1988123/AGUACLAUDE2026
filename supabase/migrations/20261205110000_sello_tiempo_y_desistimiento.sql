-- =============================================================================
-- Firma a distancia · fase 3 (sello de tiempo RFC 3161 gratuito) y
-- desistimiento editable por empresa (respuestas P3 y P9 de Mario, 2026-12-05).
--
-- SOLO ADITIVA. El código tolera que aún no esté aplicada (la firma no se
-- bloquea y el PDF usa el texto de desistimiento por defecto), pero hasta
-- aplicarla no se guardan sellos ni se puede editar el desistimiento.
-- =============================================================================

-- 1) Sellos de tiempo ----------------------------------------------------------
-- Uno por (sobre, huella). La huella es el SHA-256 del documento FINAL (H1).
-- El token es la respuesta RFC 3161 completa (TimeStampResp, DER) en base64:
-- se descarga como .tsr y se valida con `openssl ts -verify`.
create table if not exists public.firma_sellos_tiempo (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references public.companies(id) on delete cascade,
  sobre_id           uuid not null references public.contract_remote_signatures(id) on delete cascade,
  huella_sha256      text not null,
  estado             text not null default 'pendiente',
  tsa_nombre         text,
  tsa_url            text,
  tsr_der_b64        text,
  numero_serie       text,
  sellado_at         timestamptz,
  politica_oid       text,
  intentos           smallint not null default 0,
  ultimo_intento_at  timestamptz,
  ultimo_error       text,
  creado_at          timestamptz not null default now(),
  constraint fst_estado_valido check (estado in ('pendiente', 'sellado', 'fallido')),
  constraint fst_huella_formato check (huella_sha256 ~ '^[0-9a-f]{64}$'),
  constraint fst_sellado_completo check (
    estado <> 'sellado' or (tsr_der_b64 is not null and sellado_at is not null)
  )
);

create unique index if not exists uq_fst_sobre_huella
  on public.firma_sellos_tiempo(sobre_id, huella_sha256);
create index if not exists idx_fst_pendientes
  on public.firma_sellos_tiempo(company_id, ultimo_intento_at)
  where estado = 'pendiente';
create index if not exists idx_fst_huella
  on public.firma_sellos_tiempo(huella_sha256);

comment on table public.firma_sellos_tiempo is
  'Sello de tiempo RFC 3161 (TSA gratuita no cualificada, p. ej. FreeTSA) sobre el SHA-256 del documento final firmado a distancia. Solo servidor.';

alter table public.firma_sellos_tiempo enable row level security;
-- Sin políticas: solo el servidor (cliente de servicio, company_id explícito).
revoke all on public.firma_sellos_tiempo from authenticated, anon;

-- Sobres ya sellados antes de esta fase: quedan pendientes y el cron horario
-- les pide el sello (no se toca su documento final).
insert into public.firma_sellos_tiempo (company_id, sobre_id, huella_sha256)
select company_id, id, documento_final_sha256
  from public.contract_remote_signatures
 where documento_final_sha256 is not null
   and documento_final_sha256 ~ '^[0-9a-f]{64}$'
on conflict (sobre_id, huella_sha256) do nothing;

-- Verificación pública por huella (/verificar/huella).
create index if not exists idx_crs_documento_final_sha256
  on public.contract_remote_signatures(documento_final_sha256)
  where documento_final_sha256 is not null;
create index if not exists idx_crs_documento_presentado_sha256
  on public.contract_remote_signatures(documento_presentado_sha256)
  where documento_presentado_sha256 is not null;
-- Verificación pública por código (/verificar/[codigo]): el índice único
-- existente es (company_id, codigo); este sirve la búsqueda sin empresa.
create index if not exists idx_crs_codigo
  on public.contract_remote_signatures(codigo)
  where codigo is not null;

-- 2) Desistimiento editable por empresa ----------------------------------------
-- NULL = texto por defecto del código (anexo B del TRLGDCU, 14 días).
alter table public.company_settings
  add column if not exists desistimiento_informacion    text,
  add column if not exists desistimiento_formulario     text,
  add column if not exists desistimiento_actualizado_at timestamptz;

comment on column public.company_settings.desistimiento_informacion is
  'Información sobre el derecho de desistimiento que se añade SIEMPRE al PDF del contrato. NULL = texto por defecto.';
comment on column public.company_settings.desistimiento_formulario is
  'Modelo de formulario de desistimiento que se añade SIEMPRE al PDF del contrato. NULL = texto por defecto.';

notify pgrst, 'reload schema';
