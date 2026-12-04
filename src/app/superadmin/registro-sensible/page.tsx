import { notFound } from "next/navigation";
import { requireSession } from "@/shared/lib/auth/session";
import { listarRegistroSensible, normalizarFiltro } from "@/modules/registro-sensible/consulta";
import { TablaRegistroSensible } from "@/modules/registro-sensible/tabla-registro";

export const dynamic = "force-dynamic";

/** G6 (2026-12-04): registro de acciones sensibles de todas las empresas. */
export default async function SuperadminRegistroSensiblePage({
  searchParams,
}: {
  searchParams: Promise<{ dias?: string; accion?: string; page?: string }>;
}) {
  const session = await requireSession();
  if (!session.is_superadmin) notFound();
  const f = normalizarFiltro(await searchParams);
  const r = await listarRegistroSensible({ companyId: null, ...f });
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Acciones sensibles</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Exportaciones, IBAN completos vistos y «Entrar como» de todas las empresas, con IP.
        </p>
      </div>
      <TablaRegistroSensible
        basePath="/superadmin/registro-sensible"
        filas={r.filas}
        total={r.total}
        disponible={r.disponible}
        dias={f.dias}
        accion={f.accion}
        pagina={f.pagina}
        conEmpresa
      />
    </div>
  );
}
