"use client";

import { useEffect, useState } from "react";
import { Check, PackageSearch, Truck, Warehouse } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { stockParaCierreAction, type FaltaStock } from "./origen-stock-actions";

/**
 * «¿De dónde lo has cogido?» (respuesta 3, 2026-12-02). Solo aparece si en
 * la furgoneta del técnico falta algún equipo de la instalación. No bloquea:
 * si no contesta, se descuenta lo que haya y la oficina recibe el aviso de
 * falta de stock.
 */
export function OrigenStockCierre({
  installationId,
  valor,
  onCambio,
}: {
  installationId: string;
  valor: Record<string, string>;
  onCambio: (v: Record<string, string>) => void;
}) {
  const [datos, setDatos] = useState<{
    principal: { nombre: string; esFurgoneta: boolean } | null;
    faltas: FaltaStock[];
  } | null>(null);

  useEffect(() => {
    let vivo = true;
    void stockParaCierreAction(installationId).then((r) => {
      if (vivo && r.ok) setDatos({ principal: r.principal, faltas: r.faltas });
    });
    return () => {
      vivo = false;
    };
  }, [installationId]);

  if (!datos || datos.faltas.length === 0) return null;
  return (
    <OrigenStockLista
      principal={datos.principal}
      faltas={datos.faltas}
      valor={valor}
      onCambio={onCambio}
    />
  );
}

/** Parte visual, separada para poder verla con datos de ejemplo. */
export function OrigenStockLista({
  principal,
  faltas,
  valor,
  onCambio,
}: {
  principal: { nombre: string; esFurgoneta: boolean } | null;
  faltas: FaltaStock[];
  valor: Record<string, string>;
  onCambio: (v: Record<string, string>) => void;
}) {
  const donde = principal
    ? principal.esFurgoneta
      ? "tu furgoneta"
      : principal.nombre
    : null;
  return (
    <section className="space-y-3 rounded-2xl border-2 border-warning/40 bg-warning/5 p-3">
      <div className="flex items-start gap-2">
        <PackageSearch className="mt-0.5 h-5 w-5 shrink-0 text-warning-foreground" />
        <div>
          <h4 className="text-base font-bold">¿De dónde lo has cogido?</h4>
          <p className="text-sm text-muted-foreground">
            {donde
              ? `En ${donde} no consta todo lo que has instalado. Dinos de dónde lo sacaste para descontarlo de ahí.`
              : "No tienes furgoneta asignada. Dinos de dónde sacaste el material para descontarlo de ahí."}
          </p>
        </div>
      </div>
      {faltas.map((f) => (
        <div key={f.product_id} className="space-y-2 rounded-xl border border-border bg-card p-3">
          <div>
            <p className="text-sm font-semibold">{f.nombre}</p>
            <p className="text-xs text-muted-foreground">
              Has instalado {f.necesita}
              {donde ? ` · en ${donde} ${f.hay === 1 ? "había 1" : `había ${f.hay}`}` : ""}
            </p>
          </div>
          <div role="radiogroup" aria-label={`Origen de ${f.nombre}`} className="grid gap-2 sm:grid-cols-2">
            {f.opciones.map((o) => {
              const marcada = valor[f.product_id] === o.id;
              const Icono = o.esFurgoneta ? Truck : Warehouse;
              return (
                <button
                  key={o.id}
                  type="button"
                  role="radio"
                  aria-checked={marcada}
                  onClick={() => onCambio({ ...valor, [f.product_id]: o.id })}
                  className={cn(
                    "flex min-h-12 items-center gap-2 rounded-xl border-2 px-3 py-2 text-left transition-colors",
                    marcada ? "border-primary bg-primary/5" : "border-border bg-background hover:bg-muted",
                  )}
                >
                  <Icono className={cn("h-4 w-4 shrink-0", marcada ? "text-primary" : "text-muted-foreground")} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{o.nombre}</span>
                    <span className="block text-xs text-muted-foreground">
                      {o.hay ? "Hay stock" : "No consta stock"}
                    </span>
                  </span>
                  {marcada && <Check className="h-4 w-4 shrink-0 text-primary" />}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">
        Si no lo sabes, cierra igualmente: se descuenta lo que haya y la oficina cuadra el inventario.
      </p>
    </section>
  );
}
