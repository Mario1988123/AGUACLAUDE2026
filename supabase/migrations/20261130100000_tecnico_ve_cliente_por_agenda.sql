-- 2026-11-30 · El técnico también ve al cliente por una cita de agenda.
-- Fernando (solo técnico) pulsaba «Ver cliente» en una Visita de agenda y le
-- salía 404: la regla D3 solo contaba mantenimientos e instalaciones.
-- Mario: «el técnico tiene que ver nombre, teléfono, dirección y equipo».
-- Misma regla que listarClientesPendientes (role-scope.ts). agenda_events no
-- tiene completed_at: para las cerradas se usa updated_at (< 24 h).

create or replace function app.cliente_pendiente_para_mi(p_customer_id uuid) returns boolean
language sql stable security definer set search_path = public, app as $$
  select exists (select 1 from public.installations i
          where i.company_id = app.current_company_id() and i.customer_id = p_customer_id
            and i.installer_user_id = auth.uid() and i.deleted_at is null
            and (i.status not in ('completed','cancelled') or i.completed_at > now() - interval '24 hours'))
      or exists (select 1 from public.maintenance_jobs m
          where m.company_id = app.current_company_id() and m.customer_id = p_customer_id
            and m.technician_user_id = auth.uid()
            and (m.status not in ('completed','cancelled') or m.completed_at > now() - interval '24 hours'))
      or exists (select 1 from public.agenda_events e
          where e.company_id = app.current_company_id()
            and e.subject_type = 'customer' and e.subject_id = p_customer_id
            and e.assigned_user_id = auth.uid() and e.deleted_at is null
            and (e.status not in ('completed','cancelled')
                 or (e.status = 'completed' and e.updated_at > now() - interval '24 hours')))
$$;

revoke all on function app.cliente_pendiente_para_mi(uuid) from public, anon;
grant execute on function app.cliente_pendiente_para_mi(uuid) to authenticated;
