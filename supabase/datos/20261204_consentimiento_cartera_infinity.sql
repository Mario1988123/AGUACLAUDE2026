-- NO APLICADO (2026-12-04, investigación de mejoras G3)
-- Registra el consentimiento COMERCIAL de la cartera importada de INFINITY AQUA.
-- Mario (03-12-2026): «todos los clientes importados dieron consentimiento
-- comercial». Los LEADS NO: siguen sin consentimiento (pendientes).
--
-- Qué cuenta como «importado» [decide]: clientes con `external_code` (el código
-- del programa anterior). Son 836 y se crearon todos el 17 y 18-06-2026, que es
-- la importación. Los demás clientes de Infinity NO entran:
--   · 147 salieron de un lead (source_lead_id) → mismo trato que los leads;
--   · 89 se dieron de alta a mano en la app después.
-- Si Mario quiere incluir también esos 89, ver el bloque opcional 3b.
--
-- Recuento previo en producción (SELECT del 04-12-2026):
--   Infinity: 1.072 clientes vivos; 1.071 sin ningún registro comercial y 1 con
--   NEGATIVA registrada (no se toca: una negativa manda).
--   Importados (external_code) vivos: 836, sin registro comercial: 836, con
--   registro: 0 → este script inserta 836 filas.
--
-- Idempotente: solo inserta si el cliente no tiene NINGÚN registro de
-- consentimiento comercial (ni concedido ni denegado). Repetirlo inserta 0.
-- Va en una transacción: si el recuento del paso 2 no cuadra, ROLLBACK.

begin;

-- 1) Comprobación previa (esperado hoy: 836 / 0).
select count(*) filter (where not exists (
         select 1 from public.customer_consents cc
          where cc.customer_id = c.id and cc.kind = 'commercial')) as sin_registro,
       count(*) filter (where exists (
         select 1 from public.customer_consents cc
          where cc.customer_id = c.id and cc.kind = 'commercial')) as con_registro
  from public.customers c
 where c.company_id = 'f02d586c-0dc6-49e4-83e5-e0f6e688237c'  -- INFINITY AQUA
   and c.deleted_at is null
   and c.external_code is not null;

-- 2) Registro del consentimiento comercial.
insert into public.customer_consents
  (company_id, customer_id, kind, granted, source, source_ref_id, evidence, granted_at, recorded_by)
select c.company_id,
       c.id,
       'commercial',
       true,
       'manual',
       null,
       jsonb_build_object(
         'origen', 'declaracion_empresa',
         'nota', 'Declarado por la empresa (Mario, 03-12-2026): cartera importada con consentimiento previo',
         'declarado_el', '2026-12-03',
         'importado_el', to_char(c.created_at at time zone 'Europe/Madrid', 'YYYY-MM-DD'),
         'external_code', c.external_code
       ),
       timestamptz '2026-12-03 12:00:00+01',
       null
  from public.customers c
 where c.company_id = 'f02d586c-0dc6-49e4-83e5-e0f6e688237c'
   and c.deleted_at is null
   and c.external_code is not null
   and not exists (
     select 1 from public.customer_consents cc
      where cc.customer_id = c.id and cc.kind = 'commercial'
   );
-- Esperado: INSERT 0 836 la primera vez; INSERT 0 0 si se repite.

-- 3) Comprobación posterior (esperado: 0 importados sin registro).
select count(*) as importados_sin_registro
  from public.customers c
 where c.company_id = 'f02d586c-0dc6-49e4-83e5-e0f6e688237c'
   and c.deleted_at is null
   and c.external_code is not null
   and not exists (
     select 1 from public.customer_consents cc
      where cc.customer_id = c.id and cc.kind = 'commercial'
   );

commit;

-- 3b) OPCIONAL (solo si Mario lo confirma): los 89 dados de alta a mano en la
-- app, sin lead de origen. Misma inserción cambiando el filtro
--   `c.external_code is not null`
-- por
--   `c.external_code is null and c.source_lead_id is null`
-- y la nota por «Declarado por la empresa (Mario, AAAA-MM-DD): alta manual con
-- consentimiento previo».
