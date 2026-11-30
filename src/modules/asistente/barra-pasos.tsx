"use client";

import { useEffect, useRef } from "react";
import { Check } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { estadoDePaso, type PasoAsistente } from "./tipos";

/**
 * Barra de pasos arriba (sección 17.7). Un paso se puede pulsar si ya se
 * visitó o está hecho; los demás se ven pero no llevan a ningún sitio.
 * En móvil se desplaza en horizontal y deja el paso actual a la vista.
 */
export function BarraPasos({
  pasos,
  actual,
  hechos,
  visitados,
  onIr,
}: {
  pasos: PasoAsistente[];
  actual: number;
  hechos: ReadonlySet<number>;
  visitados: ReadonlySet<number>;
  onIr: (id: number) => void;
}) {
  const lista = useRef<HTMLOListElement>(null);

  // Deja el paso actual a la vista moviendo solo la barra (no la página).
  useEffect(() => {
    const ol = lista.current;
    const boton = ol?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!ol || !boton) return;
    const izq = boton.offsetLeft - ol.offsetLeft;
    const der = izq + boton.offsetWidth;
    if (izq < ol.scrollLeft) ol.scrollLeft = Math.max(0, izq - 12);
    else if (der > ol.scrollLeft + ol.clientWidth) ol.scrollLeft = der - ol.clientWidth + 12;
  }, [actual]);

  return (
    <nav aria-label="Pasos" className="border-b border-border bg-card">
      <ol ref={lista} className="flex snap-x gap-1 overflow-x-auto px-3 py-2 [scrollbar-width:none] md:px-5">
        {pasos.map((p) => {
          const estado = estadoDePaso(p.id, actual, hechos);
          const pulsable = estado !== "actual" && (visitados.has(p.id) || hechos.has(p.id));
          return (
            <li key={p.id} className="snap-start">
              <button
                type="button"
                disabled={!pulsable}
                aria-current={estado === "actual" ? "step" : undefined}
                onClick={() => onIr(p.id)}
                className={cn(
                  "flex min-h-[48px] items-center gap-2 whitespace-nowrap rounded-xl px-3 text-sm font-medium transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none",
                  estado === "actual" && "bg-primary text-primary-foreground",
                  estado === "hecho" && "text-foreground",
                  estado === "pendiente" && "text-muted-foreground",
                  pulsable && "[@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted",
                  !pulsable && estado !== "actual" && "cursor-default",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums",
                    estado === "actual" && "border-primary-foreground/60",
                    estado === "hecho" && "border-primary bg-primary/10 text-primary",
                    estado === "pendiente" && "border-border",
                  )}
                >
                  {estado === "hecho" ? <Check className="h-3.5 w-3.5" /> : p.id}
                </span>
                {p.etiqueta}
                {estado === "hecho" && <span className="sr-only"> (hecho)</span>}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
