import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import type { SessionClaims } from "@/shared/lib/auth/session";
import { cargarHistorialCuotas, puedeGestionarImpagos } from "./cuotas-historial-servidor";
import { HistorialCuotasLista } from "./historial-cuotas-lista";
import { CobroManualBoton } from "./cobro-manual-dialog";
import { CobroFinancieraBoton } from "./cobro-financiera-dialog";

const eur = (c: number) => new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(c / 100);

/**
 * Historial de pagos del contrato, mes a mes (Mario 2026-12-04). Ancla
 * `#historial-cuotas` para entrar desde la ficha del cliente y la lista de
 * impagos.
 */
export async function HistorialCuotasCard({ session, contractId }: { session: SessionClaims; contractId: string }) {
  let historial: Awaited<ReturnType<typeof cargarHistorialCuotas>> = null;
  let fallo: string | null = null;
  try {
    historial = await cargarHistorialCuotas(session, contractId);
  } catch (e) {
    fallo = e instanceof Error ? e.message : String(e);
  }
  if (!historial && !fallo) return null;
  const gestiona = puedeGestionarImpagos(session);
  return (
    <Card id="historial-cuotas" className="scroll-mt-20">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
          <span>Historial de pagos</span>
          {gestiona && (
            <Link
              href={"/contratos/impagos" as never}
              className="inline-flex min-h-11 items-center rounded-xl px-2 text-sm font-semibold text-primary hover:underline"
            >
              Ver todos los impagos
            </Link>
          )}
        </CardTitle>
        {historial && (
          <p className="text-sm text-muted-foreground">
            {historial.financiera
              ? `Renting con financiera${historial.financiera.nombre ? ` (${historial.financiera.nombre})` : ""}: la cuota la cobra la financiera al cliente; aquí se registra lo que la financiera paga a la empresa.`
              : historial.domiciliado
              ? "Domiciliado: cada cuota se da por cobrada el día que se genera (recibo de Tadossi). Si el banco la devuelve, márcala como impagada."
              : "Por transferencia: las cuotas quedan pendientes hasta que se marcan como cobradas."}
          </p>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {fallo ? (
          <p className="text-sm text-destructive">No se pudo cargar el historial: {fallo}</p>
        ) : historial ? (
          <>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-muted/50 p-2">
                <p className="text-xs text-muted-foreground">Cobrado</p>
                <p className="font-semibold tabular-nums">{eur(historial.totales.cobrado_cents)}</p>
              </div>
              <div className="rounded-xl bg-muted/50 p-2">
                <p className="text-xs text-muted-foreground">Pendiente</p>
                <p className="font-semibold tabular-nums">{eur(historial.totales.pendiente_cents)}</p>
              </div>
              <div className={`rounded-xl p-2 ${historial.totales.impagadas > 0 ? "bg-destructive/10" : "bg-muted/50"}`}>
                <p className="text-xs text-muted-foreground">Impagado</p>
                <p className={`font-semibold tabular-nums ${historial.totales.impagadas > 0 ? "text-destructive" : ""}`}>
                  {eur(historial.totales.impagado_cents)}
                </p>
              </div>
            </div>
            {gestiona && historial.financiera && historial.financiera.estado === "pending" && (
              historial.financiera.asignada && historial.financiera.firmado ? (
                <CobroFinancieraBoton
                  contractId={contractId}
                  financiera={historial.financiera.nombre}
                  esperadoCents={historial.financiera.esperado_cents}
                  reservaCents={historial.financiera.reserva_cents}
                />
              ) : (
                <p className="rounded-xl bg-muted/50 p-3 text-sm text-muted-foreground">
                  {historial.financiera.asignada
                    ? "Cuando se firme el contrato podrás registrar el cobro de la financiera."
                    : "Asigna la financiera del contrato para poder registrar su cobro."}
                </p>
              )
            )}
            {gestiona && <CobroManualBoton contractId={contractId} filas={historial.filas} />}
            <HistorialCuotasLista filas={historial.filas} puedeGestionar={gestiona} />
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
