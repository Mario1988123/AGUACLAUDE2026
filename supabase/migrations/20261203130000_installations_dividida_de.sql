-- Auditoría 2026-12-03, tanda 2 M8: puntos al dividir instalaciones.
--
-- Regla decidida: una instalación creada con «Dividir» NO suma
-- points_per_installation propios; el instalador cobra los puntos una sola
-- vez, por la instalación original. Para distinguirla, la instalación nueva
-- guarda de cuál salió.
--
-- Aditiva y sin datos: las divididas antes de esta migración se reconocen por
-- el evento `installation.split` (payload.nueva_instalacion_id), que el código
-- consulta como respaldo.

alter table public.installations
  add column if not exists dividida_de uuid
    references public.installations(id) on delete set null;

comment on column public.installations.dividida_de is
  'Instalación de la que salió con «Dividir». Si no es nula, cerrarla no da points_per_installation (se dan por la original).';

create index if not exists installations_dividida_de_idx
  on public.installations (dividida_de)
  where dividida_de is not null;
