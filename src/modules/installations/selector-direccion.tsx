"use client";

import { Check, MapPin } from "lucide-react";

export type OpcionDireccion = { id: string; texto: string; principal: boolean };

/**
 * Dirección de la instalación (respuesta 4, 2026-12-02). La por defecto (la
 * del contrato o la principal) va primero como «Misma dirección» y ya
 * marcada: un toque para confirmarla. Debajo, el resto de direcciones del
 * cliente.
 */
export function SelectorDireccion({
  direcciones,
  porDefectoId,
  valor,
  onCambio,
}: {
  direcciones: OpcionDireccion[];
  porDefectoId: string | null;
  valor: string;
  onCambio: (id: string) => void;
}) {
  if (direcciones.length === 0) {
    return (
      <p className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning-foreground">
        El cliente no tiene ninguna dirección. Añádela en su ficha antes de generar la
        instalación, o se creará sin dirección.
      </p>
    );
  }
  const porDefecto = direcciones.find((d) => d.id === porDefectoId) ?? direcciones[0]!;
  const otras = direcciones.filter((d) => d.id !== porDefecto.id);
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="mb-1.5 text-sm font-medium">Dirección de la instalación</legend>
      <Opcion
        titulo="Misma dirección"
        detalle={porDefecto.texto}
        marcada={valor === porDefecto.id}
        onClick={() => onCambio(porDefecto.id)}
      />
      {otras.length > 0 && (
        <p className="pt-1 text-xs text-muted-foreground">U otra dirección del cliente:</p>
      )}
      {otras.map((d) => (
        <Opcion
          key={d.id}
          titulo={d.principal ? "Dirección principal" : "Otra dirección"}
          detalle={d.texto}
          marcada={valor === d.id}
          onClick={() => onCambio(d.id)}
        />
      ))}
    </fieldset>
  );
}

function Opcion({
  titulo,
  detalle,
  marcada,
  onClick,
}: {
  titulo: string;
  detalle: string;
  marcada: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={marcada}
      onClick={onClick}
      className={[
        "flex min-h-[56px] w-full items-center gap-3 rounded-xl border-2 px-3 py-2 text-left transition-colors",
        marcada ? "border-primary bg-primary/5" : "border-border bg-card hover:bg-muted",
      ].join(" ")}
    >
      <MapPin className={`h-5 w-5 shrink-0 ${marcada ? "text-primary" : "text-muted-foreground"}`} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{titulo}</span>
        <span className="block break-words text-sm text-muted-foreground">{detalle}</span>
      </span>
      {marcada && <Check className="h-5 w-5 shrink-0 text-primary" />}
    </button>
  );
}
