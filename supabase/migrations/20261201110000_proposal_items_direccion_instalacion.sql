-- 20261201110000_proposal_items_direccion_instalacion.sql
--
-- Dirección de instalación por línea de propuesta (asistente de venta, fase 14
-- «Varias direcciones», secciones 5.6, 12 y 17.2 de
-- docs/DISENO_ASISTENTE_VENTA_MOVIL.md).
--
-- nulo = la dirección principal del cliente, como hasta ahora. Al generar el
-- contrato, el valor viaja a contract_items.installation_address_id (que existe
-- desde 20260501121300_contracts.sql) SOLO cuando la línea lo trae.
--
-- Solo añade una columna nula (aditiva, tolerante a despliegue no atómico):
-- no toca datos, ni políticas (proposal_items hereda las de proposals por
-- company_id, sin enumerar columnas: 20260501121200_proposals.sql), ni
-- triggers. Ninguna vista ni función enumera las columnas de proposal_items
-- (la copia de «Duplicar propuesta» usa select *, y la dirección viaja con ella).
-- Lo escribe solo el asistente con el interruptor company_settings.extra
-- .multi_direccion encendido; lo clásico nunca envía la clave.

alter table public.proposal_items
  add column if not exists installation_address_id uuid
  references public.addresses(id) on delete set null;

create index if not exists idx_proposal_items_installation_address
  on public.proposal_items(installation_address_id)
  where installation_address_id is not null;

comment on column public.proposal_items.installation_address_id is
  'Dirección donde se instala esta línea (varias direcciones de entrega, asistente de venta). Nulo = la dirección principal del cliente, como hasta ahora.';

notify pgrst, 'reload schema';
