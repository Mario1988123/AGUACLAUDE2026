-- NO APLICADO (2026-12-03, superauditoría tanda 3, C1 · reparación de datos)
-- Crea la siguiente revisión de los equipos SIN contrato que se quedaron sin
-- visita al cerrar la anterior antes del arreglo del 7b4cc10. Misma regla que
-- src/modules/maintenance/siguiente-visita-logica.ts:
--   · última visita COMPLETADA del equipo de tipo 'contracted' y sin contrato;
--   · equipo activo, sin mant_incluido_contrato, y la instalación del equipo
--     sin contrato vivo con mantenimiento incluido;
--   · cliente activo; equipo no Horeca (tipo del equipo → producto → gama →
--     categoría del producto → categoría de la gama, como tipoEfectivoProducto);
--   · el equipo no tiene otra visita viva;
--   · siguiente = día del cierre en Madrid + mant_periodicidad_meses (1..120)
--     o 12 meses, a las 09:00 de Madrid; 'preprogrammed', sin técnico.
--   · [decide] solo cierres desde el 01-11-2026 (los que dejó el fallo). Hay
--     1 equipo de Infinity (1211ad52, cerrado el 01-09-2025 en la
--     importación) que cumple la regla pero saldría con fecha ya pasada
--     (01-09-2026): se deja fuera para que la oficina decida.
-- Idempotente: al crear la visita el equipo pasa a tener una viva y una
-- segunda ejecución no encuentra nada.
--
-- Recuento previo en producción (SELECT del 03-12-2026): 11 equipos, todos de
-- Infinity, sin periodicidad propia (→ 12 meses):
--   equipo   visita   cierre (UTC)          siguiente (09:00 Madrid)
--   5e7585b6 8960a7e1 2026-11-26 13:22       2027-11-26
--   7f59c2a4 0d8beaf0 2026-11-27 10:47       2027-11-27
--   306ff0fb abf32bea 2026-11-27 14:31       2027-11-27
--   ec7b1ce5 79182005 2026-11-30 12:43       2027-11-30
--   66a638e9 fc3b3392 2026-11-30 14:10       2027-11-30
--   855ae8d0 92344894 2026-11-30 15:18       2027-11-30
--   51c8d838 47dc9676 2026-12-01 11:52       2027-12-01
--   c7b064c8 06e9b6a0 2026-12-01 13:44       2027-12-01
--   89014f25 e2862b31 2026-12-01 14:13       2027-12-01
--   2a48076d d3c02e8d 2026-12-02 08:13       2027-12-02
--   1140d199 3d913564 2026-12-02 08:15       2027-12-02
-- Otros 5 equipos de Infinity cerrados en nov–dic tienen como última visita
-- una 'one_off' (extra/puntual): la regla no los encadena y NO se tocan.

-- 0) Candidatos (misma consulta que usa el INSERT). Esperado: 11 filas.
with ultima as (
  select distinct on (m.customer_equipment_id) m.*
    from public.maintenance_jobs m
   where m.status = 'completed'
     and m.customer_equipment_id is not null
   order by m.customer_equipment_id, coalesce(m.completed_at, m.scheduled_at) desc, m.id desc
), cand as (
  select u.id as job_id, u.company_id, u.customer_id, u.customer_equipment_id,
         coalesce(u.completed_at, u.scheduled_at) as cierre,
         case when e.mant_periodicidad_meses between 1 and 120
              then e.mant_periodicidad_meses else 12 end as meses
    from ultima u
    join public.customer_equipment e on e.id = u.customer_equipment_id and e.company_id = u.company_id
    join public.customers cu on cu.id = u.customer_id
    left join public.products p on p.id = e.product_id
    left join public.products g on g.id = p.gama_id
    left join public.product_categories pc on pc.id = p.category_id
    left join public.product_categories gc on gc.id = g.category_id
    left join public.installations i on i.id = e.installation_id
    left join public.contracts ct on ct.id = i.contract_id
   where u.kind = 'contracted'
     and u.contract_id is null
     and coalesce(u.completed_at, u.scheduled_at) >= '2026-11-01'
     and e.is_active
     and cu.is_active is not false
     and e.mant_incluido_contrato is not true
     and not (ct.maintenance_included is true
              and coalesce(ct.status::text, '') not in ('completed', 'cancelled'))
     and coalesce(nullif(e.tipo_equipo, ''), p.tipo_equipo, g.tipo_equipo,
                  pc.tipo_equipo, gc.tipo_equipo, '') <> 'horeca'
     and not exists (
       select 1 from public.maintenance_jobs v
        where v.customer_equipment_id = u.customer_equipment_id
          and v.status in ('preprogrammed', 'needs_callback', 'scheduled', 'in_progress', 'rescheduled'))
)
select left(customer_equipment_id::text, 8) as equipo,
       left(job_id::text, 8) as visita,
       cierre,
       meses,
       (((cierre at time zone 'Europe/Madrid')::date + make_interval(months => meses))::date
         + time '09:00') at time zone 'Europe/Madrid' as siguiente
  from cand
 order by cierre;

