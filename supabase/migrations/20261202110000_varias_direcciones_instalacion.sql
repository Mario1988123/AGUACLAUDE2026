-- =============================================================================
-- 20261202110000_varias_direcciones_instalacion.sql
--
-- Varias direcciones (fase 14, bloque B de
-- docs/PLAN_DOMICILIACION_DIRECCIONES_ANEXO.md, con las respuestas de Mario
-- del 2026-12-02). Aditiva e idempotente: solo añade columnas nulas y un
-- índice único parcial. No toca datos, políticas ni triggers.
--
-- 1) contracts.reparto_instalacion: elección 17.2 del asistente.
--    nulo o 'una' = una sola instalación con todos los equipos (lo de siempre);
--    'por_direccion' = al firmar se crea una instalación por dirección.
--    Solo la escribe el asistente con company_settings.extra.multi_direccion.
--
-- 2) contract_payments.contract_item_id: pago por línea (fianza, 1ª cuota,
--    instalación) atado a su línea del contrato. Solo se rellena al generar el
--    contrato cuando alguna línea trae dirección; nulo = pago general (p. ej.
--    «Pago contado»), como siempre. Con él, cada instalación sabe qué cobros
--    son «de esta instalación».
--
-- 3) Red de seguridad de la idempotencia: una sola instalación normal viva
--    por contrato y dirección. Las instalaciones automáticas de siempre no
--    llevan address_id y quedan fuera del índice.
--    ANTES de aplicar, esta consulta debe devolver 0 filas:
--      select contract_id, address_id, count(*) from public.installations
--       where kind = 'normal' and deleted_at is null and status <> 'cancelled'
--         and contract_id is not null and address_id is not null
--       group by 1, 2 having count(*) > 1;
-- =============================================================================

alter table public.contracts
  add column if not exists reparto_instalacion text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'contracts_reparto_instalacion_check'
       and conrelid = 'public.contracts'::regclass
  ) then
    alter table public.contracts
      add constraint contracts_reparto_instalacion_check
      check (reparto_instalacion is null or reparto_instalacion in ('una', 'por_direccion'));
  end if;
end $$;

comment on column public.contracts.reparto_instalacion is
  'Varias direcciones (17.2). Nulo o una = una sola instalación, como siempre; por_direccion = una instalación por dirección al firmar.';

alter table public.contract_payments
  add column if not exists contract_item_id uuid
  references public.contract_items(id) on delete set null;

create index if not exists idx_cp_contract_item
  on public.contract_payments(contract_item_id)
  where contract_item_id is not null;

comment on column public.contract_payments.contract_item_id is
  'Línea del contrato a la que pertenece el pago (solo con direcciones por línea). Nulo = pago general del contrato, como siempre.';

create unique index if not exists uniq_inst_normal_contrato_direccion
  on public.installations(contract_id, address_id)
  where kind = 'normal' and deleted_at is null and status <> 'cancelled'
    and contract_id is not null and address_id is not null;

notify pgrst, 'reload schema';
