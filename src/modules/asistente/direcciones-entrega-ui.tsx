"use client";

import { Info, MapPin } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { CLASE_CAMPO } from "./campos";
import { TarjetaAsistente } from "./columna-derecha";
import {
  AVISO_REPARTO_PENDIENTE,
  TEXTO_COBRO,
  TEXTO_MODO,
  gruposPorDireccion,
  pideCobro,
  type CobroAlInstalar,
  type DireccionEntrega,
  type ModoInstalacion,
  type RepartoInstalacion,
} from "./direcciones-entrega";

/**
 * Fase 14 «Varias direcciones»: piezas que solo se pintan con el interruptor
 * `multi_direccion` encendido y el cliente con dos o más direcciones.
 */

/** «Se instala en» de una línea del paso Tarifas. */
export function SelectorDireccionLinea({
  id,
  nombre,
  direcciones,
  valor,
  onCambiar,
}: {
  id: string;
  nombre: string;
  direcciones: DireccionEntrega[];
  /** null = la principal. */
  valor: string | null;
  onCambiar: (id: string | null) => void;
}) {
  const principal = direcciones.find((d) => d.principal);
  return (
    <div className="mt-3">
      <label htmlFor={id} className="mb-1 flex items-center gap-1.5 text-sm font-medium text-foreground">
        <MapPin aria-hidden className="h-4 w-4 text-muted-foreground" />
        Se instala en
      </label>
      <select
        id={id}
        aria-label={`Dirección de instalación de ${nombre}`}
        value={valor ?? principal?.id ?? ""}
        onChange={(e) => onCambiar(e.target.value || null)}
        className={cn(CLASE_CAMPO, "h-12 truncate pr-8 text-base")}
      >
        {direcciones.map((d) => (
          <option key={d.id} value={d.id}>
            {d.principal ? `Principal · ${d.texto}` : d.texto}
          </option>
        ))}
      </select>
    </div>
  );
}

function Opcion({
  marcada,
  titulo,
  detalle,
  onClick,
}: {
  marcada: boolean;
  titulo: string;
  detalle: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={marcada}
      onClick={onClick}
      className={cn(
        "flex min-h-14 items-start gap-3 rounded-xl border p-3 text-left transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none",
        marcada ? "border-primary bg-primary/10 ring-1 ring-primary" : "border-border bg-card",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
          marcada ? "border-primary" : "border-muted-foreground/40",
        )}
      >
        {marcada && <span className="h-2 w-2 rounded-full bg-primary" />}
      </span>
      <span className="min-w-0">
        <span className="block text-base font-medium text-foreground">{titulo}</span>
        <span className="mt-0.5 block text-sm text-muted-foreground">{detalle}</span>
      </span>
    </button>
  );
}

/**
 * Resumen y firma (17.2): equipos por dirección, «una instalación por
 * dirección» o «una sola» y cómo se cobra lo que se cobra al instalar.
 * La elección se enseña pero todavía no la aplica el servidor (aviso).
 */
export function TarjetaReparto({
  direcciones,
  lineas,
  reparto,
  onCambiar,
  bloqueado = false,
}: {
  direcciones: DireccionEntrega[];
  lineas: Array<{ nombre: string; quantity: number; installation_address_id?: string | null; parent_index?: number | null }>;
  reparto: RepartoInstalacion;
  onCambiar: (r: RepartoInstalacion) => void;
  /** Contrato ya firmado: solo lectura. */
  bloqueado?: boolean;
}) {
  const grupos = gruposPorDireccion(lineas, direcciones);
  const modos: ModoInstalacion[] = ["por_direccion", "una_sola"];
  const cobros: CobroAlInstalar[] = ["primera", "repartido"];
  return (
    <TarjetaAsistente titulo="Direcciones de instalación">
      <ul className="space-y-3">
        {grupos.map((g, n) => (
          <li key={g.direccion?.id ?? `sin-${n}`} className="rounded-xl border border-border p-3">
            <p className="flex items-start gap-1.5 text-sm font-medium text-foreground">
              <MapPin aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 break-words">
                {g.direccion ? (g.direccion.principal ? `Principal · ${g.direccion.texto}` : g.direccion.texto) : "Dirección"}
              </span>
            </p>
            <ul className="mt-1 pl-6 text-[15px] text-foreground">
              {g.lineas.map(({ linea, indice }) => (
                <li key={indice}>
                  <span className="tabular-nums">{linea.quantity} ×</span> {linea.nombre}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>

      <p className="mt-4 mb-2 text-sm font-medium text-foreground">¿Cómo se instala?</p>
      <div role="radiogroup" aria-label="Cómo se instala" className="grid gap-2 sm:grid-cols-2">
        {modos.map((m) => (
          <Opcion
            key={m}
            marcada={reparto.modo === m}
            titulo={TEXTO_MODO[m].titulo}
            detalle={TEXTO_MODO[m].detalle}
            onClick={() => !bloqueado && onCambiar({ ...reparto, modo: m })}
          />
        ))}
      </div>

      {pideCobro(reparto) && (
        <>
          <p className="mt-4 mb-2 text-sm font-medium text-foreground">Lo que se cobra al instalar</p>
          <div role="radiogroup" aria-label="Lo que se cobra al instalar" className="grid gap-2 sm:grid-cols-2">
            {cobros.map((c) => (
              <Opcion
                key={c}
                marcada={reparto.cobro === c}
                titulo={TEXTO_COBRO[c].titulo}
                detalle={TEXTO_COBRO[c].detalle}
                onClick={() => !bloqueado && onCambiar({ ...reparto, cobro: c })}
              />
            ))}
          </div>
        </>
      )}

      <p className="mt-4 flex items-start gap-2 rounded-xl bg-muted p-3 text-sm text-muted-foreground">
        <Info aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
        {AVISO_REPARTO_PENDIENTE}
      </p>
    </TarjetaAsistente>
  );
}
