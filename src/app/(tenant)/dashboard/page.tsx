import { requireSession } from "@/shared/lib/auth/session";
import { TarjetaAvisosInicio } from "@/modules/notifications/peticion-avisos";
import Link from "next/link";
import { Gift } from "lucide-react";
import { alcanceEmbudo } from "@/modules/embudo/datos";
import { puedeAgendarPrueba } from "@/modules/free-trials/permisos";
import { contarPruebasPorAgendar } from "@/modules/free-trials/por-agendar";
import { mesMadrid, rangoMesMadridUtc } from "@/modules/scheduling/fechas-madrid";
import { madridParts } from "@/shared/lib/format-date";
import { createClient } from "@/shared/lib/supabase/server";
import { resolveVisibleUserIds } from "@/shared/lib/auth/role-scope";
import { KpiCard } from "@/shared/components/kpi-card";
import {
  SalesByMonthChart,
  FunnelChart,
  YearComparisonChart,
} from "@/modules/dashboard/charts";
import { getDashboardObjectives } from "@/modules/sales/dashboard-actions";
import { DashboardObjectivesCard } from "@/modules/sales/dashboard-objectives-card";
import { DashboardFilters } from "@/modules/sales/dashboard-filters";
import { getPointsRanking } from "@/modules/points/ranking-actions";
import { PointsRankingCard } from "@/modules/points/ranking-card";
import { listTeamMembers } from "@/modules/agenda/actions";
import {
  UpcomingMaintenanceCard,
  getUpcomingMaintenance,
} from "@/modules/maintenance/upcoming-card";
import {
  UpcomingInstallationsCard,
  getUpcomingInstallations,
} from "@/modules/installations/upcoming-card";
import {
  CriticalIncidentsCard,
  getCriticalOpenIncidents,
} from "@/modules/incidents/critical-card";
import {
  InstallationsWithIncidentCard,
  getInstallationsWithIncident,
} from "@/modules/installations/incidents-card";
import {
  ConsolidatedAlertsCard,
  getConsolidatedAlerts,
} from "@/modules/dashboard/consolidated-alerts";
import {
  PendingTrialsCard,
  getPendingTrials,
  CriticalStockAlertsCard,
  getCriticalStockAlerts,
} from "@/modules/dashboard/pending-cards";
import { getMonthlyEvolution } from "@/modules/dashboard/evolution-actions";
import { EvolutionChart } from "@/modules/dashboard/evolution-chart";
import { ConfigProgressCard } from "@/modules/onboarding/config-progress-card";
import { getOnboardingSummary } from "@/modules/onboarding/state-actions";
import { TarjetaPrimerosPasos } from "@/modules/onboarding/activacion-tarjeta";
import { activacionOcultada, leerActivacionEmpresa } from "@/modules/onboarding/activacion-datos";
import { mostrarTarjetaActivacion } from "@/modules/onboarding/activacion-logica";
import {
  RetiradasPendientesCard,
  getRetiradasPendientes,
} from "@/modules/dashboard/retiradas-pendientes";
import { BolsaLeadsCard, contarLeadsEnBolsa } from "@/modules/leads/bolsa";
import { AyudaFiltrosFuentesCard, getAyudaFiltrosFuentes } from "@/modules/dashboard/ayuda-datos-card";

export const dynamic = "force-dynamic";

function formatCents(cents: number) {
  return new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(cents / 100);
}

const MONTHS_SHORT = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

export default async function DashboardPage(props: {
  searchParams: Promise<{ dept?: string; user?: string }>;
}) {
  try {
    return await renderDashboard(props);
  } catch (err) {
    console.error("[DashboardPage]", err);
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-bold">Dashboard</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Hola {(await requireSession()).full_name ?? ""}
          </p>
        </div>
        <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-6">
          <div className="text-3xl">⚠️</div>
          <h2 className="mt-2 text-lg font-bold text-amber-900">
            El dashboard no se pudo cargar completamente
          </h2>
          <p className="mt-1 text-sm text-amber-800">
            Probablemente falta aplicar alguna migración SQL en Supabase. Mientras tanto puedes
            usar el resto del menú con normalidad.
          </p>
          {err instanceof Error && (
            <details className="mt-3">
              <summary className="cursor-pointer text-xs font-semibold text-amber-900">
                Detalles técnicos
              </summary>
              <pre className="mt-2 overflow-auto rounded-md bg-amber-100 p-3 text-xs text-amber-900">
                {err.message}
                {err.stack ? `\n\n${err.stack}` : ""}
              </pre>
            </details>
          )}
        </div>
      </div>
    );
  }
}

