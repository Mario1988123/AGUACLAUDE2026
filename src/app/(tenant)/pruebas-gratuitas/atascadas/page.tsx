import { redirect } from "next/navigation";
import { requireSession } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { BackButton } from "@/shared/components/back-button";
import { listInstallers } from "@/modules/agenda/actions";
import { puedeAgendarPrueba } from "@/modules/free-trials/permisos";
import { puedeLimpiarPruebas } from "@/modules/free-trials/atascadas-logica";
import { cargarPruebasAtascadas } from "@/modules/free-trials/atascadas-servidor";
import { AtascadasPanel } from "@/modules/free-trials/atascadas-panel";

export const dynamic = "force-dynamic";

/**
 * Pruebas gratuitas atascadas (A2): agendadas sin instalar, terminadas sin
 * decisión y pedidas sin agendar. Solo la oficina (admin y directores).
 */
export default async function PruebasAtascadasPage() {
  const session = await requireSession();
  if (!session.company_id || !puedeLimpiarPruebas(session)) redirect("/pruebas-gratuitas");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const puedeAgendar = puedeAgendarPrueba(session);
  const [pruebas, instaladores] = await Promise.all([
    cargarPruebasAtascadas(admin, session.company_id),
    puedeAgendar ? listInstallers().catch(() => []) : Promise.resolve([]),
  ]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 sm:flex-nowrap">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold">Pruebas atascadas</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {pruebas.length === 0
              ? "Nada pendiente de limpiar."
              : `${pruebas.length} prueba${pruebas.length === 1 ? "" : "s"} sin salida. Márcalas y ciérralas en lote o reprográmalas una a una.`}
          </p>
        </div>
        <BackButton href="/pruebas-gratuitas" />
      </div>
      <AtascadasPanel pruebas={pruebas} instaladores={instaladores} puedeAgendar={puedeAgendar} />
    </div>
  );
}
