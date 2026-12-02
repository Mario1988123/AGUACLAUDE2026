-- =============================================================================
-- 20261202130000_mantenimiento_por_maquina.sql
--
-- Mantenimiento POR MÁQUINA en los contratos nuevos (decisiones de Mario del
-- 2026-12-02). Aditiva e idempotente: solo añade columnas nulas, CHECKs e
-- índices. No toca datos, políticas ni triggers.
--
-- 1) contract_items: condiciones de mantenimiento de cada línea, copiadas de
--    proposal_items al crear el contrato. NULL en todas las líneas = contrato
--    de siempre (camino por contrato). Un contrato con alguna línea con
--    maintenance_included NO nulo va por el camino «por máquina».
--
-- 2) customer_equipment: las mismas condiciones en la máquina, copiadas de su
--    línea al instalarla, y el vínculo con la línea (contract_item_id).
--    mant_periodicidad_meses nulo = la máquina no tiene serie propia.
--    No toca mant_incluidos_n (regla «EMPEZAR A PAGAR»), que sigue a mano.
--
-- 3) maintenance_jobs: visita extra (preventivo / correctivo) con motivo y
--    decisión de cobro: 'pendiente_decidir' | 'cobrar' | 'garantia'.
--    NULL = visita normal (como hoy: la decide la regla k > N).
-- =============================================================================

-- 1) Líneas del contrato -------------------------------------------------------
alter table public.contract_items add column if not exists maintenance_included boolean;
alter table public.contract_items add column if not exists maintenance_periodicity_months integer;
alter table public.contract_items add column if not exists maintenance_months_included integer;
alter table public.contract_items add column if not exists maintenance_until_date date;
alter table public.contract_items add column if not exists maintenance_price_cents integer;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ci_mant_maquina_chk') then
    alter table public.contract_items add constraint ci_mant_maquina_chk check (
      (maintenance_periodicity_months is null or maintenance_periodicity_months between 1 and 120)
      and (maintenance_months_included is null or maintenance_months_included between 0 and 600)
      and (maintenance_price_cents is null or maintenance_price_cents >= 0)
    );
  end if;
end $$;

comment on column public.contract_items.maintenance_included is
  'Mantenimiento por máquina: ¿la línea lleva mantenimiento incluido? NULL = contrato de siempre (camino por contrato).';
comment on column public.contract_items.maintenance_periodicity_months is
  'Mantenimiento por máquina: cada cuántos meses (copiado de proposal_items).';
comment on column public.contract_items.maintenance_months_included is
  'Mantenimiento por máquina: meses de mantenimiento incluidos (desde maintenance_until_date al crear el contrato).';
comment on column public.contract_items.maintenance_until_date is
  'Mantenimiento por máquina: cubierto hasta (copiado de proposal_items).';
comment on column public.contract_items.maintenance_price_cents is
  'Mantenimiento por máquina: precio del mantenimiento cuando NO está incluido (céntimos, copiado de proposal_items).';

-- 2) Máquinas del cliente ------------------------------------------------------
alter table public.customer_equipment
  add column if not exists contract_item_id uuid references public.contract_items(id) on delete set null;
alter table public.customer_equipment add column if not exists mant_incluido_contrato boolean;
alter table public.customer_equipment add column if not exists mant_periodicidad_meses integer;
alter table public.customer_equipment add column if not exists mant_meses_incluidos integer;
alter table public.customer_equipment add column if not exists mant_hasta date;
alter table public.customer_equipment add column if not exists mant_precio_contrato_cents integer;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ce_mant_maquina_chk') then
    alter table public.customer_equipment add constraint ce_mant_maquina_chk check (
      (mant_periodicidad_meses is null or mant_periodicidad_meses between 1 and 120)
      and (mant_meses_incluidos is null or mant_meses_incluidos between 0 and 600)
      and (mant_precio_contrato_cents is null or mant_precio_contrato_cents >= 0)
    );
  end if;
end $$;

create index if not exists idx_customer_equipment_contract_item
  on public.customer_equipment(contract_item_id)
  where contract_item_id is not null;

comment on column public.customer_equipment.contract_item_id is
  'Línea del contrato de la que salió la máquina (mantenimiento por máquina).';
comment on column public.customer_equipment.mant_incluido_contrato is
  'Mantenimiento por máquina: incluido según su línea del contrato. NULL = sin condiciones propias.';
comment on column public.customer_equipment.mant_periodicidad_meses is
  'Mantenimiento por máquina: cada cuántos meses. La serie se ancla al inicio del contrato.';
comment on column public.customer_equipment.mant_meses_incluidos is
  'Mantenimiento por máquina: meses incluidos (regla de cobertura: la última visita no se hace si llega al final).';
comment on column public.customer_equipment.mant_hasta is
  'Mantenimiento por máquina: cubierto hasta (informativo).';
comment on column public.customer_equipment.mant_precio_contrato_cents is
  'Mantenimiento por máquina: precio pactado en el contrato cuando no está incluido (céntimos).';

-- 3) Visita extra --------------------------------------------------------------
alter table public.maintenance_jobs add column if not exists motivo text;
alter table public.maintenance_jobs add column if not exists cobro_decision text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'mj_cobro_decision_chk') then
    alter table public.maintenance_jobs add constraint mj_cobro_decision_chk
      check (cobro_decision is null or cobro_decision in ('pendiente_decidir', 'cobrar', 'garantia'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'mj_motivo_len_chk') then
    alter table public.maintenance_jobs add constraint mj_motivo_len_chk
      check (motivo is null or char_length(motivo) <= 500);
  end if;
end $$;

comment on column public.maintenance_jobs.motivo is
  'Visita extra: motivo (preventivo, avería, fuga...).';
comment on column public.maintenance_jobs.cobro_decision is
  'Visita extra: pendiente_decidir (se decide al cerrar) | cobrar | garantia. NULL = visita normal (regla k > N).';
