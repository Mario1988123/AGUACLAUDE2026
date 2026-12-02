"use client";

import { AlertTriangle, RotateCw, X } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { PULSACION } from "./cabecera-parte";

export type Banda = { texto: string; reintentar?: () => void };

/**
 * Banda «No se ha guardado» con «Reintentar» y aviso que se quita (sección
 * 8.4). Misma presentación que la del parte de instalación.
 */
export function BandaParte({
  banda,
  aviso,
  onQuitarAviso,
}: {
  banda: Banda | null;
  aviso: string | null;
  onQuitarAviso: () => void;
}) {
  if (banda) {
    return (
      <div role="alert" className="flex items-start gap-3 rounded-2xl border border-destructive bg-destructive/5 p-4">
        <AlertTriangle aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-foreground">No se ha guardado</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{banda.texto}</p>
        </div>
        {banda.reintentar && (
          <button
            type="button"
            onClick={banda.reintentar}
            className={cn(
              "flex min-h-12 shrink-0 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-sm font-medium text-foreground",
              PULSACION,
            )}
          >
            <RotateCw aria-hidden className="h-4 w-4" />
            Reintentar
          </button>
        )}
      </div>
    );
  }
  if (!aviso) return null;
  return (
    <div role="status" className="flex items-center gap-2 rounded-2xl border border-border bg-card px-4 py-2 text-sm text-foreground">
      <span className="min-w-0 flex-1">{aviso}</span>
      <button
        type="button"
        onClick={onQuitarAviso}
        aria-label="Quitar aviso"
        className="-mr-2 flex h-12 w-12 items-center justify-center rounded-xl text-muted-foreground"
      >
        <X aria-hidden className="h-4 w-4" />
      </button>
    </div>
  );
}

/** Texto del error de una acción que ni siquiera respondió. */
export function falloDeRed(e: unknown): { ok: false; error: string } {
  return { ok: false, error: e instanceof Error ? e.message : "Sin conexión" };
}
