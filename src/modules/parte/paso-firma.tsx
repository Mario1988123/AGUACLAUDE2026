"use client";

import { useState, type ReactNode } from "react";
import { Angry, CheckCircle2, CircleDot, Frown, Laugh, Meh, PenLine, Smile, Undo2 } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { Spinner } from "@/shared/ui/spinner";
import { TarjetaAsistente } from "@/modules/asistente/columna-derecha";
import { CLASE_CAMPO, Campo } from "@/modules/asistente/campos";
import { PadFirma } from "@/modules/asistente/paso-firma-pantalla";
import { PULSACION } from "./cabecera-parte";

/** Las cinco respuestas de la encuesta de siempre (1 a 5), sin emojis. */
export const VALORACIONES = [
  { v: 1, texto: "Muy mal", Icono: Angry },
  { v: 2, texto: "Mal", Icono: Frown },
  { v: 3, texto: "Regular", Icono: Meh },
  { v: 4, texto: "Bien", Icono: Smile },
  { v: 5, texto: "Genial", Icono: Laugh },
] as const;

function hora(iso: string): string {
  return new Date(iso).toLocaleTimeString("es-ES", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit" });
}

/**
 * Paso 5 · Firma (vista del técnico). Lo hace el cliente en el modo cliente;
 * aquí solo se ve qué falta y se pasa el dispositivo desde el pie.
 */
export function PasoFirma({
  firmaFinal,
  valorada,
  frase,
  onRepetir,
}: {
  firmaFinal: { nombre: string; cuando: string } | null;
  /** Hay valoración en el borrador local (el valor no se enseña: es anónima). */
  valorada: boolean;
  frase: string;
  onRepetir: () => void;
}) {
  return (
    <>
      <TarjetaAsistente titulo="Firma del cliente">
        {firmaFinal ? (
          <p className="flex items-start gap-2 text-[15px] text-foreground">
            <CheckCircle2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-success" />
            Firmado por {firmaFinal.nombre} a las {hora(firmaFinal.cuando)}
          </p>
        ) : (
          <>
            <p className="text-[15px] text-foreground">{frase}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Pulsa «Pasar al cliente» y dale el dispositivo. Verá qué firma, con su nombre y DNI ya puestos.
            </p>
          </>
        )}
      </TarjetaAsistente>
      <TarjetaAsistente titulo="Valoración">
        <p className="flex items-start gap-2 text-[15px] text-foreground">
          {valorada ? (
            <CheckCircle2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-success" />
          ) : (
            <CircleDot aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          )}
          {valorada ? "El cliente ya ha valorado la instalación." : "Falta: la valoración del cliente."}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">Es anónima: tú no ves la respuesta.</p>
      </TarjetaAsistente>
      {firmaFinal && (
        <button
          type="button"
          onClick={onRepetir}
          className={cn(
            "flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted",
            PULSACION,
          )}
        >
          <PenLine aria-hidden className="h-5 w-5" />
          Repetir la firma
        </button>
      )}
    </>
  );
}

/**
 * Modo cliente de la firma final (secciones 5.7 y 5.9, Regla del Móvil
 * Prestado): qué firma, nombre y DNI ya puestos, lienzo grande, cinco
 * valoraciones y un solo botón. Sin cronómetro, pausa, incidencia ni pasos.
 * La valoración se guarda en el borrador local en cuanto se marca.
 */
export function ModoClienteFirma({
  frase,
  nombreInicial,
  dniInicial,
  pedirFirma,
  valoracion,
  comentario,
  onValoracion,
  onComentario,
  guardando,
  error,
  onTerminar,
  onDevolver,
  titulo,
  conValoracion = true,
  extra,
}: {
  frase: string;
  nombreInicial: string;
  dniInicial: string;
  /** false = la firma ya está; solo falta la valoración. */
  pedirFirma: boolean;
  valoracion: number | null;
  comentario: string;
  onValoracion: (v: number) => void;
  onComentario: (t: string) => void;
  guardando: boolean;
  error: string | null;
  onTerminar: (f: { nombre: string; dni: string; firma: string } | null) => void;
  onDevolver: () => void;
  /** Título de la firma; por defecto el de la instalación. */
  titulo?: string;
  /** false = sin encuesta (retirada y prueba gratuita no la llevan en el clásico). */
  conValoracion?: boolean;
  /** Algo más bajo la frase (p. ej. el albarán de la prueba). */
  extra?: ReactNode;
}) {
  const [nombre, setNombre] = useState(nombreInicial);
  const [dni, setDni] = useState(dniInicial);
  const [firma, setFirma] = useState<string | null>(null);
  const [intentado, setIntentado] = useState(false);

  function terminar() {
    setIntentado(true);
    if (conValoracion && !valoracion) return;
    if (!pedirFirma) {
      onTerminar(null);
      return;
    }
    if (!nombre.trim() || !firma) return;
    onTerminar({ nombre: nombre.trim(), dni: dni.trim(), firma });
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modo-cliente-firma-titulo"
      className="fixed inset-0 z-50 flex flex-col bg-background pt-[var(--safe-top)] pr-[var(--safe-right)] pb-[var(--safe-bottom)] pl-[var(--safe-left)]"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
        <p className="text-sm font-medium text-muted-foreground">Para el cliente</p>
        <button
          type="button"
          onClick={onDevolver}
          className={cn(
            "flex min-h-12 items-center gap-1.5 rounded-xl px-3 text-sm font-medium text-muted-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted",
            PULSACION,
          )}
        >
          <Undo2 aria-hidden className="h-4 w-4" />
          {pedirFirma ? "Devolver sin firmar" : "Devolver sin valorar"}
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-5 md:px-6">
          <div>
            <h1 id="modo-cliente-firma-titulo" className="text-2xl font-bold text-foreground">
              {pedirFirma ? (titulo ?? "Firma de la instalación") : "Valoración de la instalación"}
            </h1>
            {pedirFirma && <p className="mt-2 text-[17px] leading-relaxed text-foreground">{frase}</p>}
            {extra}
          </div>

          {pedirFirma && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <Campo id="cliente-final-nombre" etiqueta="Nombre" error={intentado && !nombre.trim() ? "el nombre" : null}>
                  <input
                    id="cliente-final-nombre"
                    value={nombre}
                    onChange={(e) => setNombre(e.target.value)}
                    autoComplete="name"
                    className={CLASE_CAMPO}
                  />
                </Campo>
                <Campo id="cliente-final-dni" etiqueta="DNI o NIE" opcional>
                  <input
                    id="cliente-final-dni"
                    value={dni}
                    onChange={(e) => setDni(e.target.value.toUpperCase())}
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    className={cn(CLASE_CAMPO, "tabular-nums")}
                  />
                </Campo>
              </div>
              <div className="space-y-1.5">
                <p className="text-sm font-medium text-foreground">Firma</p>
                <PadFirma
                  id="cliente-firma-final"
                  valor={firma}
                  onCambio={setFirma}
                  error={intentado && !firma ? "la firma" : null}
                  etiqueta="Firma del cliente"
                  alto="h-60 md:h-72"
                />
              </div>
            </>
          )}

          {conValoracion && (
          <fieldset className="space-y-2">
            <legend className="text-base font-semibold text-foreground">¿Qué tal ha ido la instalación?</legend>
            <p className="text-sm text-muted-foreground">Tu respuesta es anónima: el técnico no la ve.</p>
            <div role="radiogroup" aria-label="Valoración" className="grid grid-cols-5 gap-2">
              {VALORACIONES.map(({ v, texto, Icono }) => {
                const marcada = valoracion === v;
                return (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={marcada}
                    onClick={() => onValoracion(v)}
                    className={cn(
                      "flex min-h-[72px] min-w-0 flex-col items-center justify-center gap-1 rounded-xl border px-1 text-[13px] font-medium",
                      marcada
                        ? "border-primary bg-primary/10 text-foreground ring-1 ring-primary"
                        : "border-border bg-card text-muted-foreground",
                      PULSACION,
                    )}
                  >
                    <Icono aria-hidden className="h-6 w-6" />
                    <span className="truncate">{texto}</span>
                  </button>
                );
              })}
            </div>
            {intentado && !valoracion && (
              <p className="text-sm font-medium text-destructive">Falta: la valoración</p>
            )}
          </fieldset>
          )}

          {conValoracion && valoracion != null && (
            <Campo id="cliente-comentario" etiqueta="Comentario" opcional>
              <input
                id="cliente-comentario"
                value={comentario}
                onChange={(e) => onComentario(e.target.value)}
                className={CLASE_CAMPO}
              />
            </Campo>
          )}

          {error && (
            <p role="alert" className="text-sm font-medium text-destructive">
              No se ha guardado: {error}
            </p>
          )}
        </div>
      </div>
      <div className="border-t border-border bg-card px-4 pt-3 pb-3 md:px-6">
        <button
          type="button"
          onClick={terminar}
          disabled={guardando}
          aria-busy={guardando || undefined}
          className={cn(
            "mx-auto flex min-h-14 w-full max-w-3xl items-center justify-center gap-2 rounded-xl bg-primary px-6 text-base font-semibold text-primary-foreground disabled:opacity-80",
            PULSACION,
          )}
        >
          {guardando ? <Spinner aria-label="Guardando" className="h-5 w-5" /> : <PenLine aria-hidden className="h-5 w-5" />}
          {pedirFirma ? "Firmar y devolver" : "Valorar y devolver"}
        </button>
      </div>
    </div>
  );
}
