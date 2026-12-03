-- NO APLICADO (2026-12-03, superauditoría tanda 3, I3 · reparación de datos)
-- Alinea las visitas vivas (maintenance_jobs) con su evento de agenda
-- (agenda_events, subject_type = 'maintenance') cuando tienen distinta fecha o
-- distinto técnico. Desde el código ya se sincronizan en las dos direcciones
-- (src/modules/maintenance/sincronizar-cita.ts).
--
-- [decide] Fuente de verdad: el lado modificado MÁS RECIENTEMENTE
-- (updated_at). Motivo: en los casos reales lo último fue una persona moviendo
-- o reasignando en la agenda (eventos agenda.rescheduled / agenda.reassigned
-- en `events`), y el updated_at de la visita es anterior y de madrugada o a
-- primera hora (crons). Tomar maintenance_jobs por sistema desharía lo que la
-- oficina decidió en la agenda. Si en algún caso futuro la visita es la más
-- reciente, gana la visita.
--
-- Recuento previo en producción (SELECT del 03-12-2026): 2 parejas, Infinity.
--   visita   evento   visita: fecha / técnico      agenda: fecha / técnico      gana
--   0bf5918d 876d317d 27-11 09:00 UTC / 93726251   30-11 10:30 UTC / 93726251   agenda (movida a mano el 27-11 12:28)
--   6f26f27f f7c9edc3 30-11 14:30 UTC / 93726251   01-12 09:30 UTC / 90c2fae7   agenda (movida y reasignada el 30-11 15:18)
--   Las dos siguen en 'scheduled' y sin cerrar; tras alinearlas siguen
--   vencidas (fechas pasadas): las verá el aviso de visitas vencidas.
-- Idempotente: una segunda ejecución no encuentra diferencias.

-- 0) Comprobación previa. Esperado: 2 filas.
select left(m.id::text, 8) as visita, left(a.id::text, 8) as evento,
       m.scheduled_at, a.starts_at,
       left(m.technician_user_id::text, 8) as tecnico_visita,
       left(a.assigned_user_id::text, 8) as tecnico_agenda,
       m.updated_at as visita_updated, a.updated_at as agenda_updated,
       case when a.updated_at > m.updated_at then 'agenda' else 'visita' end as gana
  from public.maintenance_jobs m
  join public.agenda_events a
    on a.subject_type = 'maintenance' and a.subject_id = m.id
   and a.company_id = m.company_id and a.deleted_at is null
 where m.status not in ('completed', 'cancelled')
   and a.status not in ('completed', 'cancelled', 'no_show')
   and (a.starts_at is distinct from m.scheduled_at
        or a.assigned_user_id is distinct from m.technician_user_id);

begin;

-- 1) Gana la agenda: la visita copia fecha y técnico del evento.
--    (Si una visita tuviera varios eventos abiertos, se toma el más reciente.)
with par as (
  select distinct on (m.id) m.id as job_id, a.starts_at, a.assigned_user_id
    from public.maintenance_jobs m
    join public.agenda_events a
      on a.subject_type = 'maintenance' and a.subject_id = m.id
     and a.company_id = m.company_id and a.deleted_at is null
   where m.status not in ('completed', 'cancelled')
     and a.status not in ('completed', 'cancelled', 'no_show')
     and (a.starts_at is distinct from m.scheduled_at
          or a.assigned_user_id is distinct from m.technician_user_id)
     and a.updated_at > m.updated_at
   order by m.id, a.updated_at desc
)
update public.maintenance_jobs m
   set scheduled_at = par.starts_at,
       technician_user_id = par.assigned_user_id
  from par
 where m.id = par.job_id
returning left(m.id::text, 8) as visita, m.scheduled_at, left(m.technician_user_id::text, 8) as tecnico;
-- Esperado: 2 filas (0bf5918d, 6f26f27f).

-- 2) Gana la visita: el evento copia fecha (conservando la duración) y técnico.
update public.agenda_events a
   set starts_at = m.scheduled_at,
       ends_at = case when a.ends_at is null then null
                      else m.scheduled_at + (a.ends_at - a.starts_at) end,
       assigned_user_id = m.technician_user_id
  from public.maintenance_jobs m
 where a.subject_type = 'maintenance' and a.subject_id = m.id
   and a.company_id = m.company_id and a.deleted_at is null
   and m.status not in ('completed', 'cancelled')
   and a.status not in ('completed', 'cancelled', 'no_show')
   and m.scheduled_at is not null
   and (a.starts_at is distinct from m.scheduled_at
        or a.assigned_user_id is distinct from m.technician_user_id)
   and a.updated_at <= m.updated_at
returning left(a.id::text, 8) as evento, a.starts_at;
-- Esperado: 0 filas hoy. Ojo: tras el paso 1 la visita tiene updated_at
-- nuevo (si hay trigger de updated_at); por eso el paso 2 solo coge las
-- parejas que siguen distintas, y las del paso 1 ya coinciden.

commit;

-- 3) Comprobación: el paso 0 debe devolver 0 filas.
