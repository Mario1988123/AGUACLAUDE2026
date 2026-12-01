import Link from "next/link";
import { Plus } from "lucide-react";
import { listProposals } from "@/modules/proposals/actions";
import { Button } from "@/shared/ui/button";
import { StatusPill } from "@/shared/components/status-pill";
import { STATUS_LABEL, PROPOSAL_STATUS } from "@/modules/proposals/schemas";
import { ProposalRowActions } from "@/modules/proposals/row-actions";
import { formatDateES } from "@/shared/lib/format-date";
import { requireSession } from "@/shared/lib/auth/session";
import {
  ProposalSmartAlerts,
  getProposalAlerts,
} from "@/modules/proposals/smart-alerts";
import { EntradaDoble } from "@/modules/asistente/entradas-ui";
import { RUTA_ASISTENTE_ALTA } from "@/modules/asistente/entradas";
import { entradasAsistenteActivas } from "@/modules/asistente/entradas-servidor";

const PROP_TONE: Record<
  string,
  "info" | "processing" | "success" | "rejected" | "onhold" | "neutral"
> = {
  draft: "neutral",
  sent: "info",
  accepted: "success",
  rejected: "rejected",
  expired: "neutral",
  superseded: "neutral",
};

const PLAN_LABEL: Record<string, string> = {
  cash: "Contado",
  rental: "Alquiler",
  renting: "Renting",
  financing: "Financiación",
};

const PLAN_BG: Record<string, string> = {
  cash: "bg-emerald-100 text-emerald-800 border-emerald-200",
  rental: "bg-blue-100 text-blue-800 border-blue-200",
  renting: "bg-violet-100 text-violet-800 border-violet-200",
  financing: "bg-amber-100 text-amber-800 border-amber-200",
};

export const dynamic = "force-dynamic";

function formatCents(cents: number | null | undefined) {
  if (cents == null) return null;
  return new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(
    cents / 100,
  );
}

