-- =============================================================================
-- Orígenes de lead propios por empresa (Mario 2026-11-30).
--
-- El enum global app.lead_origin no se toca: un lead con origen propio guarda
-- origin = 'other' + origen_id. Así todo lo que lee el enum sigue funcionando
-- y los listados/filtros enseñan el nombre propio («Carrefour»…).
--
-- Escritura: solo por server actions con el admin client (que comprueban
-- company_admin/superadmin y filtran por company_id). Para authenticated no
-- hay policy de insert/update/delete, igual que correcciones_modelo_equipo.
-- Idempotente.
-- =============================================================================

create table if not exists public.lead_origenes (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  nombre      text not null check (char_length(btrim(nombre)) between 1 and 60),
  activo      boolean not null default true,
  orden       integer not null default 0,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users(id) on delete set null
);

create unique index if not exists uniq_lead_origenes_empresa_nombre
  on public.lead_origenes (company_id, lower(btrim(nombre)));
create index if not exists idx_lead_origenes_empresa
  on public.lead_origenes (company_id, activo, orden);

alter table public.lead_origenes enable row level security;

drop policy if exists lead_origenes_super on public.lead_origenes;
create policy lead_origenes_super on public.lead_origenes
  for all to authenticated using (app.is_superadmin()) with check (app.is_superadmin());

drop policy if exists lead_origenes_select on public.lead_origenes;
create policy lead_origenes_select on public.lead_origenes
  for select to authenticated
  using (company_id = app.current_company_id());

grant select on public.lead_origenes to authenticated;
grant all on public.lead_origenes to service_role;

-- Columna en leads: el origen propio (si lo hay). on delete set null: si se
-- borrara un origen, el lead se queda en «Otro» sin romperse.
alter table public.leads
  add column if not exists origen_id uuid references public.lead_origenes(id) on delete set null;

create index if not exists idx_leads_origen_id
  on public.leads (company_id, origen_id) where origen_id is not null;

notify pgrst, 'reload schema';
