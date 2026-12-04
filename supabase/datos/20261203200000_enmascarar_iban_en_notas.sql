-- =============================================================================
-- Auditoría 2026-12-03 · I1 · IBAN escritos en las notas libres
-- SIN APLICAR. Lo lanza Mario (o se aplica con su permiso) en producción.
--
-- Qué hace (en una sola transacción):
--   0) Recuento previo (bloque SELECT: ejecútalo solo primero si quieres ver cifras).
--   1) Clientes con un IBAN en las notas que NO está en customer_bank_accounts:
--      lo da de alta allí (sin validar, principal solo si no tiene otra cuenta).
--   2) Leads ya convertidos: lo mismo, en la ficha del cliente resultante.
--   2b) Leads SIN convertir (Mario 2026-12-04): el IBAN pasa al campo nuevo
--      del lead (tabla lead_datos_bancarios) si aún no tiene uno. Al
--      convertirlo en cliente, la app lo pasa a su cuenta bancaria.
--   3) Tapa el IBAN en las notas de leads y clientes (4+4: «ES91 **** 1332")
--      y deja intacto el resto del texto. Misma máscara que la app
--      (src/shared/lib/validations/datos-sensibles.ts).
--   4) Comprueba que no queda ninguno; si queda alguno, aborta.
--
-- Recuento del 03-12-2026 (SELECT en producción, Infinity):
--   · leads con IBAN en notas: 42 (38 en grupos de 4 + 4 en formato CCC
--     «ES99 9999 9999 99 9999999999»). 33 convertidos: en 31 la cuenta ya está
--     en el cliente; 2 convertidos sin ella; 9 sin convertir.
--   · clientes con IBAN en notas: 29 (25 + 2 en formato CCC + 1 belga + 1
--     irlandés, ambos con dígito de control válido). En 26 la cuenta ya está
--     guardada; 1 tiene otra cuenta; 2 no tienen ninguna.
--   · La auditoría contó 63: su patrón no cogía el formato CCC ni los
--     extranjeros.
--   · DNI/NIE en notas (formato): 2 leads y 1 cliente. NO se tocan (pueden
--     ser datos de contacto legítimos); solo se cuentan.
--
-- ORDEN (2026-12-04): PRIMERO la migración
--   supabase/migrations/20261204130000_iban_lead_registro_soporte_valoraciones.sql
-- (crea lead_datos_bancarios) y DESPUÉS este script. Si la tabla no existe,
-- el script se detiene antes de tocar nada.
-- Recuento del 04-12-2026: 9 leads sin convertir con IBAN en notas (ninguno
-- borrado) → 9 filas esperadas en lead_datos_bancarios.
-- =============================================================================

-- 0) RECUENTO PREVIO (solo lectura) ------------------------------------------
select 'leads' tabla, count(*) con_iban
from public.leads
where notes ~* '(^|[^0-9a-z])es[ .-]?[0-9]{2}([ .-]?[0-9]){20}([^0-9]|$)'
union all
select 'customers', count(*)
from public.customers
where notes ~* '(^|[^0-9a-z])es[ .-]?[0-9]{2}([ .-]?[0-9]){20}([^0-9]|$)'
   or notes ~ '(^|[^0-9A-Za-z])BE[0-9]{2}([ .-]?[0-9]){12}([^0-9A-Za-z]|$)'
   or notes ~ '(^|[^0-9A-Za-z])IE[0-9]{2}([ .-]?[A-Z0-9]){18}([^0-9A-Za-z]|$)'
union all
select 'leads sin convertir (IBAN -> lead_datos_bancarios)', count(*)
from public.leads
where converted_to_customer_id is null
  and notes ~* '(^|[^0-9a-z])es[ .-]?[0-9]{2}([ .-]?[0-9]){20}([^0-9]|$)'
union all
select 'dni_nie_en_notas (no se toca)', count(*) from (
  select notes from public.leads union all select notes from public.customers
) n
where notes ~* '(^|[^0-9a-z])([xyz][ -]?[0-9]{7}|[0-9]{8})[ -]?[a-z]([^0-9a-z]|$)';

begin;

-- La tabla del IBAN del lead tiene que existir (migración 20261204130000).
do $$
begin
  if to_regclass('public.lead_datos_bancarios') is null then
    raise exception 'Falta aplicar la migración 20261204130000 (lead_datos_bancarios): no se toca nada';
  end if;
end $$;

-- Extrae el primer IBAN (compacto, en mayúsculas) de un texto de notas.
create or replace function pg_temp.iban_de_notas(t text) returns text
language sql immutable as $$
  select upper(regexp_replace(coalesce(
    substring(t from '(?i)es[ .-]?[0-9]{2}(?:[ .-]?[0-9]){20}'),
    substring(t from 'BE[0-9]{2}(?:[ .-]?[0-9]){12}'),
    substring(t from 'IE[0-9]{2}(?:[ .-]?[A-Z0-9]){18}')
  ), '[ .-]', '', 'g'))
