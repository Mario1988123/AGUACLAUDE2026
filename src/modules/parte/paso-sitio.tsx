"use client";

import { useState } from "react";
import { CheckCircle2, PenLine, Undo2 } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { TarjetaAsistente } from "@/modules/asistente/columna-derecha";
import { BotonTipo, CLASE_CAMPO, Campo } from "@/modules/asistente/campos";
import { PadFirma } from "@/modules/asistente/paso-firma-pantalla";
import { Spinner } from "@/shared/ui/spinner";
import { PULSACION } from "./cabecera-parte";

export type RespuestasSitio = { dano: boolean | null; agujero: boolean | null };

/** Una pregunta con Sí / No de 56 px (Regla de la Mano Mojada). */
export function Pregunta({
  id,
  texto,
  ayuda,
  valor,
  onValor,
  error,
}: {
  id: string;
  texto: string;
  ayuda: string;
  valor: boolean | null;
  onValor: (v: boolean) => void;
  error: boolean;
}) {
  return (
    <TarjetaAsistente className={cn(error && "border-destructive")}>
      <p id={`${id}-texto`} className="text-base font-semibold text-foreground">
        {texto}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">{ayuda}</p>
      <div role="radiogroup" aria-labelledby={`${id}-texto`} className="mt-3 grid grid-cols-2 gap-2">
        <BotonTipo marcado={valor === true} onClick={() => onValor(true)}>
          Sí
        </BotonTipo>
        <BotonTipo marcado={valor === false} onClick={() => onValor(false)}>
          No
        </BotonTipo>
      </div>
      {error && <p className="mt-2 text-sm font-medium text-destructive">Falta: contestar</p>}
    </TarjetaAsistente>
  );
}

/** Paso 2 · Estado del sitio. Se guarda al pulsar «Siguiente» en el pie. */
export function PasoSitio({
  respuestas,
  onRespuestas,
  firmaInicial,
  conErrores,
}: {
  respuestas: RespuestasSitio;
  onRespuestas: (r: RespuestasSitio) => void;
  /** Firma `initial_state` ya guardada (quién y cuándo). */
  firmaInicial: { nombre: string; cuando: string } | null;
  conErrores: boolean;
}) {
  const pideFirma = respuestas.dano === true || respuestas.agujero === true;
  return (
    <>
      <p className="px-1 text-[15px] text-muted-foreground">Antes de instalar, mira cómo está el sitio.</p>
      <Pregunta
        id="sitio-dano"
        texto="¿Hay desperfectos previos?"
        ayuda="Golpes, grietas o humedades que ya estaban antes de llegar."
        valor={respuestas.dano}
        onValor={(v) => onRespuestas({ ...respuestas, dano: v })}
        error={conErrores && respuestas.dano === null}
      />
      <Pregunta
        id="sitio-agujero"
        texto="¿Hay que agujerear la encimera?"
        ayuda="Para el grifo o el paso de tubos."
        valor={respuestas.agujero}
        onValor={(v) => onRespuestas({ ...respuestas, agujero: v })}
        error={conErrores && respuestas.agujero === null}
      />
      {pideFirma && (
        <TarjetaAsistente titulo="Firma del cliente">
          {firmaInicial ? (
            <p className="flex items-start gap-2 text-[15px] text-foreground">
              <CheckCircle2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-success" />
              Firmado por {firmaInicial.nombre} a las{" "}
              {new Date(firmaInicial.cuando).toLocaleTimeString("es-ES", {
                timeZone: "Europe/Madrid",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>
          ) : (
            <p className={cn("text-[15px]", conErrores ? "font-medium text-destructive" : "text-muted-foreground")}>
              {conErrores ? "Falta: la firma del cliente." : "El cliente tiene que firmar que está conforme."} Pulsa
              «Pasar al cliente» abajo.
            </p>
          )}
        </TarjetaAsistente>
      )}
    </>
  );
}

/**
 * Modo cliente (sección 5.7, Regla del Móvil Prestado): la pantalla enseña
 * solo lo que el cliente firma. Sin cronómetro, sin pasos, sin incidencia.
 * Vuelve al técnico con un botón, no sola.
 */
export function ModoClienteSitio({
  respuestas,
  nombreInicial,
  direccion,
  guardando,
  error,
  onFirmar,
  onDevolver,
}: {
  respuestas: RespuestasSitio;
  nombreInicial: string;
  direccion: string | null;
  guardando: boolean;
  error: string | null;
  onFirmar: (nombre: string, firma: string) => void;
  onDevolver: () => void;
}) {
  const [nombre, setNombre] = useState(nombreInicial);
  const [firma, setFirma] = useState<string | null>(null);
  const [intentado, setIntentado] = useState(false);

  const cosas = [
    respuestas.dano ? "hay desperfectos que ya estaban antes de instalar" : null,
    respuestas.agujero ? "hay que agujerear la encimera" : null,
  ].filter(Boolean);
  const frase = `Conforme: ${cosas.join(" y ")}${direccion ? `, en ${direccion}` : ""}.`;

  function firmar() {
    setIntentado(true);
    if (!nombre.trim() || !firma) return;
    onFirmar(nombre.trim(), firma);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modo-cliente-titulo"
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
          Devolver sin firmar
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-5 md:px-6">
          <div>
            <h1 id="modo-cliente-titulo" className="text-2xl font-bold text-foreground">
              Estado del sitio
            </h1>
            <p className="mt-2 text-[17px] leading-relaxed text-foreground">{frase}</p>
          </div>
          <Campo id="cliente-nombre" etiqueta="Nombre" error={intentado && !nombre.trim() ? "el nombre" : null}>
            <input
              id="cliente-nombre"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              autoComplete="name"
              className={CLASE_CAMPO}
            />
          </Campo>
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-foreground">Firma</p>
            <PadFirma
              id="cliente-firma-sitio"
              valor={firma}
              onCambio={setFirma}
              error={intentado && !firma ? "la firma" : null}
              etiqueta="Firma del cliente"
              alto="h-60 md:h-72"
            />
          </div>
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
          onClick={firmar}
          disabled={guardando}
          aria-busy={guardando || undefined}
          className={cn(
            "mx-auto flex min-h-14 w-full max-w-3xl items-center justify-center gap-2 rounded-xl bg-primary px-6 text-base font-semibold text-primary-foreground disabled:opacity-80",
            PULSACION,
          )}
        >
          {guardando ? <Spinner aria-label="Guardando" className="h-5 w-5" /> : <PenLine aria-hidden className="h-5 w-5" />}
          Firmar y devolver
        </button>
      </div>
    </div>
  );
}
