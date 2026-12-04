"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Label } from "@/shared/ui/label";
import { Textarea } from "@/shared/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { notify } from "@/shared/hooks/use-toast";
import {
  ETIQUETA_ESTADO_CUOTA,
  METODOS_COBRO_MANUAL,
  MOTIVOS_IMPAGO,
  etiquetaMetodo,
  nombreMes,
  puedeMarcarCobrada,
  puedeMarcarImpagada,
  type EstadoCuota,
  type FilaHistorial,
} from "@/modules/invoices/cuotas-estado";
import { marcarCuotaCobradaAction, marcarCuotaImpagadaAction } from "./cuotas-impago-actions";
import { errorCobroSinValidar } from "./cobro-apunte";

export type FilaLista = FilaHistorial & {
  /** En la lista de impagos de la empresa. */
  contract_id?: string;
  contrato_ref?: string;
  customer_id?: string | null;
  cliente?: string;
};

const VARIANTE: Record<EstadoCuota, "default" | "secondary" | "success" | "warning" | "destructive" | "outline"> = {
  tadossi: "success",
  cobrada: "success",
  regularizada: "default",
  pendiente: "warning",
  impagada: "destructive",
  anulada: "secondary",
  financiera: "success",
};

const eur = (c: number) => new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(c / 100);
const fecha = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Madrid" }).format(new Date(iso)) : "";

function titulo(f: FilaLista): string {
  if (/^1ª cuota/i.test(f.concepto)) return "1ª cuota (al firmar)";
  if (f.estado === "financiera") return f.concepto;
  const mes = nombreMes(f.periodo);
  return mes ? mes.charAt(0).toUpperCase() + mes.slice(1) : f.concepto;
}

