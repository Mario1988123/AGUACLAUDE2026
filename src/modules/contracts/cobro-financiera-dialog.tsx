"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Landmark } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Textarea } from "@/shared/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { MoneyInput } from "@/shared/components/money-input";
import { notify } from "@/shared/hooks/use-toast";
import { madridDateKey } from "@/shared/lib/format-date";
import {
  MAX_MOTIVO_DIFERENCIA,
  avisoDiferencia,
  errorDiferencia,
  netoEsperado,
  validarCobroFinanciera,
  type DesgloseFinanciera,
} from "./cobro-financiera";
import { registrarCobroFinancieraAction } from "./cuotas-impago-actions";

const eur = (c: number) => new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(c / 100);

function Linea({ etiqueta, valor, fuerte }: { etiqueta: string; valor: string; fuerte?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${fuerte ? "font-semibold" : ""}`}>
      <dt className={fuerte ? "" : "text-muted-foreground"}>{etiqueta}</dt>
      <dd className="tabular-nums">{valor}</dd>
    </div>
  );
}

/**
 * «Registrar cobro de la financiera» (Mario 2026-12-04). Solo administración.
 * Enseña el desglose calculado con la configuración de la financiera
 * (capital, intereses que se queda, reserva, neto esperado) y pide el importe
 * REAL recibido (por defecto, el esperado). Si no coincide, pide motivo y
 * avisa. Lo usan el historial de pagos del contrato y Cartera › Financieras.
 */
export function CobroFinancieraBoton({
  contractId,
  financiera,
  desglose,
  origen = "historial_pagos",
  className,
}: {
  contractId: string;
  financiera: string | null;
  desglose: DesgloseFinanciera;
  origen?: "historial_pagos" | "panel_financieras";
  className?: string;
}) {
  const router = useRouter();
  const [pendiente, startTransition] = useTransition();
  const [abierto, setAbierto] = useState(false);
  const [importe, setImporte] = useState<number | null>(null);
  const [tocado, setTocado] = useState(false);
  const [fecha, setFecha] = useState("");
  const [reserva, setReserva] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const hoy = useMemo(() => madridDateKey(new Date()), []);
  const hayReserva = desglose.reservaCents > 0;
  const esperado = netoEsperado(desglose, hayReserva && reserva);
  const aviso = importe != null && importe > 0 ? avisoDiferencia(importe, esperado) : null;

  function abrir() {
    const conReserva = hayReserva;
    setReserva(conReserva);
    const e = netoEsperado(desglose, conReserva);
    setImporte(e && e > 0 ? e : null);
    setTocado(false);
    setFecha(madridDateKey(new Date()));
    setMotivo("");
    setError(null);
    setAbierto(true);
  }

  function cambiarReserva(v: boolean) {
    setReserva(v);
    // Si el admin no ha tocado el importe, sigue al esperado.
    if (!tocado) {
      const e = netoEsperado(desglose, hayReserva && v);
      setImporte(e && e > 0 ? e : null);
    }
  }

  function guardar() {
    if (pendiente) return;
    const v = validarCobroFinanciera(
      { importeCents: importe, fecha, reservaPendiente: hayReserva && reserva, motivoDiferencia: motivo },
      hoy,
    );
    if (!v.ok) {
      setError(v.error);
      return;
    }
    const errDif = errorDiferencia(v.importeCents, esperado, v.motivoDiferencia);
    if (errDif) {
      setError(errDif);
      return;
    }
    setError(null);
    startTransition(async () => {
      const r = await registrarCobroFinancieraAction({
        contractId,
        importeCents: v.importeCents,
        fecha: v.fecha,
        reservaPendiente: v.reservaPendiente,
        motivoDiferencia: v.motivoDiferencia,
        origen,
      });
      if (!r.ok) {
        setError(r.error);
        notify.error("No se pudo registrar el cobro", r.error);
        router.refresh();
        return;
      }
      if (r.repetido) notify.success("Ese cobro ya estaba registrado", eur(v.importeCents));
      else if (r.aviso) notify.warning("Cobro registrado con diferencia", r.aviso);
      else notify.success("Cobro de la financiera registrado", `${eur(v.importeCents)} · apuntado en la cartera`);
      setAbierto(false);
      router.refresh();
    });
  }

  const d = desglose;
  return (
    <>
      <Button type="button" className={className ?? "min-h-11 w-full gap-2 sm:w-auto"} onClick={abrir}>
        <Landmark aria-hidden className="h-4 w-4" /> Registrar cobro de la financiera
      </Button>

      <Dialog open={abierto} onOpenChange={(o) => !o && !pendiente && setAbierto(false)}>
        <DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Cobro de la financiera</DialogTitle>
            <DialogDescription>
              Lo que {financiera ? `paga ${financiera}` : "paga la financiera"} a la empresa por este renting. Queda en el
              historial como cobrado y en la cartera como apunte validado.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {d.capitalCents != null ? (
              <dl className="space-y-1 rounded-xl bg-muted/50 p-3 text-sm">
                {d.totalCuotasCents != null && d.cuotaClienteCents != null && d.plazoMeses != null && (
                  <Linea
                    etiqueta={`Cuotas del cliente (${d.plazoMeses} × ${eur(d.cuotaClienteCents)})`}
                    valor={eur(d.totalCuotasCents)}
                  />
                )}
                {d.interesesCents != null && (
                  <Linea etiqueta="Intereses que se queda la financiera" valor={eur(d.interesesCents)} />
                )}
                <Linea
                  etiqueta={d.origenCapital === "coeficiente" ? "Capital (cuota ÷ coeficiente)" : "Capital acordado"}
                  valor={eur(d.capitalCents)}
                />
                {hayReserva && (
                  <Linea etiqueta={`Reserva que retiene${reserva ? "" : " (no la retiene)"}`} valor={`− ${eur(reserva ? d.reservaCents : 0)}`} />
                )}
                {d.residualCents > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Residual al final del renting: {eur(d.residualCents)} (no se descuenta de este cobro).
                  </p>
                )}
                <div className="border-t border-border pt-1">
                  <Linea etiqueta="Neto esperado" valor={esperado != null ? eur(esperado) : "—"} fuerte />
                </div>
              </dl>
            ) : (
              <p className="flex gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  No se puede calcular lo esperado: {d.falta ?? "faltan datos de la financiera."} Pon a mano el importe que ha
                  llegado.
                </span>
              </p>
            )}

            {hayReserva && (
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-border px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0"
                  checked={reserva}
                  disabled={pendiente}
                  onChange={(e) => cambiarReserva(e.target.checked)}
                />
                <span>
                  La financiera retiene la reserva ({eur(d.reservaCents)}). Se apunta cuando la libere, desde Cartera ›
                  Financieras.
                </span>
              </label>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="cf-importe">Importe recibido</Label>
                <MoneyInput
                  id="cf-importe"
                  valueCents={importe}
                  onChangeCents={(v) => {
                    setTocado(true);
                    setImporte(v);
                  }}
                  disabled={pendiente}
                  className="min-h-11"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cf-fecha">Fecha del cobro</Label>
                <Input
                  id="cf-fecha"
                  type="date"
                  value={fecha}
                  max={hoy}
                  disabled={pendiente}
                  onChange={(e) => setFecha(e.target.value)}
                  className="min-h-11"
                />
              </div>
            </div>

            {aviso && (
              <div className="space-y-2 rounded-xl border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                <p className="flex gap-2 font-medium">
                  <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
                  {aviso}
                </p>
                <div className="space-y-1.5">
                  <Label htmlFor="cf-motivo">Motivo de la diferencia</Label>
                  <Textarea
                    id="cf-motivo"
                    rows={2}
                    maxLength={MAX_MOTIVO_DIFERENCIA}
                    value={motivo}
                    disabled={pendiente}
                    placeholder="Ej.: comisión de apertura, ajuste por scoring…"
                    onChange={(e) => setMotivo(e.target.value)}
                    className="bg-background"
                  />
                </div>
              </div>
            )}

            {error && (
              <p role="alert" className="text-sm font-medium text-destructive">
                {error}
              </p>
            )}
          </div>

          <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" className="min-h-11" disabled={pendiente} onClick={() => setAbierto(false)}>
              Cancelar
            </Button>
            <Button type="button" className="min-h-11" disabled={pendiente} onClick={guardar}>
              {pendiente ? "Guardando…" : "Registrar cobro"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
