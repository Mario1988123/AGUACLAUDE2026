import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/shared/lib/auth/session";
import { esSoloTecnico } from "@/shared/lib/auth/role-scope";
import { listarClientesEnRiesgo } from "@/modules/customers/riesgo-lista";
import { FiltroComercial, ListaClientesRiesgo } from "@/modules/customers/riesgo-lista-ui";

export const dynamic = "force-dynamic";

/**
 * Clientes en riesgo (investigación 2026-12-03, D3). Oficina y directores ven
 * todos y filtran por comercial; el comercial ve solo los suyos.
 */
export default async function ClientesEnRiesgoPage({
  searchParams,
}: {
  searchParams: Promise<{ comercial?: string }>;
}) {
  const sp = await searchParams;
  const session = await requireSession();
  if (!session.company_id || esSoloTecnico(session)) redirect("/clientes");
  const esOficina =
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("commercial_director") ||
    session.roles.includes("telemarketing_director") ||
    session.roles.includes("technical_director");
  const filtro = esOficina ? (sp.comercial?.trim() || null) : session.user_id;
  const { filas, comerciales } = await listarClientesEnRiesgo(session.company_id, filtro);
  const altos = filas.filter((f) => f.nivel === "alto").length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href={"/clientes" as never} prefetch={false} className="text-sm text-muted-foreground hover:underline">
            ← Clientes
          </Link>
          <h1 className="text-2xl font-bold">Clientes en riesgo</h1>
          <p className="text-sm text-muted-foreground">
            {filas.length === 1 ? "1 cliente" : `${filas.length} clientes`}
            {altos > 0 ? ` · ${altos} con riesgo alto` : ""}
          </p>
        </div>
        {esOficina && <FiltroComercial comerciales={comerciales} actual={sp.comercial ?? ""} />}
      </div>
      <p className="max-w-3xl text-sm text-muted-foreground">
        Retirada pedida, cobros en mano vencidos, cuotas impagadas, quejas e incidencias abiertas, mantenimientos vencidos sin hacer
        y permanencias que terminan en 60 días o menos.
      </p>
      <ListaClientesRiesgo filas={filas} mostrarComercial={esOficina} />
    </div>
  );
}
