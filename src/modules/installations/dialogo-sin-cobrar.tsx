"use client";

import { Building2, Coins, X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { eurosCierre } from "./cobros-gestionados";

/**
 * «Te vas sin cobrar X €» (respuestas 1 y 2 de Mario, 2026-12-02). Sale al
 * pulsar «Completar instalación» si queda algún pago de esta instalación sin
 * cobrar. Dos salidas: volver al cobro o dejarlo para la oficina.
 */
export function DialogoSinCobrar({
  pagos,
  pendiente,
  onCobrar,
  onOficina,
  onCerrar,
}: {
  pagos: Array<{ id: string; concept: string; amount_cents: number }>;
  pendiente: boolean;
  onCobrar: () => void;
  onOficina: () => void;
  onCerrar: () => void;
}) {
  const total = pagos.reduce((s, p) => s + p.amount_cents, 0);
  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sin-cobrar-titulo"
    >
      <div className="w-full max-w-md rounded-t-2xl bg-card shadow-2xl sm:rounded-2xl pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex items-start justify-between gap-3 border-b p-4">
          <div>
            <h3 id="sin-cobrar-titulo" className="text-lg font-bold">
              Te vas sin cobrar {eurosCierre(total)}
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Antes de cerrar, cóbralo o di que se cobra en la oficina.
            </p>
          </div>
          <button
            type="button"
            onClick={onCerrar}
            className="-m-2 rounded-lg p-2 text-muted-foreground hover:bg-muted"
            aria-label="Cerrar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <ul className="divide-y px-4">
          {pagos.map((p) => (
            <li key={p.id} className="flex items-baseline justify-between gap-3 py-2.5 text-sm">
              <span className="min-w-0 truncate">{p.concept}</span>
              <span className="shrink-0 font-semibold tabular-nums">{eurosCierre(p.amount_cents)}</span>
            </li>
          ))}
        </ul>
        <div className="grid gap-2 p-4">
          <Button size="lg" variant="success" onClick={onCobrar} disabled={pendiente} className="w-full">
            <Coins className="h-4 w-4" /> Cobrar ahora
          </Button>
          <Button size="lg" variant="outline" onClick={onOficina} disabled={pendiente} className="w-full">
            <Building2 className="h-4 w-4" /> {pendiente ? "Cerrando…" : "Pago en oficina"}
          </Button>
          <p className="text-center text-xs text-muted-foreground">
            «Pago en oficina» cierra la instalación y avisa a administración para que lo cobre.
          </p>
        </div>
      </div>
    </div>
  );
}
