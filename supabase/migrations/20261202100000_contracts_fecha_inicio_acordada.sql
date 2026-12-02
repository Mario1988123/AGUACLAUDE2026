-- =============================================================================
-- 20261202100000_contracts_fecha_inicio_acordada.sql
-- Fecha de inicio que pacta el comercial con el cliente al firmar (por defecto
-- el día de la firma). Solo se registra para verla en el contrato y que
-- administración facture fuera del CRM. Aditiva e idempotente.
--
-- NO sustituye a service_start_date (activa el contrato por cron y programa
-- mantenimientos al instalar) ni a billing_starts_at (frena el cron de
-- cuotas): ninguna lógica de cobro ni de mantenimiento la lee.
-- =============================================================================

alter table public.contracts
  add column if not exists fecha_inicio_acordada date;

comment on column public.contracts.fecha_inicio_acordada is
  'Fecha de inicio acordada por el comercial (por defecto la de la firma). Informativa para facturar fuera del CRM; no alimenta crons ni mantenimientos.';
