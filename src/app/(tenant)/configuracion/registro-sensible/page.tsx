import { redirect } from "next/navigation";
import { requireSession } from "@/shared/lib/auth/session";
import { BackButton } from "@/shared/components/back-button";
import { listarRegistroSensible, normalizarFiltro } from "@/modules/registro-sensible/consulta";
import { TablaRegistroSensible } from "@/modules/registro-sensible/tabla-registro";
import { accionesVisibles } from "@/modules/registro-sensible/logica";

export const dynamic = "force-dynamic";

/**
 * G6 (2026-12-04): exportaciones e IBAN vistos de la empresa. Las entradas de
 * soporte «Entrar como» solo las ve el superadmin (/superadmin/registro-sensible).
 */
export default async function RegistroSensiblePage({
  searchParams,
}: {
  searchParams: Promise<{ dias?: string; accion?: string; page?: string }>;
}) {
  const session = await requireSession();
  if (!session.company_id || (!session.is_superadmin && !session.roles.includes("company_admin"))) {
    redirect("/configuracion");
  }
  const f = normalizarFiltro(await searchParams);
  const esSuper = session.is_superadmin;
  const r = await listarRegistroSensible({
    companyId: session.company_id,
    ...f,
    ocultarSoporte: !esSuper,
  });
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3 sm:flex-nowrap">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Registro de acciones sensibles</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Quién ha exportado datos o visto un IBAN completo, cuándo y desde qué IP. No se
            puede editar ni borrar.
          </p>
        </div>
        <BackButton href="/configuracion" />
      </div>
      <TablaRegistroSensible
        basePath="/configuracion/registro-sensible"
        filas={r.filas}
        total={r.total}
        disponible={r.disponible}
        dias={f.dias}
        accion={f.accion}
        pagina={f.pagina}
        conEmpresa={false}
        acciones={accionesVisibles(esSuper)}
      />
    </div>
  );
}
