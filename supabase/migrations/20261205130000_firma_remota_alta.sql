-- =============================================================================
-- Firma a distancia · FASES 4, 5 y 6 (docs/DISENO_FIRMA_REMOTA.md §5, §7, §10
-- y respuestas de Mario del 2026-12-05, §14)
-- =============================================================================
-- «Enviar sin lead»: el comercial manda un enlace a un correo; el cliente
-- rellena sus datos y firma; la oficina confirma el alta. Todo detrás del
-- módulo `firma_remota_alta` (opt-in, APAGADO por defecto).
--
-- SOLO ADITIVA. Las dos únicas relajaciones, ambas sin borrar datos:
--   · contract_remote_signatures.contract_id admite nulo (el sobre de alta
--     nace sin contrato: se crea cuando el cliente rellena sus datos). Un
--     check nuevo obliga a que los sobres de siempre (tipo 'contrato') lo
--     sigan llevando.
--   · el check de `estado` del sobre se amplía con los estados nuevos.
--
-- ORDEN: aplicar ANTES de desplegar el código (las pantallas nuevas leen las
-- columnas nuevas). El código de las fases 1–3 sigue funcionando igual con la
-- migración aplicada o sin aplicar.
-- =============================================================================

-- 1) El sobre de alta ---------------------------------------------------------
alter table public.contract_remote_signatures
  alter column contract_id drop not null;

alter table public.contract_remote_signatures
  add column if not exists tipo                  text not null default 'contrato',
  add column if not exists lead_id               uuid references public.leads(id) on delete set null,
  add column if not exists proposal_id           uuid references public.proposals(id) on delete set null,
  add column if not exists customer_id           uuid references public.customers(id) on delete set null,
  add column if not exists telefono_destino      text,
  add column if not exists party_kind_previsto   text,
  add column if not exists plantilla             jsonb not null default '{}'::jsonb,
  add column if not exists condiciones_snapshot  jsonb,
  add column if not exists borrador_cifrado      text,
  add column if not exists datos_guardados_at    timestamptz,
  add column if not exists avisos                jsonb not null default '[]'::jsonb,
  add column if not exists confirmado_at         timestamptz,
  add column if not exists confirmado_por        uuid references auth.users(id) on delete set null,
  add column if not exists rechazado_at          timestamptz,
  add column if not exists rechazado_por         uuid references auth.users(id) on delete set null,
  add column if not exists motivo_rechazo        text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'crs_tipo_valido') then
    alter table public.contract_remote_signatures
      add constraint crs_tipo_valido check (tipo in ('contrato', 'alta'));
  end if;
  -- Los sobres de siempre siguen llevando contrato.
  if not exists (select 1 from pg_constraint where conname = 'crs_contrato_obligatorio') then
    alter table public.contract_remote_signatures
      add constraint crs_contrato_obligatorio check (tipo <> 'contrato' or contract_id is not null);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crs_party_kind_previsto_valido') then
    alter table public.contract_remote_signatures
      add constraint crs_party_kind_previsto_valido check (
        party_kind_previsto is null or party_kind_previsto in ('individual', 'company')
      );
  end if;
end $$;

-- Estados nuevos: borrador (propuesta esperando aprobación, aún sin enviar),
-- datos_completos (el cliente ya rellenó sus datos), confirmado y rechazado
-- (decisión de la oficina). Se amplía el check (superconjunto del anterior).
alter table public.contract_remote_signatures drop constraint if exists crs_estado_valido;
alter table public.contract_remote_signatures
  add constraint crs_estado_valido check (
    estado in (
      'borrador', 'enviado', 'abierto', 'verificado', 'datos_completos',
      'firmado', 'confirmado', 'rechazado', 'caducado', 'anulado'
    )
  );

create index if not exists idx_crs_alta_estado
  on public.contract_remote_signatures(company_id, estado, sent_at desc)
  where tipo = 'alta';
create index if not exists idx_crs_alta_comercial
  on public.contract_remote_signatures(company_id, sent_by_user_id, sent_at desc)
  where tipo = 'alta';
create index if not exists idx_crs_lead
  on public.contract_remote_signatures(lead_id)
  where lead_id is not null;

comment on column public.contract_remote_signatures.tipo is
  '«contrato»: firma a distancia de un contrato ya hecho (fases 1–3). «alta»: el cliente rellena sus datos y firma; la oficina confirma (fases 4–6).';
