"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CalendarClock, Lock, MapPin, RotateCcw, Undo2, Unlock, X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { notify } from "@/shared/hooks/use-toast";
import { cn } from "@/shared/lib/utils";
import {
  aplicarPropuestaAction,
  deshacerPropuestaAction,
  descartarPropuestaAction,
  fijarParadaAction,
  moverParadaAction,
  proponerRutasAction,
  quitarParadaAction,
  recalcularPropuestaAction,
} from "./propuesta-acciones";
import {
  LIMITES_PARAMETROS,
  TEXTO_MOTIVO_SALTADA,
  diaSemana,
  sumarDias,
  type DiaVista,
  type ParadaVista,
  type ParametrosRuta,
  type ResumenAplicacion,
} from "./propuesta-logica";

const DIAS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

function fechaLarga(clave: string): string {
  const [y, m, d] = clave.split("-");
  return `${DIAS[diaSemana(clave)]} ${d}-${m}-${y}`;
}

function fechaCorta(clave: string): string {
  const [y, m, d] = clave.split("-");
  return `${d}-${m}-${y}`;
}

function horas(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h > 0 ? `${h} h ${String(m).padStart(2, "0")} min` : `${m} min`;
}

const ETIQUETAS_PARAMS: Record<keyof ParametrosRuta, { texto: string; unidad: string; paso: number }> = {
  adelantoDias: { texto: "Adelantar hasta", unidad: "días", paso: 1 },
  retrasoDias: { texto: "Retrasar hasta", unidad: "días", paso: 1 },
  jornadaMin: { texto: "Jornada sin horario", unidad: "min", paso: 15 },
  minutosVisita: { texto: "Minutos por visita", unidad: "min", paso: 5 },
  velocidadKmh: { texto: "Velocidad media", unidad: "km/h", paso: 5 },
  factorCarretera: { texto: "Factor de carretera", unidad: "×", paso: 0.05 },
};

interface Borrador {
  id: string;
  desde: string;
  hasta: string;
  tecnicos: string[];
  params: ParametrosRuta;
}

