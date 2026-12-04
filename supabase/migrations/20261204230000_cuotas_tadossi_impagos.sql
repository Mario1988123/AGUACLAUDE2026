-- Cuotas mensuales pasadas por Tadossi + impago manual (Mario 2026-12-04).
--
-- ADITIVA. Aplicar ANTES de desplegar el código: el cron y las acciones
-- escriben estas columnas.
--
--  · periodo             «AAAA-MM» de la cuota mensual. Con el índice único de
--                        abajo, dos pasadas del cron (o el cron y el botón)
--                        no pueden crear dos cuotas vivas del mismo mes.
--  · pasada_tadossi_at   la cuota se dio por cobrada sola el día que se generó
--                        porque el contrato se cobra por domiciliación
--                        (Tadossi emite el recibo fuera del CRM).
--  · impagada_at/_por    la oficina (admin de empresa) la marcó como impagada
--    impago_motivo       (devolución del banco, saldo insuficiente…).
--  · cobrada_manual_metodo  método con el que la oficina la marcó como cobrada
--                        a mano (tras un impago o una cuota pendiente).
--
-- El estado del cobro sigue en `status`: impagada = 'rejected' (la cartera de
-- alquileres ya lo pinta como «Impago»); cobrada otra vez = 'validated' con
-- impagada_at puesto («Devuelta, cobrada después»).

alter table public.contract_payments
  add column if not exists periodo text,
  add column if not exists pasada_tadossi_at timestamptz,
  add column if not exists impagada_at timestamptz,
  add column if not exists impagada_por uuid references auth.users (id) on delete set null,
  add column if not exists impago_motivo text,
  add column if not exists cobrada_manual_metodo text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'contract_payments_periodo_formato') then
    alter table public.contract_payments
      add constraint contract_payments_periodo_formato
      check (periodo is null or periodo ~ '^\d{4}-(0[1-9]|1[0-2])$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'contract_payments_impago_motivo_largo') then
    alter table public.contract_payments
      add constraint contract_payments_impago_motivo_largo
      check (impago_motivo is null or char_length(impago_motivo) <= 500);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'contract_payments_cobrada_manual_metodo_valido') then
    alter table public.contract_payments
      add constraint contract_payments_cobrada_manual_metodo_valido
      check (cobrada_manual_metodo is null
        or cobrada_manual_metodo in ('cash', 'card', 'bizum', 'transfer', 'direct_debit'));
  end if;
end $$;

comment on column public.contract_payments.periodo is
  'AAAA-MM de la cuota mensual (solo cuotas). Único por contrato entre las no canceladas.';
comment on column public.contract_payments.pasada_tadossi_at is
  'Cuota de contrato domiciliado dada por cobrada automáticamente (recibo de Tadossi).';
comment on column public.contract_payments.impagada_at is
  'Marcada como impagada a mano por la oficina. Con status validated = devuelta y cobrada después.';

-- Relleno: periodo de las cuotas ya existentes, sacado del concepto
-- («Cuota mensual · 2026-10», «Cuota mensual · 2026-12 (diciembre, …)»).
update public.contract_payments
   set periodo = substring(concept from '(\d{4}-\d{2})')
 where periodo is null
   and concept ~* '^\s*cuota mensual'
   and substring(concept from '(\d{4}-\d{2})') ~ '^\d{4}-(0[1-9]|1[0-2])$';

-- Una sola cuota viva por contrato y mes (las canceladas no cuentan: una
-- cuota anulada «para regenerar» deja crear la nueva).
-- Comprobado el 2026-12-04 en producción: 0 duplicados.
create unique index if not exists contract_payments_cuota_periodo_uniq
  on public.contract_payments (contract_id, periodo)
  where periodo is not null and status <> 'cancelled';

-- Lista de impagos de la empresa.
create index if not exists contract_payments_impagadas_idx
  on public.contract_payments (company_id, impagada_at)
  where impagada_at is not null;
