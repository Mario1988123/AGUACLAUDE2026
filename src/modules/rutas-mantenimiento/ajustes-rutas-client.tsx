"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/shared/ui/button";
import { notify } from "@/shared/hooks/use-toast";
import { guardarAjustesRutasAction } from "./propuesta-acciones";
import { LIMITES_PARAMETROS, type ParametrosRuta } from "./propuesta-logica";

const CAMPOS: { k: keyof ParametrosRuta; texto: string; ayuda: string; paso: number }[] = [
  { k: "adelantoDias", texto: "Adelantar hasta (días)", ayuda: "Antes del vencimiento", paso: 1 },
  { k: "retrasoDias", texto: "Retrasar hasta (días)", ayuda: "Después del vencimiento", paso: 1 },
  { k: "minutosVisita", texto: "Minutos por visita", ayuda: "+15 min por cada máquina más", paso: 5 },
  { k: "jornadaMin", texto: "Jornada sin horario (min)", ayuda: "Si el técnico no tiene horario", paso: 15 },
  { k: "velocidadKmh", texto: "Velocidad media (km/h)", ayuda: "Para pasar km a minutos", paso: 5 },
  { k: "factorCarretera", texto: "Factor de carretera", ayuda: "Línea recta → carretera", paso: 0.05 },
];

/**
 * Ajustes del planificador de rutas de mantenimiento (fase 2): parámetros por
 * defecto de la propuesta y técnico habitual de cada zona.
 */
export function AjustesRutas({
  params: inicial,
  zonas,
  instaladores,
  conColumnas,
}: {
  params: ParametrosRuta;
  zonas: { id: string; name: string; tecnicoId: string | null }[];
  instaladores: { user_id: string; full_name: string }[];
  conColumnas: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [params, setParams] = useState(inicial);
  const [tecZona, setTecZona] = useState<Record<string, string>>(
    Object.fromEntries(zonas.map((z) => [z.id, z.tecnicoId ?? ""])),
  );

  function guardar() {
    startTransition(async () => {
      const r = await guardarAjustesRutasAction({
        params,
        zonas: zonas.map((z) => ({ id: z.id, tecnicoId: tecZona[z.id] || null })),
      });
      if (!r.ok) {
        notify.error("No se pudo guardar", r.error);
        return;
      }
      notify.success("Ajustes de rutas guardados");
      router.refresh();
    });
  }

  return (
    <section id="rutas" className="scroll-mt-20 space-y-4 rounded-xl border bg-card p-3 sm:p-4">
      <div>
        <h2 className="text-lg font-bold">Rutas de mantenimiento</h2>
        <p className="text-sm text-muted-foreground">
          Valores con los que se abre «Proponer rutas». La capacidad de cada día sale de la jornada del técnico (su
          horario, o el de la empresa) menos lo que ya tiene, contando la visita y el desplazamiento entre paradas.
        </p>
      </div>
      {!conColumnas && (
        <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          Falta aplicar la migración 20261205070000_rutas_mantenimiento.sql: se muestran los valores por defecto y no
          se pueden guardar.
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {CAMPOS.map(({ k, texto, ayuda, paso }) => (
          <label key={k} className="min-w-0 space-y-1 text-xs text-muted-foreground">
            {texto}
            <input
              type="number"
              inputMode="decimal"
              min={LIMITES_PARAMETROS[k][0]}
              max={LIMITES_PARAMETROS[k][1]}
              step={paso}
              value={params[k]}
              onChange={(e) => setParams((prev) => ({ ...prev, [k]: Number(e.target.value) }))}
              className="h-11 w-full min-w-0 rounded-xl border border-input bg-background px-3 text-base text-foreground md:text-sm"
            />
            <span className="block">{ayuda}</span>
          </label>
        ))}
      </div>

      {zonas.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Técnico habitual por zona</h3>
          <p className="text-xs text-muted-foreground">
            Opcional. Si tiene hueco va primero; si no, la visita se reparte por carga entre los demás.
          </p>
          <ul className="divide-y rounded-xl border">
            {zonas.map((z) => (
              <li key={z.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm font-medium">{z.name}</span>
                <select
                  aria-label={`Técnico habitual de ${z.name}`}
                  value={tecZona[z.id] ?? ""}
                  onChange={(e) => setTecZona((prev) => ({ ...prev, [z.id]: e.target.value }))}
                  className="h-11 w-full rounded-xl border border-input bg-background px-3 text-base sm:w-64 md:text-sm"
                >
                  <option value="">— Por carga —</option>
                  {instaladores.map((t) => (
                    <option key={t.user_id} value={t.user_id}>
                      {t.full_name}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Button className="w-full sm:w-auto" disabled={pending || !conColumnas} onClick={guardar}>
        {pending ? "Guardando…" : "Guardar ajustes de rutas"}
      </Button>
    </section>
  );
}
