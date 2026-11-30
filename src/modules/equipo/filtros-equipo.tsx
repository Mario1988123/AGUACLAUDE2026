"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";

/**
 * Filtros del panel /equipo: mes y persona («Todos» o una concreta).
 * Escriben en la URL (?mes=AAAA-MM&persona=<id>) para que se pueda compartir y
 * para que la página siga siendo de servidor.
 */
export function FiltrosEquipo({
  mes,
  meses,
  persona,
  personas,
}: {
  mes: string;
  meses: Array<{ clave: string; etiqueta: string }>;
  persona: string | null;
  personas: Array<{ userId: string; nombre: string }>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pendiente, startTransition] = useTransition();

  function cambiar(clave: "mes" | "persona", valor: string) {
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    if (valor) params.set(clave, valor);
    else params.delete(clave);
    startTransition(() => {
      router.push(`${pathname}?${params.toString()}` as never, { scroll: false });
    });
  }

  const claseSelect =
    "h-11 w-full rounded-md border border-input bg-background px-3 text-base sm:w-auto sm:min-w-48";

  return (
    <div
      className="flex flex-col gap-2 sm:flex-row sm:items-end"
      aria-busy={pendiente}
      data-cargando={pendiente ? "" : undefined}
    >
      <label className="space-y-1 text-sm">
        <span className="block font-semibold text-muted-foreground">Mes</span>
        <select
          className={claseSelect}
          value={mes}
          onChange={(e) => cambiar("mes", e.target.value)}
        >
          {meses.map((m) => (
            <option key={m.clave} value={m.clave}>
              {m.etiqueta}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="block font-semibold text-muted-foreground">Persona</span>
        <select
          className={claseSelect}
          value={persona ?? ""}
          onChange={(e) => cambiar("persona", e.target.value)}
        >
          <option value="">Todos</option>
          {personas.map((p) => (
            <option key={p.userId} value={p.userId}>
              {p.nombre}
            </option>
          ))}
        </select>
      </label>
      {pendiente && <span className="text-xs text-muted-foreground sm:pb-3">Cargando…</span>}
    </div>
  );
}
