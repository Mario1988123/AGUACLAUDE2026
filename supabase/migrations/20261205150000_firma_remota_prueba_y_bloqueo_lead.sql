-- =============================================================================
-- Alta a distancia · respuestas de Mario del 2026-12-05 (segunda tanda)
-- =============================================================================
--  1) PRUEBA GRATUITA A DISTANCIA: el cliente rellena sus datos y marca que
--     está conforme con las condiciones de la prueba (sin contrato). La prueba
--     se crea AL CONFIRMAR la oficina, con el flujo de siempre.
--       · contract_remote_signatures.direccion_id: dirección de instalación
--         que dejó el cliente (no hay contrato que la lleve).
--       · contract_remote_signatures.free_trial_id: la prueba creada al
--         confirmar (y la marca de que ya se creó: no se crea dos veces).
--  2) Corregir datos o anular un alta YA FIRMADA (comercial del envío, admin
--     o director) mientras la oficina no haya decidido: no necesita columnas
--     (eventos en la pista, avisos y cancelled_at/anulado_por que ya existen).
--  3) ALTA RECHAZADA: el lead mínimo queda BLOQUEADO. leads no tenía ningún
--     concepto de bloqueo (status = lost/expired se pueden reabrir y siguen
--     trabajándose), así que se añaden columnas propias.
--
-- SOLO ADITIVA: columnas nuevas que admiten nulo, sin tocar datos ni checks.
--
-- ORDEN: aplicar ANTES de desplegar el código. Sin ella, la prueba a distancia
-- falla al guardar los datos (columna direccion_id) y el bloqueo de leads no
-- se guarda; el resto del CRM sigue igual (las lecturas del bloqueo fallan en
-- blando y tratan el lead como no bloqueado).
-- =============================================================================

-- 1) Sobre de alta: prueba gratuita ------------------------------------------
alter table public.contract_remote_signatures
  add column if not exists direccion_id   uuid references public.addresses(id) on delete set null,
  add column if not exists free_trial_id  uuid references public.free_trials(id) on delete set null;

create index if not exists idx_crs_free_trial
  on public.contract_remote_signatures(free_trial_id)
  where free_trial_id is not null;

comment on column public.contract_remote_signatures.direccion_id is
  'Alta a distancia de PRUEBA GRATUITA: dirección de instalación que dejó el cliente al rellenar sus datos (en el alquiler la lleva el contrato).';
comment on column public.contract_remote_signatures.free_trial_id is
  'Alta a distancia de PRUEBA GRATUITA: prueba creada al confirmar la oficina (con el flujo de siempre: por agendar, aviso a quien agenda).';

-- 3) Lead bloqueado tras rechazar la oficina un alta --------------------------
alter table public.leads
  add column if not exists bloqueado_at      timestamptz,
  add column if not exists bloqueado_motivo  text,
  add column if not exists bloqueado_por     uuid references auth.users(id) on delete set null;

create index if not exists idx_leads_bloqueados
  on public.leads(company_id, bloqueado_at desc)
  where bloqueado_at is not null and deleted_at is null;

comment on column public.leads.bloqueado_at is
  'Lead BLOQUEADO (alta a distancia rechazada por la oficina): no se puede trabajar ni enviar nada desde él. Solo admin o director lo desbloquean o lo borran. NULL = no bloqueado.';

notify pgrst, 'reload schema';
