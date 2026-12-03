import Link from "next/link";
import { listLoadingRequests, listWarehouses } from "@/modules/warehouses/actions";
import { assertModuleActive } from "@/shared/lib/auth/module-guard";
import { listWarehouseStockSummary } from "@/modules/warehouses/stock-summary-actions";
import { listVanCandidates } from "@/modules/agenda/actions";
import { listProducts } from "@/modules/products/actions";
import { STATUS_LABEL_LR } from "@/modules/warehouses/constants";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { Badge } from "@/shared/ui/badge";
import { WarehousesManager } from "@/modules/warehouses/warehouse-form";
import { StockSummaryCards } from "@/modules/warehouses/stock-summary-cards";
import { CreateLoadingRequestButton } from "@/modules/warehouses/loading-request-form";
import { DeliverLoadingRequestButton } from "@/modules/warehouses/deliver-button";
import { listStockAlerts } from "@/modules/warehouses/alert-actions";
import { StockAlertsPanel } from "@/modules/warehouses/alerts-panel";
import { getInventoryValuation } from "@/modules/warehouses/import-actions";
import { ProductosSinCoste } from "@/modules/warehouses/productos-sin-coste";
import { requireSession } from "@/shared/lib/auth/session";
import { isProductEditor } from "@/modules/products/permissions";
import { esGestorStock } from "@/shared/lib/auth/role-scope";
import { listarDescargasPendientes } from "@/modules/warehouses/descarga-servidor";
import { DescargasPanel } from "@/modules/warehouses/descargas-panel";

export const dynamic = "force-dynamic";

