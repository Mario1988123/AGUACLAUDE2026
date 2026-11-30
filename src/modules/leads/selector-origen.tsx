"use client";

import { LEAD_ORIGIN, ORIGIN_LABEL } from "./schemas";
import { valorOrigenPropio, type OrigenPropio } from "./origen-valor";

/**
 * Selector de origen de lead: los del sistema y, debajo, los propios de la
 * empresa. El valor de un origen propio es «propio:<uuid>» (ver origen-valor).
 */
export function SelectorOrigenLead({
  valor,
  onCambiar,
  origenesPropios,
  id,
  deshabilitado = false,
}: {
  valor: string;
  onCambiar: (v: string) => void;
  origenesPropios: OrigenPropio[];
  id?: string;
  deshabilitado?: boolean;
}) {
  return (
    <select
      id={id}
      value={valor}
      onChange={(e) => onCambiar(e.target.value)}
      disabled={deshabilitado}
      className="h-12 w-full rounded-xl border border-input bg-background px-3 text-base disabled:opacity-60"
    >
      <optgroup label="Generales">
        {LEAD_ORIGIN.map((o) => (
          <option key={o} value={o}>
            {ORIGIN_LABEL[o]}
          </option>
        ))}
      </optgroup>
      {origenesPropios.length > 0 && (
        <optgroup label="De tu empresa">
          {origenesPropios.map((o) => (
            <option key={o.id} value={valorOrigenPropio(o.id)}>
              {o.nombre}
              {o.activo ? "" : " (desactivado)"}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}
