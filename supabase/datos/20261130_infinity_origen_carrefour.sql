-- Origen de lead «Carrefour» para INFINITY AQUA (Mario 2026-11-30).
-- Requiere la migración 20261130130000_lead_origenes_empresa.sql. Idempotente.
insert into public.lead_origenes (company_id, nombre, activo, orden)
select c.id, 'Carrefour', true, 0
from public.companies c
where c.name = 'INFINITY AQUA'
  and not exists (
    select 1 from public.lead_origenes o
    where o.company_id = c.id and lower(btrim(o.nombre)) = 'carrefour'
  );

select o.id, o.nombre, o.activo
from public.lead_origenes o
join public.companies c on c.id = o.company_id
where c.name = 'INFINITY AQUA';
