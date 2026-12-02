import Link from "next/link";
import { CheckCircle2, FileText, Landmark, ShieldAlert, User } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { Badge } from "@/shared/ui/badge";
import { ChargeWithGoCardlessButton } from "./charge-button";
import { TEXTO_CARGO_GC, type FilaPorCobrar, type PagoDomiciliado } from "./domiciliados";

const EUR = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });
const FECHA = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", year: "numeric" });
const MOMENTO: Record<string, string> = { on_signature: "A la firma", on_installation: "Al instalar" };

function Cabecera({ p }: { p: PagoDomiciliado }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="break-words font-semibold text-foreground">{p.customer_name}</p>
        <p className="break-words text-sm text-muted-foreground">
          {p.concept} · {MOMENTO[p.moment] ?? p.moment} · {FECHA.format(new Date(p.created_at))}
        </p>
      </div>
      <span className="shrink-0 font-semibold tabular-nums text-foreground">{EUR.format(p.amount_cents / 100)}</span>
    </div>
  );
}

function Enlaces({ p }: { p: PagoDomiciliado }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      <Link href={`/contratos/${p.contract_id}` as never} prefetch={false} className="inline-flex min-h-10 items-center gap-1.5 font-medium text-primary underline-offset-2 hover:underline">
        <FileText aria-hidden className="h-4 w-4" />
        {p.contract_reference ? `Contrato ${p.contract_reference}` : "Ver contrato"}
      </Link>
      <Link href={`/clientes/${p.customer_id}` as never} prefetch={false} className="inline-flex min-h-10 items-center gap-1.5 font-medium text-primary underline-offset-2 hover:underline">
        <User aria-hidden className="h-4 w-4" />
        Ficha del cliente
      </Link>
    </div>
  );
}

function Vacio({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

/**
 * Las dos listas del admin (fase A3): pagos iniciales domiciliados por
 * cobrar, con el botón de GoCardless de siempre, y domiciliados cuyo cliente
 * aún no ha firmado la autorización. Móvil primero: tarjetas, no tabla.
 */
export function ListasDomiciliados({
  porCobrar,
  sinAutorizacion,
}: {
  porCobrar: FilaPorCobrar[];
  sinAutorizacion: PagoDomiciliado[];
}) {
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <Landmark aria-hidden className="h-5 w-5" />
            Pagos iniciales domiciliados por cobrar
            <Badge variant="secondary">{porCobrar.length}</Badge>
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            El cliente ya firmó la autorización. El cargo se lanza a mano: GoCardless lo pide al banco y el pago pasa a
            cobrado cuando se confirma.
          </p>
        </CardHeader>
        <CardContent>
          {porCobrar.length === 0 ? (
            <Vacio>No hay pagos domiciliados con autorización pendientes de cobrar.</Vacio>
          ) : (
            <ul className="divide-y divide-border">
              {porCobrar.map((p) => (
                <li key={p.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                  <Cabecera p={p} />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Enlaces p={p} />
                    {p.cargoVivo ? (
                      <Badge variant="secondary" className="gap-1">
                        <CheckCircle2 aria-hidden className="h-3.5 w-3.5" />
                        {TEXTO_CARGO_GC[p.cargoVivo] ?? p.cargoVivo}
                      </Badge>
                    ) : (
                      <ChargeWithGoCardlessButton
                        mandates={p.mandatos}
                        defaultAmountCents={p.amount_cents}
                        description={`${p.concept} · ${p.contract_reference ?? "Contrato"}`}
                        contractId={p.contract_id}
                        contractPaymentId={p.id}
                        size="sm"
                      />
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <ShieldAlert aria-hidden className="h-5 w-5" />
            Domiciliados sin autorización firmada
            <Badge variant={sinAutorizacion.length > 0 ? "warning" : "secondary"}>{sinAutorizacion.length}</Badge>
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            Sin la autorización no se puede cobrar por el banco. El comercial puede reenviar el enlace de firma
            desde el asistente. Si el cliente prefiere pagar en mano, se cobra desde el contrato.
          </p>
        </CardHeader>
        <CardContent>
          {sinAutorizacion.length === 0 ? (
            <Vacio>Todos los pagos domiciliados tienen la autorización firmada.</Vacio>
          ) : (
            <ul className="divide-y divide-border">
              {sinAutorizacion.map((p) => (
                <li key={p.id} className="space-y-1 py-3 first:pt-0 last:pb-0">
                  <Cabecera p={p} />
                  <Enlaces p={p} />
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
