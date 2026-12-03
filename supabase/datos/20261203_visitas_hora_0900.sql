-- NO APLICADO (2026-12-03, superauditoría tanda 3, I1)
-- Pasa a las 09:00 de Madrid las visitas de mantenimiento VIVAS (ni
-- completadas ni canceladas) que tienen la hora «sin fijar»: exactamente las
-- 00:00, 01:00 o 02:00 de Madrid con minutos y segundos a 0. Son fechas sin
-- hora guardadas como medianoche UTC (series, importación, alta de equipo).
-- El código ya crea las nuevas a las 09:00 (fechaVisitaMadrid / nueveMadrid).
--
-- Recuento previo en producción (SELECT del 03-12-2026):
--   261 visitas vivas; 254 cumplen el criterio (todas a medianoche UTC exacta).
--   Infinity: 102 preprogrammed + 144 scheduled; aquaroo: 8 scheduled.
--   Ninguna creada por una persona (created_by null en las 254). Solo 1 tiene
--   técnico (aquaroo, «Programado al registrar el equipo», 27-05-2026).
--   agenda_events enlazados (subject_type = 'maintenance') de visitas vivas: 7,
--   y 0 de ellos de madrugada → el bloque de agenda no debería tocar nada.

-- 1) Comprobación previa: cuántas y de quién.
select c.slug,
       m.status,
       extract(hour from m.scheduled_at at time zone 'Europe/Madrid')::int as hora_madrid,
       count(*) as visitas,
       count(*) filter (where m.created_by is not null) as creadas_por_persona,
       count(*) filter (where m.technician_user_id is not null) as con_tecnico
  from public.maintenance_jobs m
  join public.companies c on c.id = m.company_id
 where m.status not in ('completed', 'cancelled')
   and extract(hour   from m.scheduled_at at time zone 'Europe/Madrid') in (0, 1, 2)
   and extract(minute from m.scheduled_at at time zone 'Europe/Madrid') = 0
   and extract(second from m.scheduled_at) = 0
 group by 1, 2, 3
 order by 1, 2, 3;

-- 1b) Agenda enlazada de madrugada (esperado: 0).
select count(*) as agenda_de_madrugada
  from public.agenda_events a
  join public.maintenance_jobs m on m.id = a.subject_id
 where a.subject_type = 'maintenance'
   and a.deleted_at is null
   and m.status not in ('completed', 'cancelled')
   and extract(hour   from a.starts_at at time zone 'Europe/Madrid') in (0, 1, 2)
   and extract(minute from a.starts_at at time zone 'Europe/Madrid') = 0
   and extract(second from a.starts_at) = 0;

-- 2) Corrección (en transacción; revisa los recuentos antes de COMMIT).
begin;

-- Agenda primero (usa la condición sobre el evento, no sobre la visita).
update public.agenda_events a
   set starts_at = ((a.starts_at at time zone 'Europe/Madrid')::date + time '09:00')
                   at time zone 'Europe/Madrid',
       ends_at = case
         when a.ends_at is null then null
         else a.ends_at + ((((a.starts_at at time zone 'Europe/Madrid')::date + time '09:00')
                            at time zone 'Europe/Madrid') - a.starts_at)
       end
  from public.maintenance_jobs m
 where m.id = a.subject_id
   and a.subject_type = 'maintenance'
   and a.deleted_at is null
   and m.status not in ('completed', 'cancelled')
   and extract(hour   from a.starts_at at time zone 'Europe/Madrid') in (0, 1, 2)
   and extract(minute from a.starts_at at time zone 'Europe/Madrid') = 0
   and extract(second from a.starts_at) = 0;

-- La fecha original (referencia de la serie) se mueve igual si también está
-- «sin fijar», para que la deduplicación siga comparando el mismo día.
update public.maintenance_jobs m
   set scheduled_at = ((m.scheduled_at at time zone 'Europe/Madrid')::date + time '09:00')
                      at time zone 'Europe/Madrid',
       original_scheduled_at = case
         when m.original_scheduled_at is not null
          and extract(hour   from m.original_scheduled_at at time zone 'Europe/Madrid') in (0, 1, 2)
          and extract(minute from m.original_scheduled_at at time zone 'Europe/Madrid') = 0
          and extract(second from m.original_scheduled_at) = 0
         then ((m.original_scheduled_at at time zone 'Europe/Madrid')::date + time '09:00')
              at time zone 'Europe/Madrid'
         else m.original_scheduled_at
       end
 where m.status not in ('completed', 'cancelled')
   and extract(hour   from m.scheduled_at at time zone 'Europe/Madrid') in (0, 1, 2)
   and extract(minute from m.scheduled_at at time zone 'Europe/Madrid') = 0
   and extract(second from m.scheduled_at) = 0;
-- Esperado: UPDATE 254 (si nada ha cambiado desde el 03-12).

-- 3) Comprobación posterior (esperado: 0).
select count(*) as quedan_de_madrugada
  from public.maintenance_jobs m
 where m.status not in ('completed', 'cancelled')
   and extract(hour   from m.scheduled_at at time zone 'Europe/Madrid') in (0, 1, 2)
   and extract(minute from m.scheduled_at at time zone 'Europe/Madrid') = 0
   and extract(second from m.scheduled_at) = 0;

commit;
