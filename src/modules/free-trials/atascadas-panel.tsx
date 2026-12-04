"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, CalendarClock, CalendarX2, ThumbsDown } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { notify } from "@/shared/hooks/use-toast";
import { agendarInstalacionPruebaSafeAction } from "./agendar-actions";
import { cerrarPruebasAtascadasAction, devolverPruebasAPorAgendarAction } from "./atascadas-actions";
import { TITULO_MOTIVO, type MotivoAtasco } from "./atascadas-logica";
import type { PruebaAtascada } from "./atascadas-servidor";

interface Props {
  pruebas: PruebaAtascada[];
  instaladores: Array<{ user_id: string; full_name: string }>;
  puedeAgendar: boolean;
}

const ORDEN: MotivoAtasco[] = ["sin_instalar", "sin_decision", "borrador_viejo"];

const AYUDA: Record<MotivoAtasco, string> = {
  sin_instalar: "Pasó su fecha y nadie la marcó como instalada. Reprográmala, devuélvela a «por agendar» o ciérrala.",
  sin_decision: "Se acabaron los días de prueba y falta saber si se la queda. Si no, ciérrala y agenda la retirada desde su ficha.",
  borrador_viejo: "Pedidas hace más de dos semanas y sin agendar. Agéndalas o ciérralas.",
};

function fecha(iso: string | null): string {
  return iso ? new Date(iso).toLocaleDateString("es-ES", { timeZone: "Europe/Madrid", day: "numeric", month: "short" }) : "—";
}

type Accion = "archivar" | "perdida";

