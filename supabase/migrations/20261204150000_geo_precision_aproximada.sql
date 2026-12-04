-- Geocodificación nocturna: aceptar resultados APROXIMADOS (Mario 2026-12-04).
--
-- La cola nocturna (/api/cron/geocodificar) guardaba solo el portal exacto.
-- Ahora también guarda el centro de la calle o del municipio, marcado como
-- aproximado en `geo_precision`, para que las direcciones salgan en el mapa y
-- en las rutas aunque haya que afinar la chincheta. Las exactas mandan: la
-- cola nunca pisa una exacta ni empeora una aproximada (calle > municipio).
--
--   exacta     → portal encontrado por la cola.
--   calle      → centro de la calle (aproximada).
--   municipio  → centro del pueblo (aproximada).
--   null       → sin marcar: chincheta puesta a mano, alta con el formulario o
--                geocodificación anterior a esta columna (se trata como buena).
--
-- Aditiva: columna nueva con CHECK, índice parcial y un trigger que borra la
-- marca cuando alguien cambia las coordenadas sin tocar `geo_precision` (la
-- oficina mueve la chincheta → deja de ser aproximada). La cola escribe
-- siempre `geo_precision` junto a las coordenadas, así que el trigger no la
-- toca.

alter table public.addresses
  add column if not exists geo_precision text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.addresses'::regclass and conname = 'addresses_geo_precision_check'
  ) then
    alter table public.addresses
      add constraint addresses_geo_precision_check
      check (geo_precision is null or geo_precision in ('exacta', 'calle', 'municipio'));
  end if;
end $$;

comment on column public.addresses.geo_precision is
  '2026-12-04: precisión de las coordenadas puestas por la cola nocturna: exacta (portal), calle o municipio (aproximadas). null = sin marcar (chincheta a mano o anterior). Se borra sola si cambian las coordenadas sin indicar precisión.';

create index if not exists idx_addresses_geo_aproximada
  on public.addresses (company_id, created_at)
  where geo_precision in ('calle', 'municipio') and deleted_at is null;

create or replace function public.addresses_limpiar_geo_precision()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (new.latitude is distinct from old.latitude or new.longitude is distinct from old.longitude)
     and new.geo_precision is not distinct from old.geo_precision then
    new.geo_precision := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_addresses_limpiar_geo_precision on public.addresses;
create trigger trg_addresses_limpiar_geo_precision
  before update of latitude, longitude on public.addresses
  for each row execute function public.addresses_limpiar_geo_precision();

notify pgrst, 'reload schema';
