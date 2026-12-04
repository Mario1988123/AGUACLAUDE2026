import Link from "next/link";
import { redirect } from "next/navigation";
import { Inbox } from "lucide-react";
import { requireSession } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { resolveVisibleUserIds } from "@/shared/lib/auth/role-scope";
import { BackButton } from "@/shared/components/back-button";
import { Button } from "@/shared/ui/button";
import { LEAD_ORIGIN, ORIGIN_LABEL } from "@/modules/leads/schemas";
import { listarOrigenesPropios } from "@/modules/leads/origenes-actions";
import { valorOrigenPropio } from "@/modules/leads/origen-valor";
import {
  diasDesde,
  filtrarBolsa,
  leerFiltrosBolsa,
  puedeQuedarseLeads,
  puedeRepartirBolsa,
} from "@/modules/leads/bolsa-logica";
import { autoservicioBolsaActivo, cargarLeadsBolsa, comercialesDestino } from "@/modules/leads/bolsa-servidor";
import { BolsaPanel } from "@/modules/leads/bolsa-panel";

export const dynamic = "force-dynamic";

const ANTIGUEDAD = [
  { valor: "", texto: "Cualquier antigüedad" },
  { valor: "7", texto: "Más de 7 días" },
  { valor: "30", texto: "Más de 30 días" },
  { valor: "90", texto: "Más de 90 días" },
];

/**
 * Bolsa de leads (A4): los abiertos sin comercial. El admin y el director
 * comercial los filtran por zona, origen y antigüedad y los reparten en
 * bloque (a uno o por turnos). El comercial, si la empresa lo permite, pulsa
 * «Me lo quedo».
 */
export default async function BolsaLeadsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireSession();
  if (!session.company_id) redirect("/leads");
  const companyId = session.company_id;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const puedeRepartir = puedeRepartirBolsa(session);
  const autoservicio = await autoservicioBolsaActivo(admin, companyId);
  const puedeQuedarse = puedeQuedarseLeads(session, autoservicio);
  if (!puedeRepartir && !puedeQuedarse) redirect("/leads");

  const sp = await searchParams;
  const filtros = leerFiltrosBolsa(sp);
  const [todos, comerciales, origenesPropios] = await Promise.all([
    cargarLeadsBolsa(admin, companyId),
    puedeRepartir
      ? resolveVisibleUserIds(session).then((v) => comercialesDestino(admin, companyId, v))
      : Promise.resolve([]),
    listarOrigenesPropios({ incluirInactivos: true }).catch(() => []),
  ]);
  const ahora = new Date();
  const leads = filtrarBolsa(todos, filtros, ahora).map((l) => ({ ...l, dias: diasDesde(l.created_at, ahora) }));
  const hayFiltros = !!(filtros.zona || filtros.origen || filtros.dias_min != null);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 sm:flex-nowrap">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <Inbox className="h-6 w-6 shrink-0 text-amber-700" aria-hidden="true" />
            Bolsa de leads
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {todos.length} sin comercial
            {hayFiltros ? ` · ${leads.length} con estos filtros` : ""}
            {puedeRepartir ? ". Márcalos y repártelos a un comercial o por turnos." : ". Quédate los que vayas a trabajar."}
          </p>
        </div>
        <BackButton href="/leads" />
      </div>

      <form
        role="search"
        aria-label="Filtrar la bolsa"
        className="grid gap-2 rounded-xl border bg-card p-3 sm:grid-cols-[1fr_auto_auto_auto]"
      >
        <input
          name="zona"
          defaultValue={filtros.zona ?? ""}
          placeholder="Código postal o población"
          aria-label="Zona: código postal o población"
          className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base md:text-sm"
        />
        <select
          name="origen"
          defaultValue={filtros.origen ?? ""}
          aria-label="Origen"
          className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base md:text-sm sm:w-auto"
        >
          <option value="">Cualquier origen</option>
          {LEAD_ORIGIN.map((o) => (
            <option key={o} value={o}>
              {ORIGIN_LABEL[o]}
            </option>
          ))}
          {origenesPropios.length > 0 && (
            <optgroup label="De tu empresa">
              {origenesPropios.map((o) => (
                <option key={o.id} value={valorOrigenPropio(o.id)}>
                  {o.nombre}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <select
          name="dias_min"
          defaultValue={filtros.dias_min != null ? String(filtros.dias_min) : ""}
          aria-label="Antigüedad"
          className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base md:text-sm sm:w-auto"
        >
          {ANTIGUEDAD.map((a) => (
            <option key={a.valor} value={a.valor}>
              {a.texto}
            </option>
          ))}
        </select>
        <div className="flex gap-2">
          <Button type="submit" variant="outline" className="min-h-11 flex-1 sm:flex-none">
            Filtrar
          </Button>
          {hayFiltros && (
            <Link
              href={"/leads/bolsa" as never}
              prefetch={false}
              className="inline-flex min-h-11 items-center rounded-md px-3 text-sm font-semibold text-primary hover:underline"
            >
              Limpiar
            </Link>
          )}
        </div>
      </form>

      <BolsaPanel
        leads={leads}
        comerciales={comerciales}
        puedeRepartir={puedeRepartir}
        puedeQuedarse={puedeQuedarse}
      />
    </div>
  );
}
