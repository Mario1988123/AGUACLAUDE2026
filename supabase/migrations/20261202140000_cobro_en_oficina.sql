-- Fase 0 instalaciones (2026-12-02, respuestas 1 y 2 de Mario).
-- «Pago en oficina»: al cerrar la instalación con pagos sin cobrar, el
-- técnico elige cobrar ahora o dejarlos para la oficina. Esos pagos siguen
-- `status = 'pending'` (no se han cobrado) y se marcan aquí para que el
-- cierre los dé por gestionados y administración sepa que los tiene que
-- cobrar. Aditiva: sin la migración, el código sigue funcionando (deja la
-- marca en las notas del pago y avisa igual).

alter table public.contract_payments
  add column if not exists cobrar_en_oficina boolean not null default false,
  add column if not exists cobrar_en_oficina_at timestamptz,
  add column if not exists cobrar_en_oficina_por uuid references auth.users(id) on delete set null,
  add column if not exists cobrar_en_oficina_installation_id uuid references public.installations(id) on delete set null;

comment on column public.contract_payments.cobrar_en_oficina is
  'El técnico cerró la instalación sin cobrarlo y lo dejó para la oficina («Pago en oficina»). Sigue pendiente hasta que se cobre.';
comment on column public.contract_payments.cobrar_en_oficina_installation_id is
  'Instalación en cuyo cierre se dejó para la oficina.';

-- Lista de administración: pendientes de cobrar en oficina por empresa.
create index if not exists idx_cp_cobrar_en_oficina
  on public.contract_payments(company_id)
  where cobrar_en_oficina and status = 'pending';

-- Respuesta 1 de Mario (2026-12-02): la fecha de inicio acordada ya NO es solo
-- informativa: al cerrar la instalación fija service_start_date. Se corrige el
-- comentario de la columna (20261202100000). Idempotente.
do $$ begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'contracts' and column_name = 'fecha_inicio_acordada'
  ) then
    comment on column public.contracts.fecha_inicio_acordada is
      'Fecha de inicio acordada por el comercial (por defecto la de la firma). Al cerrar la instalación fija service_start_date: si es pasada el contrato cuenta como activo desde ella; si es futura lo activa el cron ese día.';
  end if;
end $$;
