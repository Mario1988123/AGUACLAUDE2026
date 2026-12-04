"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ExternalLink, Mail, MapPinOff, UserCog, UserMinus } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { notify } from "@/shared/hooks/use-toast";
import { cn } from "@/shared/lib/utils";
import { asignarTecnicoEnLoteAction, enviarCorreoConfirmacionEnLoteAction, quitarTecnicoEnLoteAction } from "./acciones";
import { MAX_SELECCION_LOTE, resumenOmitidas, type GrupoRuta, type Parada } from "./logica";

const DIAS_SEMANA = ["L", "M", "X", "J", "V", "S", "D"];

function fechaCorta(clave: string): string {
  return new Date(`${clave}T12:00:00Z`).toLocaleDateString("es-ES", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function etiquetaTipo(g: GrupoRuta): string {
  return g.tipo === "zona" ? "Zona" : g.tipo === "municipio" ? "Sin zona · municipio" : "Sin localizar";
}

function plural(n: number, uno: string, varios: string): string {
  return `${n} ${n === 1 ? uno : varios}`;
}

export function PlanificadorRutas({
  grupos,
  tecnicos,
  instaladores,
  puedeAsignar,
  sinVisitaPorGrupo,
}: {
  grupos: GrupoRuta[];
  tecnicos: Record<string, string>;
  instaladores: { user_id: string; full_name: string }[];
  puedeAsignar: boolean;
  sinVisitaPorGrupo: Record<string, number>;
}) {
  const router = useRouter();
  const [abierto, setAbierto] = useState<string | null>(null);
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set());
  const [tecnico, setTecnico] = useState("");
  const [pending, startTransition] = useTransition();
  const [enCurso, setEnCurso] = useState<"asignar" | "quitar" | "correo" | null>(null);

  // En ordenador siempre hay un detalle a la derecha: el elegido o el primero con paradas.
  const porDefecto = grupos.find((g) => g.cifras.paradas > 0)?.clave ?? grupos[0]?.clave ?? null;
  const claveDetalle = abierto ?? porDefecto;
  const detalle = grupos.find((g) => g.clave === claveDetalle) ?? null;

  const maxSemana = useMemo(
    () => Math.max(1, ...grupos.flatMap((g) => g.semanas.map((s) => s.paradas))),
    [grupos],
  );

  function alternar(ids: string[], marcar: boolean) {
    setSeleccion((prev) => {
      const s = new Set(prev);
      for (const id of ids) {
        if (marcar) s.add(id);
        else s.delete(id);
      }
      return s;
    });
  }

  function asignar() {
    if (!tecnico) {
      notify.error("Elige un técnico");
      return;
    }
    const ids = [...seleccion];
    setEnCurso("asignar");
    startTransition(async () => {
      const r = await asignarTecnicoEnLoteAction({ ids, tecnicoId: tecnico });
      if (!r.ok) {
        notify.error("No se ha podido asignar", r.error);
        return;
      }
      const otras = r.omitidas.length;
      notify.success(
        `${plural(r.asignadas, "visita asignada", "visitas asignadas")}`,
        otras > 0
          ? `${plural(otras, "no se ha tocado", "no se han tocado")} (ya tenían ese técnico, cambiaron de estado o no son de tu empresa).`
          : "El técnico recibe un solo aviso con todas.",
      );
      setSeleccion(new Set());
      router.refresh();
    });
  }

  function quitar() {
    const ids = [...seleccion];
    if (!window.confirm(`¿Quitar el técnico a ${plural(ids.length, "la visita seleccionada", "las visitas seleccionadas")}? Vuelven a quedar «Sin técnico».`))
      return;
    setEnCurso("quitar");
    startTransition(async () => {
      const r = await quitarTecnicoEnLoteAction({ ids });
      if (!r.ok) {
        notify.error("No se ha podido quitar el técnico", r.error);
        return;
      }
      const otras = r.omitidas.length;
      notify.success(
        `${plural(r.quitadas, "visita sin técnico", "visitas sin técnico")}`,
        otras > 0
          ? `${plural(otras, "no se ha tocado", "no se han tocado")} (no tenían técnico, cambiaron de estado o no son de tu empresa).`
          : "Cada técnico afectado recibe un solo aviso.",
      );
      setSeleccion(new Set());
      router.refresh();
    });
  }

  function enviarCorreo() {
    const ids = [...seleccion];
    if (
      !window.confirm(
        `¿Enviar el correo de confirmación de cita a ${plural(ids.length, "la visita seleccionada", "las visitas seleccionadas")}? El cliente recibe un enlace para confirmar, cambiar la fecha o posponer.`,
      )
    )
      return;
    setEnCurso("correo");
    startTransition(async () => {
      const r = await enviarCorreoConfirmacionEnLoteAction({ ids });
      if (!r.ok) {
        notify.error("No se han podido enviar los correos", r.error);
        return;
      }
      const otras = r.omitidas.length;
      const detalle = otras > 0 ? `Sin enviar ${otras}: ${resumenOmitidas(r.omitidas)}.` : "Todos enviados.";
      if (r.enviados === 0) notify.error("No se ha enviado ningún correo", detalle);
      else notify.success(plural(r.enviados, "correo enviado", "correos enviados"), detalle);
      if (r.enviados > 0) setSeleccion(new Set());
      router.refresh();
    });
  }

  const n = seleccion.size;
  const demasiadas = n > MAX_SELECCION_LOTE;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        {/* Lista de zonas */}
        <ul className={cn("space-y-2", abierto && "hidden lg:block")} aria-label="Zonas">
          {grupos.map((g) => {
            const activo = g.clave === claveDetalle;
            return (
              <li key={g.clave}>
                <button
                  type="button"
                  onClick={() => setAbierto(g.clave)}
                  aria-current={activo ? "true" : undefined}
                  className={cn(
                    "w-full rounded-xl border bg-card p-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    activo && "lg:border-primary lg:ring-1 lg:ring-primary",
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{g.nombre}</div>
                      <div className="text-xs text-muted-foreground">
                        {etiquetaTipo(g)}
                        {g.weekdays.length > 0 && ` · ${g.weekdays.map((d) => DIAS_SEMANA[d] ?? "?").join(" ")}`}
                        {g.tipo === "municipio" &&
                          g.codigosPostales.length > 0 &&
                          ` · ${g.codigosPostales
                            .slice(0, 3)
                            .map((c) => c.cp)
                            .join(", ")}${g.codigosPostales.length > 3 ? "…" : ""}`}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-xl font-extrabold tabular-nums">{g.cifras.paradas}</div>
                      <div className="text-[11px] text-muted-foreground">paradas</div>
                    </div>
                  </div>
                  {g.cifras.paradas > 0 && (
                    <div className="mt-1 flex flex-wrap gap-x-2 text-xs">
                      {g.cifras.sinTecnico > 0 && (
                        <span className="font-semibold text-amber-700 dark:text-amber-400">
                          {g.cifras.sinTecnico} sin técnico
                        </span>
                      )}
                      {g.cifras.atrasadas > 0 && (
                        <span className="font-semibold text-red-700 dark:text-red-400">
                          {plural(g.cifras.atrasadas, "atrasada", "atrasadas")}
                        </span>
                      )}
                      {g.cifras.visitas > g.cifras.paradas && (
                        <span className="text-muted-foreground">{g.cifras.visitas} visitas</span>
                      )}
                    </div>
                  )}
                  {g.semanas.length > 0 && g.cifras.paradas > 0 && (
                    <div
                      className="mt-2 flex h-8 items-end gap-0.5"
                      role="img"
                      aria-label={`Paradas por semana: ${g.semanas
                        .map((s) => `${fechaCorta(s.semana)} ${s.paradas}`)
                        .join(", ")}`}
                    >
                      {g.semanas.map((s) => (
                        <div
                          key={s.semana}
                          title={`Semana del ${fechaCorta(s.semana)}: ${s.paradas}`}
                          className={cn("min-w-0 flex-1 rounded-sm", s.paradas > 0 ? "bg-primary/70" : "bg-muted")}
                          style={{ height: `${s.paradas > 0 ? Math.max(15, (s.paradas / maxSemana) * 100) : 8}%` }}
                        />
                      ))}
                    </div>
                  )}
                </button>
              </li>
            );
          })}
        </ul>

        {/* Detalle */}
        <section className={cn("min-w-0", !abierto && "hidden lg:block")}>
          {detalle ? (
            <DetalleGrupo
              grupo={detalle}
              tecnicos={tecnicos}
              seleccion={seleccion}
              alternar={alternar}
              puedeAsignar={puedeAsignar}
              sinVisita={sinVisitaPorGrupo[detalle.clave] ?? 0}
              volver={() => setAbierto(null)}
            />
          ) : (
            <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
              No hay visitas pendientes en este periodo.
            </p>
          )}
        </section>
      </div>

      {/* Barra de acción: encima de la barra inferior del móvil, abajo del todo en ordenador */}
      {puedeAsignar && n > 0 && (
        <div className="sticky bottom-[calc(var(--nav-inferior)+var(--safe-bottom))] z-20 -mx-1 rounded-xl border bg-card/95 p-3 shadow-lg backdrop-blur md:bottom-[max(0.5rem,var(--safe-bottom))]">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex items-center justify-between gap-2 text-sm sm:flex-1">
              <span className="font-semibold">{plural(n, "visita seleccionada", "visitas seleccionadas")}</span>
              <button
                type="button"
                onClick={() => setSeleccion(new Set())}
                className="min-h-11 px-2 text-xs text-muted-foreground underline-offset-2 hover:underline"
                disabled={pending}
              >
                Quitar selección
              </button>
            </div>
            <select
              value={tecnico}
              onChange={(e) => setTecnico(e.target.value)}
              aria-label="Técnico"
              className="h-11 w-full rounded-xl border border-input bg-background px-3 text-base sm:w-56 md:text-sm"
              disabled={pending}
            >
              <option value="">Elige técnico…</option>
              {instaladores.map((t) => (
                <option key={t.user_id} value={t.user_id}>
                  {t.full_name}
                </option>
              ))}
            </select>
            <Button
              onClick={asignar}
              disabled={pending || !tecnico || demasiadas}
              className="w-full sm:w-auto"
            >
              <UserCog className="h-4 w-4" />
              {pending && enCurso === "asignar" ? "Asignando…" : `Asignar técnico a las ${n} seleccionadas`}
            </Button>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:flex sm:justify-end">
            <Button variant="outline" onClick={quitar} disabled={pending || demasiadas} className="w-full sm:w-auto">
              <UserMinus className="h-4 w-4" />
              {pending && enCurso === "quitar" ? "Quitando…" : "Quitar técnico"}
            </Button>
            <Button
              variant="outline"
              onClick={enviarCorreo}
              disabled={pending || demasiadas}
              className="w-full sm:w-auto"
            >
              <Mail className="h-4 w-4" />
              {pending && enCurso === "correo" ? "Enviando…" : "Correo de confirmación"}
            </Button>
          </div>
          {demasiadas && (
            <p className="mt-1 text-xs font-semibold text-red-700 dark:text-red-400">
              Como mucho {MAX_SELECCION_LOTE} de una vez: quita {n - MAX_SELECCION_LOTE}.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function DetalleGrupo({
  grupo,
  tecnicos,
  seleccion,
  alternar,
  puedeAsignar,
  sinVisita,
  volver,
}: {
  grupo: GrupoRuta;
  tecnicos: Record<string, string>;
  seleccion: Set<string>;
  alternar: (ids: string[], marcar: boolean) => void;
  puedeAsignar: boolean;
  sinVisita: number;
  volver: () => void;
}) {
  const todas = grupo.paradas.flatMap((p) => p.visitas.map((v) => v.id));
  const todasMarcadas = todas.length > 0 && todas.every((id) => seleccion.has(id));

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={volver}
        className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary lg:hidden"
      >
        <ArrowLeft className="h-4 w-4" /> Zonas
      </button>
      <div className="rounded-xl border bg-card p-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-bold">{grupo.nombre}</h2>
          <span className="text-xs text-muted-foreground">{etiquetaTipo(grupo)}</span>
        </div>
        {grupo.weekdays.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Se cubre: {grupo.weekdays.map((d) => DIAS_SEMANA[d] ?? "?").join(" · ")}
          </p>
        )}
        {grupo.codigosPostales.length > 0 && (
          <p className="mt-1 break-words text-xs text-muted-foreground">
            CP: {grupo.codigosPostales.map((c) => `${c.cp} (${c.paradas})`).join(" · ")}
          </p>
        )}
        {grupo.tipo === "sin_localizar" && (
          <Link
            href={"/clientes/direcciones-sin-localizar" as never}
            className="mt-2 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary hover:underline"
          >
            <MapPinOff className="h-4 w-4" /> Arreglar direcciones sin localizar
          </Link>
        )}
      </div>

      {grupo.paradas.length === 0 ? (
        <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
          Ninguna visita pendiente en este periodo.
        </p>
      ) : (
        <>
          {puedeAsignar && (
            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border bg-card px-3 text-sm font-semibold">
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0 accent-primary"
                checked={todasMarcadas}
                onChange={(e) => alternar(todas, e.target.checked)}
              />
              Seleccionar todas ({todas.length})
            </label>
          )}
          <ul className="space-y-2">
            {grupo.paradas.map((p) => (
              <FilaParada
                key={p.clave}
                parada={p}
                tecnicos={tecnicos}
                seleccion={seleccion}
                alternar={alternar}
                puedeAsignar={puedeAsignar}
              />
            ))}
          </ul>
        </>
      )}

      {sinVisita > 0 && (
        <p className="rounded-xl border border-dashed p-3 text-xs text-muted-foreground">
          {plural(sinVisita, "cliente", "clientes")} con equipo y sin ninguna visita pendiente en{" "}
          {grupo.tipo === "sin_localizar" ? "«Sin localizar»" : "este grupo"} (solo lectura: desde aquí no se crean
          visitas).
        </p>
      )}
    </div>
  );
}

function FilaParada({
  parada: p,
  tecnicos,
  seleccion,
  alternar,
  puedeAsignar,
}: {
  parada: Parada;
  tecnicos: Record<string, string>;
  seleccion: Set<string>;
  alternar: (ids: string[], marcar: boolean) => void;
  puedeAsignar: boolean;
}) {
  const ids = p.visitas.map((v) => v.id);
  const marcada = ids.every((id) => seleccion.has(id));
  const tecs = [...new Set(p.visitas.map((v) => v.technician_user_id))];
  const confirmadas = p.visitas.filter((v) => v.status === "scheduled").length;
  const ultimoCorreo = p.visitas
    .map((v) => v.correo_pedido_at)
    .filter((x): x is string => !!x)
    .sort()
    .at(-1);
  const correoPedido = ultimoCorreo
    ? new Date(ultimoCorreo).toLocaleDateString("es-ES", { day: "2-digit", month: "short", timeZone: "Europe/Madrid" })
    : null;

  const contenido = (
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="min-w-0 max-w-full truncate font-semibold">{p.cliente}</span>
        <span className="text-xs tabular-nums text-muted-foreground">{fechaCorta(p.dia)}</span>
      </div>
      <div className="text-xs text-muted-foreground">
        {[p.city, p.postal_code].filter(Boolean).join(" · ") || "Sin dirección"}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
        {tecs.map((t) =>
          t ? (
            <span key={t} className="rounded-md bg-muted px-1.5 py-0.5">
              {tecnicos[t] ?? "Técnico"}
            </span>
          ) : (
            <span
              key="sin"
              className="rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-bold text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-300"
            >
              Sin técnico
            </span>
          ),
        )}
        {p.atrasada && (
          <span className="rounded-md bg-red-100 px-1.5 py-0.5 font-bold text-red-800 dark:bg-red-950 dark:text-red-300">
            Atrasada
          </span>
        )}
        {p.visitas.length > 1 && (
          <span className="rounded-md bg-primary/10 px-1.5 py-0.5 font-semibold text-primary">
            {p.visitas.length} máquinas
          </span>
        )}
        {!p.tiene_coordenadas && p.address_id && (
          <span className="rounded-md bg-muted px-1.5 py-0.5 text-muted-foreground">Sin coordenadas</span>
        )}
        {p.tiene_coordenadas && p.coordenadas_aproximadas && (
          <span
            className="rounded-md border border-dashed border-sky-400 px-1.5 py-0.5 text-sky-800 dark:text-sky-300"
            title="La cola nocturna solo encontró la calle o el pueblo: conviene afinar la chincheta"
          >
            Ubicación aproximada
          </span>
        )}
        {correoPedido && (
          <span className="rounded-md bg-muted px-1.5 py-0.5 text-muted-foreground" title={`Correo de confirmación enviado el ${correoPedido}`}>
            Correo enviado {correoPedido}
          </span>
        )}
        {confirmadas > 0 && (
          <span className="rounded-md bg-sky-100 px-1.5 py-0.5 text-sky-800 dark:bg-sky-950 dark:text-sky-300">
            Confirmado
          </span>
        )}
      </div>
    </div>
  );

  return (
    <li className="flex items-stretch gap-1 rounded-xl border bg-card">
      {puedeAsignar ? (
        <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-start gap-3 p-3">
          <input
            type="checkbox"
            className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
            checked={marcada}
            onChange={(e) => alternar(ids, e.target.checked)}
            aria-label={`Seleccionar ${p.cliente}`}
          />
          {contenido}
        </label>
      ) : (
        <div className="flex min-w-0 flex-1 p-3">{contenido}</div>
      )}
      <Link
        href={`/mantenimientos/${p.visitas[0]?.id ?? ""}` as never}
        title="Ver visita"
        aria-label={`Ver visita de ${p.cliente}`}
        className="inline-flex w-11 shrink-0 items-center justify-center rounded-r-xl text-muted-foreground hover:bg-primary/10 hover:text-primary"
      >
        <ExternalLink className="h-4 w-4" />
      </Link>
    </li>
  );
}
