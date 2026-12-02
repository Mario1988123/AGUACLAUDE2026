"use client";

import { Label } from "@/shared/ui/label";
import type { DecisionCierre } from "./logica";

const BTN = "min-h-14 rounded-xl border-2 px-2 text-sm font-bold transition";
const ON = "border-primary bg-primary/10 text-primary";
const OFF = "border-border bg-card hover:bg-muted/40";

/**
 * Cierre de una visita extra «pendiente de decidir»: el técnico (o la
 * oficina) elige si se cobra o entra en garantía. A 390 px, dos botones
 * grandes a dos columnas, igual que el bloque de cobro.
 */
export function BloqueDecisionCobro({
  valor,
  onChange,
  motivo,
}: {
  valor: DecisionCierre | null;
  onChange: (v: DecisionCierre) => void;
  motivo?: string | null;
}) {
  return (
    <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3 dark:border-amber-900 dark:bg-amber-950/30">
      <Label className="text-sm font-bold uppercase tracking-wide">¿Esta visita se cobra?</Label>
      {motivo && <p className="text-xs text-muted-foreground">Motivo: {motivo}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => onChange("cobrar")}
          aria-pressed={valor === "cobrar"}
          className={`${BTN} ${valor === "cobrar" ? ON : OFF}`}
        >
          Se cobra
        </button>
        <button
          type="button"
          onClick={() => onChange("garantia")}
          aria-pressed={valor === "garantia"}
          className={`${BTN} ${valor === "garantia" ? ON : OFF}`}
        >
          Garantía
        </button>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Garantía: no se cobra al cliente. Si se cobra, eliges la tarifa y el cobro como en cualquier
        mantenimiento a pagar.
      </p>
    </div>
  );
}
