-- =============================================================================
-- 20261203100000_descarga_retirada.sql
--
-- DESCARGA de la retirada (Mario 2026-12-03). El equipo retirado va al
-- almacén donde el técnico dice que lo descarga; la oficina lo CONFIRMA (o lo
-- mueve a otro almacén), igual que se confirman las cargas de furgoneta.
--
-- Se reutilizan loading_requests / loading_request_items:
--   · loading_requests.kind            'carga' (todas las de siempre) | 'descarga'
--   · loading_requests.installation_id la retirada que la originó
--   · loading_request_items.state      estado del stock de la línea
--                                      (null = 'new', las cargas de siempre)
--
-- Mientras la descarga está pendiente el stock está en la FURGONETA del
-- técnico (entra con 'return' al cerrar la retirada); al confirmarla se
-- traspasa (transfer_out / transfer_in) al almacén final.
--
-- Aditiva e idempotente. Sin ella el código no crea descargas: el stock
-- vuelve directamente al almacén elegido, como antes.
-- =============================================================================

alter table public.loading_requests
  add column if not exists kind text not null default 'carga';

do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'loading_requests_kind_check'
      and conrelid = 'public.loading_requests'::regclass
  ) then
    alter table public.loading_requests
      add constraint loading_requests_kind_check check (kind in ('carga', 'descarga'));
  end if;
end $$;

alter table public.loading_requests
  add column if not exists installation_id uuid
    references public.installations(id) on delete set null;

alter table public.loading_request_items
  add column if not exists state app.stock_unit_state;

comment on column public.loading_requests.kind is
  'carga = furgoneta se carga desde un almacén; descarga = equipo retirado que el técnico descarga (lo confirma la oficina). 2026-12-03';
comment on column public.loading_requests.installation_id is
  'Retirada (installations kind=uninstall) que originó la descarga.';
comment on column public.loading_request_items.state is
  'Estado del stock de la línea (used/damaged… en descargas). null = new.';

create index if not exists idx_lr_descargas_abiertas
  on public.loading_requests (company_id, created_at)
  where kind = 'descarga' and status in ('requested', 'preparing', 'prepared', 'in_transit');

create index if not exists idx_lr_installation
  on public.loading_requests (installation_id)
  where installation_id is not null;

-- La retirada enlazada también debe ser de la misma empresa (mismo trigger
-- genérico de 20261002110000_fk_misma_empresa.sql, con la columna nueva).
drop trigger if exists trg_fk_misma_empresa on public.loading_requests;
create trigger trg_fk_misma_empresa
  before insert or update on public.loading_requests
  for each row execute function app.exigir_fk_misma_empresa(
    'source_warehouse_id:warehouses', 'destination_warehouse_id:warehouses',
    'installation_id:installations');

notify pgrst, 'reload schema';

-- Comprobación tras aplicar:
--   select column_name, data_type, column_default from information_schema.columns
--    where table_schema = 'public' and table_name in ('loading_requests', 'loading_request_items')
--      and column_name in ('kind', 'installation_id', 'state');
--   select kind, count(*) from public.loading_requests group by kind;
