"use client";

import { forwardRef } from "react";
import Link from "next/link";
import { AlertTriangle, CalendarClock, CheckCircle2, MapPin, Navigation, Phone, Satellite } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { TarjetaAsistente } from "@/modules/asistente/columna-derecha";
import type { DatosParte } from "./datos-servidor";
import { textoGps, type BloqueoInicio } from "./estado";
import { PULSACION } from "./cabecera-parte";
import { firmaParaInstalar, TEXTO_FIRMADO_FALTAN_DATOS } from "@/modules/contracts/firma-para-instalar";

const BOTON_SECUNDARIO =
  "flex min-h-14 flex-1 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted";

export function urlComoLlegar(d: DatosParte["direccion"]): string | null {
  if (!d) return null;
  const destino = d.lat != null && d.lng != null ? `${d.lat},${d.lng}` : d.texto;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destino)}`;
}

export function fechaCita(iso: string | null): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleString("es-ES", {
    timeZone: "Europe/Madrid",
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Cliente con «Llamar» y «Cómo llegar» (56 px, Regla de la Mano Mojada). */
export function TarjetaCliente({ datos, compacta }: { datos: Pick<DatosParte, "cliente" | "direccion">; compacta?: boolean }) {
  const llegar = urlComoLlegar(datos.direccion);
  const { cliente, direccion } = datos;
  return (
    <TarjetaAsistente titulo={compacta ? "Cliente" : undefined}>
      {!compacta && (
        <div className="mb-3">
          <p className="text-lg font-semibold text-foreground">{cliente.nombre}</p>
          {cliente.nif && <p className="text-sm tabular-nums text-muted-foreground">{cliente.nif}</p>}
        </div>
      )}
      {compacta && <p className="mb-2 font-medium text-foreground">{cliente.nombre}</p>}
      <div className="flex items-start gap-2 text-[15px]">
        <MapPin aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        {direccion ? (
          <p className="min-w-0 text-foreground">
            {direccion.texto}
            {direccion.esRespaldo && (
              <span className="block text-sm text-muted-foreground">Dirección principal del cliente</span>
            )}
          </p>
        ) : (
          <p className="text-muted-foreground">Sin dirección</p>
        )}
      </div>
      {(cliente.telefono || llegar) && (
        <div className={cn("mt-3 flex gap-2", compacta && "flex-col")}>
          {cliente.telefono && (
            <a href={`tel:${cliente.telefono.replace(/\s+/g, "")}`} className={cn(BOTON_SECUNDARIO, PULSACION)}>
              <Phone aria-hidden className="h-5 w-5" />
              Llamar
            </a>
          )}
          {llegar && (
            <a href={llegar} target="_blank" rel="noopener" className={cn(BOTON_SECUNDARIO, PULSACION)}>
              <Navigation aria-hidden className="h-5 w-5" />
              Cómo llegar
            </a>
          )}
        </div>
      )}
    </TarjetaAsistente>
  );
}

/** Paso 1 · Llegada. El botón de empezar está en el pie (Un sitio para avanzar). */
export const PasoLlegada = forwardRef<
  HTMLDivElement,
  {
    datos: DatosParte;
    status: string;
    bloqueos: BloqueoInicio[];
    /** false = este parte no empieza nada ni toma GPS (prueba gratuita). */
    conInicio?: boolean;
  }
>(function PasoLlegada({ datos, status, bloqueos, conInicio = true }, refBloqueos) {
  const cita = fechaCita(datos.scheduledAt);
  const empezado = status !== "scheduled" && status !== "unscheduled";
  const gps = textoGps(datos.gps);

  return (
    <>
      <TarjetaCliente datos={datos} />

      <TarjetaAsistente>
        <div className="flex items-start gap-2 text-[15px]">
          <CalendarClock aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <p className="text-foreground">{cita ? <>Cita: {cita}</> : "Sin fecha"}</p>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">
          {datos.items.length === 1 ? "1 equipo" : `${datos.items.length} equipos`}
          {datos.items.length > 0 && `: ${datos.items.map((i) => i.nombre).join(", ")}`}
        </p>
      </TarjetaAsistente>

      {!empezado && firmaParaInstalar(datos.contratoEstado, datos.contratoFirmadoEn) === "firmado_faltan_datos" && (
        <p className="flex items-start gap-2 px-1 text-sm text-muted-foreground">
          <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          {TEXTO_FIRMADO_FALTAN_DATOS}
        </p>
      )}

      {bloqueos.length > 0 && (
        <div ref={refBloqueos} tabIndex={-1} className="focus-visible:outline-none">
          <TarjetaAsistente titulo="Antes de empezar">
            <ul className="space-y-4">
              {bloqueos.map((b) => (
                <li key={b.clave} className="space-y-2">
                  <p className="flex items-start gap-2 font-medium text-foreground">
                    <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    {b.texto}
                  </p>
                  <p className="pl-6 text-sm text-muted-foreground">{b.detalle}</p>
                  {b.accion && (
                    <Link
                      href={b.accion.href as never}
                      prefetch={false}
                      className={cn(
                        "ml-6 flex min-h-14 items-center justify-center rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground",
                        PULSACION,
                      )}
                    >
                      {b.accion.texto}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </TarjetaAsistente>
        </div>
      )}

      {empezado ? (
        <TarjetaAsistente titulo="Parte empezado">
          {datos.startedAt && (
            <p className="flex items-center gap-2 text-[15px] text-foreground">
              <CheckCircle2 aria-hidden className="h-4 w-4 shrink-0 text-success" />
              A las{" "}
              <span className="tabular-nums">
                {new Date(datos.startedAt).toLocaleTimeString("es-ES", {
                  timeZone: "Europe/Madrid",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            </p>
          )}
          <p className="mt-2 flex items-start gap-2 text-[15px]">
            {gps.tono === "aviso" ? (
              <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            ) : (
              <Satellite aria-hidden className={cn("mt-0.5 h-4 w-4 shrink-0", gps.tono === "bien" ? "text-success" : "text-muted-foreground")} />
            )}
            <span className="tabular-nums text-foreground">{gps.texto}</span>
          </p>
        </TarjetaAsistente>
      ) : (
        conInicio &&
        bloqueos.length === 0 && (
          <p className="px-1 text-sm text-muted-foreground">
            Al empezar se guarda tu posición. Si estás lejos de la dirección no se bloquea: se avisa a la oficina.
          </p>
        )
      )}
    </>
  );
});
