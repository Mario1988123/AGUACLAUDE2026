"use client";

/**
 * Puntos a mano ligados a un cliente (Mario 2026-12-10): asignar o descontar
 * puntos a un comercial cuando la venta o el alquiler se da de alta sin
 * contrato. Se abre desde el botón «Puntos» de la ficha y, como aviso, al
 * terminar «Añadir equipo» con modalidad venta, alquiler o renting.
 */

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Award } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { notify } from "@/shared/hooks/use-toast";
import { formatDateES } from "@/shared/lib/format-date";
import {
  asignarPuntosClienteSafeAction,
  datosPuntosClienteSafeAction,
  type DatosPuntosCliente,
} from "./manual-actions";

const SELECT_CLS =
  "h-11 w-full rounded-xl border border-input bg-background px-3 text-base sm:h-10 sm:text-sm";

export interface SugerenciaPuntos {
  /** Equipos dados de alta (principal + complementos + extras). */
  equipos: number;
  /** Motivo ya escrito, editable. */
  motivo: string;
}

interface DialogProps {
  customerId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Viene del aviso tras «Añadir equipo»: propone puntos y motivo. */
  sugerencia?: SugerenciaPuntos | null;
}

export function PuntosClienteDialog({ customerId, open, onOpenChange, sugerencia }: DialogProps) {
  const router = useRouter();
  const [datos, setDatos] = useState<DatosPuntosCliente | null>(null);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [usuarioId, setUsuarioId] = useState("");
  const [modo, setModo] = useState<"sumar" | "descontar">("sumar");
  const [puntos, setPuntos] = useState("");
  const [motivo, setMotivo] = useState("");
  const [pending, startTransition] = useTransition();
  const desdeAlta = !!sugerencia;

  useEffect(() => {
    if (!open) return;
    let vivo = true;
    setDatos(null);
    setErrorCarga(null);
    setModo("sumar");
    setMotivo(sugerencia?.motivo ?? "");
    setPuntos("");
    datosPuntosClienteSafeAction(customerId).then((r) => {
      if (!vivo) return;
      if (!r.ok) {
        setErrorCarga(r.error);
        return;
      }
      setDatos(r.data);
      setUsuarioId(r.data.dueno_id ?? "");
      if (sugerencia && r.data.puntos_por_equipo > 0) {
        setPuntos(String(r.data.puntos_por_equipo * Math.max(1, sugerencia.equipos)));
      }
    });
    return () => {
      vivo = false;
    };
  }, [open, customerId, sugerencia]);

  const n = Math.round(Number(puntos.replace(",", ".")));
  const puedeGuardar =
    !!datos && !!usuarioId && Number.isFinite(n) && n > 0 && motivo.trim().length >= 3 && !pending;

  function guardar() {
    if (!puedeGuardar) return;
    startTransition(async () => {
      const r = await asignarPuntosClienteSafeAction({
        customer_id: customerId,
        user_id: usuarioId,
        puntos: modo === "descontar" ? -n : n,
        motivo: motivo.trim(),
        origen: desdeAlta ? "alta_equipo" : "ficha",
      });
      if (!r.ok) {
        notify.error("No se pudieron guardar los puntos", r.error);
        return;
      }
      const nombre = datos?.usuarios.find((u) => u.id === usuarioId)?.nombre ?? "";
      notify.success(
        modo === "descontar" ? `Descontados ${n} puntos a ${nombre}` : `${n} puntos para ${nombre}`,
      );
      onOpenChange(false);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="gap-5">
        <DialogHeader>
          <DialogTitle>{desdeAlta ? "¿Es una venta nueva?" : "Puntos a mano"}</DialogTitle>
          <DialogDescription>
            {desdeAlta
              ? "Has dado de alta el equipo sin contrato, así que nadie ha sumado puntos por esta venta. Si es nueva, asígnaselos al comercial."
              : "Suma o descuenta puntos a una persona del equipo por este cliente. Cuentan en el ranking y en las comisiones del mes."}
          </DialogDescription>
        </DialogHeader>

        {errorCarga ? (
          <p className="text-sm text-destructive">{errorCarga}</p>
        ) : !datos ? (
          <p className="text-sm text-muted-foreground">Cargando…</p>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="pc-usuario">Para</Label>
              <select
                id="pc-usuario"
                value={usuarioId}
                onChange={(e) => setUsuarioId(e.target.value)}
                className={SELECT_CLS}
              >
                <option value="">Elige a quién</option>
                {datos.usuarios.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.nombre}
                    {u.id === datos.dueno_id ? " (dueño del cliente)" : ""}
                  </option>
                ))}
              </select>
            </div>

            {!desdeAlta && (
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Sumar o descontar">
                {(["sumar", "descontar"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={modo === m}
                    onClick={() => setModo(m)}
                    className={`h-11 rounded-xl border-2 text-sm font-bold sm:h-10 ${
                      modo === m
                        ? m === "sumar"
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-destructive bg-destructive/10 text-destructive"
                        : "border-border text-muted-foreground"
                    }`}
                  >
                    {m === "sumar" ? "Sumar" : "Descontar"}
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="pc-puntos">Puntos</Label>
              <Input
                id="pc-puntos"
                inputMode="numeric"
                value={puntos}
                onChange={(e) => setPuntos(e.target.value.replace(/[^\d]/g, ""))}
                placeholder="50"
                className="h-11 text-base sm:h-10 sm:text-sm"
              />
              {datos.puntos_por_equipo > 0 && (
                <p className="text-xs text-muted-foreground">
                  Una venta con contrato da {datos.puntos_por_equipo} puntos por equipo
                  {sugerencia && sugerencia.equipos > 1 ? ` (aquí ${sugerencia.equipos} equipos)` : ""}.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pc-motivo">Motivo</Label>
              <Input
                id="pc-motivo"
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                maxLength={300}
                placeholder="Venta cerrada fuera del CRM"
                className="h-11 text-base sm:h-10 sm:text-sm"
              />
            </div>

            {datos.historial.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-muted-foreground">Ajustes anteriores</p>
                <ul className="max-h-40 space-y-1 overflow-y-auto text-xs">
                  {datos.historial.map((h) => (
                    <li key={h.id} className="flex items-baseline justify-between gap-2 rounded-lg bg-muted/50 px-2 py-1.5">
                      <span className="min-w-0">
                        <span className="font-medium">{h.usuario}</span>
                        {h.motivo ? <span className="text-muted-foreground"> · {h.motivo}</span> : null}
                        <span className="block text-muted-foreground">
                          {formatDateES(h.fecha)}
                          {h.hecho_por ? ` · por ${h.hecho_por}` : ""}
                        </span>
                      </span>
                      <span
                        className={`shrink-0 font-bold tabular-nums ${h.puntos < 0 ? "text-destructive" : "text-primary"}`}
                      >
                        {h.puntos > 0 ? `+${h.puntos}` : h.puntos}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={pending}
            className="h-11 sm:h-9"
          >
            {desdeAlta ? "No es venta nueva" : "Cancelar"}
          </Button>
          <Button
            variant={modo === "descontar" ? "destructive" : "default"}
            onClick={guardar}
            disabled={!puedeGuardar}
            className="h-11 sm:h-9"
          >
            {pending
              ? "Guardando…"
              : modo === "descontar"
                ? "Descontar puntos"
                : "Asignar puntos"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Botón de la ficha del cliente (solo para admin y director comercial). */
export function PuntosClienteButton({ customerId }: { customerId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Award className="h-3 w-3" /> Puntos
      </Button>
      <PuntosClienteDialog customerId={customerId} open={open} onOpenChange={setOpen} />
    </>
  );
}
