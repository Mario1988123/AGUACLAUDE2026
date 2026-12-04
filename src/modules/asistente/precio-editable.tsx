"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/shared/lib/utils";
import { CLASE_CAMPO } from "./campos";
import { centimosDesdeTexto } from "./paso-tarifas";

/** Lo que hay que mantener el dedo para abrir el editor en táctil. */
const PULSACION_LARGA_MS = 500;
/** Si el dedo se mueve más que esto, es desplazamiento y no pulsación. */
const TOLERANCIA_PX = 10;

/**
 * Precio de una línea del asistente que se puede cambiar (2026-12-04):
 * en ordenador con un clic del ratón; en tablet o teléfono manteniendo
 * pulsado con el dedo (un toque corto no hace nada, para no abrirlo al
 * desplazar). Con teclado: Intro o espacio.
 */
export function PrecioEditable({
  cents,
  nombre,
  sufijo,
  disabled = false,
  onCambiar,
  children,
}: {
  cents: number;
  nombre: string;
  /** «/mes» en cuotas; vacío al contado. */
  sufijo: string;
  disabled?: boolean;
  onCambiar: (cents: number) => void;
  children: ReactNode;
}) {
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState("");
  const [error, setError] = useState<string | null>(null);
  const temporizador = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inicio = useRef<{ x: number; y: number } | null>(null);
  // Safari no trae pointerType en el clic: se apunta el del último toque.
  const ultimoPuntero = useRef<string>("mouse");
  const campo = useRef<HTMLInputElement>(null);

  useEffect(() => () => cancelar(), []);
  useEffect(() => {
    if (editando) campo.current?.select();
  }, [editando]);

  function cancelar() {
    if (temporizador.current) clearTimeout(temporizador.current);
    temporizador.current = null;
    inicio.current = null;
  }

  function abrir() {
    if (disabled) return;
    setTexto((cents / 100).toFixed(2).replace(".", ","));
    setError(null);
    setEditando(true);
  }

  function aceptar() {
    const c = centimosDesdeTexto(texto);
    if (c === null || c <= 0) {
      setError("Escribe un precio válido, por ejemplo 49,90");
      return;
    }
    onCambiar(c);
    setEditando(false);
  }

  if (editando) {
    return (
      <div className="mt-2 rounded-xl border border-border bg-muted/40 p-3">
        <label htmlFor={`precio-${nombre}`} className="text-sm font-medium text-foreground">
          Precio por unidad{sufijo ? ` (${sufijo.replace("/", "al ")})` : ""}
        </label>
        <div className="mt-1.5 flex items-center gap-2">
          <input
            ref={campo}
            id={`precio-${nombre}`}
            inputMode="decimal"
            autoComplete="off"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                aceptar();
              } else if (e.key === "Escape") {
                setEditando(false);
              }
            }}
            aria-invalid={error ? true : undefined}
            className={cn(CLASE_CAMPO, "w-32 text-right tabular-nums")}
          />
          <span className="text-base text-muted-foreground">€{sufijo}</span>
        </div>
        {error && <p className="mt-1 text-sm text-destructive">{error}</p>}
        <p className="mt-1 text-xs text-muted-foreground">
          Si queda por debajo del mínimo autorizado, la propuesta pasará a aprobación.
        </p>
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            onClick={aceptar}
            className="min-h-11 rounded-xl bg-primary px-4 text-base font-semibold text-primary-foreground"
          >
            Cambiar precio
          </button>
          <button
            type="button"
            onClick={() => setEditando(false)}
            className="min-h-11 rounded-xl border border-border bg-card px-4 text-base font-medium"
          >
            Cancelar
          </button>
        </div>
      </div>
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      title={disabled ? undefined : "Pincha para cambiar el precio (en el móvil, mantén pulsado)"}
      aria-label={`Precio de ${nombre}. Cambiar precio`}
      className="block w-full cursor-pointer select-none rounded-lg text-left [-webkit-touch-callout:none] hover:bg-muted/60 disabled:cursor-default disabled:hover:bg-transparent"
      onPointerDown={(e) => {
        ultimoPuntero.current = e.pointerType;
        if (e.pointerType === "mouse") return;
        inicio.current = { x: e.clientX, y: e.clientY };
        temporizador.current = setTimeout(() => {
          navigator.vibrate?.(15);
          abrir();
          cancelar();
        }, PULSACION_LARGA_MS);
      }}
      onPointerMove={(e) => {
        const o = inicio.current;
        if (o && Math.hypot(e.clientX - o.x, e.clientY - o.y) > TOLERANCIA_PX) cancelar();
      }}
      onPointerUp={cancelar}
      onPointerCancel={cancelar}
      onPointerLeave={cancelar}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        // Ratón o teclado (detail 0) abren con el clic; el dedo, solo
        // con la pulsación larga.
        if (ultimoPuntero.current === "mouse" || e.detail === 0) abrir();
        ultimoPuntero.current = "mouse";
      }}
    >
      {children}
    </button>
  );
}
