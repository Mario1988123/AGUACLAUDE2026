"use client";

import { useState, useTransition } from "react";
import { notify } from "@/shared/hooks/use-toast";
import { cn } from "@/shared/lib/utils";
import { ETIQUETA_VISION_APPS, type VisionApps } from "./ajustes";
import { setVisionAppsSafeAction } from "./actions";

const OPCIONES: Array<{ valor: VisionApps; detalle: string }> = [
  {
    valor: "default",
    detalle: "Las pantallas de siempre, en ordenador, tablet y móvil.",
  },
  {
    valor: "as",
    detalle:
      "En tablet y móvil, alta, venta y prueba gratuita paso a paso. En ordenador no cambia nada.",
  },
];

/** Selector «Visión apps» de Configuración: AS o Por defecto. */
export function VisionAppsSelector({ inicial }: { inicial: VisionApps }) {
  const [vision, setVision] = useState<VisionApps>(inicial);
  const [pending, startTransition] = useTransition();

  function elegir(valor: VisionApps) {
    if (valor === vision || pending) return;
    const anterior = vision;
    setVision(valor);
    startTransition(async () => {
      const r = await setVisionAppsSafeAction(valor);
      if (!r.ok) {
        setVision(anterior);
        notify.error("No se pudo guardar", r.error);
        return;
      }
      notify.success(`Visión apps: ${ETIQUETA_VISION_APPS[valor]}`);
    });
  }

  return (
    <div role="radiogroup" aria-label="Visión apps" className="grid gap-2 sm:grid-cols-2">
      {OPCIONES.map((o) => {
        const marcada = vision === o.valor;
        return (
          <button
            key={o.valor}
            type="button"
            role="radio"
            aria-checked={marcada}
            disabled={pending}
            onClick={() => elegir(o.valor)}
            className={cn(
              "flex min-h-[44px] items-start gap-3 rounded-lg border bg-card p-3 text-left transition-colors disabled:opacity-60",
              marcada ? "border-primary ring-1 ring-primary" : "hover:border-primary/50",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
                marcada ? "border-primary" : "border-muted-foreground/40",
              )}
            >
              {marcada && <span className="h-2 w-2 rounded-full bg-primary" />}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-medium">{ETIQUETA_VISION_APPS[o.valor]}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{o.detalle}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
