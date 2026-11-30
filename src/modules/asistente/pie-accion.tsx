"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Spinner } from "@/shared/ui/spinner";
import { cn } from "@/shared/lib/utils";

/**
 * Pie fijo con Atrás / Siguiente (Regla del Pulgar): 56 px, abajo y a la
 * derecha. «Siguiente» nunca va desactivado (Siguiente no regaña): solo espera
 * mientras guarda.
 */
export function PieAccion({
  onAtras,
  onSiguiente,
  textoSiguiente = "Siguiente",
  ocultarAtras,
  guardando,
}: {
  onAtras: () => void;
  onSiguiente: () => void;
  textoSiguiente?: string;
  ocultarAtras?: boolean;
  guardando?: boolean;
}) {
  return (
    <div className="sticky bottom-0 z-10 md:-bottom-4 lg:-bottom-8 border-t border-border bg-card/95 px-3 pb-[calc(0.75rem+var(--safe-bottom))] pt-3 backdrop-blur supports-[backdrop-filter]:bg-card/85 md:px-5">
      <div className="flex items-center justify-between gap-2">
        {ocultarAtras ? (
          <span />
        ) : (
          <button
            type="button"
            onClick={onAtras}
            className="flex min-h-[56px] items-center gap-1 rounded-xl px-4 text-base font-medium text-foreground transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted"
          >
            <ChevronLeft aria-hidden className="h-5 w-5" />
            Atrás
          </button>
        )}
        <button
          type="button"
          onClick={onSiguiente}
          aria-busy={guardando || undefined}
          disabled={guardando}
          className={cn(
            "flex min-h-[56px] min-w-[10rem] items-center justify-center gap-2 rounded-xl bg-primary px-6 text-base font-semibold text-primary-foreground transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none disabled:opacity-80",
          )}
        >
          {guardando ? <Spinner aria-label="Guardando" className="h-5 w-5" /> : null}
          {textoSiguiente}
          {!guardando && <ChevronRight aria-hidden className="h-5 w-5" />}
        </button>
      </div>
    </div>
  );
}