export function HistorialCuotasLista({ filas, puedeGestionar }: { filas: FilaLista[]; puedeGestionar: boolean }) {
  const router = useRouter();
  const [pendiente, startTransition] = useTransition();
  const [impago, setImpago] = useState<FilaLista | null>(null);
  const [cobro, setCobro] = useState<FilaLista | null>(null);
  const [motivo, setMotivo] = useState<string>("");
  const [nota, setNota] = useState("");
  const [metodo, setMetodo] = useState<string>("transfer");

  function abrirImpago(f: FilaLista) {
    setMotivo("");
    setNota("");
    setImpago(f);
  }
  function abrirCobro(f: FilaLista) {
    setMetodo("transfer");
    setCobro(f);
  }

  function confirmarImpago() {
    if (!impago) return;
    const texto = [motivo, nota.trim()].filter(Boolean).join(" · ");
    startTransition(async () => {
      const r = await marcarCuotaImpagadaAction({ paymentId: impago.id, motivo: texto || null });
      if (!r.ok) {
        notify.error("No se pudo marcar como impagada", r.error);
        router.refresh();
        return;
      }
      notify.success("Cuota marcada como impagada");
      setImpago(null);
      router.refresh();
    });
  }
  function confirmarCobro() {
    if (!cobro) return;
    startTransition(async () => {
      const r = await marcarCuotaCobradaAction({ paymentId: cobro.id, metodo });
      if (!r.ok) {
        notify.error("No se pudo marcar como cobrada", r.error);
        router.refresh();
        return;
      }
      notify.success("Cuota marcada como cobrada");
      setCobro(null);
      router.refresh();
    });
  }

  if (filas.length === 0) {
    return <p className="text-sm text-muted-foreground">Todavía no hay cuotas generadas.</p>;
  }

  return (
    <>
      <ul className="divide-y divide-border">
        {filas.map((f) => {
          const esMensual = !!f.periodo && !/^1ª cuota/i.test(f.concepto);
          const verImpago = puedeGestionar && esMensual && puedeMarcarImpagada(f.estado);
          const bloqueoCartera = puedeGestionar && esMensual && puedeMarcarCobrada(f.estado) ? f.cobro_sin_validar ?? null : null;
          const verCobro = puedeGestionar && esMensual && puedeMarcarCobrada(f.estado) && !bloqueoCartera;
          const detalle = [
            f.fecha ? fecha(f.fecha) : null,
            f.quien,
            f.metodo && f.estado !== "tadossi" ? etiquetaMetodo(f.metodo) : null,
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <li key={f.id} className="py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold leading-tight">{titulo(f)}</p>
                  {f.cliente && f.contract_id && (
                    <p className="mt-0.5 text-sm">
                      <Link href={`/contratos/${f.contract_id}#historial-cuotas` as never} className="font-medium underline-offset-2 hover:underline">
                        {f.cliente} · {f.contrato_ref}
                      </Link>
                    </p>
                  )}
                  {detalle && <p className="mt-0.5 text-xs text-muted-foreground">{detalle}</p>}
                  {f.motivo && (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {f.estado === "financiera" ? f.motivo : `Motivo: ${f.motivo}`}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="font-semibold tabular-nums">{eur(f.importe_cents)}</span>
                  <Badge variant={VARIANTE[f.estado]}>{ETIQUETA_ESTADO_CUOTA[f.estado]}</Badge>
                </div>
              </div>
              {bloqueoCartera && (
                <p className="mt-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                  {errorCobroSinValidar(bloqueoCartera)}{" "}
                  <Link href={"/wallet" as never} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-2">
                    Ir a la cartera
                  </Link>
                </p>
              )}
              {(verImpago || verCobro) && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {verCobro && (
                    <Button type="button" size="sm" className="min-h-11 px-4" disabled={pendiente} onClick={() => abrirCobro(f)}>
                      Marcar cobrada
                    </Button>
                  )}
                  {verImpago && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="min-h-11 px-4 text-destructive"
                      disabled={pendiente}
                      onClick={() => abrirImpago(f)}
                    >
                      Marcar impagada
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <Dialog open={!!impago} onOpenChange={(o) => !o && !pendiente && setImpago(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Marcar como impagada</DialogTitle>
            <DialogDescription>
              {impago ? `${titulo(impago)} · ${eur(impago.importe_cents)}` : ""}. Contará para clientes en riesgo y saldrá en la
              lista de impagos hasta que la marques como cobrada.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Motivo (opcional)</Label>
              <div className="mt-2 flex flex-wrap gap-2">
                {MOTIVOS_IMPAGO.map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={motivo === m}
                    onClick={() => setMotivo(motivo === m ? "" : m)}
                    className={`min-h-11 rounded-xl border px-3 text-sm font-medium ${
                      motivo === m ? "border-primary bg-primary/10 text-primary" : "border-border bg-card"
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label htmlFor="nota-impago">Nota (opcional)</Label>
              <Textarea id="nota-impago" value={nota} maxLength={300} rows={2} onChange={(e) => setNota(e.target.value)} />
            </div>
          </div>
          <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" className="min-h-11" disabled={pendiente} onClick={() => setImpago(null)}>
              Cancelar
            </Button>
            <Button type="button" variant="destructive" className="min-h-11" disabled={pendiente} onClick={confirmarImpago}>
              {pendiente ? "Guardando…" : "Marcar impagada"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!cobro} onOpenChange={(o) => !o && !pendiente && setCobro(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Marcar como cobrada</DialogTitle>
            <DialogDescription>
              {cobro ? `${titulo(cobro)} · ${eur(cobro.importe_cents)}` : ""}. ¿Cómo se ha cobrado? En efectivo, tarjeta, bizum o
              transferencia queda apuntado en la cartera, ya validado.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Método de cobro">
            {METODOS_COBRO_MANUAL.map((m) => (
              <button
                key={m.valor}
                type="button"
                role="radio"
                aria-checked={metodo === m.valor}
                onClick={() => setMetodo(m.valor)}
                className={`min-h-11 rounded-xl border px-3 text-sm font-medium ${
                  metodo === m.valor ? "border-primary bg-primary/10 text-primary" : "border-border bg-card"
                } ${m.valor === "direct_debit" ? "col-span-2" : ""}`}
              >
                {m.etiqueta}
              </button>
            ))}
          </div>
          <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" className="min-h-11" disabled={pendiente} onClick={() => setCobro(null)}>
              Cancelar
            </Button>
            <Button type="button" className="min-h-11" disabled={pendiente} onClick={confirmarCobro}>
              {pendiente ? "Guardando…" : "Marcar cobrada"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
