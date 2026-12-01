"use client";

import { forwardRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { AlertCircle, Info } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import {
  DEFAULT_PHONE_PREFIX,
  EUROPE_PHONE_PREFIXES,
  combinePhoneValue,
  parsePhoneValue,
} from "@/shared/lib/phone/prefixes";

/** Campo del asistente: 56 px de alto, 17 px de letra (Regla del Pulgar). */
export const CLASE_CAMPO =
  "h-14 w-full rounded-xl border border-border bg-card px-4 text-[17px] font-medium text-foreground placeholder:font-normal placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[invalid=true]:border-destructive";

/** Etiqueta + control + «Falta: …» (error) o aviso que no bloquea. */
export function Campo({
  id,
  etiqueta,
  opcional,
  error,
  aviso,
  className,
  children,
}: {
  id: string;
  etiqueta: string;
  opcional?: boolean;
  error?: string | null;
  /** Ayuda que no bloquea (p. ej. la letra del DNI). */
  aviso?: string | null;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <label htmlFor={id} className="block text-sm font-medium text-foreground">
        {etiqueta}
        {opcional && <span className="font-normal text-muted-foreground"> (opcional)</span>}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="flex items-center gap-1.5 text-sm font-medium text-destructive">
          <AlertCircle aria-hidden className="h-4 w-4 shrink-0" />
          Falta: {error}
        </p>
      ) : aviso ? (
        <p id={`${id}-aviso`} className="flex items-start gap-1.5 text-sm font-medium text-amber-700 dark:text-amber-400">
          <Info aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0">{aviso}</span>
        </p>
      ) : null}
    </div>
  );
}

/** Botón de opción grande (tipo de titular, tipo de dirección…). */
export function BotonTipo({
  marcado,
  onClick,
  icono,
  children,
  className,
}: {
  marcado: boolean;
  onClick: () => void;
  icono?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={marcado}
      onClick={onClick}
      className={cn(
        "flex min-h-14 min-w-0 items-center justify-center gap-2 rounded-xl border px-3 text-base font-medium transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none",
        marcado
          ? "border-primary bg-primary/10 text-foreground ring-1 ring-primary"
          : "border-border bg-card text-muted-foreground",
        className,
      )}
    >
      {icono}
      <span className="truncate">{children}</span>
    </button>
  );
}

/** Pasa el foco al siguiente campo con «Intro» (teclado del móvil). */
export function alIntro(siguiente: () => void) {
  return (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    siguiente();
  };
}

/**
 * Teléfono con prefijo europeo + número, como el lead corto. Guarda el valor
 * combinado («+34 612 345 678»); mientras no se toca, devuelve el valor
 * guardado tal cual (no lo reescribe al cargar).
 */
export const CampoTelefono = forwardRef<
  HTMLInputElement,
  {
    id: string;
    valor: string;
    onCambio: (v: string) => void;
    invalido?: boolean;
    describedBy?: string;
    onIntro?: () => void;
  }
>(function CampoTelefono({ id, valor, onCambio, invalido, describedBy, onIntro }, ref) {
  const inicial = parsePhoneValue(valor);
  const [prefijo, setPrefijo] = useState(inicial.code || DEFAULT_PHONE_PREFIX);
  const numero = parsePhoneValue(valor).national;
  return (
    <div className="flex gap-2">
      <select
        value={prefijo}
        onChange={(e) => {
          setPrefijo(e.target.value);
          if (numero.trim()) onCambio(combinePhoneValue(e.target.value, numero));
        }}
        aria-label="Prefijo de país"
        className={cn(CLASE_CAMPO, "w-[6.5rem] shrink-0 px-2")}
      >
        {EUROPE_PHONE_PREFIXES.map((p) => (
          <option key={p.code + p.iso} value={p.code}>
            {p.code} {p.iso}
          </option>
        ))}
      </select>
      <input
        id={id}
        ref={ref}
        type="tel"
        value={numero}
        onChange={(e) => onCambio(combinePhoneValue(prefijo, e.target.value))}
        onKeyDown={onIntro ? alIntro(onIntro) : undefined}
        inputMode="tel"
        autoComplete="tel-national"
        enterKeyHint="next"
        placeholder="612 345 678"
        aria-invalid={invalido || undefined}
        aria-describedby={describedBy}
        className={cn(CLASE_CAMPO, "min-w-0 flex-1 tabular-nums")}
      />
    </div>
  );
});
