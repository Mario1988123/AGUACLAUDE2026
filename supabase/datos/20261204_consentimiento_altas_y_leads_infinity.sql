-- APLICADO 2026-12-04. Mario (04-12-2026, selector de preguntas): registrar el
-- consentimiento comercial también de los clientes de INFINITY dados de alta a
-- mano (90) y de los que vienen de un lead (145). Idempotente: solo clientes sin
-- NINGÚN registro comercial (las negativas no se tocan).
insert into public.customer_consents
  (company_id, customer_id, kind, granted, source, source_ref_id, evidence, granted_at, recorded_by)
select c.company_id, c.id, 'commercial', true, 'manual', null,
       jsonb_build_object(
         'origen', 'declaracion_empresa',
         'nota', case when c.source_lead_id is null
                      then 'Declarado por la empresa (Mario, 04-12-2026): alta manual con consentimiento previo'
                      else 'Declarado por la empresa (Mario, 04-12-2026): cliente procedente de lead con consentimiento previo' end,
         'declarado_el', '2026-12-04'),
       timestamptz '2026-12-04 12:00:00+01', null
  from public.customers c
 where c.company_id = 'f02d586c-0dc6-49e4-83e5-e0f6e688237c'
   and c.deleted_at is null
   and c.external_code is null
   and not exists (select 1 from public.customer_consents cc
                    where cc.customer_id = c.id and cc.kind = 'commercial');
