-- NO APLICADA (2026-12-03, superauditoría tanda 3, I7)
-- Marca de «ya avisado de stock bajo» por producto: el cron diario avisa una
-- vez y no repite mientras siga bajo; al reponerse (existencias >= mínimo)
-- limpia la marca. Sin esta columna el cron sigue funcionando con la
-- deduplicación de 24 h de antes (src/modules/warehouses/aviso-stock-bajo.ts).
-- Solo la escribe el cron con service_role; no cambia RLS.

alter table public.products
  add column if not exists aviso_stock_bajo_at timestamptz;

comment on column public.products.aviso_stock_bajo_at is
  'Cuándo avisó el cron de stock bajo; null = sin aviso pendiente. Se limpia al reponer.';
