-- 2026-11-30 · Toda venta tiene vendedor: un comercial, un admin u «Oficina».
-- Mario: «las ventas tienen que asignarse siempre a un comercial o poner que son
-- de oficina o de algún admin. Oficina = no ha sido de un sitio específico».
--
-- Oficina = contracts.assigned_user_id NULL + contracts.venta_oficina = true.
-- Se copia a sales_records para que /equipo y los informes la cuenten aparte.
-- Sin CHECK: hay contratos antiguos sin vendedor (se arreglan con el SQL de
-- datos supabase/datos/20261130_infinity_vendedor_contratos.sql). La regla la
-- aplica la app al firmar (si no hay vendedor ni Oficina → el creador).
-- Columnas nuevas en tablas que ya tienen RLS: heredan sus políticas.

alter table public.contracts
  add column if not exists venta_oficina boolean not null default false;

alter table public.sales_records
  add column if not exists venta_oficina boolean not null default false;

comment on column public.contracts.venta_oficina is
  'Venta de Oficina (sin comercial concreto). Va con assigned_user_id NULL.';
comment on column public.sales_records.venta_oficina is
  'Copia de contracts.venta_oficina al registrar la venta.';

-- Una línea de contrato = un solo registro de venta. markContractSigned y
-- post-sign la registraban dos veces (C-2026-0005 de Infinity, 18-06: 1 línea,
-- 2 ventas; verificado el 30-11 que es el ÚNICO duplicado y que no tiene puntos).
-- Se conserva el registro más antiguo y se borran los sobrantes; los puntos que
-- colgaran de un sobrante se mueven al conservado antes de borrar.
with orden as (
  select id, contract_item_id,
         first_value(id) over (partition by contract_item_id order by recorded_at, id) as conservar,
         row_number() over (partition by contract_item_id order by recorded_at, id) as n
  from public.sales_records
  where contract_item_id is not null
)
update public.points_ledger p
   set sales_record_id = o.conservar
  from orden o
 where o.n > 1 and p.sales_record_id = o.id;

delete from public.sales_records s
 using (
   select id,
          row_number() over (partition by contract_item_id order by recorded_at, id) as n
   from public.sales_records
   where contract_item_id is not null
 ) d
 where s.id = d.id and d.n > 1;

create unique index if not exists uniq_sales_records_contract_item
  on public.sales_records (contract_item_id)
  where contract_item_id is not null;

notify pgrst, 'reload schema';