$$;

-- Tapa todos los IBAN del texto (ES, BE, IE: los que hay en producción).
create or replace function pg_temp.tapar_iban(t text) returns text
language sql immutable as $$
  select regexp_replace(regexp_replace(regexp_replace(t,
    '(^|[^0-9A-Za-z])[Ee][Ss][ .-]?([0-9]{2})(?:[ .-]?[0-9]){16}[ .-]?([0-9])[ .-]?([0-9])[ .-]?([0-9])[ .-]?([0-9])(?![0-9])',
    '\1ES\2 **** \3\4\5\6', 'g'),
    '(^|[^0-9A-Za-z])BE([0-9]{2})(?:[ .-]?[0-9]){8}[ .-]?([0-9])[ .-]?([0-9])[ .-]?([0-9])[ .-]?([0-9])(?![0-9A-Za-z])',
    '\1BE\2 **** \3\4\5\6', 'g'),
    '(^|[^0-9A-Za-z])IE([0-9]{2})(?:[ .-]?[A-Z0-9]){14}[ .-]?([A-Z0-9])[ .-]?([A-Z0-9])[ .-]?([A-Z0-9])[ .-]?([A-Z0-9])(?![0-9A-Za-z])',
    '\1IE\2 **** \3\4\5\6', 'g')
$$;

-- 1) y 2) Pasar a customer_bank_accounts las cuentas que no estén ya --------
with origen as (
  select c.id customer_id, c.company_id, pg_temp.iban_de_notas(c.notes) iban
  from public.customers c
  where pg_temp.iban_de_notas(c.notes) is not null
  union
  select l.converted_to_customer_id, l.company_id, pg_temp.iban_de_notas(l.notes)
  from public.leads l
  join public.customers c on c.id = l.converted_to_customer_id and c.company_id = l.company_id
  where l.converted_to_customer_id is not null
    and pg_temp.iban_de_notas(l.notes) is not null
),
nuevas as (
  select distinct on (o.customer_id, o.iban) o.*
  from origen o
  where not exists (
    select 1 from public.customer_bank_accounts b
    where b.customer_id = o.customer_id
      and b.deleted_at is null
      and upper(regexp_replace(b.iban, '[ .-]', '', 'g')) = o.iban
  )
)
insert into public.customer_bank_accounts
  (customer_id, company_id, iban, is_primary, is_validated)
select n.customer_id, n.company_id, n.iban,
       not exists (
         select 1 from public.customer_bank_accounts b
         where b.customer_id = n.customer_id and b.deleted_at is null
       ),
       false
from nuevas n;
-- Esperado hoy: unas 4-5 filas (2 clientes sin cuenta, 1 con otra cuenta y
-- los 2 leads convertidos cuya cuenta no estaba en el cliente).

-- 2b) Leads sin convertir: el IBAN pasa al campo del lead ---------------------
insert into public.lead_datos_bancarios (lead_id, company_id, iban)
select l.id, l.company_id, pg_temp.iban_de_notas(l.notes)
from public.leads l
where l.converted_to_customer_id is null
  and pg_temp.iban_de_notas(l.notes) is not null
on conflict (lead_id) do nothing;
-- Esperado hoy: 9 filas.

-- Comprobación: ningún lead sin convertir se queda sin su IBAN.
do $$
declare
  perdidos int;
begin
  select count(*) into perdidos
  from public.leads l
  where l.converted_to_customer_id is null
    and pg_temp.iban_de_notas(l.notes) is not null
    and not exists (select 1 from public.lead_datos_bancarios b where b.lead_id = l.id);
  if perdidos > 0 then
    raise exception 'Hay % leads sin convertir cuyo IBAN no se ha guardado: se deshace todo', perdidos;
  end if;
end $$;

-- 3) Tapar el IBAN en las notas ----------------------------------------------
update public.customers
set notes = pg_temp.tapar_iban(notes)
where pg_temp.iban_de_notas(notes) is not null;

update public.leads
set notes = pg_temp.tapar_iban(notes)
where pg_temp.iban_de_notas(notes) is not null;

-- 4) Comprobación: no puede quedar ninguno ------------------------------------
do $$
declare
  restantes int;
begin
  select count(*) into restantes from (
    select notes from public.customers
    union all select notes from public.leads
  ) n
  where pg_temp.iban_de_notas(notes) is not null;
  if restantes > 0 then
    raise exception 'Quedan % notas con IBAN: se deshace todo', restantes;
  end if;
end $$;

commit;