comment on column public.contract_remote_signatures.condiciones_snapshot is
  'Lo que eligió el comercial al enviar (propuesta, modalidad, equipos, cuota, forma de pago y 1.ª cuota). Para la tarjeta y la pista; el contrato se crea desde la propuesta.';
comment on column public.contract_remote_signatures.borrador_cifrado is
  'Datos que rellenó el cliente (incluido IBAN y DNI), cifrados con AES-256-GCM (ENCRYPTION_KEY). Nunca en claro.';
comment on column public.contract_remote_signatures.avisos is
  'Avisos para la oficina: duplicados (DNI/CIF, correo, teléfono), ubicación no disponible, IBAN pendiente, mandato sin identificador de acreedor…';

-- 2) Contrato pendiente de confirmación ---------------------------------------
-- No se añade valor al enum app.contract_status (§5.4): columna aparte.
alter table public.contracts
  add column if not exists confirmacion_estado  text,
  add column if not exists confirmado_at        timestamptz,
  add column if not exists confirmado_por       uuid references auth.users(id) on delete set null,
  add column if not exists firma_sobre_id       uuid references public.contract_remote_signatures(id) on delete set null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'contracts_confirmacion_estado_valido') then
    alter table public.contracts
      add constraint contracts_confirmacion_estado_valido check (
        confirmacion_estado is null or confirmacion_estado in ('pendiente', 'confirmado', 'rechazado')
      );
  end if;
end $$;

create index if not exists idx_contracts_confirmacion_pendiente
  on public.contracts(company_id, created_at desc)
  where confirmacion_estado = 'pendiente';

comment on column public.contracts.confirmacion_estado is
  'Alta a distancia (módulo firma_remota_alta): pendiente hasta que la oficina confirma; los efectos post-firma (stock, instalación, cartera, puntos) se lanzan al confirmar. NULL = no aplica (contratos de siempre).';

-- 3) Cliente pendiente de confirmación ----------------------------------------
alter table public.customers
  add column if not exists alta_remota_estado    text,
  add column if not exists alta_remota_sobre_id  uuid references public.contract_remote_signatures(id) on delete set null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'customers_alta_remota_estado_valido') then
    alter table public.customers
      add constraint customers_alta_remota_estado_valido check (
        alta_remota_estado is null
        or alta_remota_estado in ('sin_firmar', 'pendiente_confirmacion', 'confirmado', 'rechazado')
      );
  end if;
end $$;

create index if not exists idx_customers_alta_remota
  on public.customers(company_id, alta_remota_estado)
  where alta_remota_estado is not null and deleted_at is null;

comment on column public.customers.alta_remota_estado is
  'Cliente dado de alta por el propio cliente a distancia: sin_firmar → pendiente_confirmacion → confirmado (o rechazado). NULL = cliente normal.';

-- 4) Lead mínimo «Enlace enviado» ---------------------------------------------
alter table public.leads
  add column if not exists alta_remota_sobre_id uuid references public.contract_remote_signatures(id) on delete set null;

create index if not exists idx_leads_alta_remota
  on public.leads(alta_remota_sobre_id)
  where alta_remota_sobre_id is not null;

comment on column public.leads.alta_remota_sobre_id is
  'Lead mínimo creado al enviar el enlace de alta a distancia («Enlace enviado»). Al confirmar la oficina se cierra como convertido y desaparece de las listas.';

-- 5) Foto del DNI (solo si la plantilla lo pide; apagado por defecto) ----------
-- Se guarda CIFRADA en la aplicación: el fichero que llega a Storage no es una
-- imagen sino el texto cifrado (application/octet-stream).
update storage.buckets
   set allowed_mime_types = array['application/pdf', 'application/octet-stream']
 where id = 'firma-documentos'
   and not ('application/octet-stream' = any(coalesce(allowed_mime_types, array[]::text[])));

-- 6) Módulo opt-in -------------------------------------------------------------
insert into public.modules_catalog (key, label_es, description_es, icon, default_active, is_core, is_parked, sort_order)
values (
  'firma_remota_alta',
  'Alta a distancia',
  'El comercial envía un enlace a un correo; el cliente rellena sus datos, firma el contrato de alquiler con evidencias y la oficina confirma el alta. Solo alquileres.',
  'send',
  false,
  false,
  false,
  77
)
on conflict (key) do update set
  label_es       = excluded.label_es,
  description_es = excluded.description_es,
  icon           = excluded.icon,
  sort_order     = excluded.sort_order;

notify pgrst, 'reload schema';