export default async function PropuestasPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const sp = await searchParams;
  const session = await requireSession();
  const asistente = await entradasAsistenteActivas();
  const isUpper =
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("commercial_director") ||
    session.roles.includes("technical_director") ||
    session.roles.includes("telemarketing_director");
  const status = PROPOSAL_STATUS.includes(sp.status as never) ? sp.status : undefined;
  const [proposals, alerts] = await Promise.all([
    listProposals({ status }),
    isUpper ? getProposalAlerts().catch(() => null) : Promise.resolve(null),
  ]);
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold">Propuestas</h1>
          <p className="text-sm text-muted-foreground">{proposals.length} propuestas</p>
        </div>
        <EntradaDoble
          activo={asistente}
          asistente={
            <Button asChild>
              <Link href={RUTA_ASISTENTE_ALTA as never} prefetch={false}>
                <Plus className="h-4 w-4" /> Nuevo contrato
              </Link>
            </Button>
          }
        >
        <Button asChild>
          <Link href={"/propuestas/nueva" as never}>
            <Plus className="h-4 w-4" /> Nueva propuesta
          </Link>
        </Button>
        </EntradaDoble>
      </div>

      {isUpper && alerts && <ProposalSmartAlerts alerts={alerts} />}

      <form className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4 max-sm:[&>div]:w-full max-sm:[&_input:not([type=checkbox])]:w-full max-sm:[&_select]:w-full">
        <div className="space-y-1">
          <label className="text-xs uppercase text-muted-foreground">Estado</label>
          <select
            name="status"
            defaultValue={status ?? ""}
            className="h-10 rounded-xl border border-input bg-background px-3 text-base md:text-sm"
          >
            <option value="">Todos</option>
            {PROPOSAL_STATUS.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          className="inline-flex h-10 items-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
        >
          Aplicar
        </button>
        {status && (
          <Link href="/propuestas" className="text-sm text-muted-foreground hover:underline">
            Limpiar
          </Link>
        )}
      </form>

      {proposals.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-muted/30 p-8 text-center text-sm text-muted-foreground">
          No hay propuestas. Crea una desde la ficha de un cliente o desde aquí.
        </div>
      ) : (
        <>
          {/* MÓVIL: cards */}
          <div className="space-y-3 lg:hidden">
            {proposals.map((p) => (
              <ProposalCard key={p.id} p={p} />
            ))}
          </div>

          {/* DESKTOP: tabla rica */}
          <div className="hidden lg:block overflow-x-auto rounded-lg border bg-card">
            <table className="w-full min-w-[800px] text-sm">
              <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-left">Ref.</th>
                  <th className="px-4 py-3 text-left">Destinatario</th>
                  <th className="px-4 py-3 text-left">Producto</th>
                  <th className="px-4 py-3 text-left">Plan</th>
                  <th className="px-4 py-3 text-right">Importe</th>
                  <th className="px-4 py-3 text-left">Estado</th>
                  <th className="px-4 py-3 text-left">Validez</th>
                  <th className="px-4 py-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {proposals.map((p) => {
                  const planType = p.chosen_plan_type ?? "cash";
                  const monthly = p.monthly_cents;
                  const main =
                    planType === "cash"
                      ? formatCents(p.total_cash_cents)
                      : monthly
                        ? `${formatCents(monthly)} /mes`
                        : formatCents(p.total_cash_cents);
                  return (
                    <tr key={p.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3 font-mono text-xs whitespace-nowrap">
                        {p.reference_code ?? "—"}
                      </td>
                      <td className="px-4 py-3">
                        <Link
                          href={`/propuestas/${p.id}` as never}
                          className="font-medium text-primary hover:underline"
                        >
                          {p.customer_or_lead_name}
                        </Link>
                      </td>
                      <td className="px-4 py-3 max-w-[220px]">
                        {p.product_summary ? (
                          <span className="text-xs truncate block" title={p.product_summary}>
                            {p.product_summary}
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-0.5">
                          <span
                            className={`inline-flex w-fit items-center rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${PLAN_BG[planType]}`}
                          >
                            {PLAN_LABEL[planType] ?? planType}
                          </span>
                          {p.duration_months && planType !== "cash" && (
                            <span className="text-[11px] text-muted-foreground">
                              {p.duration_months} cuotas
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span className="font-semibold tabular-nums whitespace-nowrap">
                          {main ?? "—"}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill
                          label={STATUS_LABEL[p.status]}
                          tone={PROP_TONE[p.status] ?? "info"}
                        />
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                        {formatDateES(p.validity_until)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <ProposalRowActions
                          id={p.id}
                          status={p.status}
                          hasContract={p.has_contract ?? false}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function ProposalCard({
  p,
}: {
  p: Awaited<ReturnType<typeof listProposals>>[number];
}) {
  const planType = p.chosen_plan_type ?? "cash";
  const monthly = p.monthly_cents;
  const main =
    planType === "cash"
      ? formatCents(p.total_cash_cents)
      : monthly
        ? `${formatCents(monthly)} /mes`
        : formatCents(p.total_cash_cents);
  return (
    <div className="rounded-xl border border-border bg-card p-3 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <Link
            href={`/propuestas/${p.id}` as never}
            className="font-semibold hover:underline block truncate"
          >
            {p.customer_or_lead_name}
          </Link>
          <div className="text-xs font-mono text-muted-foreground">
            {p.reference_code ?? "—"}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="font-bold tabular-nums">{main ?? "—"}</div>
          <StatusPill
            label={STATUS_LABEL[p.status]}
            tone={PROP_TONE[p.status] ?? "info"}
          />
        </div>
      </div>
      <div className="flex items-center justify-between flex-wrap gap-1.5">
        <span
          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${PLAN_BG[planType]}`}
        >
          {PLAN_LABEL[planType] ?? planType}
          {p.duration_months && planType !== "cash" && ` · ${p.duration_months}m`}
        </span>
        {p.product_summary && (
          <span
            className="text-xs text-muted-foreground truncate max-w-[60%]"
            title={p.product_summary}
          >
            {p.product_summary}
          </span>
        )}
      </div>
      <div className="flex items-center justify-end gap-1.5 pt-1 border-t border-border/50">
        <ProposalRowActions
          id={p.id}
          status={p.status}
          hasContract={p.has_contract ?? false}
        />
      </div>
    </div>
  );
}
