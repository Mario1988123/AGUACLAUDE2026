import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/shared/lib/auth/session";
import { Card, CardContent } from "@/shared/ui/card";
import { listarCuotasImpagadas, puedeGestionarImpagos } from "@/modules/contracts/cuotas-historial-servidor";
import { HistorialCuotasLista } from "@/modules/contracts/historial-cuotas-lista";

export const dynamic = "force-dynamic";

const eur = (c: number) => new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(c / 100);

/**
 * Impagos de cuotas de la empresa (Mario 2026-12-04): las que la oficina ha
 * marcado como impagadas. Solo admin de empresa. Con «?ver=todas», también
 * las que ya se cobraron después.
 */
export default async function ImpagosPage({ searchParams }: { searchParams: Promise<{ ver?: string }> }) {
  const sp = await searchParams;
  const session = await requireSession();
  if (!session.company_id || !puedeGestionarImpagos(session)) redirect("/contratos");
  const todas = sp.ver === "todas";
  let filas: Awaited<ReturnType<typeof listarCuotasImpagadas>> = [];
  let fallo: string | null = null;
  try {
    filas = await listarCuotasImpagadas(session.company_id, { soloAbiertas: !todas });
  } catch (e) {
    fallo = e instanceof Error ? e.message : String(e);
  }
  const abiertas = filas.filter((f) => f.estado === "impagada");
  const total = abiertas.reduce((s, f) => s + f.importe_cents, 0);
  const pestana = (activa: boolean) =>
    `inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-semibold ${
      activa ? "bg-primary text-primary-foreground" : "border border-border bg-card"
    }`;

  return (
    <div className="space-y-5">
      <div>
        <Link href={"/contratos/alquileres" as never} prefetch={false} className="text-sm text-muted-foreground hover:underline">
          ← Cartera de alquileres
        </Link>
        <h1 className="text-2xl font-bold">Impagos de cuotas</h1>
        <p className="text-sm text-muted-foreground">
          {abiertas.length === 1 ? "1 cuota impagada" : `${abiertas.length} cuotas impagadas`}
          {abiertas.length > 0 ? ` · ${eur(total)}` : ""}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link href={"/contratos/impagos" as never} className={pestana(!todas)}>
          Sin cobrar
        </Link>
        <Link href={"/contratos/impagos?ver=todas" as never} className={pestana(todas)}>
          Todas (también cobradas después)
        </Link>
      </div>
      <p className="max-w-3xl text-sm text-muted-foreground">
        Las cuotas domiciliadas se dan por cobradas el día que se generan. Cuando el banco devuelva una, márcala como
        impagada desde el historial de pagos del contrato; cuando el cliente pague, márcala como cobrada.
      </p>
      <Card>
        <CardContent className="pt-4">
          {fallo ? (
            <p className="text-sm text-destructive">No se pudo cargar la lista: {fallo}</p>
          ) : filas.length === 0 ? (
            <p className="text-sm text-muted-foreground">No hay cuotas impagadas.</p>
          ) : (
            <HistorialCuotasLista filas={filas} puedeGestionar />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
