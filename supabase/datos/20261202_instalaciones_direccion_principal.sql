-- OPCIONAL · NO APLICADO (2026-12-02, fase 0 instalaciones, respuesta 4)
-- Rellena address_id de las instalaciones NO cerradas que nacieron sin
-- dirección: la del contrato (contracts.installation_address_id) si es del
-- cliente y está viva; si no, la principal del cliente. Las cerradas
-- (completed / cancelled) no se tocan.
--
-- 1) Antes: cuántas hay y cuántas se podrían rellenar.
select count(*) as sin_direccion,
       count(*) filter (where exists (
         select 1 from public.addresses a
          where a.customer_id = i.customer_id and a.deleted_at is null
       )) as rellenables
  from public.installations i
 where i.address_id is null
   and i.deleted_at is null
   and i.status not in ('completed', 'cancelled');

-- 2) Relleno (en transacción; revisa el recuento antes de COMMIT).
begin;
with destino as (
  select i.id,
         coalesce(
           (select a.id from public.addresses a
             where a.id = c.installation_address_id
               and a.customer_id = i.customer_id
               and a.deleted_at is null),
           (select a.id from public.addresses a
             where a.customer_id = i.customer_id
               and a.company_id = i.company_id
               and a.deleted_at is null
             order by a.is_primary desc, a.created_at asc
             limit 1)
         ) as address_id
    from public.installations i
    left join public.contracts c on c.id = i.contract_id
   where i.address_id is null
     and i.deleted_at is null
     and i.status not in ('completed', 'cancelled')
)
update public.installations i
   set address_id = d.address_id
  from destino d
 where i.id = d.id
   and d.address_id is not null;
-- commit;   -- o rollback;
