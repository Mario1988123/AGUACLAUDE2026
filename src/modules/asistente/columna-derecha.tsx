import type { ReactNode } from "react";
import { Check, CircleDot } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import type { FaltaItem } from "./tipos";

/** Tarjeta del asistente: borde fino, radio 2xl, título corto. */
export function TarjetaAsistente({
  titulo,
  children,
  className,
}: {
  titulo?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-2xl border border-border bg-card p-4 md:p-5", className)}>
      {titulo && <h2 className="mb-3 text-base font-semibold text-foreground">{titulo}</h2>}
      {children}
    </section>
  );
}

/**
 * «Qué falta» (Regla de la Matriz): siempre a la vista, con las palabras del
 * campo. El estado no va solo por color: cada línea lleva icono y texto.
 */
export function QueFalta({ items }: { items: FaltaItem[] }) {
  if (items.length === 0) return null;
  return (
    <TarjetaAsistente titulo="Qué falta">
      <ul className="space-y-2 text-sm">
        {items.map((i) => (
          <li key={i.clave} className="flex items-start gap-2">
            {i.hecho ? (
              <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-success" />
            ) : (
              <CircleDot aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            )}
            <span className={i.hecho ? "text-muted-foreground" : "font-medium text-foreground"}>
              {i.hecho ? i.texto : `Falta: ${i.texto}`}
            </span>
          </li>
        ))}
      </ul>
    </TarjetaAsistente>
  );
}

/**
 * Columna derecha en tablet horizontal (≥ 1024 px): «Qué falta» → «Origen y
 * comercial» → «Notas para el instalador». Por debajo de 1024 px se apila
 * después del formulario.
 */
export function ColumnaDerecha({ children }: { children: ReactNode }) {
  return (
    <aside aria-label="Resumen" className="space-y-4 lg:sticky lg:top-4 lg:self-start">
      {children}
    </aside>
  );
}
