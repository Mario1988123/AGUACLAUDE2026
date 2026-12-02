"use client";

/**
 * Varias direcciones (bloque B, Mario 2026-12-02): en una instalación que no
 * es la última del contrato, el técnico elige qué cobra hoy: solo lo de los
 * equipos de esta instalación o todo lo pendiente. Lo que no se cobre queda
 * pendiente para la siguiente instalación. Solo se pinta cuando aplica; si no,
 * el paso de cobro es el de siempre.
 */

import { Check, Info } from "lucide-react";
import { TEXTO_ALCANCE, type AlcanceCobro } from "@/modules/contracts/instalaciones-por-direccion";
import { cn } from "@/shared/lib/utils";

function euros(cents: number): string {
  return `${(cents / 100).toFixed(2).replace(".", ",")} €`;
}

export function SelectorAlcanceCobro({
  alcance,
  onCambiar,
  pendientesFuera,
}: {
  alcance: AlcanceCobro;
  onCambiar: (a: AlcanceCobro) => void;
  /** Cobros pendientes que NO entran en lo elegido (quedan para la siguiente). */
  pendientesFuera: { n: number; cents: number };
}) {
  const opciones: AlcanceCobro[] = ["esta", "todo"];
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-foreground">¿Qué se cobra en esta instalación?</p>
      <div role="radiogroup" aria-label="Qué se cobra en esta instalación" className="grid gap-2 sm:grid-cols-2">
        {opciones.map((a) => {
          const marcada = alcance === a;
          return (
            <button
              key={a}
              type="button"
              role="radio"
              aria-checked={marcada}
              onClick={() => onCambiar(a)}
              className={cn(
                "flex min-h-12 items-start gap-2 rounded-xl border-2 p-3 text-left transition-colors",
                marcada ? "border-primary bg-primary/5" : "border-border bg-card hover:bg-muted",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2",
                  marcada ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40",
                )}
              >
                {marcada && <Check className="h-3 w-3" />}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-foreground">{TEXTO_ALCANCE[a].titulo}</span>
                <span className="block text-xs text-muted-foreground">{TEXTO_ALCANCE[a].detalle}</span>
              </span>
            </button>
          );
        })}
      </div>
      {pendientesFuera.n > 0 && (
        <p className="flex items-start gap-2 rounded-lg bg-muted p-2 text-xs text-muted-foreground">
          <Info aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {pendientesFuera.n === 1
            ? `Queda 1 cobro pendiente (${euros(pendientesFuera.cents)}) para la siguiente instalación.`
            : `Quedan ${pendientesFuera.n} cobros pendientes (${euros(pendientesFuera.cents)}) para la siguiente instalación.`}
        </p>
      )}
    </div>
  );
}
