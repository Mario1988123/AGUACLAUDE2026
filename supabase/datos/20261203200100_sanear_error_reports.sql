-- =============================================================================
-- Auditoría 2026-12-03 · M1/I3 · Nombres de clientes en error_reports
-- SIN APLICAR.
--
-- Desde este cambio, logClientErrorAction guarda el mensaje ya saneado
-- (src/modules/error-reports/sanear.ts). Esto limpia los que ya están:
-- quita lo entrecomillado y el «(asignado a …)».
--
-- Recuento del 03-12-2026: 45 avisos; 18 con texto entrecomillado o
-- «asignado a» (11 son el aviso de duplicado con nombre de cliente y de
-- comercial). 0 con correos. 0 con más de 12 meses (la purga del cron diario
-- empezará a borrar cuando los haya).
-- =============================================================================

-- Recuento previo (solo lectura)
select count(*) as con_nombres
from public.error_reports
where message ~ '"[^"]+"' or message ~ '«[^»]+»' or message ~* '\(asignad[oa] a [^)]+\)';

begin;

update public.error_reports
set message = regexp_replace(
      regexp_replace(
        regexp_replace(message, '"[^"\n]{1,200}"', '"…"', 'g'),
        '«[^»\n]{1,200}»', '«…»', 'g'),
      '\(asignad[oa] a [^)]{1,120}\)', '(asignado a …)', 'gi'),
    updated_at = now()
where message ~ '"[^"]+"' or message ~ '«[^»]+»' or message ~* '\(asignad[oa] a [^)]+\)';

-- Debe salir 0.
select count(*) as quedan
from public.error_reports
where message ~ '"[^"…]+"' or message ~ '«[^»…]+»' or message ~* '\(asignad[oa] a [^)…]+\)';

commit;
