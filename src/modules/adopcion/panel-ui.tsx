import Link from "next/link";
import { StatusPill } from "@/shared/components/status-pill";
import { estadoEmpresa } from "@/shared/lib/empresas/estado";
import {
  ETIQUETA_ACCION,
  ETIQUETA_ESTADO_CRON,
  ETIQUETA_ROL,
  TIPOS_ACCION,
  type EstadoCron,
} from "./logica";
import type { CronPanel, EmpresaAdopcion, ErrorReciente } from "./datos";

/**
 * Piezas del panel de adopción (E2). Servidor puro, sin librería de gráficas:
 * las barras semanales son divs con altura proporcional, un solo color y la
 * cifra al lado (se leen sin pasar el ratón).
 */

function fechaCorta(iso: string | null): string {
  if (!iso) return "Nunca";
  return new Date(iso).toLocaleString("es-ES", {
    timeZone: "Europe/Madrid",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function haceCuanto(iso: string | null, ahora: Date): string {
  if (!iso) return "nunca";
  const min = Math.round((ahora.getTime() - new Date(iso).getTime()) / 60_000);
  if (min < 60) return `hace ${Math.max(1, min)} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} días`;
}

function etiquetaSemana(lunes: string): string {
  const d = new Date(`${lunes}T12:00:00.000Z`);
  return d.toLocaleDateString("es-ES", { day: "numeric", month: "short", timeZone: "UTC" });
}

/** Barras de las últimas semanas; la actual, más intensa. */
function BarrasSemanas({ valores, semanas, etiqueta }: { valores: number[]; semanas: string[]; etiqueta: string }) {
  const max = Math.max(1, ...valores);
  const resumen = valores.map((v, i) => `semana del ${etiquetaSemana(semanas[i]!)}: ${v}`).join(", ");
  return (
    <div className="flex h-8 items-end gap-[3px]" role="img" aria-label={`${etiqueta}. ${resumen}`}>
      {valores.map((v, i) => (
        <div
          key={semanas[i]}
          title={`Semana del ${etiquetaSemana(semanas[i]!)}: ${v}`}
          className={i === valores.length - 1 ? "w-2 rounded-sm bg-primary" : "w-2 rounded-sm bg-primary/45"}
          style={{ height: v === 0 ? 2 : `${Math.max(12, (v / max) * 100)}%` }}
        />
      ))}
    </div>
  );
}

function Cifra({ valor, total, etiqueta }: { valor: number; total?: number; etiqueta: string }) {
  return (
    <div className="rounded-lg bg-muted/50 px-3 py-2">
      <div className="text-xs text-muted-foreground">{etiqueta}</div>
      <div className="text-lg font-bold tabular-nums">
        {valor}
        {total !== undefined && <span className="text-sm font-medium text-muted-foreground"> / {total}</span>}
      </div>
    </div>
  );
}

export function TarjetaAdopcionEmpresa({
  empresa,
  semanas,
  ahora,
}: {
  empresa: EmpresaAdopcion;
  semanas: string[];
  ahora: Date;
}) {
  const a = empresa.activos;
  const roles = Object.entries(a.porRol).sort((x, y) => y[1].total - x[1].total);
  return (
    <section className="space-y-4 rounded-2xl border bg-card p-4" aria-labelledby={`emp-${empresa.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id={`emp-${empresa.id}`} className="truncate text-lg font-bold">
            <Link href={`/superadmin/empresas/${empresa.id}` as never} className="hover:underline">
              {empresa.nombre}
            </Link>
          </h2>
          <p className="text-xs text-muted-foreground">
            Último acceso de alguien: {haceCuanto(empresa.ultimoAcceso, ahora)}
          </p>
        </div>
        <StatusPill label={estadoEmpresa(empresa.estado).label} tone={estadoEmpresa(empresa.estado).tono} />
      </div>

      <div className="grid grid-cols-3 gap-2">
        <Cifra etiqueta="Usuarios" valor={a.total} />
        <Cifra etiqueta="Activos 7 días" valor={a.activos7} total={a.total} />
        <Cifra etiqueta="Activos 30 días" valor={a.activos30} total={a.total} />
      </div>

      {roles.length > 0 && (
        <div>
          <h3 className="mb-1 text-xs font-semibold uppercase text-muted-foreground">Por rol (activos 7 / 30 días)</h3>
          <ul className="flex flex-wrap gap-1.5">
            {roles.map(([rol, c]) => (
              <li key={rol} className="rounded-full border px-2.5 py-1 text-xs">
                <span className="font-semibold">{ETIQUETA_ROL[rol] ?? (rol === "sin_rol" ? "Sin rol" : rol)}</span>{" "}
                <span className="tabular-nums text-muted-foreground">
                  {c.activos7} / {c.activos30} de {c.total}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <h3 className="mb-2 text-xs font-semibold uppercase text-muted-foreground">
          Uso del CRM por semana (últimas {semanas.length}; la barra fuerte es esta semana)
        </h3>
        <ul className="divide-y">
          {TIPOS_ACCION.map((t) => {
            const valores = empresa.semanal?.[t] ?? Array(semanas.length).fill(0);
            const total = valores.reduce((s, v) => s + v, 0);
            return (
              <li key={t} className="flex items-center gap-3 py-1.5">
                <span className="min-w-0 flex-1 text-sm">{ETIQUETA_ACCION[t]}</span>
                <BarrasSemanas valores={valores} semanas={semanas} etiqueta={ETIQUETA_ACCION[t]} />
                <span className="w-16 shrink-0 text-right text-sm tabular-nums">
                  <span className="font-bold">{valores[valores.length - 1]}</span>
                  <span className="text-muted-foreground"> · {total}</span>
                </span>
              </li>
            );
          })}
        </ul>
        <p className="mt-1 text-xs text-muted-foreground">Cifra: esta semana · total de las {semanas.length} semanas.</p>
      </div>
    </section>
  );
}

const TONO_CRON: Record<EstadoCron, string> = {
  ok: "bg-success/15 text-success",
  con_errores: "bg-warning/20 text-warning-foreground",
  sin_terminar: "bg-destructive/15 text-destructive",
  no_ejecutado: "bg-destructive/15 text-destructive",
  sin_datos: "bg-muted text-muted-foreground",
};

export function TablaCrons({ crons, ahora }: { crons: CronPanel[]; ahora: Date }) {
  return (
    <ul className="divide-y rounded-2xl border bg-card">
      {crons.map((c) => (
        <li key={c.job} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3">
          <span className="min-w-0 flex-1">
            <span className="block font-mono text-sm font-semibold">{c.job}</span>
            <span className="block text-xs text-muted-foreground">
              {c.horario} UTC · última {haceCuanto(c.ultimaEjecucion, ahora)}
              {c.duracionMs != null ? ` · ${Math.round(c.duracionMs / 1000)} s` : ""}
              {c.fallos24h > 0 ? ` · ${c.fallos24h} con errores en 24 h` : ""}
            </span>
            {c.detalle && c.estado !== "ok" && (
              <span className="block break-words text-xs text-muted-foreground">{c.detalle}</span>
            )}
          </span>
          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${TONO_CRON[c.estado]}`}>
            {ETIQUETA_ESTADO_CRON[c.estado]}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ListaErrores({ errores }: { errores: ErrorReciente[] }) {
  if (errores.length === 0) {
    return <p className="rounded-2xl border bg-card p-4 text-sm text-muted-foreground">Sin errores registrados.</p>;
  }
  return (
    <ul className="divide-y rounded-2xl border bg-card">
      {errores.map((e) => (
        <li key={e.id} className="space-y-0.5 p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              {e.empresa ?? "Sin empresa"} · {e.ruta ?? "—"}
            </span>
            <span className="text-xs tabular-nums text-muted-foreground">
              {fechaCorta(e.ultimaVez)} · {e.veces} {e.veces === 1 ? "vez" : "veces"}
            </span>
          </div>
          <p className="break-words">{e.mensaje || "(sin mensaje)"}</p>
          {e.estado && <p className="text-xs text-muted-foreground">Estado: {e.estado}</p>}
        </li>
      ))}
    </ul>
  );
}
