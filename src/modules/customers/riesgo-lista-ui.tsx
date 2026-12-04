"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { notify } from "@/shared/hooks/use-toast";
import type { FilaClienteRiesgo } from "./riesgo-lista";
import { crearLlamadaRiesgoAction } from "./riesgo-actions";

type EstiloNivel = { punto: string; texto: string; etiqueta: string };
const ESTILO_NIVEL: Record<"alto" | "medio" | "ninguno", EstiloNivel> = {
  alto: { punto: "bg-red-500", texto: "text-red-700 dark:text-red-300", etiqueta: "Alto" },
  medio: { punto: "bg-amber-500", texto: "text-amber-700 dark:text-amber-300", etiqueta: "Medio" },
  ninguno: { punto: "bg-emerald-500", texto: "text-emerald-700", etiqueta: "Bajo" },
};

export function FiltroComercial({
  comerciales,
  actual,
}: {
  comerciales: Array<{ user_id: string; nombre: string }>;
  actual: string;
}) {
  const router = useRouter();
  return (
    <label className="flex w-full flex-col gap-1 text-sm font-medium sm:w-72">
      Comercial
      <select
        className="h-11 rounded-xl border border-border bg-card px-3 text-base"
        value={actual}
        onChange={(e) => {
          const v = e.target.value;
          router.push((v ? `/clientes/riesgo?comercial=${encodeURIComponent(v)}` : "/clientes/riesgo") as never);
        }}
      >
        <option value="">Todos</option>
        <option value="sin">Sin comercial</option>
        {comerciales.map((c) => (
          <option key={c.user_id} value={c.user_id}>
            {c.nombre}
          </option>
        ))}
      </select>
    </label>
  );
}

function BotonLlamada({ fila }: { fila: FilaClienteRiesgo }) {
  const [pendiente, iniciar] = useTransition();
  const [hecha, setHecha] = useState<string | null>(null);
  if (hecha) {
    return <span className="text-sm font-medium text-emerald-700 dark:text-emerald-300">Llamada creada · {hecha}</span>;
  }
  return (
    <button
      type="button"
      disabled={pendiente}
      onClick={() =>
        iniciar(async () => {
          const r = await crearLlamadaRiesgoAction({ customerId: fila.id, motivos: fila.motivos });
          if (r.ok) {
            setHecha(r.cuando);
            notify.success("Llamada creada en la agenda", r.cuando);
          } else {
            notify.error("No se pudo crear la llamada", r.error);
          }
        })
      }
      className="inline-flex h-11 items-center justify-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60"
    >
      {pendiente ? "Creando…" : "Crear llamada"}
    </button>
  );
}

export function ListaClientesRiesgo({
  filas,
  mostrarComercial,
}: {
  filas: FilaClienteRiesgo[];
  mostrarComercial: boolean;
}) {
  if (filas.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-card p-8 text-center">
        <p className="font-semibold">Ningún cliente en riesgo</p>
        <p className="mt-1 text-sm text-muted-foreground">
          No hay retiradas pedidas, cobros en mano vencidos, quejas, incidencias abiertas, mantenimientos
          vencidos ni permanencias a punto de terminar.
        </p>
      </div>
    );
  }
  return (
    <ul className="grid gap-3 lg:grid-cols-2">
      {filas.map((f) => {
        const e: EstiloNivel = ESTILO_NIVEL[f.nivel];
        return (
          <li key={f.id} className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link
                  href={`/clientes/${f.id}` as never}
                  prefetch={false}
                  className="block truncate text-base font-semibold hover:underline"
                >
                  {f.nombre}
                </Link>
                {mostrarComercial && (
                  <p className="text-sm text-muted-foreground">
                    {f.comercial_nombre ? `Comercial: ${f.comercial_nombre}` : "Sin comercial"}
                  </p>
                )}
              </div>
              <div className={`flex shrink-0 items-center gap-2 text-sm font-semibold ${e.texto}`}>
                <span className={`h-2.5 w-2.5 rounded-full ${e.punto}`} aria-hidden />
                {e.etiqueta} · <span className="tabular-nums">{f.puntos}</span>
              </div>
            </div>
            <ul className="space-y-1 text-sm">
              {f.motivos.map((m) => (
                <li key={m} className="flex gap-2">
                  <span aria-hidden className="text-muted-foreground">–</span>
                  {m}
                </li>
              ))}
            </ul>
            <div className="mt-auto flex flex-wrap items-center gap-2">
              <BotonLlamada fila={f} />
              {f.telefono && (
                <a
                  href={`tel:${f.telefono.replace(/\s+/g, "")}`}
                  className="inline-flex h-11 items-center justify-center rounded-xl border border-border px-4 text-sm font-semibold hover:bg-muted"
                >
                  Llamar ahora
                </a>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
