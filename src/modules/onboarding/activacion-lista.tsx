import Link from "next/link";
import { CheckCircle2, Circle, HelpCircle } from "lucide-react";
import { fechaCorta, type PasoActivacionEstado, type ResumenActivacion } from "./activacion-logica";

/**
 * Lista de «Primeros pasos» (H4). Presentacional, sin estado: sirve en el
 * inicio del admin (con enlaces para hacerlo) y en el superadmin (sin enlaces,
 * porque las rutas son del panel de la empresa).
 */
export function ListaPrimerosPasos({
  pasos,
  conEnlaces,
}: {
  pasos: PasoActivacionEstado[];
  conEnlaces: boolean;
}) {
  return (
    <ul className="divide-y">
      {pasos.map((p) => (
        <li key={p.clave} className="flex min-h-11 items-center gap-3 py-2 text-sm">
          {p.hecho ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden="true" />
          ) : p.sinDatos ? (
            <HelpCircle className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          ) : (
            <Circle className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          )}
          <div className="min-w-0 flex-1">
            <div className={p.hecho ? "font-medium" : "font-medium text-foreground"}>
              {p.etiqueta}
              <span className="sr-only">{p.hecho ? " (hecho)" : p.sinDatos ? " (sin datos)" : " (pendiente)"}</span>
            </div>
            <div className="text-xs text-muted-foreground">
              {p.hecho && p.fecha
                ? `Primera vez: ${fechaCorta(p.fecha)}`
                : p.sinDatos
                  ? "No se ha podido comprobar"
                  : p.descripcion}
            </div>
          </div>
          {conEnlaces && !p.hecho && !p.sinDatos ? (
            <Link
              href={p.href as never}
              className="inline-flex min-h-11 shrink-0 items-center rounded-md px-2 text-sm font-semibold text-primary hover:underline"
            >
              {p.accion} →
            </Link>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Barra de progreso «N de M». */
export function BarraPrimerosPasos({ resumen }: { resumen: ResumenActivacion }) {
  const pct = resumen.total ? Math.round((resumen.hechos / resumen.total) * 100) : 0;
  return (
    <div
      className="h-2 w-full overflow-hidden rounded-full bg-muted"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={resumen.total}
      aria-valuenow={resumen.hechos}
      aria-label={`${resumen.hechos} de ${resumen.total} primeros pasos hechos`}
    >
      <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
    </div>
  );
}
