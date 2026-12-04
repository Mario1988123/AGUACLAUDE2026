import { Pagination } from "@/shared/components/pagination";
import {
  ACCIONES_SENSIBLES,
  ETIQUETA_ACCION,
  describirDetalle,
  esAccionSensible,
  type AccionSensible,
} from "./logica";
import { FILAS_POR_PAGINA, type FilaRegistroSensible } from "./consulta";

/**
 * Tabla del registro de acciones sensibles (G6). Servidor puro: filtros por
 * GET y paginación por enlaces. En móvil, tarjetas; desde md, tabla.
 */

function fecha(iso: string): string {
  return new Date(iso).toLocaleString("es-ES", {
    timeZone: "Europe/Madrid",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function etiqueta(accion: string): string {
  return esAccionSensible(accion) ? ETIQUETA_ACCION[accion] : accion;
}

export function TablaRegistroSensible({
  basePath,
  filas,
  total,
  disponible,
  dias,
  accion,
  pagina,
  conEmpresa,
  acciones = ACCIONES_SENSIBLES,
}: {
  basePath: string;
  filas: FilaRegistroSensible[];
  total: number;
  disponible: boolean;
  dias: number;
  accion: string | null;
  pagina: number;
  conEmpresa: boolean;
  /** Acciones que se ofrecen en el filtro (el admin de empresa no ve «Entrar como»). */
  acciones?: readonly AccionSensible[];
}) {
  return (
    <div className="space-y-4">
      <form
        method="get"
        className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-3 max-sm:[&>div]:w-full max-sm:[&_select]:w-full"
      >
        <div className="space-y-1">
          <label htmlFor="rs-dias" className="text-xs font-semibold text-muted-foreground">
            Periodo
          </label>
          <select
            id="rs-dias"
            name="dias"
            defaultValue={String(dias)}
            className="h-11 rounded-xl border border-input bg-background px-3 text-base md:text-sm"
          >
            <option value="7">Últimos 7 días</option>
            <option value="30">Últimos 30 días</option>
            <option value="90">Últimos 90 días</option>
            <option value="365">Último año</option>
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="rs-accion" className="text-xs font-semibold text-muted-foreground">
            Acción
          </label>
          <select
            id="rs-accion"
            name="accion"
            defaultValue={accion ?? ""}
            className="h-11 rounded-xl border border-input bg-background px-3 text-base md:text-sm"
          >
            <option value="">Todas</option>
            {acciones.map((a) => (
              <option key={a} value={a}>
                {ETIQUETA_ACCION[a]}
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          className="h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 max-sm:w-full"
        >
          Filtrar
        </button>
      </form>

      {!disponible ? (
        <p className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
          El registro aún no está activo: falta aplicar la migración del 4 de diciembre.
        </p>
      ) : filas.length === 0 ? (
        <p className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">
          No hay acciones sensibles en este periodo.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {total} {total === 1 ? "acción" : "acciones"}
          </p>
          {/* Móvil: tarjetas */}
          <ul className="space-y-2 md:hidden">
            {filas.map((f) => (
              <li key={f.id} className="rounded-xl border bg-card p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold">{etiqueta(f.accion)}</span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{fecha(f.created_at)}</span>
                </div>
                <div className="mt-1 text-muted-foreground">
                  {f.usuario}
                  {conEmpresa && f.empresa ? ` · ${f.empresa}` : ""}
                </div>
                {describirDetalle(f.accion, f.detalle) && (
                  <div className="mt-1 break-words">{describirDetalle(f.accion, f.detalle)}</div>
                )}
                <div className="mt-1 text-xs text-muted-foreground">IP: {f.ip ?? "desconocida"}</div>
              </li>
            ))}
          </ul>
          {/* Tablet y escritorio: tabla */}
          <div className="hidden overflow-x-auto rounded-xl border bg-card md:block">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-semibold">Cuándo</th>
                  <th className="px-3 py-2 font-semibold">Quién</th>
                  {conEmpresa && <th className="px-3 py-2 font-semibold">Empresa</th>}
                  <th className="px-3 py-2 font-semibold">Acción</th>
                  <th className="px-3 py-2 font-semibold">Detalle</th>
                  <th className="px-3 py-2 font-semibold">IP</th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => (
                  <tr key={f.id} className="border-b last:border-0">
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums">{fecha(f.created_at)}</td>
                    <td className="px-3 py-2">{f.usuario}</td>
                    {conEmpresa && <td className="px-3 py-2">{f.empresa ?? "—"}</td>}
                    <td className="px-3 py-2 font-medium">{etiqueta(f.accion)}</td>
                    <td className="px-3 py-2 text-muted-foreground">{describirDetalle(f.accion, f.detalle) || "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-xs" title={f.user_agent ?? undefined}>
                      {f.ip ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            basePath={basePath}
            page={pagina}
            pageSize={FILAS_POR_PAGINA}
            totalCount={total}
            preserveParams={{ dias: String(dias), accion: accion ?? undefined }}
            grande
          />
        </>
      )}
    </div>
  );
}