-- 1) Reparación.
begin;

with ultima as (
  select distinct on (m.customer_equipment_id) m.*
    from public.maintenance_jobs m
   where m.status = 'completed'
     and m.customer_equipment_id is not null
   order by m.customer_equipment_id, coalesce(m.completed_at, m.scheduled_at) desc, m.id desc
), cand as (
  select u.company_id, u.customer_id, u.customer_equipment_id,
         coalesce(u.completed_at, u.scheduled_at) as cierre,
         case when e.mant_periodicidad_meses between 1 and 120
              then e.mant_periodicidad_meses else 12 end as meses
    from ultima u
    join public.customer_equipment e on e.id = u.customer_equipment_id and e.company_id = u.company_id
    join public.customers cu on cu.id = u.customer_id
    left join public.products p on p.id = e.product_id
    left join public.products g on g.id = p.gama_id
    left join public.product_categories pc on pc.id = p.category_id
    left join public.product_categories gc on gc.id = g.category_id
    left join public.installations i on i.id = e.installation_id
    left join public.contracts ct on ct.id = i.contract_id
   where u.kind = 'contracted'
     and u.contract_id is null
     and coalesce(u.completed_at, u.scheduled_at) >= '2026-11-01'
     and e.is_active
     and cu.is_active is not false
     and e.mant_incluido_contrato is not true
     and not (ct.maintenance_included is true
              and coalesce(ct.status::text, '') not in ('completed', 'cancelled'))
     and coalesce(nullif(e.tipo_equipo, ''), p.tipo_equipo, g.tipo_equipo,
                  pc.tipo_equipo, gc.tipo_equipo, '') <> 'horeca'
     and not exists (
       select 1 from public.maintenance_jobs v
        where v.customer_equipment_id = u.customer_equipment_id
          and v.status in ('preprogrammed', 'needs_callback', 'scheduled', 'in_progress', 'rescheduled'))
), fechas as (
  select c.*,
         (((cierre at time zone 'Europe/Madrid')::date + make_interval(months => meses))::date
           + time '09:00') at time zone 'Europe/Madrid' as siguiente
    from cand c
)
insert into public.maintenance_jobs
  (company_id, customer_id, customer_equipment_id, kind, status,
   scheduled_at, original_scheduled_at, is_charged, notes)
select company_id, customer_id, customer_equipment_id, 'contracted', 'preprogrammed',
       siguiente, siguiente, false,
       'Siguiente revisión programada al cerrar la anterior (por confirmar). Reparación 03-12-2026.'
  from fechas
returning left(customer_equipment_id::text, 8) as equipo, scheduled_at;
-- Esperado: 11 filas. Si sale otra cifra, ROLLBACK y revisar.

commit;

-- 2) Comprobación: el paso 0 debe devolver 0 filas.
