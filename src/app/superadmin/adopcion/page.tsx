import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/shared/lib/auth/session";
import { leerPanelAdopcion } from "@/modules/adopcion/datos";
import { ListaErrores, TablaCrons, TarjetaAdopcionEmpresa } from "@/modules/adopcion/panel-ui";
import { leerActivacionEmpresa } from "@/modules/onboarding/activacion-datos";
import { BarraPrimerosPasos } from "@/modules/onboarding/activacion-lista";
import { fechaCorta, type ResumenActivacion } from "@/modules/onboarding/activacion-logica";

export const dynamic = "force-dynamic";

/**
 * Panel de adopción y salud (E2, 2026-12-04): quién usa el CRM (activos 7/30
 * días por empresa y rol), qué se hace dentro por semana, errores recientes y
 * estado de los crons. Solo superadmin.
 */
export default async function AdopcionPage() {
  const session = await requireSession();
  if (!session.is_superadmin) notFound();
  const panel = await leerPanelAdopcion();
  const ahora = new Date(panel.generadoEn);
  // H4 (2026-12-04): primeros pasos con uso real por empresa (8 consultas
  // limit 1 cada una, filtradas por company_id).
  const activaciones = await Promise.all(
    panel.empresas.map(async (e) => ({
      empresa: e,
      resumen: (await leerActivacionEmpresa(e.id).catch(() => null)) as ResumenActivacion | null,
    })),
  );
  const cronsMal = panel.crons.filter((c) => c.estado !== "ok" && c.estado !== "sin_datos").length;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Adopción y salud</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          «Activo» = ha entrado en el CRM en ese plazo (inicio de sesión o uso, como mucho
          apuntado una vez por hora).
          {panel.sinDatosAuth && " No se ha podido leer el último inicio de sesión de Supabase: solo cuenta el uso apuntado por la app."}
        </p>
      </div>

      <section className="space-y-3" aria-labelledby="titulo-empresas">
        <h2 id="titulo-empresas" className="text-xl font-bold">
          Empresas
        </h2>
        <div className="grid gap-4 lg:grid-cols-2">
          {panel.empresas.map((e) => (
            <TarjetaAdopcionEmpresa key={e.id} empresa={e} semanas={panel.semanas} ahora={ahora} />
          ))}
        </div>
      </section>

      <section className="space-y-3" aria-labelledby="titulo-activacion">
        <h2 id="titulo-activacion" className="text-xl font-bold">
          Primeros pasos (uso real)
        </h2>
        <p className="text-sm text-muted-foreground">
          Lo que cada empresa ya ha hecho de verdad dentro del CRM, no lo que tiene configurado.
        </p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {activaciones.map(({ empresa, resumen }) => (
            <div key={empresa.id} className="min-w-0 space-y-2 rounded-xl border bg-card p-4">
              <div className="flex items-baseline justify-between gap-2">
                <Link
                  href={`/superadmin/empresas/${empresa.id}` as never}
                  className="min-w-0 truncate font-semibold hover:underline"
                >
                  {empresa.nombre}
                </Link>
                <span className="shrink-0 text-sm tabular-nums text-muted-foreground">
                  {resumen ? `${resumen.hechos} de ${resumen.total}` : "—"}
                </span>
              </div>
              {resumen ? (
                <>
                  <BarraPrimerosPasos resumen={resumen} />
                  <ul className="space-y-0.5 text-xs">
                    {resumen.pasos.map((p) => (
                      <li key={p.clave} className={p.hecho ? "text-foreground" : "text-muted-foreground"}>
                        {p.hecho ? "✓" : p.sinDatos ? "?" : "·"} {p.etiqueta}
                        {p.hecho && p.fecha ? ` · ${fechaCorta(p.fecha)}` : ""}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">No se ha podido leer.</p>
              )}
            </div>
          ))}
        </div>
      </section>

      <div className="grid gap-8 lg:grid-cols-2">
        <section className="space-y-3" aria-labelledby="titulo-crons">
          <h2 id="titulo-crons" className="text-xl font-bold">
            Crons {cronsMal > 0 ? <span className="text-destructive">· {cronsMal} con problemas</span> : null}
          </h2>
          <TablaCrons crons={panel.crons} ahora={ahora} />
        </section>
        <section className="space-y-3" aria-labelledby="titulo-errores">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="titulo-errores" className="text-xl font-bold">
              Errores recientes
            </h2>
            <Link href={"/superadmin/errores" as never} className="text-sm font-semibold text-primary hover:underline">
              Ver todos →
            </Link>
          </div>
          <ListaErrores errores={panel.errores} />
        </section>
      </div>
    </div>
  );
}
