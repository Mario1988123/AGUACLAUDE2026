-- 2026-11-30 · INFINITY AQUA: toda venta tiene vendedor.
--
-- Qué hace:
--   1. A los contratos de INFINITY AQUA sin vendedor (assigned_user_id NULL) y
--      que no son de Oficina les pone como vendedor a quien los creó
--      (created_by), SOLO si ese usuario es sales_rep o company_admin vivo. Hoy son C-2026-0002..0005, todos de junio.
--   2. Copia ese vendedor a sus sales_records que lo tengan vacío (hoy, las 2
--      filas del contrato C-2026-0005).
--
-- Requiere la migración 20261130120000_venta_oficina.sql (usa venta_oficina).
-- Solo toca INFINITY AQUA (empresa buscada por nombre). Se puede repetir:
-- la segunda vez no cambia nada.
-- Aplicar con: bash scripts/aplicar-migracion.sh supabase/datos/20261130_infinity_vendedor_contratos.sql

with empresa as (
  select id from public.companies where name = 'INFINITY AQUA'
)
update public.contracts k
   set assigned_user_id = k.created_by,
       assigned_at = now()
  from empresa e
 where k.company_id = e.id
   and k.assigned_user_id is null
   and k.venta_oficina = false
   and k.created_by is not null
   and k.deleted_at is null
   -- Solo si el creador es comercial o admin VIVO de Infinity (auditoría 30-11):
   -- un contrato creado por un técnico, un TMK o soporte queda sin vendedor y
   -- sale avisado en /equipo para que el admin lo asigne a mano.
   and exists (
     select 1 from public.user_roles r
      where r.user_id = k.created_by
        and r.company_id = e.id
        and r.role_key in ('sales_rep', 'company_admin')
        and r.revoked_at is null
   );

with empresa as (
  select id from public.companies where name = 'INFINITY AQUA'
)
update public.sales_records s
   set sales_user_id = k.assigned_user_id,
       venta_oficina = k.venta_oficina
  from public.contracts k, empresa e
 where s.company_id = e.id
   and k.company_id = e.id
   and s.contract_id = k.id
   and s.sales_user_id is null
   and s.venta_oficina = false
   and (k.assigned_user_id is not null or k.venta_oficina);
