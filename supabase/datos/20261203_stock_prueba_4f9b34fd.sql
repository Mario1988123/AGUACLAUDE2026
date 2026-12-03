-- =============================================================================
-- Superauditoría 2026-12-03 · I3 — SIN APLICAR (lo aplica Mario)
--
-- La prueba gratuita 4f9b34fd-0888-4160-889e-883939040074 (instalación
-- 44e6a8a9-9077-413d-a884-3d928748cd05, Infinity Basic S (Compact) x1) se
-- instaló el 03-12-2026 a las 12:25 UTC y NO descontó stock: el instalador
-- 90c2fae7… no tiene furgoneta, en Andratx la gama tiene 0 y las 10 unidades
-- están en su variante COMPACT (4c344ac9…). El fallo se tragó en silencio.
--
-- Con la regla nueva (furgoneta → almacén principal; si la gama no tiene, su
-- ÚNICA variante con stock) habría salido 1 COMPACT de Andratx. Este script
-- hace exactamente eso, una sola vez:
--   - Si la prueba ya tiene un movimiento outbound_trial, no hace nada.
--   - Descuenta con la misma RPC atómica que la app (decrement_stock_spread).
--   - Deja el movimiento ligado a la prueba, con el instalador como autor.
--
-- Comprobado el 03-12 (SELECT): Andratx COMPACT new = 10; movimientos de la
-- prueba = 0. Si al aplicarlo ya no hay COMPACT en Andratx, no mueve nada y
-- lo dice con un NOTICE.
-- =============================================================================

begin;

do $$
declare
  v_company  uuid := 'f02d586c-0dc6-49e4-83e5-e0f6e688237c';
  v_trial    uuid := '4f9b34fd-0888-4160-889e-883939040074';
  v_almacen  uuid := 'ca0fb894-affc-4ee4-a1e7-7a74feea43bd';  -- Andratx (main)
  v_variante uuid := '4c344ac9-7e54-4a0f-be34-2b6de59634b6';  -- COMPACT
  v_tecnico  uuid := '90c2fae7-ea0b-44fd-b275-7c4b67785ef8';
  v_movidas  integer;
begin
  if exists (
    select 1 from public.stock_movements
     where company_id = v_company and free_trial_id = v_trial and movement_type = 'outbound_trial'
  ) then
    raise notice 'La prueba ya tiene salida de stock: no se toca nada.';
    return;
  end if;

  v_movidas := public.decrement_stock_spread(v_company, v_almacen, v_variante, 'new', 1);

  if v_movidas > 0 then
    insert into public.stock_movements
      (company_id, product_id, warehouse_id, movement_type, quantity, free_trial_id, installation_id, performed_by, notes)
    values
      (v_company, v_variante, v_almacen, 'outbound_trial', v_movidas, v_trial, '44e6a8a9-9077-413d-a884-3d928748cd05', v_tecnico,
       'Salida prueba gratuita (regularización 03-12: la gama no tenía stock, sale de su variante COMPACT)');
    raise notice 'Descontada % unidad(es) de COMPACT en Andratx.', v_movidas;
  else
    raise notice 'No queda COMPACT en Andratx: no se ha movido nada. Revisar a mano.';
  end if;
end $$;

-- Comprobación
select m.performed_at, m.movement_type, m.quantity, p.name, w.name as almacen
  from public.stock_movements m
  join public.products p on p.id = m.product_id
  join public.warehouses w on w.id = m.warehouse_id
 where m.free_trial_id = '4f9b34fd-0888-4160-889e-883939040074';

commit;
