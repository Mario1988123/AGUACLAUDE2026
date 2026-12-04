import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireSession } from "@/shared/lib/auth/session";
import { assertModuleActive } from "@/shared/lib/auth/module-guard";
import { puedeAsignarTecnicoMant, puedeVerRutasMant } from "@/shared/lib/auth/role-scope";
import { listInstallers } from "@/modules/agenda/actions";
import { claveDiaMadrid } from "@/modules/scheduling/fechas-madrid";
import { cargarPropuestaVista } from "@/modules/rutas-mantenimiento/propuesta-datos";
import {
  construirVista,
  normalizarParametros,
  puedeDeshacerse,
  resumenAplicacion,
  sumarDias,
} from "@/modules/rutas-mantenimiento/propuesta-logica";
import { PropuestaRutas } from "@/modules/rutas-mantenimiento/propuesta-client";

export const dynamic = "force-dynamic";
// Aplicar o deshacer un lote grande escribe visita a visita.
export const maxDuration = 60;

/**
 * Propuesta de rutas (fase 2 de docs/DISENO_RUTAS_MANTENIMIENTO.md, §5.2 y
 * §5.3): proponer días y técnico por zona con capacidad por jornada y
 * desplazamientos, retocar, revisar, aplicar y deshacer.
 */
export default async function PropuestaRutasPage() {
  await assertModuleActive("maintenance");
  const session = await requireSession();
  if (!puedeVerRutasMant(session) || !session.company_id) {
    return (
      <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-6 text-sm text-amber-900">
        Solo el administrador y las direcciones pueden ver las propuestas de ruta.
      </div>
    );
  }
  const puedeGestionar = puedeAsignarTecnicoMant(session);
  const [datos, instaladores] = await Promise.all([
    cargarPropuestaVista(session.company_id),
    listInstallers().catch(() => []),
  ]);

  const hoy = claveDiaMadrid(new Date());
  const conDia = datos.filas.map((f) => ({
    ...f,
    dia_previo: f.scheduled_at_previo ? claveDiaMadrid(f.scheduled_at_previo) : null,
  }));
  const paramsBorrador = normalizarParametros(datos.borrador?.parametros?.params ?? datos.ajustes.params);
  const vista = construirVista(conDia, datos.clientes, paramsBorrador);
  const resumen = resumenAplicacion(conDia);
  const clientePorVisita: Record<string, string> = {};
  for (const f of datos.filas) clientePorVisita[f.maintenance_job_id] = (f.customer_id && datos.clientes[f.customer_id]) || "—";

  const nombres: Record<string, string> = { ...datos.tecnicos };
  for (const t of instaladores) nombres[t.user_id] = t.full_name;

  const ultima = datos.ultimaAplicada;
  const deshacer =
    ultima && puedeDeshacerse(ultima.aplicada_at, Date.now())
      ? { id: ultima.id, aplicadaAt: ultima.aplicada_at!, desde: ultima.periodo_desde, hasta: sumarDias(ultima.periodo_hasta, -1) }
      : null;

  return (
    <div className="space-y-4">
      <div>
        <Link
          href={"/mantenimientos/rutas" as never}
          className="inline-flex min-h-11 items-center gap-1 text-xs text-muted-foreground hover:underline"
        >
          <ArrowLeft className="h-3 w-3" /> Planificar por zonas
        </Link>
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Propuesta de rutas</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Reparte las visitas por días y técnicos según la jornada de cada uno, el tiempo de cada visita y lo que se
          tarda de una a otra. Nada cambia hasta que pulses «Aplicar», y las visitas siguen «Por confirmar» hasta que
          las confirme el cliente.
        </p>
      </div>

      <PropuestaRutas
        migracion={datos.migracion}
        puedeGestionar={puedeGestionar}
        borrador={
          datos.borrador
            ? {
                id: datos.borrador.id,
                desde: datos.borrador.periodo_desde,
                hasta: sumarDias(datos.borrador.periodo_hasta, -1),
                tecnicos: datos.borrador.parametros?.tecnicos ?? [],
                params: paramsBorrador,
              }
            : null
        }
        vista={vista}
        resumen={resumen}
        clientePorVisita={clientePorVisita}
        nombres={nombres}
        instaladores={instaladores}
        instaladoresRol={datos.instaladoresRol}
        paramsEmpresa={datos.ajustes.params}
        deshacer={deshacer}
        manana={sumarDias(hoy, 1)}
      />
    </div>
  );
}
