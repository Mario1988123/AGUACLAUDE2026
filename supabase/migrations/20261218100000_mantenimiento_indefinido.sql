-- ============================================================================================
-- Mantenimiento incluido «indefinido» en las líneas de propuesta (alquiler)
-- Fecha: 2026-12-18 · Idempotente: se puede lanzar dos veces.
--
-- Infinity dice a sus clientes de alquiler que el mantenimiento va incluido
-- mientras dure el alquiler. Hasta hoy la propuesta solo admitía 12/24/36/48
-- meses o una fecha.
--
-- Solo hace falta en proposal_items: al pasar al contrato se guarda como
-- 600 meses incluidos sin fecha (el tope que ya usa la lógica de
-- mantenimientos), y la ficha lo muestra como «indefinido».
-- ============================================================================================

alter table public.proposal_items
  add column if not exists maintenance_indefinido boolean not null default false;

comment on column public.proposal_items.maintenance_indefinido is
  'Mantenimiento incluido sin fecha de fin (alquiler). Con true, maintenance_until_date va a null.';
