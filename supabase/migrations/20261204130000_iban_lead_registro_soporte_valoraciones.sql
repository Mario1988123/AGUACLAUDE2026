-- =====================================================================
-- 2026-12-04 · Decisiones de Mario. SOLO AÑADE (y ajusta una política de
-- lectura). Se puede aplicar ANTES o DESPUÉS del código: el código tolera
-- que falte.
--
-- 1) lead_datos_bancarios: IBAN opcional del lead (los comerciales lo
--    apuntaban en las notas). Va en tabla aparte 1:1 y no como columna de
--    `leads` para seguir el MISMO criterio que customer_bank_accounts: la
--    fila del lead la lee por RLS cualquier comercial de su alcance (y el
--    código hace select('*') de leads en varios sitios); el IBAN solo lo lee
--    el admin de empresa. La app escribe y lee con service_role (cliente
--    admin) filtrando por empresa y enmascara antes de mandarlo al navegador.
--    Al convertir el lead en cliente, el IBAN pasa a customer_bank_accounts y
--    se borra de aquí.
-- 2) registro_acciones_sensibles: el admin de empresa ya NO ve las entradas
--    de soporte «Entrar como»; solo el superadmin.
-- 3) company_settings.valoracion_dias_entre_peticiones: tope opcional de
--    días entre dos peticiones de valoración al mismo cliente. 0 (por
--    defecto) = se pide tras CADA servicio.
-- =====================================================================

-- 1) IBAN del lead -------------------------------------------------------------
create table if not exists public.lead_datos_bancarios (
  lead_id     uuid primary key references public.leads(id) on delete cascade,
  company_id  uuid not null references public.companies(id) on delete cascade,
  -- Compacto y en mayúsculas; mismo rango de longitud que customer_bank_accounts.
  iban        text not null check (
                char_length(iban) between 15 and 34
                and iban ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]+$'
              ),
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists idx_lead_datos_bancarios_empresa
  on public.lead_datos_bancarios (company_id);

-- El lead tiene que ser de la misma empresa que la fila.
create or replace function app.lead_datos_bancarios_misma_empresa()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (
    select 1 from public.leads l
     where l.id = new.lead_id and l.company_id = new.company_id
  ) then
    raise exception 'El lead no es de esta empresa' using errcode = '23514';
  end if;
  return new;
end $$;

revoke all on function app.lead_datos_bancarios_misma_empresa() from public, anon, authenticated;

drop trigger if exists trg_lead_datos_bancarios_misma_empresa on public.lead_datos_bancarios;
create trigger trg_lead_datos_bancarios_misma_empresa
  before insert or update on public.lead_datos_bancarios
  for each row execute function app.lead_datos_bancarios_misma_empresa();

alter table public.lead_datos_bancarios enable row level security;
alter table public.lead_datos_bancarios force row level security;

drop policy if exists lead_banco_super on public.lead_datos_bancarios;
create policy lead_banco_super on public.lead_datos_bancarios
  for all to authenticated using (app.is_superadmin()) with check (app.is_superadmin());

drop policy if exists lead_banco_admin_only on public.lead_datos_bancarios;
create policy lead_banco_admin_only on public.lead_datos_bancarios
  for all to authenticated
  using (company_id = app.current_company_id() and app.has_role('company_admin'))
  with check (company_id = app.current_company_id() and app.has_role('company_admin'));

revoke all on public.lead_datos_bancarios from anon;
grant select, insert, update, delete on public.lead_datos_bancarios to authenticated;
grant all on public.lead_datos_bancarios to service_role;

comment on table public.lead_datos_bancarios is
  '2026-12-04: IBAN opcional del lead (1:1). Solo admin por RLS; la app usa service_role y enmascara. Al convertir pasa a customer_bank_accounts y se borra.';

-- 2) «Entrar como» solo para el superadmin --------------------------------------
drop policy if exists registro_sensible_admin on public.registro_acciones_sensibles;
create policy registro_sensible_admin on public.registro_acciones_sensibles
  for select to authenticated
  using (
    company_id = app.current_company_id()
    and app.has_role('company_admin')
    and accion <> 'entrar_como'
  );

-- 3) Valoración tras cada servicio ----------------------------------------------
alter table public.company_settings
  add column if not exists valoracion_dias_entre_peticiones integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'company_settings_valoracion_dias_chk'
       and conrelid = 'public.company_settings'::regclass
  ) then
    alter table public.company_settings
      add constraint company_settings_valoracion_dias_chk
      check (valoracion_dias_entre_peticiones between 0 and 365);
  end if;
end $$;

comment on column public.company_settings.valoracion_dias_entre_peticiones is
  '2026-12-04: días mínimos entre dos peticiones de valoración al mismo cliente; 0 = tras cada servicio.';

notify pgrst, 'reload schema';
