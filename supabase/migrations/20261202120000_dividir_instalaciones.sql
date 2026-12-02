-- =============================================================================
-- 20261202120000_dividir_instalaciones.sql
--
-- Varias direcciones (bloque B), respuestas de Mario del 2026-12-02:
-- «cada equipo puede ser su propia instalación, agrupadas por dirección y
-- divisibles en varios días». Una instalación pendiente se puede DIVIDIR:
-- sus equipos pasan a otra instalación del mismo contrato y la MISMA
-- dirección. Por eso ya no puede haber una sola instalación viva por
-- contrato y dirección.
--
-- 1) Se quita el índice único parcial uniq_inst_normal_contrato_direccion
--    (20261202110000). Solo afectaba a instalaciones con address_id, que
--    hoy solo crea el reparto «una instalación por dirección»: las de
--    siempre no lo llevaban.
--
-- 2) Su papel (que dos firmas a la vez no creen dos veces las instalaciones
--    por dirección) lo hace ahora una marca en el contrato:
--    contracts.instalaciones_reparto_at = «se están creando sus
--    instalaciones desde este momento». Quien las crea la reclama con un
--    UPDATE condicional (nula o de hace más de 5 minutos, por si un proceso
--    murió a medias); solo una llamada lo consigue, y al terminar la deja
--    otra vez a nulo. Además, la creación ya solo copia las líneas del
--    contrato que no están en ninguna instalación viva, así que un reintento
--    no duplica nada.
--
-- Aditiva salvo el DROP INDEX. No toca datos, políticas ni triggers.
-- Reclamar y soltar la marca son dos UPDATE normales del contrato (una vez
-- por firma o por «Generar instalación» de un contrato «por dirección»):
-- mueven updated_at y pasan por app.audit_trigger como cualquier UPDATE.
-- contract_audit_log no los registra (solo importes, estado y periodicidad).
-- =============================================================================

drop index if exists public.uniq_inst_normal_contrato_direccion;

alter table public.contracts
  add column if not exists instalaciones_reparto_at timestamptz;

comment on column public.contracts.instalaciones_reparto_at is
  'Varias direcciones: desde cuándo se están creando las instalaciones por dirección (cerrojo; vuelve a nulo al terminar). Nula en los contratos de siempre.';

notify pgrst, 'reload schema';
