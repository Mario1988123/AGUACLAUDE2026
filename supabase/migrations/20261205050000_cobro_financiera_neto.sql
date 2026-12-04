-- =============================================================================
-- 20261205050000_cobro_financiera_neto.sql
-- Cobro de la financiera con importe ESPERADO y REAL, y apunte en la cartera
-- (decisiones de Mario del 2026-12-04).
--
-- Al registrar lo que paga la financiera de un renting se calcula el neto
-- esperado con su configuración (capital, coeficiente, reserva) y el admin
-- confirma el importe real. Se guardan los dos, el motivo si no cuadran y el
-- apunte de cartera (validado) que se crea por el importe real, para que el
-- dinero cuente en caja una sola vez. La liberación de la reserva crea su
-- propio apunte.
--
-- ORDEN: aplicar ANTES de desplegar el código (el código escribe estas
-- columnas al registrar el cobro; sin ellas el update falla y no se registra
-- nada). Aditiva e idempotente: solo columnas nulas, CHECKs e índices.
-- =============================================================================

alter table public.contracts
  add column if not exists financier_expected_amount_cents integer,
  add column if not exists financier_paid_diff_reason text,
  add column if not exists financier_wallet_entry_id uuid
    references public.wallet_entries(id) on delete set null,
  add column if not exists financier_reserve_wallet_entry_id uuid
    references public.wallet_entries(id) on delete set null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'contracts_fin_expected_chk') then
    alter table public.contracts add constraint contracts_fin_expected_chk
      check (financier_expected_amount_cents is null or financier_expected_amount_cents >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'contracts_fin_diff_reason_chk') then
    alter table public.contracts add constraint contracts_fin_diff_reason_chk
      check (financier_paid_diff_reason is null or char_length(financier_paid_diff_reason) <= 300);
  end if;
end $$;

-- Un apunte de cartera solo puede ser el cobro de UN contrato (red de
-- seguridad contra dobles enlaces).
create unique index if not exists uq_contracts_financier_wallet_entry
  on public.contracts(financier_wallet_entry_id)
  where financier_wallet_entry_id is not null;
create unique index if not exists uq_contracts_financier_reserve_wallet_entry
  on public.contracts(financier_reserve_wallet_entry_id)
  where financier_reserve_wallet_entry_id is not null;

comment on column public.contracts.financier_expected_amount_cents is
  'Cobro de la financiera: neto esperado al registrarlo (capital - reserva retenida), calculado con la configuración de la financiera. NULL = no se pudo calcular.';
comment on column public.contracts.financier_paid_diff_reason is
  'Cobro de la financiera: motivo cuando el importe real no coincide con el esperado.';
comment on column public.contracts.financier_wallet_entry_id is
  'Apunte de cartera (validado, método financing) del cobro de la financiera.';
comment on column public.contracts.financier_reserve_wallet_entry_id is
  'Apunte de cartera (validado, método financing) de la reserva liberada por la financiera.';

notify pgrst, 'reload schema';
