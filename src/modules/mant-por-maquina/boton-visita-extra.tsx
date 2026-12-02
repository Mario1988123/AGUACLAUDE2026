"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarPlus } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { notify } from "@/shared/hooks/use-toast";
import { madridLocalToUtcISO } from "@/shared/lib/format-date";
import { createMaintenanceSafeAction } from "@/modules/maintenance/actions";
import { ETIQUETA_DECISION, type DecisionCobro } from "./logica";

const OPCIONES: DecisionCobro[] = ["pendiente_decidir", "cobrar", "garantia"];

/**
 * Alta de una visita extra (preventivo / correctivo) para UNA máquina, desde
 * su ficha. Reutiliza el alta manual de mantenimientos (kind 'one_off') con
 * motivo y decisión de cobro; si queda «pendiente de decidir», se elige al
 * cerrar la visita.
 */
export function BotonVisitaExtra({
  customerId,
  equipoId,
  equipoNombre,
  contractId = null,
}: {
  customerId: string;
  equipoId: string;
  equipoNombre: string;
  contractId?: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [fecha, setFecha] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T10:00`;
  });
  const [motivo, setMotivo] = useState("");
  const [decision, setDecision] = useState<DecisionCobro>("pendiente_decidir");

  function crear() {
    if (!motivo.trim()) {
      notify.warning("Escribe el motivo de la visita");
      return;
    }
    startTransition(async () => {
      const r = await createMaintenanceSafeAction({
        customer_id: customerId,
        customer_equipment_id: equipoId,
        ...(contractId ? { contract_id: contractId } : {}),
        kind: "one_off",
        scheduled_at: madridLocalToUtcISO(fecha) ?? new Date(fecha).toISOString(),
        is_charged: false,
        motivo: motivo.trim(),
        cobro_decision: decision,
        notes: "",
      });
      if (!r.ok) {
        notify.error("No se pudo crear la visita", r.error);
        return;
      }
      notify.success("Visita extra creada");
      setOpen(false);
      setMotivo("");
      router.refresh();
    });
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <CalendarPlus className="h-3.5 w-3.5" /> Visita extra
      </Button>
      {open && (
        <div
          className="fixed inset-0 z-[100] flex items-end justify-center bg-black/50 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-[max(0.5rem,env(safe-area-inset-top))] sm:items-center sm:p-4"
          onClick={() => !pending && setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="titulo-visita-extra"
            className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border bg-card shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              <div>
                <h2 id="titulo-visita-extra" className="text-lg font-bold">
                  Visita extra
                </h2>
                <p className="text-sm text-muted-foreground">{equipoNombre}</p>
              </div>
              <div className="space-y-1">
                <Label htmlFor="ve-motivo">Motivo</Label>
                <Input
                  id="ve-motivo"
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  maxLength={500}
                  placeholder="Preventivo, fuga, sabor raro…"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="ve-fecha">Fecha</Label>
                <Input
                  id="ve-fecha"
                  type="datetime-local"
                  value={fecha}
                  onChange={(e) => setFecha(e.target.value)}
                />
              </div>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Cobro</legend>
                <div className="grid grid-cols-1 gap-2">
                  {OPCIONES.map((o) => (
                    <label
                      key={o}
                      className={`flex min-h-12 cursor-pointer items-center gap-2 rounded-xl border-2 px-3 text-sm font-semibold transition ${
                        decision === o ? "border-primary bg-primary/10 text-primary" : "border-border bg-card"
                      }`}
                    >
                      <input
                        type="radio"
                        name="ve-cobro"
                        value={o}
                        checked={decision === o}
                        onChange={() => setDecision(o)}
                        className="h-4 w-4"
                      />
                      {ETIQUETA_DECISION[o]}
                    </label>
                  ))}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Si lo dejas pendiente, se decide al finalizar la visita.
                </p>
              </fieldset>
            </div>
            <div className="flex shrink-0 justify-end gap-2 border-t bg-muted/20 p-3">
              <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
                Cancelar
              </Button>
              <Button onClick={crear} disabled={pending} variant="success">
                {pending ? "Creando…" : "Crear visita"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
