"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, X } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import type { ModoAlta } from "./tipos";

/**
 * Armazón del asistente AS (fase 1, disposición de la sección 17.7).
 *
 * - Móvil (< 768 px): ocupa la pantalla entera (`fixed inset-0 z-40`), por
 *   encima del BottomNav (z-30) y por debajo de los diálogos (z-50).
 * - Tablet y más: vive dentro de `main`, con la cabecera y el pie pegados.
 * - Formulario + columna derecha en dos columnas desde 1024 px; por debajo,
 *   la columna derecha baja después del formulario.
 */
export function Armazon({
  migas,
  titulo,
  estadoGuardado,
  faltan,
  modo,
  onModo,
  salirHref,
  clasicoHref,
  barraPasos,
  columnaDerecha,
  pie,
  pasoKey,
  children,
  textoClasico,
  accionesCabecera,
  unidadFaltan,
}: {
  migas: string;
  titulo: string;
  /** «Guardado 12:41», «Sin guardar todavía»… (el parte pasa el cronómetro). */
  estadoGuardado: ReactNode;
  /** Cuántos datos faltan; 0 = todo listo. */
  faltan: number;
  modo?: ModoAlta;
  onModo?: (m: ModoAlta) => void;
  salirHref: string;
  /** Pantalla clásica equivalente, con el mismo lead o cliente (sección 15:
   *  «Abrir formulario clásico» siempre visible). */
  clasicoHref: string;
  barraPasos: ReactNode;
  columnaDerecha?: ReactNode;
  pie: ReactNode;
  /** Cambia en cada paso para lanzar la transición de entrada. */
  pasoKey: string | number;
  children: ReactNode;
  /** Texto del enlace clásico; sin pasar, «Abrir formulario clásico». */
  textoClasico?: string;
  /** Hueco a la derecha de la segunda fila (Pausa, Incidencia…). Sin pasar,
   *  la segunda fila queda exactamente como antes. */
  accionesCabecera?: ReactNode;
  /** Palabra de «Faltan N …» en singular y plural; sin pasar, «dato» y
   *  «datos» (el parte pasa «cosa» y «cosas»). */
  unidadFaltan?: [string, string];
}) {
  const [uno, varios] = unidadFaltan ?? ["dato", "datos"];
  return (
    <div
      className={cn(
        "bg-background fixed inset-0 z-40 flex flex-col pr-[var(--safe-right)] pl-[var(--safe-left)]",
        "md:relative md:inset-auto md:z-auto md:-mx-[var(--marco-pad)] md:-my-4 md:min-h-[calc(100%+2rem)] lg:min-h-[calc(100%+4rem)] md:bg-transparent md:p-0 lg:-my-8",
      )}
    >
      <header className="border-border bg-card border-b px-3 pt-[calc(0.75rem+var(--safe-top))] pb-3 md:px-5 md:pt-4">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-muted-foreground truncate text-xs font-medium">{migas}</p>
            <h1 className="text-foreground truncate text-xl font-bold md:text-2xl">{titulo}</h1>
            <p className="text-muted-foreground mt-0.5 text-xs">
              {estadoGuardado}
              <span aria-hidden> · </span>
              <Link
                href={clasicoHref as never}
                prefetch={false}
                className="text-foreground text-xs font-medium underline underline-offset-2"
              >
                {textoClasico ?? "Abrir formulario clásico"}
              </Link>
            </p>
          </div>
          <Link
            href={salirHref as never}
            prefetch={false}
            aria-label="Salir del asistente"
            className="text-muted-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted -mr-1 flex h-12 w-12 shrink-0 items-center justify-center rounded-xl transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none"
          >
            <X className="h-5 w-5" />
          </Link>
        </div>
        <div className="mt-2 flex items-center justify-between gap-3">
          <p className="flex items-center gap-1.5 text-sm font-medium" role="status">
            {faltan > 0 ? (
              <>
                <AlertCircle aria-hidden className="h-4 w-4 text-amber-600" />
                <span className="text-foreground">
                  {faltan === 1 ? `Falta 1 ${uno}` : `Faltan ${faltan} ${varios}`}
                </span>
              </>
            ) : (
              <>
                <CheckCircle2 aria-hidden className="text-success h-4 w-4" />
                <span className="text-foreground">Todo listo</span>
              </>
            )}
          </p>
          {modo && onModo && <SelectorModo modo={modo} onModo={onModo} />}
          {accionesCabecera}
        </div>
      </header>

      {barraPasos}

      <div className="flex-1 overflow-y-auto overscroll-contain md:overflow-visible">
        <div
          className={cn(
            "mx-auto grid w-full max-w-6xl gap-4 px-3 py-4 md:px-5 md:py-5",
            columnaDerecha && "lg:grid-cols-[minmax(0,1fr)_320px]",
          )}
        >
          <section
            key={pasoKey}
            aria-label="Paso actual"
            className="animate-in fade-in-0 slide-in-from-right-3 min-w-0 space-y-4 duration-[180ms] motion-reduce:animate-none"
          >
            {children}
          </section>
          {columnaDerecha}
        </div>
      </div>

      {pie}
    </div>
  );
}

/** Selector Contrato / Prueba de la cabecera (sección 17.8). */
function SelectorModo({ modo, onModo }: { modo: ModoAlta; onModo: (m: ModoAlta) => void }) {
  const opciones: Array<{ valor: ModoAlta; texto: string }> = [
    { valor: "contrato", texto: "Contrato" },
    { valor: "prueba", texto: "Prueba" },
  ];
  return (
    <div
      role="radiogroup"
      aria-label="Tipo de alta"
      className="border-border bg-muted flex shrink-0 rounded-xl border p-1"
    >
      {opciones.map((o) => {
        const marcada = modo === o.valor;
        return (
          <button
            key={o.valor}
            type="button"
            role="radio"
            aria-checked={marcada}
            onClick={() => onModo(o.valor)}
            className={cn(
              "min-h-[40px] rounded-lg px-3 text-sm font-medium",
              marcada ? "bg-card text-foreground shadow-sm" : "text-muted-foreground",
            )}
          >
            {o.texto}
          </button>
        );
      })}
    </div>
  );
}
