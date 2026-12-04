-- =============================================================================
-- 20261205030000_forma_pago_financiera.sql
-- Forma de pago de las cuotas «Financiera» para el renting (Mario 2026-12-04).
--
-- contracts.payment_method_recurring solo admitía 'direct_debit' | 'transfer'.
-- Se añade 'financing' (el mismo valor que app.payment_method usa para la
-- financiera): la cuota la cobra la financiera, el cron no la genera y la
-- empresa registra lo que le paga la financiera (contracts.payment_state +
-- financier_paid_at / financier_paid_amount_cents, que ya existían).
--
-- ORDEN: aplicar ANTES de desplegar el código (el código escribe 'financing'
-- al asignar financiera y desde el selector; sin esta migración el CHECK lo
-- rechaza). Es aditiva: el CHECK nuevo admite todo lo que admitía el viejo.
-- =============================================================================

alter table public.contracts
  drop constraint if exists contracts_payment_method_recurring_check;

alter table public.contracts
  add constraint contracts_payment_method_recurring_check
  check (
    payment_method_recurring is null
    or payment_method_recurring in ('direct_debit', 'transfer', 'financing')
  );

comment on column public.contracts.payment_method_recurring is
  'Forma de pago de las cuotas: direct_debit (domiciliación, Tadossi) | transfer | financing (renting: la cobra la financiera; el cron no genera cuota). NULL = sin indicar (se trata como domiciliación).';

-- Datos: los renting con financiera asignada y sin forma de pago pasan a
-- «Financiera» (medido el 2026-12-04: 1 contrato). No pisa una forma ya puesta.
update public.contracts
   set payment_method_recurring = 'financing'
 where plan_type = 'renting'
   and financier_id is not null
   and payment_method_recurring is null
   and deleted_at is null;

notify pgrst, 'reload schema';
