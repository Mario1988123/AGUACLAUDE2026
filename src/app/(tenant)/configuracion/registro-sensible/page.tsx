import { redirect } from "next/navigation";
import { requireSession } from "@/shared/lib/auth/session";
import { BackButton } from "@/shared/components/back-button";
import { listarRegistroSensible, normalizarFiltro } from "@/modules/registro-sensible/consulta";
import { TablaRegistroSensible } from "@/modules/registro-sensible/tabla-registro";

export const dynamic = "force-dynamic";

/** G6 (2026-12-04): exportaciones, IBAN vistos y entradas de soporte de la empresa. */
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
  const r = await listarRegistroSensible({ companyId: session.company_id, ...f });
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3 sm:flex-nowrap">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Registro de acciones sensibles</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Quién ha exportado datos, visto un IBAN completo o entrado como soporte, cuándo y
            desde qué IP. No se puede editar ni borrar.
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
      />
    </div>
  );
}