export function PropuestaRutas({
  migracion,
  puedeGestionar,
  borrador,
  vista,
  resumen,
  clientePorVisita,
  nombres,
  instaladores,
  instaladoresRol,
  paramsEmpresa,
  deshacer,
  manana,
}: {
  migracion: boolean;
  puedeGestionar: boolean;
  borrador: Borrador | null;
  vista: { dias: DiaVista[]; noCaben: ParadaVista[]; quitadas: ParadaVista[] };
  resumen: ResumenAplicacion;
  clientePorVisita: Record<string, string>;
  nombres: Record<string, string>;
  instaladores: { user_id: string; full_name: string }[];
  instaladoresRol: string[];
  paramsEmpresa: ParametrosRuta;
  deshacer: { id: string; aplicadaAt: string; desde: string; hasta: string } | null;
  manana: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  if (!migracion) {
    return (
      <div className="flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          Falta aplicar la migración <code>20261205070000_rutas_mantenimiento.sql</code>. Hasta entonces puedes seguir
          asignando técnico en lote desde{" "}
          <Link href={"/mantenimientos/rutas" as never} className="font-semibold underline">
            Planificar por zonas
          </Link>
          .
        </p>
      </div>
    );
  }

  function ejecutar(fn: () => Promise<{ ok: boolean; error?: string } & Record<string, unknown>>, exito: (r: Record<string, unknown>) => string) {
    startTransition(async () => {
      const r = await fn();
      if (!r.ok) {
        notify.error("No se pudo completar", r.error);
        return;
      }
      notify.success(exito(r));
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      {deshacer && (
        <BloqueDeshacer deshacer={deshacer} puedeGestionar={puedeGestionar} pending={pending} ejecutar={ejecutar} />
      )}
      {!borrador ? (
        puedeGestionar ? (
          <FormularioProponer
            instaladores={instaladores}
            instaladoresRol={instaladoresRol}
            paramsEmpresa={paramsEmpresa}
            manana={manana}
            pending={pending}
            ejecutar={ejecutar}
          />
        ) : (
          <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
            No hay ninguna propuesta en borrador. Solo el administrador o el director técnico pueden crearla.
          </p>
        )
      ) : (
        <VistaBorrador
          borrador={borrador}
          vista={vista}
          resumen={resumen}
          clientePorVisita={clientePorVisita}
          nombres={nombres}
          puedeGestionar={puedeGestionar}
          manana={manana}
          pending={pending}
          ejecutar={ejecutar}
        />
      )}
    </div>
  );
}

type Ejecutar = (
  fn: () => Promise<{ ok: boolean; error?: string } & Record<string, unknown>>,
  exito: (r: Record<string, unknown>) => string,
) => void;

// ---------------------------------------------------------------------------
// Deshacer
// ---------------------------------------------------------------------------

function BloqueDeshacer({
  deshacer,
  puedeGestionar,
  pending,
  ejecutar,
}: {
  deshacer: { id: string; aplicadaAt: string; desde: string; hasta: string };
  puedeGestionar: boolean;
  pending: boolean;
  ejecutar: Ejecutar;
}) {
  const [confirmar, setConfirmar] = useState(false);
  const aplicada = new Date(deshacer.aplicadaAt).toLocaleString("es-ES", {
    timeZone: "Europe/Madrid",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  return (
    <div className="rounded-xl border bg-card p-3 text-sm sm:p-4">
      <p>
        Última propuesta aplicada el {aplicada} ({fechaCorta(deshacer.desde)} a {fechaCorta(deshacer.hasta)}). Se
        puede deshacer durante 7 días: solo vuelven atrás las visitas que nadie ha tocado después.
      </p>
      {puedeGestionar &&
        (confirmar ? (
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <Button
              variant="destructive"
              disabled={pending}
              onClick={() =>
                ejecutar(
                  () => deshacerPropuestaAction({ propuestaId: deshacer.id }),
                  (r) =>
                    `Deshechas ${r.deshechas as number}` +
                    ((r.tocadas as number) > 0 ? ` · ${r.tocadas as number} ya se habían tocado y se dejan` : ""),
                )
              }
            >
              Sí, deshacer
            </Button>
            <Button variant="outline" onClick={() => setConfirmar(false)}>
              No
            </Button>
          </div>
        ) : (
          <Button variant="outline" className="mt-3 w-full sm:w-auto" onClick={() => setConfirmar(true)}>
            <Undo2 className="mr-2 h-4 w-4" /> Deshacer la propuesta aplicada
          </Button>
        ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Proponer
// ---------------------------------------------------------------------------

function FormularioProponer({
  instaladores,
  instaladoresRol,
  paramsEmpresa,
  manana,
  pending,
  ejecutar,
}: {
  instaladores: { user_id: string; full_name: string }[];
  instaladoresRol: string[];
  paramsEmpresa: ParametrosRuta;
  manana: string;
  pending: boolean;
  ejecutar: Ejecutar;
}) {
  const marcadosIniciales = instaladores.filter((t) => instaladoresRol.includes(t.user_id)).map((t) => t.user_id);
  const [desde, setDesde] = useState(manana);
  const [hasta, setHasta] = useState(sumarDias(manana, 29));
  const [tecnicos, setTecnicos] = useState<Set<string>>(
    new Set(marcadosIniciales.length > 0 ? marcadosIniciales : instaladores.map((t) => t.user_id)),
  );
  const [params, setParams] = useState<ParametrosRuta>(paramsEmpresa);

  function proponer() {
    ejecutar(
      () => proponerRutasAction({ desde, hasta, tecnicos: [...tecnicos], params }),
      (r) =>
        `Propuesta lista: ${r.colocadas as number} paradas con día` +
        ((r.noCaben as number) > 0 ? ` · ${r.noCaben as number} no caben` : ""),
    );
  }

  return (
    <div className="space-y-4 rounded-xl border bg-card p-3 sm:p-4">
      <h2 className="text-lg font-bold">Proponer rutas</h2>
      <div className="grid grid-cols-2 gap-3">
        <label className="min-w-0 space-y-1 text-xs uppercase text-muted-foreground">
          Desde
          <input
            type="date"
            value={desde}
            min={manana}
            onChange={(e) => setDesde(e.target.value)}
            className="h-11 w-full min-w-0 rounded-xl border border-input bg-background px-2 text-base normal-case text-foreground md:text-sm"
          />
        </label>
        <label className="min-w-0 space-y-1 text-xs uppercase text-muted-foreground">
          Hasta
          <input
            type="date"
            value={hasta}
            min={desde}
            onChange={(e) => setHasta(e.target.value)}
            className="h-11 w-full min-w-0 rounded-xl border border-input bg-background px-2 text-base normal-case text-foreground md:text-sm"
          />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        Entran las visitas que vencen en el periodo (y las atrasadas). Cada una se puede poner entre{" "}
        {params.adelantoDias} días antes y {params.retrasoDias} días después de su vencimiento.
      </p>

      <fieldset className="space-y-2">
        <legend className="text-xs uppercase text-muted-foreground">Técnicos</legend>
        {instaladores.length === 0 && <p className="text-sm text-muted-foreground">No hay técnicos en la empresa.</p>}
        <div className="flex flex-wrap gap-2">
          {instaladores.map((t) => {
            const on = tecnicos.has(t.user_id);
            return (
              <button
                key={t.user_id}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  setTecnicos((prev) => {
                    const s = new Set(prev);
                    if (on) s.delete(t.user_id);
                    else s.add(t.user_id);
                    return s;
                  })
                }
                className={cn(
                  "min-h-11 rounded-full border px-4 text-sm",
                  on ? "border-primary bg-primary text-primary-foreground" : "bg-background",
                )}
              >
                {t.full_name}
              </button>
            );
          })}
        </div>
      </fieldset>

      <details className="rounded-xl border p-3">
        <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">Parámetros</summary>
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {(Object.keys(ETIQUETAS_PARAMS) as (keyof ParametrosRuta)[]).map((k) => (
            <label key={k} className="min-w-0 space-y-1 text-xs text-muted-foreground">
              {ETIQUETAS_PARAMS[k].texto} ({ETIQUETAS_PARAMS[k].unidad})
              <input
                type="number"
                inputMode="decimal"
                min={LIMITES_PARAMETROS[k][0]}
                max={LIMITES_PARAMETROS[k][1]}
                step={ETIQUETAS_PARAMS[k].paso}
                value={params[k]}
                onChange={(e) => setParams((prev) => ({ ...prev, [k]: Number(e.target.value) }))}
                className="h-11 w-full min-w-0 rounded-xl border border-input bg-background px-3 text-base text-foreground md:text-sm"
              />
            </label>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          La jornada de cada día sale del horario del técnico; si no tiene, del horario de la empresa; si tampoco, de
          «Jornada sin horario». Los valores por defecto se cambian en{" "}
          <Link href={"/configuracion/zonas#rutas" as never} className="underline">
            Configuración › Zonas
          </Link>
          .
        </p>
      </details>

      <Button className="w-full sm:w-auto" disabled={pending || tecnicos.size === 0} onClick={proponer}>
        <CalendarClock className="mr-2 h-4 w-4" />
        {pending ? "Calculando…" : "Proponer rutas"}
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Borrador
// ---------------------------------------------------------------------------

function VistaBorrador({
  borrador,
  vista,
  resumen,
  clientePorVisita,
  nombres,
  puedeGestionar,
  manana,
  pending,
  ejecutar,
}: {
  borrador: Borrador;
  vista: { dias: DiaVista[]; noCaben: ParadaVista[]; quitadas: ParadaVista[] };
  resumen: ResumenAplicacion;
  clientePorVisita: Record<string, string>;
  nombres: Record<string, string>;
  puedeGestionar: boolean;
  manana: string;
  pending: boolean;
  ejecutar: Ejecutar;
}) {
  const [filtro, setFiltro] = useState<string>("todos");
  const [confirmarAplicar, setConfirmarAplicar] = useState(false);
  const [confirmarDescartar, setConfirmarDescartar] = useState(false);
  const dias = useMemo(() => {
    const lista = filtro === "todos" ? vista.dias : vista.dias.filter((d) => d.tecnico === filtro);
    let previa = "";
    return lista.map((d) => {
      const lunes = sumarDias(d.fecha, -diaSemana(d.fecha));
      const cabecera = lunes !== previa ? lunes : null;
      previa = lunes;
      return { d, cabecera };
    });
  }, [filtro, vista.dias]);
  const nombre = (id: string | null) => (id ? (nombres[id] ?? "—") : "Sin técnico");
  const cargaPorTecnico = useMemo(() => {
    const m = new Map<string, { paradas: number; minutos: number }>();
    for (const d of vista.dias) {
      const c = m.get(d.tecnico) ?? { paradas: 0, minutos: 0 };
      c.paradas += d.paradas.length;
      c.minutos += d.minutos;
      m.set(d.tecnico, c);
    }
    return m;
  }, [vista.dias]);

  const cifras = [
    { etiqueta: "Cambian de fecha", valor: resumen.cambianFecha },
    { etiqueta: "Reciben técnico", valor: resumen.recibenTecnico },
    { etiqueta: "Quedan igual", valor: resumen.quedanIgual },
    { etiqueta: "No caben", valor: resumen.noCaben, tono: resumen.noCaben > 0 ? "text-amber-700 dark:text-amber-400" : "" },
  ];

  return (
    <div className="space-y-4">
      <div className="rounded-xl border bg-card p-3 text-sm sm:p-4">
        <p>
          <strong>Borrador</strong> del {fechaCorta(borrador.desde)} al {fechaCorta(borrador.hasta)} ·{" "}
          {borrador.tecnicos.map((t) => nombre(t)).join(", ") || "sin técnicos"}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {borrador.params.minutosVisita} min por visita · {borrador.params.velocidadKmh} km/h ×{" "}
          {borrador.params.factorCarretera.toLocaleString("es-ES")} · ventana −{borrador.params.adelantoDias}/+
          {borrador.params.retrasoDias} días. Los km son en línea recta (aprox.).
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {cifras.map((c) => (
          <div key={c.etiqueta} className="rounded-xl border bg-card p-3">
            <div className="text-xs uppercase text-muted-foreground">{c.etiqueta}</div>
            <div className={cn("mt-1 text-2xl font-extrabold tabular-nums", c.tono)}>{c.valor}</div>
            <div className="text-xs text-muted-foreground">visitas</div>
          </div>
        ))}
      </div>

      {resumen.movidasMucho.length > 0 && (
        <details className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          <summary className="min-h-11 cursor-pointer content-center font-semibold">
            {resumen.movidasMucho.length} visitas se mueven más de 15 días
          </summary>
          <ul className="mt-2 space-y-1">
            {resumen.movidasMucho.map((m) => (
              <li key={m.id}>
                {clientePorVisita[m.id] ?? "—"}: {m.dias > 0 ? `${m.dias} días después` : `${-m.dias} días antes`}
              </li>
            ))}
          </ul>
        </details>
      )}

      {puedeGestionar && (
        <div className="space-y-2">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              variant="outline"
              disabled={pending}
              onClick={() =>
                ejecutar(
                  () => recalcularPropuestaAction(),
                  (r) => `Recalculada: ${r.colocadas as number} paradas con día · ${r.noCaben as number} no caben`,
                )
              }
            >
              <RotateCcw className="mr-2 h-4 w-4" /> Recalcular
            </Button>
            {confirmarDescartar ? (
              <Button
                variant="destructive"
                disabled={pending}
                onClick={() => ejecutar(() => descartarPropuestaAction(), () => "Propuesta descartada")}
              >
                Sí, descartar
              </Button>
            ) : (
              <Button variant="outline" disabled={pending} onClick={() => setConfirmarDescartar(true)}>
                Descartar
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            «Recalcular» vuelve a leer las visitas y respeta lo fijado, lo movido a mano y lo quitado.
          </p>
        </div>
      )}

      <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Técnico">
        {["todos", ...borrador.tecnicos].map((t) => {
          const c = cargaPorTecnico.get(t);
          return (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={filtro === t}
              onClick={() => setFiltro(t)}
              className={cn(
                "min-h-11 shrink-0 rounded-full border px-4 text-sm",
                filtro === t ? "border-primary bg-primary text-primary-foreground" : "bg-background",
              )}
            >
              {t === "todos" ? "Todos" : nombre(t)}
              {c && t !== "todos" ? ` · ${c.paradas} · ${horas(c.minutos)}` : ""}
            </button>
          );
        })}
      </div>

      {dias.length === 0 && <p className="text-sm text-muted-foreground">No hay paradas con día.</p>}
      <div className="space-y-3">
        {dias.map(({ d, cabecera }) => {
          return (
            <div key={d.clave} className="space-y-2">
              {cabecera && (
                <h3 className="pt-2 text-xs font-semibold uppercase text-muted-foreground">
                  Semana del {fechaCorta(cabecera)}
                </h3>
              )}
              <section className="rounded-xl border bg-card">
                <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b p-3">
                  <h4 className="font-bold">
                    {fechaLarga(d.fecha)} · {nombre(d.tecnico)}
                  </h4>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {d.paradas.length} {d.paradas.length === 1 ? "parada" : "paradas"} ·{" "}
                    {d.km.toLocaleString("es-ES", { maximumFractionDigits: 1 })} km{d.orientativo ? " aprox." : ""} ·{" "}
                    ≈ {horas(d.minutos)}
                  </span>
                </header>
                <ol className="divide-y">
                  {d.paradas.map((p) => (
                    <FilaParada
                      key={p.clave}
                      p={p}
                      tecnicos={borrador.tecnicos}
                      nombre={nombre}
                      puedeGestionar={puedeGestionar}
                      manana={manana}
                      pending={pending}
                      ejecutar={ejecutar}
                    />
                  ))}
                </ol>
              </section>
            </div>
          );
        })}
      </div>

      {vista.noCaben.length > 0 && (
        <section className="rounded-xl border border-amber-300 bg-card">
          <header className="border-b p-3">
            <h3 className="font-bold">No caben ({vista.noCaben.length})</h3>
            <p className="text-xs text-muted-foreground">
              Ponles día a mano, o{" "}
              <Link href={"/configuracion/zonas" as never} className="underline">
                añade un día a la zona
              </Link>{" "}
              o{" "}
              <Link href={"/configuracion/zonas#rutas" as never} className="underline">
                sube la capacidad
              </Link>{" "}
              y recalcula.
            </p>
          </header>
          <ol className="divide-y">
            {vista.noCaben.map((p) => (
              <FilaParada
                key={p.clave}
                p={p}
                tecnicos={borrador.tecnicos}
                nombre={nombre}
                puedeGestionar={puedeGestionar}
                manana={manana}
                pending={pending}
                ejecutar={ejecutar}
              />
            ))}
          </ol>
        </section>
      )}

      {vista.quitadas.length > 0 && (
        <section className="rounded-xl border bg-card">
          <header className="border-b p-3">
            <h3 className="font-bold">Quitadas de la propuesta ({vista.quitadas.length})</h3>
          </header>
          <ol className="divide-y">
            {vista.quitadas.map((p) => (
              <li key={p.clave} className="flex items-center justify-between gap-2 p-3 text-sm">
                <span className="min-w-0">
                  <span className="font-semibold">{p.cliente}</span>{" "}
                  <span className="text-muted-foreground">· {p.grupo}</span>
                </span>
                {puedeGestionar && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pending}
                    onClick={() =>
                      ejecutar(() => quitarParadaAction({ clave: p.clave, quitar: false }), () => "Devuelta a la propuesta")
                    }
                  >
                    Devolver
                  </Button>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      {puedeGestionar && (
        <div className="sticky bottom-[calc(var(--nav-inferior)+var(--safe-bottom))] z-20 -mx-1 rounded-xl border bg-card/95 p-3 shadow-lg backdrop-blur md:bottom-[max(0.5rem,var(--safe-bottom))]">
          {confirmarAplicar ? (
            <div className="space-y-2">
              <p className="text-sm">
                Se escriben {resumen.cambianFecha} cambios de fecha y {resumen.recibenTecnico} de técnico. Las visitas
                siguen «Por confirmar» hasta que las confirme el cliente; cada técnico recibe un solo aviso. Las que
                alguien haya cambiado después de calcular se saltan.
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  disabled={pending}
                  onClick={() =>
                    ejecutar(
                      () => aplicarPropuestaAction(),
                      (r) => {
                        const saltadas = (r.saltadas as { motivo: keyof typeof TEXTO_MOTIVO_SALTADA }[]) ?? [];
                        const cuenta = new Map<string, number>();
                        for (const s of saltadas) {
                          const t = TEXTO_MOTIVO_SALTADA[s.motivo];
                          cuenta.set(t, (cuenta.get(t) ?? 0) + 1);
                        }
                        const detalle = [...cuenta.entries()].map(([t, n]) => `${t}: ${n}`).join(" · ");
                        return `Aplicadas ${r.aplicadas as number} visitas` + (detalle ? ` · saltadas (${detalle})` : "");
                      },
                    )
                  }
                >
                  {pending ? "Aplicando…" : "Sí, aplicar"}
                </Button>
                <Button variant="outline" onClick={() => setConfirmarAplicar(false)}>
                  Volver
                </Button>
              </div>
            </div>
          ) : (
            <Button
              className="w-full sm:w-auto"
              disabled={pending || resumen.cambianFecha + resumen.recibenTecnico === 0}
              onClick={() => setConfirmarAplicar(true)}
            >
              Aplicar propuesta
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function FilaParada({
  p,
  tecnicos,
  nombre,
  puedeGestionar,
  manana,
  pending,
  ejecutar,
}: {
  p: ParadaVista;
  tecnicos: string[];
  nombre: (id: string | null) => string;
  puedeGestionar: boolean;
  manana: string;
  pending: boolean;
  ejecutar: Ejecutar;
}) {
  const [moviendo, setMoviendo] = useState(false);
  const [fecha, setFecha] = useState(p.fecha ?? p.vencimiento);
  const [tecnico, setTecnico] = useState(p.tecnico ?? tecnicos[0] ?? "");
  const cambiaTecnico = !!p.tecnico && p.tecnico !== p.tecnicoPrevio;

  return (
    <li className="space-y-2 p-3 text-sm">
      <div className="flex items-start gap-3">
        {p.orden != null && p.fecha && (
          <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold tabular-nums">
            {p.orden}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <Link href={`/mantenimientos/${p.visitaIds[0]}` as never} className="font-semibold hover:underline">
              {p.cliente}
            </Link>
            <span className="text-xs text-muted-foreground">
              {p.grupo}
              {p.cp ? ` · ${p.cp}` : ""}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap gap-1 text-xs">
            {p.franja && <Marca>{p.franja === "manana" ? "Mañana" : "Tarde"}</Marca>}
            {p.maquinas > 1 && <Marca>{p.maquinas} máquinas</Marca>}
            {p.cambiaFecha && <Marca tono="amber">Cambia de fecha</Marca>}
            {cambiaTecnico && <Marca tono="sky">{p.tecnicoPrevio ? "Cambia de técnico" : "Recibe técnico"}</Marca>}
            {p.fechaFija && <Marca>Fecha del cliente</Marca>}
            {p.fijada && (
              <Marca>
                <Lock className="mr-1 inline h-3 w-3" />
                Fijada
              </Marca>
            )}
            {p.aproximada && (
              <Marca>
                <MapPin className="mr-1 inline h-3 w-3" />
                Ubicación aprox.
              </Marca>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{p.porQue ?? p.motivo ?? `vence el ${fechaCorta(p.vencimiento)}`}</p>
        </div>
      </div>

      {puedeGestionar && !moviendo && (
        <div className="flex flex-wrap gap-2 pl-0 sm:pl-9">
          <Button variant="outline" size="sm" disabled={pending} onClick={() => setMoviendo(true)}>
            Mover a…
          </Button>
          {p.fecha && (
            <Button
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={() =>
                ejecutar(
                  () => fijarParadaAction({ clave: p.clave, fijada: !p.fijada }),
                  () => (p.fijada ? "Parada suelta" : "Parada fijada"),
                )
              }
            >
              {p.fijada ? <Unlock className="mr-1 h-4 w-4" /> : <Lock className="mr-1 h-4 w-4" />}
              {p.fijada ? "Soltar" : "Fijar"}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() =>
              ejecutar(() => quitarParadaAction({ clave: p.clave, quitar: true }), () => "Quitada de la propuesta")
            }
          >
            <X className="mr-1 h-4 w-4" /> Quitar
          </Button>
        </div>
      )}

      {puedeGestionar && moviendo && (
        <div className="grid grid-cols-2 gap-2 rounded-xl border bg-muted/40 p-2 sm:ml-9">
          <label className="min-w-0 space-y-1 text-xs text-muted-foreground">
            Día
            <input
              type="date"
              value={fecha}
              min={manana}
              disabled={p.fechaFija && !!p.fecha}
              onChange={(e) => setFecha(e.target.value)}
              className="h-11 w-full min-w-0 rounded-xl border border-input bg-background px-2 text-base text-foreground md:text-sm"
            />
          </label>
          <label className="min-w-0 space-y-1 text-xs text-muted-foreground">
            Técnico
            <select
              value={tecnico}
              onChange={(e) => setTecnico(e.target.value)}
              className="h-11 w-full min-w-0 rounded-xl border border-input bg-background px-2 text-base text-foreground md:text-sm"
            >
              {tecnicos.map((t) => (
                <option key={t} value={t}>
                  {nombre(t)}
                </option>
              ))}
            </select>
          </label>
          <Button
            size="sm"
            disabled={pending || !fecha || !tecnico}
            onClick={() =>
              ejecutar(
                () => moverParadaAction({ clave: p.clave, fecha, tecnicoId: tecnico }),
                () => `Movida al ${fechaCorta(fecha)} (queda fijada)`,
              )
            }
          >
            Guardar
          </Button>
          <Button size="sm" variant="outline" onClick={() => setMoviendo(false)}>
            Cancelar
          </Button>
        </div>
      )}
    </li>
  );
}

function Marca({ children, tono }: { children: React.ReactNode; tono?: "amber" | "sky" }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5",
        tono === "amber" && "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200",
        tono === "sky" && "border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-200",
      )}
    >
      {children}
    </span>
  );
}
