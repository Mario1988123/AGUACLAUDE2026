"use client";

import type { ReactNode } from "react";
import { CalendarClock, Coins, ShieldCheck } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { TarjetaAsistente } from "@/modules/asistente/columna-derecha";
import { CLASE_CAMPO, Campo } from "@/modules/asistente/campos";
import { eurosCierre } from "@/modules/installations/cobros-gestionados";
import type { MantParte } from "./datos-servidor";
import { PERIODICIDADES, type MantElegido } from "./cierre";
import { esMesesIndefinido } from "@/modules/mant-por-maquina/logica";


/**
 * Paso 6 · Cierre (sección 5.8): qué queda programado, notas y lo que el
 * cierre va a pedir. Se completa desde el pie (Un sitio para avanzar).
 */
export function PasoCierre({
  mantenimiento,
  mant,
  onMant,
  errorMant,
  oferta,
  origen,
  notas,
  onNotas,
  pendientes,
}: {
  mantenimiento: MantParte;
  mant: MantElegido;
  onMant: (m: MantElegido) => void;
  errorMant: string | null;
  /** Oferta de plan (`MaintenancePlanPicker`), solo si el contrato no lo lleva. */
  oferta: ReactNode;
  /** «¿De dónde lo has cogido?» (`OrigenStockCierre`); null si no falta nada. */
  origen: ReactNode;
  notas: string;
  onNotas: (t: string) => void;
  /** Lo que el cierre pedirá: cobros sin hacer (en céntimos). */
  pendientes: { cobroCents: number };
}) {
  return (
    <>
      {mantenimiento.tipo === "por_maquina" && (
        <TarjetaAsistente titulo="Mantenimiento">
          {mantenimiento.lineas.length === 0 ? (
            <p className="text-[15px] text-muted-foreground">Ninguna máquina de esta instalación lleva condiciones de mantenimiento.</p>
          ) : (
            <>
              <ul className="space-y-3">
                {mantenimiento.lineas.map((l) => (
                  <li key={l.id} className="flex items-start gap-2">
                    <ShieldCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0">
                      <span className="block font-medium text-foreground">{l.nombre}</span>
                      <span className="block text-sm text-muted-foreground">{l.texto}</span>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm text-muted-foreground">
                Lo pactó el comercial en el contrato. Al completar se programan las visitas de cada máquina.
              </p>
            </>
          )}
        </TarjetaAsistente>
      )}

      {mantenimiento.tipo === "por_contrato" && (
        <TarjetaAsistente titulo="Mantenimiento">
          <p className="mb-3 text-sm text-muted-foreground">
            Confírmalo con el cliente. Al completar se programa el siguiente mantenimiento.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo id="mant-periodicidad" etiqueta="Cada cuántos meses">
              <select
                id="mant-periodicidad"
                value={mant.periodicidad}
                onChange={(e) => onMant({ ...mant, periodicidad: Number(e.target.value) })}
                className={CLASE_CAMPO}
              >
                {PERIODICIDADES.map((m) => (
                  <option key={m} value={m}>
                    Cada {m} meses
                  </option>
                ))}
              </select>
            </Campo>
            <Campo id="mant-meses" etiqueta="Meses cubiertos en total" error={errorMant}>
              {esMesesIndefinido(mantenimiento.meses) ? (
                <input
                  id="mant-meses"
                  value="Indefinido"
                  readOnly
                  className={cn(CLASE_CAMPO, "bg-muted")}
                />
              ) : (
                <input
                  id="mant-meses"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={mant.meses}
                  onChange={(e) => onMant({ ...mant, meses: e.target.value.replace(/[^0-9]/g, "") })}
                  aria-invalid={errorMant ? true : undefined}
                  className={cn(CLASE_CAMPO, "tabular-nums")}
                />
              )}
            </Campo>
          </div>
          {!errorMant && (
            <p className="mt-3 flex items-center gap-2 text-sm text-foreground">
              <CalendarClock aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
              {esMesesIndefinido(mantenimiento.meses) ? (
                <span>Incluido mientras dure el alquiler, sin fecha de fin.</span>
              ) : (
                <span>
                  Se generarán <span className="font-semibold tabular-nums">{Math.floor(Number(mant.meses) / mant.periodicidad)}</span>{" "}
                  mantenimientos programados.
                </span>
              )}
            </p>
          )}
        </TarjetaAsistente>
      )}

      {mantenimiento.tipo === "oferta" && (
        <TarjetaAsistente titulo="Mantenimiento">
          <p className="mb-3 text-[15px] text-muted-foreground">
            El contrato no incluye mantenimiento. Puedes ofrecerle un plan con remesa mensual.
          </p>
          {oferta}
        </TarjetaAsistente>
      )}

      {origen}

      <TarjetaAsistente>
        <Campo id="notas-finales" etiqueta="Notas finales" opcional>
          <textarea
            id="notas-finales"
            rows={3}
            value={notas}
            onChange={(e) => onNotas(e.target.value)}
            placeholder="Observaciones del trabajo hecho"
            className="w-full rounded-xl border border-border bg-card p-4 text-[17px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </Campo>
        <p className="mt-1.5 text-sm text-muted-foreground">Se quedan en este dispositivo hasta que completes.</p>
      </TarjetaAsistente>

      {pendientes.cobroCents > 0 && (
        <p className="flex items-start gap-2 rounded-2xl border border-border bg-card p-4 text-[15px] text-foreground">
          <Coins aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <span>
            Quedan <span className="font-semibold tabular-nums">{eurosCierre(pendientes.cobroCents)}</span> sin cobrar. Al
            completar te preguntará si lo cobras ahora o se cobra en la oficina.
          </span>
        </p>
      )}
    </>
  );
}

