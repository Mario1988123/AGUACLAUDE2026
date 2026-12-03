-- 20261203120000_proposal_items_escritura_y_fk_misma_empresa.sql
--
-- Auditoría 2026-12-03, tanda 3 (seguridad):
--
-- I2 · proposal_items: la política única `proposal_items_inherit` (FOR ALL)
--      se parte en lectura por empresa (igual que hoy) y escritura
--      (INSERT/UPDATE/DELETE) solo sobre una propuesta padre que cumpla el
--      mismo predicado que `proposals_update_draft`: misma empresa, estado
--      draft y permiso de editar propuestas (todas, de su departamento de
--      ventas o las suyas). `proposal_items_super` no se toca.
--      Escritores revisados (código): el alta de propuesta escribe ahora sus
--      líneas con el cliente admin (puede nacer en pending_approval); la
--      edición, el duplicado y el reenlace de packs ya usaban el admin; el
--      resto solo lee. Ninguna función SQL escribe en proposal_items.
--      proposal_payment_options conserva su política `_inherit` (fuera de
--      este hallazgo).
--
-- M1 · Misma empresa en las columnas nuevas de direcciones, líneas, pagos y
--      equipos: trigger `trg_fk_misma_empresa` (función ya existente
--      `app.exigir_fk_misma_empresa`, 20261002110000) en proposal_items,
--      contract_items, contract_payments y customer_equipment. En producción
--      (2026-12-03) ninguna de estas cuatro tablas tenía ya ese trigger, así
--      que no hay columnas anteriores que conservar.
--
-- Comprobación previa (producción, 2026-12-03: las cinco devolvieron 0):
--
--   select 'proposal_items.installation_address_id' as col, count(*) as violan
--     from public.proposal_items x
--    where x.installation_address_id is not null and x.company_id is not null
--      and not exists (select 1 from public.addresses a
--                       where a.id = x.installation_address_id and a.company_id = x.company_id)
--   union all
--   select 'contract_items.installation_address_id', count(*)
--     from public.contract_items x
--    where x.installation_address_id is not null and x.company_id is not null
--      and not exists (select 1 from public.addresses a
--                       where a.id = x.installation_address_id and a.company_id = x.company_id)
--   union all
--   select 'contract_payments.contract_item_id', count(*)
--     from public.contract_payments x
--    where x.contract_item_id is not null and x.company_id is not null
--      and not exists (select 1 from public.contract_items a
--                       where a.id = x.contract_item_id and a.company_id = x.company_id)
--   union all
--   select 'contract_payments.cobrar_en_oficina_installation_id', count(*)
--     from public.contract_payments x
--    where x.cobrar_en_oficina_installation_id is not null and x.company_id is not null
--      and not exists (select 1 from public.installations a
--                       where a.id = x.cobrar_en_oficina_installation_id and a.company_id = x.company_id)
--   union all
--   select 'customer_equipment.contract_item_id', count(*)
--     from public.customer_equipment x
--    where x.contract_item_id is not null and x.company_id is not null
--      and not exists (select 1 from public.contract_items a
--                       where a.id = x.contract_item_id and a.company_id = x.company_id);
--
-- Triggers que ya había en esas tablas (no se tocan): trg_cp_audit en
-- contract_payments y trg_ce_updated en customer_equipment.

-- =============================================================================
-- I2 · proposal_items: lectura por empresa, escritura con el predicado de
--      proposals_update_draft sobre la propuesta padre
-- =============================================================================

drop policy if exists proposal_items_inherit on public.proposal_items;

drop policy if exists proposal_items_select on public.proposal_items;
create policy proposal_items_select on public.proposal_items
  for select to authenticated
  using (
    company_id = app.current_company_id()
    and exists (
      select 1 from public.proposals p
       where p.id = proposal_items.proposal_id
         and p.company_id = app.current_company_id()
    )
  );

drop policy if exists proposal_items_insert on public.proposal_items;
create policy proposal_items_insert on public.proposal_items
  for insert to authenticated
  with check (
    company_id = app.current_company_id()
    and exists (
      select 1 from public.proposals p
       where p.id = proposal_items.proposal_id
         and p.company_id = app.current_company_id()
         and p.status = 'draft'
         and (
           app.can('proposals','update','all_company')
           or (app.can('proposals','update','department') and app.in_department('sales'))
           or (app.can('proposals','update','own') and p.created_by = auth.uid())
         )
    )
  );

drop policy if exists proposal_items_update on public.proposal_items;
create policy proposal_items_update on public.proposal_items
  for update to authenticated
  using (
    company_id = app.current_company_id()
    and exists (
      select 1 from public.proposals p
       where p.id = proposal_items.proposal_id
         and p.company_id = app.current_company_id()
         and p.status = 'draft'
         and (
           app.can('proposals','update','all_company')
           or (app.can('proposals','update','department') and app.in_department('sales'))
           or (app.can('proposals','update','own') and p.created_by = auth.uid())
         )
    )
  )
  with check (
    company_id = app.current_company_id()
    and exists (
      select 1 from public.proposals p
       where p.id = proposal_items.proposal_id
         and p.company_id = app.current_company_id()
         and p.status = 'draft'
         and (
           app.can('proposals','update','all_company')
           or (app.can('proposals','update','department') and app.in_department('sales'))
           or (app.can('proposals','update','own') and p.created_by = auth.uid())
         )
    )
  );

drop policy if exists proposal_items_delete on public.proposal_items;
create policy proposal_items_delete on public.proposal_items
  for delete to authenticated
  using (
    company_id = app.current_company_id()
    and exists (
      select 1 from public.proposals p
       where p.id = proposal_items.proposal_id
         and p.company_id = app.current_company_id()
         and p.status = 'draft'
         and (
           app.can('proposals','update','all_company')
           or (app.can('proposals','update','department') and app.in_department('sales'))
           or (app.can('proposals','update','own') and p.created_by = auth.uid())
         )
    )
  );

-- =============================================================================
-- M1 · Misma empresa en direcciones, líneas, pagos y equipos
-- =============================================================================

drop trigger if exists trg_fk_misma_empresa on public.proposal_items;
create trigger trg_fk_misma_empresa
  before insert or update on public.proposal_items
  for each row execute function app.exigir_fk_misma_empresa(
    'installation_address_id:addresses');

drop trigger if exists trg_fk_misma_empresa on public.contract_items;
create trigger trg_fk_misma_empresa
  before insert or update on public.contract_items
  for each row execute function app.exigir_fk_misma_empresa(
    'installation_address_id:addresses');

drop trigger if exists trg_fk_misma_empresa on public.contract_payments;
create trigger trg_fk_misma_empresa
  before insert or update on public.contract_payments
  for each row execute function app.exigir_fk_misma_empresa(
    'contract_item_id:contract_items',
    'cobrar_en_oficina_installation_id:installations');

drop trigger if exists trg_fk_misma_empresa on public.customer_equipment;
create trigger trg_fk_misma_empresa
  before insert or update on public.customer_equipment
  for each row execute function app.exigir_fk_misma_empresa(
    'contract_item_id:contract_items');

notify pgrst, 'reload schema';
