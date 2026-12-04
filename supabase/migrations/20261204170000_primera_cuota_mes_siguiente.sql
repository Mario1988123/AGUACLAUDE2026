-- =============================================================================
-- 1ª cuota «este mes / el mes siguiente» elegida al firmar (Mario 2026-12-04)
--
-- Si el contrato empieza después del día 15, al firmar se elige si la primera
-- cuota es de ese mes (lo de siempre, default false) o del mes siguiente
-- (true): entonces el mes de inicio no se cobra y la «1ª cuota» cobrada al
-- firmar descuenta la cuota del mes siguiente (src/modules/invoices/primera-cuota.ts).
-- Con inicio del 1 al 15 la marca se ignora.
--
-- Aditiva e idempotente. Los contratos existentes quedan en false (sin cambio).
-- =============================================================================

alter table public.contracts
  add column if not exists primera_cuota_mes_siguiente boolean not null default false;

comment on column public.contracts.primera_cuota_mes_siguiente is
  'Inicio después del día 15: true = la 1ª cuota es del mes siguiente (el mes de inicio no se cobra). Se elige al firmar.';

notify pgrst, 'reload schema';