async function renderDashboard({
  searchParams,
}: {
  searchParams: Promise<{ dept?: string; user?: string }>;
}) {
  const session = await requireSession();
  // El técnico no tiene dashboard (es de ventas): va a Mi día (2026-11-12).
  const { esSoloTecnico } = await import("@/shared/lib/auth/role-scope");
  if (esSoloTecnico(session)) {
    const { redirect } = await import("next/navigation");
    redirect("/mi-dia");
  }
  const sp = await searchParams;
  const filterDept =
    sp.dept === "tech" || sp.dept === "sales" || sp.dept === "tmk" ? sp.dept : undefined;
  const filterUser = sp.user || undefined;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;

  // Scope visible — null = nivel 1 (todos), [...] = nivel 2/3 limitado.
  const visibleUserIds = await resolveVisibleUserIds(session);
  const scoped = visibleUserIds !== null;
  const scopeEmpty = scoped && visibleUserIds.length === 0;

  // Mes y año en hora de Madrid (auditoría 2026-10-01, I36): el servidor
  // está en UTC y lo vendido el día 1 entre las 00:00 y las 02:00 contaba
  // para el mes anterior.
  const { anio: anioActual, mes: mesActual } = mesMadrid(new Date());
  const monthStart = rangoMesMadridUtc(anioActual, mesActual).desde;
  const yearStart = rangoMesMadridUtc(anioActual, 1).desde;
  const lastYearStart = rangoMesMadridUtc(anioActual - 1, 1).desde;

  // Helper para aplicar filtro por scope a una query genérica. Si el campo
  // no existe en la tabla el caller se encarga (queries individuales).
  function applyScope<T>(query: T, column: string): T {
    if (scoped && visibleUserIds && visibleUserIds.length > 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (query as any).in(column, visibleUserIds);
    }
    return query;
  }

  // Si nivel 2/3 sin team asignado → todo a 0 (no spam de queries).
  const [
    { count: leadsCount },
    { count: customersCount },
    { count: contractsMonth },
    { count: installationsMonth },
    salesYearRes,
    salesLastYearRes,
    leadsByStatusRes,
    objectives,
    teamMembers,
  ] = scopeEmpty
    ? await Promise.all([
        Promise.resolve({ count: 0 }),
        Promise.resolve({ count: 0 }),
        Promise.resolve({ count: 0 }),
        Promise.resolve({ count: 0 }),
        Promise.resolve({ data: [] as Array<{ total_cents: number; recorded_at: string }> }),
        Promise.resolve({ data: [] as Array<{ total_cents: number; recorded_at: string }> }),
        Promise.resolve({ data: [] as Array<{ status: string }> }),
        getDashboardObjectives(filterUser, filterDept),
        listTeamMembers().catch(() => []),
      ])
    : await Promise.all([
        // Leads — scope por assigned_user_id (es quien lleva el lead).
        applyScope(
          supabase
            .from("leads")
            .select("id", { count: "exact", head: true })
            .is("deleted_at", null)
            .in("status", [
              "new",
              "contacted",
              "free_trial_proposed",
              "proposal_created",
              "proposal_sent",
            ]),
          "assigned_user_id",
        ),
        // Clientes — scope por el DUEÑO (assigned_user_id), no por quien lo
        // tecleó: cuando la oficina convierte el lead de un comercial, el
        // cliente es del comercial (regla del 2026-11-13) y antes no le
        // contaba en «Mis clientes» (caso Stephan Johnsen, 2026-12-09).
        applyScope(
          supabase
            .from("customers")
            .select("id", { count: "exact", head: true })
            .is("deleted_at", null),
          "assigned_user_id",
        ),
        // Contratos — scope por el VENDEDOR (assigned_user_id), no por quien
        // lo creó: la oficina puede crear el contrato de la venta de otro.
        // Las ventas de Oficina (vendedor nulo) solo salen sin filtro.
        applyScope(
          supabase
            .from("contracts")
            .select("id", { count: "exact", head: true })
            .gte("created_at", monthStart),
          "assigned_user_id",
        ),
        // Instalaciones — scope por installer_user_id (el técnico asignado).
        applyScope(
          supabase
            .from("installations")
            .select("id", { count: "exact", head: true })
            .gte("created_at", monthStart),
          "installer_user_id",
        ),
        // Sales records — scope por sales_user_id (el comercial atribuido).
        applyScope(
          supabase
            .from("sales_records")
            .select("total_cents, recorded_at")
            .gte("recorded_at", yearStart),
          "sales_user_id",
        ),
        applyScope(
          supabase
            .from("sales_records")
            .select("total_cents, recorded_at")
            .gte("recorded_at", lastYearStart)
            .lt("recorded_at", yearStart),
          "sales_user_id",
        ),
        applyScope(
          supabase.from("leads").select("status").is("deleted_at", null),
          "assigned_user_id",
        ),
        getDashboardObjectives(filterUser, filterDept),
        listTeamMembers().catch(() => []),
      ]);

  // Ranking de puntos del mes: scope idéntico a /puntos. Nivel 1 ve global
  // (con filtro de dpto si lo pidió), nivel 2/3 ven su departamento.
  const userDept: "tech" | "sales" | "tmk" | null =
    session.roles.includes("technical_director") ||
    session.roles.includes("installer")
      ? "tech"
      : session.roles.includes("commercial_director") ||
          session.roles.includes("sales_rep")
        ? "sales"
        : session.roles.includes("telemarketing_director") ||
            session.roles.includes("telemarketer")
          ? "tmk"
          : null;
  const pointsScopeArgs: Parameters<typeof getPointsRanking>[0] =
    objectives.level === 1
      ? filterDept
        ? { scope: "department", department: filterDept }
        : { scope: "all" }
      : { scope: "department", department: userDept ?? "sales" };

  const [
    upcomingMaintenance,
    upcomingInstallations,
    criticalIncidents,
    installationsWithIncident,
    evolution,
    pendingTrials,
    criticalStockAlerts,
    consolidatedAlerts,
    pointsRanking,
    stockAvisosApagados,
  ] = await Promise.all([
    getUpcomingMaintenance().catch(() => []),
    getUpcomingInstallations().catch(() => []),
    getCriticalOpenIncidents().catch(() => []),
    getInstallationsWithIncident().catch(() => []),
    getMonthlyEvolution().catch(() => []),
    getPendingTrials().catch(() => []),
    getCriticalStockAlerts().catch(() => []),
    objectives.level === 1 || objectives.level === 2
      ? getConsolidatedAlerts().catch(() => null)
      : Promise.resolve(null),
    getPointsRanking(pointsScopeArgs).catch(() => []),
    // Avisos de stock apagados en Configuración → Notificaciones: la tarjeta
    // de stock no se enseña (Mario 2026-11-26).
    session.company_id
      ? import("@/modules/notifications/avisos-desactivados")
          .then(async (m) => {
            const { createAdminClient } = await import("@/shared/lib/supabase/admin");
            return m.avisosStockApagados(createAdminClient(), session.company_id!);
          })
          .catch(() => false)
      : Promise.resolve(false),
  ]);
  const pointsBreakdownAllowedIds =
    visibleUserIds === null
      ? new Set(pointsRanking.map((r) => r.user_id))
      : new Set(visibleUserIds);

  const totalYear = ((salesYearRes.data ?? []) as { total_cents: number }[]).reduce(
    (s, r) => s + r.total_cents,
    0,
  );

  const sixMonths = Array.from({ length: 6 }).map((_, i) => {
    const total = anioActual * 12 + (mesActual - 1) - (5 - i);
    return { year: Math.floor(total / 12), month: total % 12 };
  });
  type SR = { total_cents: number; recorded_at: string };
  const yearRows = (salesYearRes.data ?? []) as SR[];
  const lastYearRows = (salesLastYearRes.data ?? []) as SR[];
  const sumByMonth = (rows: SR[], y: number, m: number) =>
    rows
      .filter((r) => {
        const p = madridParts(r.recorded_at);
        return p.year === y && p.month - 1 === m;
      })
      .reduce((s, r) => s + r.total_cents, 0);
  const salesData = sixMonths.map((d) => ({
    month: MONTHS_SHORT[d.month]!,
    total_eur: sumByMonth(yearRows, d.year, d.month) / 100,
  }));
  const yearMonthly = Array.from({ length: 12 }).map((_, m) => ({
    month: MONTHS_SHORT[m]!,
    total_eur: sumByMonth(yearRows, anioActual, m) / 100,
  }));
  const lastYearMonthly = Array.from({ length: 12 }).map((_, m) => ({
    month: MONTHS_SHORT[m]!,
    total_eur: sumByMonth(lastYearRows, anioActual - 1, m) / 100,
  }));

  const leadStatuses = ((leadsByStatusRes.data ?? []) as { status: string }[]).reduce<
    Record<string, number>
  >((acc, l) => {
    acc[l.status] = (acc[l.status] ?? 0) + 1;
    return acc;
  }, {});
  const totalLeads = Object.values(leadStatuses).reduce((s, v) => s + v, 0);
  const contacted =
    (leadStatuses.contacted ?? 0) +
    (leadStatuses.proposal_created ?? 0) +
    (leadStatuses.proposal_sent ?? 0) +
    (leadStatuses.free_trial_proposed ?? 0) +
    (leadStatuses.converted ?? 0);
  const proposed =
    (leadStatuses.proposal_sent ?? 0) +
    (leadStatuses.free_trial_proposed ?? 0) +
    (leadStatuses.converted ?? 0);
  const converted = leadStatuses.converted ?? 0;
  const funnelData = [
    { step: "Leads", count: totalLeads },
    { step: "Contactados", count: contacted },
    { step: "Propuesta enviada", count: proposed },
    { step: "Convertidos", count: converted },
  ];

  const isLevel1 = objectives.level === 1;
  const isLevel2 = objectives.level === 2;
  const isLevel3 = objectives.level === 3;

  return (
    <div className="space-y-8">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Dashboard</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Hola {session.full_name ?? session.email} 👋
            {objectives.level === 2 && " — vista de tu departamento"}
            {objectives.level === 3 && " — vista personal"}
          </p>
        </div>
        {(isLevel1 || objectives.level === 2) && (
          <DashboardFilters
            users={teamMembers.map((t) => ({ id: t.user_id, name: t.full_name }))}
            showDeptFilter={isLevel1}
          />
        )}
      </div>

      {/* C2 (2026-12-04): tarjeta suave para activar los avisos push. Solo
          sale si este dispositivo los admite y aún no están activos. */}
      <TarjetaAvisosInicio />

      {/* Guía de configuración inicial. Solo nivel 1 (admin) — los pasos
          son configuración de empresa, no operativa. */}
      {isLevel1 && (
        <ConfigProgressCard
          summary={await getOnboardingSummary().catch(() => ({
            steps: [],
            totals: {
              required_pending: 0,
              recommended_pending: 0,
              optional_pending: 0,
              completed: 0,
              total: 0,
            },
          }))}
        />
      )}

      {/* H4 (2026-12-04): «Primeros pasos» medidos con USO real (primer lead,
          primera prueba, contrato firmado, mantenimiento cerrado con el
          parte…). Solo admin; se puede ocultar cuando está completa. */}
      {isLevel1 && session.company_id
        ? await (async () => {
            try {
              const [resumen, oculta] = await Promise.all([
                leerActivacionEmpresa(session.company_id!),
                activacionOcultada(session.company_id!),
              ]);
              return mostrarTarjetaActivacion(resumen, oculta) ? <TarjetaPrimerosPasos resumen={resumen} /> : null;
            } catch {
              return null;
            }
          })()
        : null}

      {/* «Necesitamos tu ayuda» (2026-11-25): preguntas de datos a la admin,
          activadas con un aviso y calculadas en vivo. */}
      {await getAyudaFiltrosFuentes()
        .catch(() => null)
        .then((d) => (d ? <AyudaFiltrosFuentesCard data={d} /> : null))}

      {/* Pruebas gratuitas pedidas y sin agendar (Mario 2026-11-26): el
          contador lleva al bloque de la agenda, donde se agendan. */}
      {puedeAgendarPrueba(session) &&
        session.company_id &&
        (await contarPruebasPorAgendar(session.company_id)
          .catch(() => 0)
          .then((n) =>
            n > 0 ? (
              <Link
                href={"/agenda#pruebas-por-agendar" as never}
                className="flex min-h-12 items-center gap-3 rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-4 transition-colors hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/20"
              >
                <Gift className="h-5 w-5 shrink-0 text-emerald-700" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-bold text-emerald-950 dark:text-emerald-100">
                    {n} prueba{n === 1 ? "" : "s"} gratuita{n === 1 ? "" : "s"} pendiente
                    {n === 1 ? "" : "s"} de agendar
                  </span>
                  <span className="block text-xs text-emerald-900 dark:text-emerald-200">
                    Llama al cliente con los días que propone el comercial y agéndala →
                  </span>
                </span>
              </Link>
            ) : null,
          ))}

      {consolidatedAlerts && (
        <ConsolidatedAlertsCard data={consolidatedAlerts} />
      )}

      {/* Retiradas antiguas que dejaron equipos activos (fallo de las notas,
          arreglado el 2026-11-09). Solo admin; solo si hay casos. */}
      {(session.is_superadmin || session.roles.includes("company_admin")) && (
        <RetiradasPendientesCard
          items={await getRetiradasPendientes().catch(() => [])}
        />
      )}

      {/* Leads sin comercial (la bolsa). La reparten el admin y el director
          comercial (A4, 2026-12-04); solo si hay alguno. */}
      {(session.is_superadmin ||
        session.roles.includes("company_admin") ||
        session.roles.includes("commercial_director")) && (
        <BolsaLeadsCard total={await contarLeadsEnBolsa().catch(() => 0)} />
      )}

      {/* Cabecera totales: el destacado es scope (yo / equipo / empresa según rol),
          y secundario el total empresa para nivel 2/3 */}
      <div className="grid gap-5 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label={
            isLevel3
              ? "Mi venta este mes"
              : objectives.level === 2
                ? "Equipo este mes"
                : "Vendido este mes"
          }
          value={formatCents(objectives.scope_month_total_cents)}
          icon="TrendingUp"
          iconColor="primary"
        />
        {!isLevel1 && (
          <KpiCard
            label="Total empresa este mes"
            value={formatCents(objectives.company_month_total_cents)}
            icon="Wallet"
            iconColor="success"
          />
        )}
        <KpiCard
          label={isLevel3 ? "Mis leads activos" : "Leads activos"}
          value={leadsCount ?? 0}
          icon="Contact"
          iconColor="primary"
        />
        <KpiCard
          label={isLevel3 ? "Mis clientes" : "Clientes"}
          value={customersCount ?? 0}
          icon="Users"
          iconColor="success"
        />
      </div>

      <div className="grid gap-5 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
        <KpiCard
          label={isLevel3 ? "Mis contratos / mes" : "Contratos / mes"}
          value={contractsMonth ?? 0}
          icon="FileSignature"
          iconColor="warning"
        />
        <KpiCard
          label={isLevel3 ? "Mis instalaciones / mes" : "Instalaciones / mes"}
          value={installationsMonth ?? 0}
          icon="Wrench"
          iconColor="destructive"
        />
        <KpiCard
          label={isLevel3 ? "Mi venta este año" : "Vendido este año"}
          value={formatCents(totalYear)}
          icon="Wallet"
          iconColor="primary"
        />
      </div>

      {/* Objetivos: individual + departamento */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <DashboardObjectivesCard
          title={isLevel3 ? "Mis objetivos" : "Objetivos individuales"}
          icon="individual"
          data={objectives.individual}
          emptyMsg={
            isLevel3
              ? "No tienes objetivos individuales este mes."
              : "Sin objetivos individuales para el filtro actual."
          }
          emptyAction={
            isLevel1
              ? { href: "/configuracion/objetivos", label: "Configurar objetivos" }
              : undefined
          }
        />
        <DashboardObjectivesCard
          title="Objetivos del departamento"
          icon="team"
          data={objectives.department_objectives}
          emptyMsg="Sin objetivos de departamento definidos."
          emptyAction={
            isLevel1 || isLevel2
              ? { href: "/configuracion/objetivos", label: "Configurar objetivos" }
              : undefined
          }
        />
      </div>

      {/* Instalaciones con incidencia: las muestra si hay alguna en scope */}
      {installationsWithIncident.length > 0 && (
        <InstallationsWithIncidentCard items={installationsWithIncident} />
      )}

      {/* Incidencias críticas: solo nivel 1 y 2 (transversal). */}
      {(isLevel1 || isLevel2) && (
        <CriticalIncidentsCard items={criticalIncidents} />
      )}

      {/* Pruebas pendientes: scope filtrado. Stock crítico: solo nivel 1/2. */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <PendingTrialsCard items={pendingTrials} />
        {(isLevel1 || isLevel2) && !stockAvisosApagados && (
          <CriticalStockAlertsCard items={criticalStockAlerts} />
        )}
      </div>

      {/* Próximas instalaciones + mantenimientos: ya filtradas por scope */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <UpcomingInstallationsCard items={upcomingInstallations} />
        <UpcomingMaintenanceCard items={upcomingMaintenance} />
      </div>

      {/* Ranking de puntos: card único con tabs Mensual / Anual, visible a
          todos los roles (todos ganan puntos). Nivel 3 ve su departamento;
          nivel 1/2 ven el scope que les corresponde. Las filas con scope
          enlazan al desglose detallado en /puntos. El antiguo RankingCard
          de ventas (€) se retiró 2026-05-23: el ranking ahora es por
          puntos, que ya consolida méritos comerciales + técnicos. */}
      <PointsRankingCard
        rows={pointsRanking}
        highlightUserId={session.user_id}
        title={
          isLevel1
            ? filterDept
              ? "Ranking · departamento"
              : "Ranking global"
            : "Ranking · mi departamento"
        }
        breakdownAllowedIds={pointsBreakdownAllowedIds}
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SalesByMonthChart data={salesData} />
        {/* Funnel de leads: solo si la persona ve leads (nivel 1/2 o comercial). */}
        {(isLevel1 || isLevel2 || session.roles.includes("sales_rep") || session.roles.includes("telemarketer")) && (
          <div className="space-y-2">
            <FunnelChart data={funnelData} />
            {/* E1 (2026-12-04): embudo completo por origen y comercial. */}
            {alcanceEmbudo(session) && (
            <Link
              href={"/informes/embudo" as never}
              className="inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:underline"
            >
              Ver el embudo por origen y comercial →
            </Link>
            )}
          </div>
        )}
      </div>

      {/* Year vs year: solo nivel 1 (estratégico). */}
      {isLevel1 && (
        <YearComparisonChart thisYear={yearMonthly} lastYear={lastYearMonthly} />
      )}

      {evolution.length > 0 && (isLevel1 || isLevel2) && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <EvolutionChart data={evolution} metric="sales_cents" title="Ventas (€) últimos 12 meses" />
          <EvolutionChart data={evolution} metric="contracts" title="Contratos firmados últimos 12 meses" />
        </div>
      )}
    </div>
  );
}
