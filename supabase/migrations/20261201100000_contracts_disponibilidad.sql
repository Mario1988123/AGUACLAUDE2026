-- 20261201100000_contracts_disponibilidad.sql
--
-- Disponibilidad del cliente para instalarle lo vendido (asistente de venta,
-- fase 12, sección 17.1 de docs/DISENO_ASISTENTE_VENTA_MOVIL.md): la misma
-- forma que free_trials.disponibilidad (20261118100000_pruebas_disponibilidad.sql).
-- Formato (lo valida la app con zod, ver src/modules/free-trials/disponibilidad.ts):
--   { "modo": "semanal", "franjas": [ { "dias": [1,3], "desde": "10:00", "hasta": "12:00" }, ... ] }
--   { "modo": "fechas",  "franjas": [ { "fecha": "2026-11-24", "desde": "10:00", "hasta": "12:00" }, ... ] }
-- dias: 1 = lunes … 7 = domingo. Es una preferencia: no bloquea fechas al agendar.
--
-- Solo añade una columna nula (aditiva, tolerante a despliegue no atómico):
-- no toca datos, políticas ni triggers. Ninguna vista ni función enumera las
-- columnas de contracts (los triggers de auditoría usan to_jsonb(NEW/OLD)).

alter table public.contracts
  add column if not exists disponibilidad jsonb;

alter table public.contracts
  drop constraint if exists contracts_disponibilidad_forma;
alter table public.contracts
  add constraint contracts_disponibilidad_forma check (
    disponibilidad is null
    or (
      jsonb_typeof(disponibilidad) = 'object'
      and disponibilidad->>'modo' in ('semanal', 'fechas')
      and jsonb_typeof(disponibilidad->'franjas') = 'array'
    )
  );

comment on column public.contracts.disponibilidad is
  'Días y franjas en que el cliente puede recibir la instalación: modo semanal (días fijos) o fechas (días concretos). Preferencia informativa, no restricción al agendar.';

notify pgrst, 'reload schema';
