import Link from "next/link";
import { ArrowLeft, CalendarClock, Info } from "lucide-react";
import { requireSession } from "@/shared/lib/auth/session";
import { assertModuleActive } from "@/shared/lib/auth/module-guard";
import { puedeAsignarTecnicoMant, puedeVerRutasMant } from "@/shared/lib/auth/role-scope";
import { listInstallers } from "@/modules/agenda/actions";
import { claveDiaMadrid, sumarDiasClave } from "@/modules/scheduling/fechas-madrid";
import { cargarPlanificador } from "@/modules/rutas-mantenimiento/datos";
import { PERIODOS, resolverPeriodo } from "@/modules/rutas-mantenimiento/logica";
import { PlanificadorRutas } from "@/modules/rutas-mantenimiento/planificador-client";

export const dynamic = "force-dynamic";

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Planificar por zonas (fase 1 de docs/DISENO_RUTAS_MANTENIMIENTO.md): visitas
 * de mantenimiento pendientes del periodo agrupadas por zona (o municipio si
 * el CP no tiene zona) y asignación de técnico en lote.
 */
export default async function RutasMantenimientoPage({
  searchParams,
}: {
  searchParams: Promise<{ periodo?: string; desde?: string; hasta?: string; tecnico?: string }>;
}) {
  await assertModuleActive("maintenance");
  const session = await requireSession();
  if (!puedeVerRutasMant(session) || !session.company_id) {
    return (
      <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-6 text-sm text-amber-900">
        Solo el administrador y las direcciones pueden planificar las rutas de mantenimiento.
      </div>
    );
  }

  const sp = await searchParams;
  const hoy = claveDiaMadrid(new Date());
  const periodo = resolverPeriodo(sp.periodo, hoy, sp.desde, sp.hasta);
  const tecnico = sp.tecnico === "sin" ? "sin" : sp.tecnico && RE_UUID.test(sp.tecnico) ? sp.tecnico : null;
  const puedeAsignar = puedeAsignarTecnicoMant(session);

  const [datos, instaladores] = await Promise.all([
    cargarPlanificador(session.company_id, {
      desde: periodo.desde,
      hastaExclusiva: periodo.hastaExclusiva,
      tecnico,
    }),
    listInstallers().catch(() => []),
  ]);
  const { resumen } = datos;
  const sinLocalizar = resumen.grupos.find((g) => g.tipo === "sin_localizar")?.cifras.paradas ?? 0;
  const hastaInclusiva = sumarDiasClave(periodo.hastaExclusiva, -1);

  const cifras = [
    { etiqueta: "Paradas", valor: resumen.totales.paradas, nota: `${resumen.totales.visitas} visitas` },
    { etiqueta: "Sin técnico", valor: resumen.totales.sinTecnico, tono: "text-amber-700 dark:text-amber-400" },
    { etiqueta: "Atrasadas", valor: resumen.totales.atrasadas, tono: "text-red-700 dark:text-red-400" },
    { etiqueta: "Sin localizar", valor: sinLocalizar },
  ];

  return (
    <div className="space-y-4">
      <div>
        <Link
          href="/mantenimientos"
          className="inline-flex min-h-11 items-center gap-1 text-xs text-muted-foreground hover:underline"
        >
          <ArrowLeft className="h-3 w-3" /> Mantenimientos
        </Link>
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Planificar por zonas</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Visitas por confirmar y confirmadas sin técnico, agrupadas por zona. Las atrasadas entran siempre.
          Selecciona varias para asignarles técnico (recibe un solo aviso), quitárselo o mandar al cliente el
          correo para que confirme la cita.
        </p>
        <Link
          href={"/mantenimientos/rutas/propuesta" as never}
          className="mt-3 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-primary px-4 text-sm font-semibold text-primary hover:bg-primary/10 sm:w-auto"
        >
          <CalendarClock className="h-4 w-4" /> Proponer rutas por días
        </Link>
      </div>

      <form className="grid grid-cols-2 items-end gap-3 rounded-xl border bg-card p-3 sm:flex sm:flex-wrap sm:p-4">
        <div className="col-span-2 space-y-1 sm:col-span-1">
          <label htmlFor="periodo" className="text-xs uppercase text-muted-foreground">
            Periodo
          </label>
          <select
            id="periodo"
            name="periodo"
            defaultValue={periodo.clave}
            className="h-11 w-full rounded-xl border border-input bg-background px-3 text-base md:text-sm"
          >
            {Object.entries(PERIODOS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0 space-y-1">
          <label htmlFor="desde" className="text-xs uppercase text-muted-foreground">
            Desde
          </label>
          <input
            id="desde"
            type="date"
            name="desde"
            defaultValue={periodo.desde}
            className="h-11 w-full min-w-0 rounded-xl border border-input bg-background px-2 text-base md:text-sm"
          />
        </div>
        <div className="min-w-0 space-y-1">
          <label htmlFor="hasta" className="text-xs uppercase text-muted-foreground">
            Hasta
          </label>
          <input
            id="hasta"
            type="date"
            name="hasta"
            defaultValue={hastaInclusiva}
            className="h-11 w-full min-w-0 rounded-xl border border-input bg-background px-2 text-base md:text-sm"
          />
        </div>
        <div className="col-span-2 space-y-1 sm:col-span-1">
          <label htmlFor="tecnico" className="text-xs uppercase text-muted-foreground">
            Técnico
          </label>
          <select
            id="tecnico"
            name="tecnico"
            defaultValue={tecnico ?? ""}
            className="h-11 w-full rounded-xl border border-input bg-background px-3 text-base md:text-sm"
          >
            <option value="">Todos</option>
            <option value="sin">— Sin técnico —</option>
            {instaladores.map((t) => (
              <option key={t.user_id} value={t.user_id}>
                {t.full_name}
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          className="col-span-2 inline-flex h-11 items-center justify-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 sm:col-span-1"
        >
          Ver
        </button>
        <p className="col-span-2 text-xs text-muted-foreground sm:basis-full">
          Las fechas solo cuentan con «Personalizado» (máximo un año).
        </p>
      </form>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {cifras.map((c) => (
          <div key={c.etiqueta} className="rounded-xl border bg-card p-3">
            <div className="text-xs uppercase text-muted-foreground">{c.etiqueta}</div>
            <div className={`mt-1 text-2xl font-extrabold tabular-nums ${c.tono ?? ""}`}>{c.valor}</div>
            {c.nota && <div className="text-xs text-muted-foreground">{c.nota}</div>}
          </div>
        ))}
      </div>

      {!datos.hayZonas && (
        <div className="flex gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-200">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            No hay zonas definidas, así que se agrupa por municipio. Cuando crees zonas (códigos postales y días) en{" "}
            <Link href={"/configuracion/zonas" as never} className="font-semibold underline">
              Configuración › Zonas
            </Link>{" "}
            se usarán aquí solas.
          </p>
        </div>
      )}
      {datos.pideLlamada > 0 && (
        <p className="text-sm text-muted-foreground">
          {datos.pideLlamada === 1
            ? "1 visita en la que el cliente pidió que le llamen no sale aquí: "
            : `${datos.pideLlamada} visitas en las que el cliente pidió que le llamen no salen aquí: `}
          <Link href="/mantenimientos/por-confirmar" className="font-semibold text-primary hover:underline">
            ver Por confirmar
          </Link>
          .
        </p>
      )}

      <PlanificadorRutas
        grupos={resumen.grupos}
        tecnicos={datos.tecnicos}
        instaladores={instaladores}
        puedeAsignar={puedeAsignar}
        sinVisitaPorGrupo={datos.sinVisitaPorGrupo}
      />

      {datos.sinVisitaTotal > 0 && (
        <p className="text-xs text-muted-foreground">
          En total, {datos.sinVisitaTotal} clientes con equipo activo no tienen ninguna visita pendiente (solo
          lectura; crearlas es otro trabajo).
        </p>
      )}
    </div>
  );
}
