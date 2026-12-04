"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Landmark } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { MoneyInput } from "@/shared/components/money-input";
import { notify } from "@/shared/hooks/use-toast";
import { madridDateKey } from "@/shared/lib/format-date";
import { validarCobroFinanciera } from "./cobro-financiera";
import { registrarCobroFinancieraAction } from "./cuotas-impago-actions";

const eur = (c: number) => new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(c / 100);

/**
 * «Registrar cobro de la financiera» del historial de pagos (Mario
 * 2026-12-04). Solo administración (lo decide quien lo monta). Importe
 * (por defecto el capital acordado con la financiera) y fecha real.
 */
export function CobroFinancieraBoton({
  contractId,
  financiera,
  esperadoCents,
  reservaCents,
}: {
  contractId: string;
  financiera: string | null;
  esperadoCents: number | null;
  reservaCents: number | null;
}) {
  const router = useRouter();
  const [pendiente, startTransition] = useTransition();
  const [abierto, setAbierto] = useState(false);
  const [importe, setImporte] = useState<number | null>(esperadoCents);
  const [fecha, setFecha] = useState("");
  const [reserva, setReserva] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hoy = useMemo(() => madridDateKey(new Date()), []);
  const hayReserva = (reservaCents ?? 0) > 0;

  function abrir() {
    setImporte(esperadoCents && esperadoCents > 0 ? esperadoCents : null);
    setFecha(madridDateKey(new Date()));
    setReserva(hayReserva);
    setError(null);
    setAbierto(true);
  }

  function guardar() {
    if (pendiente) return;
    const v = validarCobroFinanciera({ importeCents: importe, fecha, reservaPendiente: hayReserva && reserva }, hoy);
    if (!v.ok) {
      setError(v.error);
      return;
    }
    setError(null);
    startTransition(async () => {
      const r = await registrarCobroFinancieraAction({
        contractId,
        importeCents: v.importeCents,
        fecha: v.fecha,
        reservaPendiente: v.reservaPendiente,
      });
      if (!r.ok) {
        setError(r.error);
        notify.error("No se pudo registrar el cobro", r.error);
        router.refresh();
        return;
      }
      notify.success(r.repetido ? "Ese cobro ya estaba registrado" : "Cobro de la financiera registrado", eur(v.importeCents));
      setAbierto(false);
      router.refresh();
    });
  }

  return (
    <>
      <Button type="button" className="min-h-11 w-full gap-2 sm:w-auto" onClick={abrir}>
        <Landmark aria-hidden className="h-4 w-4" /> Registrar cobro de la financiera
      </Button>

      <Dialog open={abierto} onOpenChange={(o) => !o && !pendiente && setAbierto(false)}>
        <DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Cobro de la financiera</DialogTitle>
            <DialogDescription>
              Lo que {financiera ? `paga ${financiera}` : "paga la financiera"} a la empresa por este renting. Queda en el
              historial como cobrado y validado.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="cf-importe">Importe</Label>
                <MoneyInput
                  id="cf-importe"
                  valueCents={importe}
                  onChangeCents={setImporte}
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
            {esperadoCents ? (
              <p className="text-xs text-muted-foreground">Capital acordado con la financiera: {eur(esperadoCents)}.</p>
            ) : null}

            {hayReserva && (
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-border px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0"
                  checked={reserva}
                  disabled={pendiente}
                  onChange={(e) => setReserva(e.target.checked)}
                />
                <span>
                  La financiera retiene la reserva ({eur(reservaCents ?? 0)}). Se marca como cobrada cuando la libere, desde
                  Cartera › Financieras.
                </span>
              </label>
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
