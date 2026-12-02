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
  // La barra ancla al principio de cada paso (snap-start): si el
  // desplazamiento no cae en un anclaje, el navegador lo recoloca y el paso
  // actual se quedaba cortado a la derecha (visto a 390 px). Por eso se
  // desplaza siempre a un anclaje: el primero que deja el paso actual entero
  // a la vista, para enseñar también los anteriores que quepan.
  useEffect(() => {
    const ol = lista.current;
    if (!ol) return;
    const colocar = () => {
      const items = Array.from(ol.children) as HTMLElement[];
      const i = items.findIndex((li) => li.querySelector('[aria-current="step"]'));
      if (i < 0) return;
      const caja = ol.getBoundingClientRect();
      const actualLi = items[i]!.getBoundingClientRect();
      if (actualLi.left >= caja.left && actualLi.right <= caja.right) return;
      for (let k = 0; k <= i; k++) {
        const desde = items[k]!.getBoundingClientRect().left - caja.left;
        if (actualLi.right - desde <= caja.right - 12 || k === i) {
          ol.scrollLeft += desde;
          return;
        }
      }
    };
    colocar();
    // Tras pintar (fuentes y anchos ya puestos), otra vez.
    const id = requestAnimationFrame(colocar);
    return () => cancelAnimationFrame(id);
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