function Seccion({
  motivo,
  pruebas,
  instaladores,
  puedeAgendar,
}: {
  motivo: MotivoAtasco;
  pruebas: PruebaAtascada[];
  instaladores: Props["instaladores"];
  puedeAgendar: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [accion, setAccion] = useState<Accion | null>(null);
  const [texto, setTexto] = useState("");
  const [reprogramando, setReprogramando] = useState<string | null>(null);
  const [cuando, setCuando] = useState("");
  const [instalador, setInstalador] = useState("");

  const ids = useMemo(() => pruebas.filter((p) => sel.has(p.id)).map((p) => p.id), [pruebas, sel]);
  const todas = pruebas.length > 0 && pruebas.every((p) => sel.has(p.id));
  const puedeArchivar = motivo !== "sin_decision";

  function alternar(id: string) {
    setSel((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  function cerrar() {
    if (!accion) return;
    if (texto.trim().length < 3) {
      notify.warning("Escribe el motivo");
      return;
    }
    startTransition(async () => {
      const r = await cerrarPruebasAtascadasAction({ ids, motivo: texto, archivar: accion === "archivar" });
      if (!r.ok) {
        notify.error("No se pudo cerrar", r.error);
        return;
      }
      const partes = [
        r.omitidas > 0 ? `${r.omitidas} ya habían cambiado y no se tocaron` : "",
        r.con_equipo > 0 ? `${r.con_equipo} tienen el equipo en casa del cliente: agenda su retirada desde la ficha` : "",
      ].filter(Boolean);
      notify.success(`${r.cerradas} prueba${r.cerradas === 1 ? "" : "s"} cerrada${r.cerradas === 1 ? "" : "s"}`, partes.join(". "));
      setSel(new Set());
      setAccion(null);
      setTexto("");
      router.refresh();
    });
  }

  function devolver() {
    startTransition(async () => {
      const r = await devolverPruebasAPorAgendarAction({ ids });
      if (!r.ok) {
        notify.error("No se pudo", r.error);
        return;
      }
      notify.success(`${r.devueltas} vuelven a «por agendar»`);
      setSel(new Set());
      router.refresh();
    });
  }

  function reprogramar(id: string) {
    startTransition(async () => {
      const r = await agendarInstalacionPruebaSafeAction({ trial_id: id, scheduled_at: cuando, installer_user_id: instalador });
      if (!r.ok) {
        notify.error("No se pudo reprogramar", r.error);
        return;
      }
      notify.success("Prueba reprogramada");
      setReprogramando(null);
      router.refresh();
    });
  }

  return (
    <section className="space-y-2" aria-labelledby={`t-${motivo}`}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <h2 id={`t-${motivo}`} className="text-lg font-bold">
            {TITULO_MOTIVO[motivo]} <span className="text-muted-foreground">({pruebas.length})</span>
          </h2>
          <p className="text-sm text-muted-foreground">{AYUDA[motivo]}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          onClick={() => setSel(todas ? new Set() : new Set(pruebas.map((p) => p.id)))}
        >
          {todas ? "Quitar selección" : "Seleccionar todas"}
        </Button>
      </div>

      <ul className="grid gap-2 lg:grid-cols-2">
        {pruebas.map((p) => {
          const marcado = sel.has(p.id);
          return (
            <li key={p.id} className={`rounded-xl border bg-card p-3 ${marcado ? "border-primary bg-primary/5" : ""}`}>
              <div className="flex items-start gap-3">
                <label className="-m-1 flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center">
                  <input
                    type="checkbox"
                    checked={marcado}
                    onChange={() => alternar(p.id)}
                    aria-label={`Seleccionar ${p.cliente}`}
                    className="h-5 w-5 accent-primary"
                  />
                </label>
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/pruebas-gratuitas/${p.id}` as never}
                    prefetch={false}
                    className="block truncate font-semibold hover:text-primary hover:underline"
                  >
                    {p.cliente}
                  </Link>
                  <p className="truncate text-sm text-muted-foreground">
                    {p.productos.join(", ") || "Sin equipos"}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-900">
                      {p.dias} día{p.dias === 1 ? "" : "s"} atascada
                    </span>
                    {motivo === "sin_instalar" && (
                      <span className="rounded-full border bg-background px-2 py-0.5">Agendada {fecha(p.scheduled_at)}</span>
                    )}
                    {motivo === "sin_decision" && (
                      <span className="rounded-full border bg-background px-2 py-0.5">Terminó {fecha(p.expires_at)}</span>
                    )}
                    {motivo === "borrador_viejo" && (
                      <span className="rounded-full border bg-background px-2 py-0.5">Pedida {fecha(p.created_at)}</span>
                    )}
                    {p.comercial && <span className="rounded-full border bg-background px-2 py-0.5">{p.comercial}</span>}
                    {p.reference_code && <span className="rounded-full border bg-background px-2 py-0.5 font-mono">{p.reference_code}</span>}
                  </div>
                </div>
              </div>

              <div className="mt-2 flex flex-wrap gap-2 pl-11">
                {motivo === "sin_decision" ? (
                  <Link
                    href={`/pruebas-gratuitas/${p.id}` as never}
                    prefetch={false}
                    className="inline-flex min-h-10 items-center rounded-md border px-3 text-sm font-semibold hover:bg-muted"
                  >
                    Se la queda →
                  </Link>
                ) : (
                  puedeAgendar && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-10"
                      onClick={() => {
                        setReprogramando(reprogramando === p.id ? null : p.id);
                        setCuando("");
                        setInstalador(p.instalador_id ?? "");
                      }}
                    >
                      <CalendarClock className="h-4 w-4" aria-hidden="true" />
                      {motivo === "sin_instalar" ? "Reprogramar" : "Agendar"}
                    </Button>
                  )
                )}
              </div>

              {reprogramando === p.id && (
                <div className="mt-2 grid gap-2 rounded-lg border bg-muted/40 p-2 sm:grid-cols-[1fr_1fr_auto]">
                  <input
                    type="datetime-local"
                    value={cuando}
                    onChange={(e) => setCuando(e.target.value)}
                    aria-label="Nuevo día y hora"
                    className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base md:text-sm"
                  />
                  <select
                    value={instalador}
                    onChange={(e) => setInstalador(e.target.value)}
                    aria-label="Instalador"
                    className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base md:text-sm"
                  >
                    <option value="">Instalador…</option>
                    {instaladores.map((i) => (
                      <option key={i.user_id} value={i.user_id}>
                        {i.full_name}
                      </option>
                    ))}
                  </select>
                  <Button type="button" className="min-h-11" disabled={pending || !cuando || !instalador} onClick={() => reprogramar(p.id)}>
                    Guardar
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {ids.length > 0 && (
        <div className="sticky bottom-0 z-20 space-y-2 rounded-t-2xl border bg-card/95 p-3 shadow-[0_-8px_24px_-12px_rgba(0,0,0,0.25)] backdrop-blur pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <p className="text-sm font-semibold">
            {ids.length} seleccionada{ids.length === 1 ? "" : "s"}
          </p>
          {accion ? (
            <div className="space-y-2">
              <label className="block text-sm font-medium" htmlFor={`motivo-${motivo}`}>
                {accion === "archivar" ? "Motivo para archivarlas" : "¿Por qué no se la queda?"}
              </label>
              <input
                id={`motivo-${motivo}`}
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                maxLength={300}
                placeholder={accion === "archivar" ? "Ej.: gestionada fuera de la app" : "Ej.: no le convence el sabor"}
                className="h-11 w-full rounded-md border border-input bg-background px-3 text-base md:text-sm"
              />
              <p className="text-xs text-muted-foreground">
                {accion === "archivar"
                  ? "Se cierran sin tocar el lead: sigue vivo para el comercial."
                  : "Se cierran como venta perdida y su lead pasa a «perdido»."}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <Button type="button" variant="outline" className="min-h-11" onClick={() => setAccion(null)} disabled={pending}>
                  Volver
                </Button>
                <Button
                  type="button"
                  variant={accion === "perdida" ? "destructive" : "default"}
                  className="min-h-11"
                  onClick={cerrar}
                  disabled={pending}
                >
                  {pending ? "Cerrando…" : `Cerrar ${ids.length}`}
                </Button>
              </div>
            </div>
          ) : (
            <div className="grid gap-2 sm:grid-cols-3">
              {motivo === "sin_instalar" && (
                <Button type="button" variant="outline" className="min-h-11" onClick={devolver} disabled={pending}>
                  <CalendarX2 className="h-4 w-4" aria-hidden="true" /> Volver a por agendar
                </Button>
              )}
              {puedeArchivar && (
                <Button type="button" variant="outline" className="min-h-11" onClick={() => setAccion("archivar")} disabled={pending}>
                  <Archive className="h-4 w-4" aria-hidden="true" /> Archivar
                </Button>
              )}
              <Button type="button" variant="outline" className="min-h-11 text-rose-700" onClick={() => setAccion("perdida")} disabled={pending}>
                <ThumbsDown className="h-4 w-4" aria-hidden="true" /> No se la queda
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** Vista de limpieza de pruebas atascadas (A2), por secciones. */
export function AtascadasPanel({ pruebas, instaladores, puedeAgendar }: Props) {
  if (pruebas.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed bg-card p-8 text-center">
        <p className="font-semibold">No hay pruebas atascadas</p>
        <p className="mt-1 text-sm text-muted-foreground">Todas tienen fecha, decisión o están recién pedidas.</p>
      </div>
    );
  }
  return (
    <div className="space-y-8">
      {ORDEN.map((m) => {
        const del = pruebas.filter((p) => p.motivo === m);
        if (del.length === 0) return null;
        return <Seccion key={m} motivo={m} pruebas={del} instaladores={instaladores} puedeAgendar={puedeAgendar} />;
      })}
    </div>
  );
}
