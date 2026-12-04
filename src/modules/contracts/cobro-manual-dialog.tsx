"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { errorCobroSinValidar } from "./cobro-apunte";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Textarea } from "@/shared/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { MoneyInput } from "@/shared/components/money-input";
import { notify } from "@/shared/hooks/use-toast";
import { madridDateKey } from "@/shared/lib/format-date";
import { cn } from "@/shared/lib/utils";
import {
  METODOS_CON_APUNTE,
  MOTIVOS_COBRO_MANUAL,
  etiquetaMetodo,
  nombreMes,
  puedeMarcarCobrada,
  validarCobroManual,
  type FilaHistorial,
  type MotivoCobroManual,
} from "@/modules/invoices/cuotas-estado";
import { registrarCobroManualAction } from "./cuotas-impago-actions";

const eur = (c: number) => new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(c / 100);

function nuevaClave(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // Respaldo (navegadores viejos): UUID v4 con Math.random.
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function nombreCuota(f: FilaHistorial): string {
  const mes = nombreMes(f.periodo);
  return mes ? mes.charAt(0).toUpperCase() + mes.slice(1) : f.concepto;
}

/**
 * «Añadir cobro manual» del historial de pagos (Mario 2026-12-04). Solo para
 * administración (lo decide quien lo monta). La clave de idempotencia se crea
 * al abrir y se mantiene en los reintentos: dos clics = un cobro.
 */
export function CobroManualBoton({ contractId, filas }: { contractId: string; filas: FilaHistorial[] }) {
  const router = useRouter();
  const [pendiente, startTransition] = useTransition();
  const [abierto, setAbierto] = useState(false);
  const [clave, setClave] = useState("");
  const [importe, setImporte] = useState<number | null>(null);
  const [fecha, setFecha] = useState("");
  const [metodo, setMetodo] = useState<string>("cash");
  const [motivo, setMotivo] = useState<MotivoCobroManual>("regularizacion");
  const [nota, setNota] = useState("");
  const [cuotaId, setCuotaId] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const hoy = useMemo(() => madridDateKey(new Date()), []);

  // Cuotas a las que se puede aplicar: mensuales impagadas o pendientes.
  const cuotas = useMemo(
    () => filas.filter((f) => !!f.periodo && !/^1ª cuota/i.test(f.concepto) && puedeMarcarCobrada(f.estado)),
    [filas],
  );
  const cuota = cuotas.find((c) => c.id === cuotaId) ?? null;

  function abrir() {
    setClave(nuevaClave());
    setImporte(null);
    setFecha(madridDateKey(new Date()));
    setMetodo("cash");
    setMotivo("regularizacion");
    setNota("");
    setCuotaId("");
    setError(null);
    setAbierto(true);
  }

  function elegirCuota(id: string) {
    setCuotaId(id);
    const c = cuotas.find((x) => x.id === id);
    if (c) {
      setImporte(c.importe_cents);
      setMotivo(c.estado === "impagada" ? "regularizacion" : "cuota_atrasada");
    }
  }

  function guardar() {
    if (cuota?.cobro_sin_validar) {
      setError(errorCobroSinValidar(cuota.cobro_sin_validar));
      return;
    }
    const datos = { importeCents: cuota ? cuota.importe_cents : importe, fecha, metodo, motivo, nota };
    const v = validarCobroManual(datos, hoy);
    if (!v.ok) {
      setError(v.error);
      return;
    }
    setError(null);
    startTransition(async () => {
      const r = await registrarCobroManualAction({
        contractId,
        clave,
        importeCents: v.importeCents,
        fecha: v.fecha,
        metodo: v.metodo,
        motivo: v.motivo,
        nota: v.nota,
        cuotaId: cuota?.id ?? null,
      });
      if (!r.ok) {
        setError(r.error);
        notify.error("No se pudo registrar el cobro", r.error);
        router.refresh();
        return;
      }
      notify.success(
        r.repetido ? "Ese cobro ya estaba registrado" : "Cobro registrado",
        cuota ? `${nombreCuota(cuota)} queda cobrada.` : "Queda validado en la cartera.",
      );
      setAbierto(false);
      router.refresh();
    });
  }

  return (
    <>
      <Button type="button" variant="outline" className="min-h-11 w-full gap-2 sm:w-auto" onClick={abrir}>
        <Plus aria-hidden className="h-4 w-4" /> Añadir cobro manual
      </Button>

      <Dialog open={abierto} onOpenChange={(o) => !o && !pendiente && setAbierto(false)}>
        <DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Añadir cobro manual</DialogTitle>
            <DialogDescription>
              Queda en el historial y en la cartera, ya validado con la fecha que pongas. No se emite factura.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {cuotas.length > 0 && (
              <div className="space-y-1.5">
                <Label htmlFor="cm-cuota">Aplicar a una cuota (opcional)</Label>
                <select
                  id="cm-cuota"
                  value={cuotaId}
                  disabled={pendiente}
                  onChange={(e) => elegirCuota(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base"
                >
                  <option value="">No, es un cobro suelto</option>
                  {cuotas.map((c) => (
                    <option key={c.id} value={c.id}>
                      {nombreCuota(c)} · {eur(c.importe_cents)} · {c.estado === "impagada" ? "impagada" : "pendiente"}
                      {c.cobro_sin_validar ? " · cobro sin validar" : ""}
                    </option>
                  ))}
                </select>
                {cuota && cuota.cobro_sin_validar ? (
                  <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                    {errorCobroSinValidar(cuota.cobro_sin_validar)}{" "}
                    <Link href={"/wallet" as never} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-2">
                      Ir a la cartera
                    </Link>
                  </p>
                ) : cuota ? (
                  <p className="text-xs text-muted-foreground">La cuota pasará a cobrada con este cobro.</p>
                ) : null}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="cm-importe">Importe</Label>
                <MoneyInput
                  id="cm-importe"
                  valueCents={cuota ? cuota.importe_cents : importe}
                  onChangeCents={setImporte}
                  disabled={pendiente || !!cuota}
                  className="min-h-11"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cm-fecha">Fecha del cobro</Label>
                <Input
                  id="cm-fecha"
                  type="date"
                  value={fecha}
                  max={hoy}
                  disabled={pendiente}
                  onChange={(e) => setFecha(e.target.value)}
                  className="min-h-11"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Método</Label>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Método de cobro">
                {METODOS_CON_APUNTE.map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={metodo === m}
                    disabled={pendiente}
                    onClick={() => setMetodo(m)}
                    className={cn(
                      "min-h-11 rounded-xl border px-3 text-sm font-medium",
                      metodo === m ? "border-primary bg-primary/10 text-primary" : "border-border bg-card",
                    )}
                  >
                    {etiquetaMetodo(m)}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Concepto</Label>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Concepto del cobro">
                {MOTIVOS_COBRO_MANUAL.map((m) => (
                  <button
                    key={m.valor}
                    type="button"
                    role="radio"
                    aria-checked={motivo === m.valor}
                    disabled={pendiente}
                    onClick={() => setMotivo(m.valor)}
                    className={cn(
                      "min-h-11 rounded-xl border px-3 text-sm font-medium",
                      motivo === m.valor ? "border-primary bg-primary/10 text-primary" : "border-border bg-card",
                    )}
                  >
                    {m.etiqueta}
                  </button>
                ))}
              </div>
              <Label htmlFor="cm-nota" className="sr-only">
                Nota
              </Label>
              <Textarea
                id="cm-nota"
                value={nota}
                maxLength={300}
                rows={2}
                disabled={pendiente}
                placeholder={motivo === "otro" ? "¿De qué es el cobro? (obligatorio)" : "Nota (opcional)"}
                onChange={(e) => setNota(e.target.value)}
              />
            </div>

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
            <Button type="button" className="min-h-11" disabled={pendiente || !!cuota?.cobro_sin_validar} onClick={guardar}>
              {pendiente ? "Guardando…" : "Registrar cobro"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