export default async function AlmacenesPage() {
  await assertModuleActive("warehouses");
  const [warehouses, requests, team, stockSummary, products, alerts, valoracion] =
    await Promise.all([
      listWarehouses(),
      listLoadingRequests(),
      listVanCandidates(),
      listWarehouseStockSummary().catch(() => []),
      listProducts().catch(() => []),
      listStockAlerts({ status: "active" }).catch(() => []),
      getInventoryValuation().catch(() => ({ almacenes: [], sinCoste: [] })),
    ]);
  const session = await requireSession();
  const puedeEditarCoste = isProductEditor(session);
  // Descargas de retirada (2026-12-03): las confirma la oficina. Van en su
  // propia tarjeta y fuera de la tabla de cargas.
  const gestor = esGestorStock(session);
  const descargas =
    gestor && session.company_id
      ? await listarDescargasPendientes(session.company_id).catch(() => [])
      : [];
  const cargas = requests.filter((r) => r.kind !== "descarga");
  const valuation = valoracion.almacenes;
  const totalValuationCents = valuation.reduce(
    (s, v) => s + v.total_value_cents,
    0,
  );
  const fmtEur = (cents: number) =>
    new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(
      cents / 100,
    );
  const KIND_BADGE: Record<string, string> = {
    main: "Principal",
    secondary: "Secundario",
    vehicle: "Furgoneta",
    external_supplier: "Proveedor",
  };
  const whMap = new Map(warehouses.map((w) => [w.id, w.name]));
  const totalAlerts = stockSummary.reduce((s, w) => s + w.low_stock_alerts, 0);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Almacenes</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {warehouses.length} almacenes · {cargas.length} solicitudes de carga
          {totalAlerts > 0 && ` · ${totalAlerts} alertas stock bajo`}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 flex-wrap">
            <span>🧠 Alertas inteligentes</span>
            {alerts.length > 0 && (
              <Badge variant="destructive">{alerts.length} stock</Badge>
            )}
            {(() => {
              const pendingLoads = cargas.filter(
                (r) => r.status !== "delivered" && r.status !== "cancelled",
              ).length;
              return pendingLoads > 0 ? (
                <Badge variant="warning">{pendingLoads} cargas pendientes</Badge>
              ) : null;
            })()}
            {descargas.length > 0 && (
              <a href="#descargas">
                <Badge variant="warning">{descargas.length} descargas por confirmar</Badge>
              </a>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <StockAlertsPanel alerts={alerts} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between flex-wrap gap-2">
            <span>Almacenes y furgonetas</span>
            <span className="text-xs font-normal text-muted-foreground">
              {warehouses.filter((w) => w.kind !== "vehicle").length} fijos ·{" "}
              {warehouses.filter((w) => w.kind === "vehicle").length} furgonetas
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <WarehousesManager warehouses={warehouses} teamMembers={team} />
        </CardContent>
      </Card>

      {descargas.length > 0 && (
        <Card id="descargas" className="scroll-mt-20">
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              Descargas por confirmar
              <Badge variant="warning">{descargas.length}</Badge>
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              Equipos retirados que el técnico lleva en su furgoneta. Confírmalos
              en el almacén que dijo o elige otro.
            </p>
          </CardHeader>
          <CardContent>
            <DescargasPanel
              descargas={descargas}
              almacenes={warehouses.map((w) => ({ id: w.id, name: w.name, kind: w.kind }))}
            />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2">
              Solicitudes de carga
              {(() => {
                const pendingCount = cargas.filter(
                  (r) => r.status !== "delivered" && r.status !== "cancelled",
                ).length;
                return pendingCount > 0 ? (
                  <Badge variant="warning">{pendingCount} pendientes</Badge>
                ) : (
                  <span className="text-xs font-normal text-muted-foreground">
                    {cargas.length} total
                  </span>
                );
              })()}
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={"/almacenes/reserva" as never}
                className="inline-flex h-11 items-center rounded-xl border border-border px-3 text-sm font-semibold hover:bg-muted"
              >
                Carga de reserva
              </Link>
              <CreateLoadingRequestButton
                warehouses={warehouses.map((w) => ({ id: w.id, name: w.name, kind: w.kind }))}
                products={products.map((p) => ({ id: p.id, name: p.name }))}
              />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {cargas.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Sin solicitudes. Cada técnico pide su carga sugerida desde «Mi
              furgoneta» (trabajos del día + reserva − lo que ya lleva).
            </p>
          ) : (
            <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm">
              <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="py-2 text-left">Origen → Destino</th>
                  <th className="py-2 text-left">Para</th>
                  <th className="py-2 text-left">Estado</th>
                  <th className="py-2 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {cargas.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2">
                      {whMap.get(r.source_warehouse_id) ?? "?"} →{" "}
                      {whMap.get(r.destination_warehouse_id) ?? "?"}
                    </td>
                    <td className="py-2 text-xs">{r.needed_for ?? "—"}</td>
                    <td className="py-2">
                      <Badge variant={r.status === "delivered" ? "success" : "secondary"}>
                        {STATUS_LABEL_LR[r.status] ?? r.status}
                      </Badge>
                    </td>
                    <td className="py-2 text-right">
                      {r.status !== "delivered" && r.status !== "cancelled" && (
                        <DeliverLoadingRequestButton id={r.id} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </CardContent>
      </Card>

      {valuation.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between flex-wrap gap-2">
              <span>💰 Valoración del inventario</span>
              <span className="text-2xl font-extrabold tabular-nums">
                {fmtEur(totalValuationCents)}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-3 text-xs text-muted-foreground">
              Suma de unidades × coste medio ponderado (CMP) por almacén.
              Refleja el capital inmovilizado.
            </p>
            <ProductosSinCoste productos={valoracion.sinCoste} puedeEditar={puedeEditarCoste} />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {valuation.map((v) => (
                <div
                  key={v.warehouse_id}
                  className="rounded-xl border bg-card p-3"
                >
                  <div className="text-xs font-bold uppercase text-muted-foreground">
                    {KIND_BADGE[v.warehouse_kind] ?? v.warehouse_kind}
                  </div>
                  <div className="truncate font-bold">{v.warehouse_name}</div>
                  <div className="mt-1 flex items-baseline justify-between">
                    <span className="text-xs text-muted-foreground">
                      {v.total_units} ud
                    </span>
                    <span className="text-lg font-extrabold tabular-nums">
                      {fmtEur(v.total_value_cents)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Stock por almacén</CardTitle>
        </CardHeader>
        <CardContent>
          <StockSummaryCards data={stockSummary} />
        </CardContent>
      </Card>
    </div>
  );
}
