"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Eye,
  MapPin,
  Mail,
  Phone,
  Trash2,
  XCircle,
  X,
  FileText,
  User,
  Briefcase,
  IdCard,
  Gift,
} from "lucide-react";
import { LeadBulkToolbar } from "./bulk-toolbar";
import { ChipPruebaLead } from "./chip-prueba-lead";
import { STATUS_LABEL } from "./schemas";
import { etiquetaOrigen } from "./origen-valor";
import { StatusPill } from "@/shared/components/status-pill";
import { Button } from "@/shared/ui/button";
import { notify } from "@/shared/hooks/use-toast";
import { useConfirm } from "@/shared/components/confirm-dialog";
import { deleteLeadSafeAction, markLeadAsLostSafeAction } from "./actions";
import { buildMapsSearchUrl } from "@/shared/lib/maps/maps-url";
import type { LeadListItem } from "./types";

const LEAD_TONE: Record<
  string,
  "info" | "processing" | "success" | "rejected" | "onhold" | "neutral"
> = {
  new: "info",
  contacted: "onhold",
  proposal_created: "processing",
  proposal_sent: "processing",
  free_trial_proposed: "processing",
  converted: "success",
  lost: "rejected",
  expired: "neutral",
};

interface Props {
  leads: LeadListItem[];
  team: { user_id: string; full_name: string }[];
  canBulkReassign: boolean;
  /** id → nombre de los orígenes propios de la empresa. */
  nombresOrigenes?: Record<string, string>;
}

function ageClass(status: string, days: number): string {
  if (status === "converted") return "text-emerald-700";
  if (days < 3) return "text-emerald-600";
  if (days < 7) return "text-amber-600";
  if (days < 14) return "text-orange-600";
  return "text-red-600 font-bold";
}

function rowBg(status: string): string {
  if (status === "new") return "bg-blue-50/60 hover:bg-blue-50";
  if (status === "converted") return "hover:bg-emerald-50/40";
  return "hover:bg-muted/30";
}

export function SelectableLeadsTable({
  leads,
  team,
  canBulkReassign,
  nombresOrigenes = {},
}: Props) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, startTransition] = useTransition();
  const ask = useConfirm();
  const router = useRouter();
  const [lostReasonOpen, setLostReasonOpen] =
    useState<{ id: string; name: string } | null>(null);
  const [lostReason, setLostReason] = useState("");

  async function onDelete(id: string, name: string) {
    const ok = await ask({
      title: "Eliminar lead",
      message: `¿Eliminar el lead «${name}»? Esta acción es irreversible.`,
      confirmText: "Eliminar",
      variant: "destructive",
    });
    if (!ok) return;
    startTransition(async () => {
      const r = await deleteLeadSafeAction(id);
      if (!r.ok) {
        notify.error("No se pudo eliminar", r.error);
        return;
      }
      notify.success("Lead eliminado");
      router.refresh();
    });
  }

  function openLostModal(id: string, name: string) {
    setLostReason("");
    setLostReasonOpen({ id, name });
  }

  function confirmLost() {
    if (!lostReasonOpen) return;
    const { id } = lostReasonOpen;
    startTransition(async () => {
      const r = await markLeadAsLostSafeAction(id, lostReason.trim() || null);
      if (!r.ok) {
        notify.error("No se pudo marcar", r.error);
        return;
      }
      notify.success("Lead marcado como venta perdida — propuestas rechazadas");
      setLostReasonOpen(null);
      router.refresh();
    });
  }

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function toggleAll() {
    setSelected((s) =>
      s.size === leads.length ? new Set() : new Set(leads.map((l) => l.id)),
    );
  }

  // La búsqueda se hace ahora server-side desde el formulario de filtros
  // del listado (`q=`). Mantenemos `visible` como alias de `leads` para no
  // romper el resto del render.
  const visible = leads;

  return (
    <div className="space-y-3">
      {canBulkReassign && (
        <LeadBulkToolbar
          selectedIds={Array.from(selected)}
          team={team}
          onClear={() => setSelected(new Set())}
        />
      )}

      {/* Búsqueda eliminada — se hace desde el formulario de filtros del
          listado (server-side) para no duplicar UX. */}

      {lostReasonOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))]"
          onClick={() => setLostReasonOpen(null)}
        >
          <div
            className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b p-4">
              <div className="min-w-0 flex-1 pr-2">
                <h2 className="text-base font-bold">Marcar como venta perdida</h2>
                <p className="truncate text-xs text-muted-foreground">{lostReasonOpen.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setLostReasonOpen(null)}
                className="rounded-full p-2 hover:bg-muted"
                aria-label="Cerrar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                ⚠ Todas las propuestas vivas de este lead se marcarán como
                <strong> rechazadas</strong> automáticamente.
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                  Motivo (opcional)
                </label>
                <textarea
                  rows={3}
                  value={lostReason}
                  onChange={(e) => setLostReason(e.target.value)}
                  placeholder="Ej. precio, competencia, no le interesa…"
                  className="w-full rounded-xl border border-input bg-background p-2 text-base md:text-sm"
                />
              </div>
            </div>
            <div className="flex shrink-0 justify-end gap-2 border-t bg-muted/20 p-3">
              <Button
                variant="outline"
                onClick={() => setLostReasonOpen(null)}
                disabled={pending}
              >
                Cancelar
              </Button>
              <Button onClick={confirmLost} disabled={pending} variant="destructive">
                Marcar como perdida
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile: cards apiladas */}
      <ul className="space-y-2 xl:hidden">
        {visible.length === 0 ? (
          <li className="rounded-lg border bg-card p-8 text-center text-sm text-muted-foreground">
            No hay leads.
          </li>
        ) : (
          visible.map((l) => {
            const mapsUrl = buildMapsSearchUrl({
                  lat: l.address_lat,
                  lng: l.address_lng,
                  street: l.address_street,
                  city: l.address_city,
                  province: l.address_province,
                });
            const isCompany = l.party_kind === "company";
            const isAutonomo = isCompany && Boolean(l.is_autonomo);
            const KindIcon = isAutonomo ? IdCard : isCompany ? Briefcase : User;
            const kindColor = isAutonomo
              ? "text-amber-600"
              : isCompany
                ? "text-indigo-600"
                : "text-sky-600";
            return (
              <li
                key={l.id}
                className={`rounded-xl border p-3 ${rowBg(l.status)}`}
              >
                <div className="flex items-start gap-2">
                  {canBulkReassign && (
                    <input
                      type="checkbox"
                      checked={selected.has(l.id)}
                      onChange={() => toggle(l.id)}
                      className="mt-1 h-4 w-4"
                    />
                  )}
                  <KindIcon className={`mt-0.5 h-4 w-4 shrink-0 ${kindColor}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        href={`/leads/${l.id}` as never}
                        className="font-bold text-primary hover:underline truncate"
                      >
                        {l.display_name}
                      </Link>
                      <StatusPill
                        label={l.tags?.includes("enlace_enviado") ? "Enlace enviado" : STATUS_LABEL[l.status]}
                        tone={LEAD_TONE[l.status] ?? "info"}
                      />
                    </div>
                    {isCompany && l.contact_name && (
                      <div className="text-xs text-muted-foreground truncate">
                        {l.contact_name}
                      </div>
                    )}
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                      {l.address_city && (
                        <span className="font-medium">{l.address_city}</span>
                      )}
                      {l.address_province && <span>· {l.address_province}</span>}
                      <span>· {etiquetaOrigen(l.origin, l.origen_id, nombresOrigenes)}</span>
                      <span
                        className={`tabular-nums ${ageClass(l.status, l.days_since_created)}`}
                      >
                        · {l.days_since_created}d
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1">
                      {l.tags?.includes("reabierto") && (
                        <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-800">
                          ↻ Reabierto
                        </span>
                      )}
                      {(l.has_active_trial || l.has_pending_trial) && (
                        <ChipPruebaLead
                          activa={!!l.has_active_trial}
                          diasRestantes={l.trial_days_left}
                          trialId={l.trial_id}
                        />
                      )}
                      {l.has_open_incident && (
                        <span className="rounded-full bg-red-100 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-red-700">
                          🚨 Incidencia
                        </span>
                      )}
                      {l.bloqueado && (
                        <span
                          title="La oficina rechazó su alta a distancia"
                          className="rounded-full bg-red-800 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white"
                        >
                          Bloqueado
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="mt-2 flex items-center justify-end gap-0.5 border-t pt-2">
                  <Link
                    href={`/leads/${l.id}` as never}
                    className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-primary/10 hover:text-primary"
                    title="Ver ficha"
                  >
                    <Eye className="h-4 w-4" />
                  </Link>
                  {l.phone_primary && (
                    <a
                      href={`tel:${l.phone_primary}`}
                      className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-emerald-100 hover:text-emerald-700"
                      title={`Llamar ${l.phone_primary}`}
                    >
                      <Phone className="h-4 w-4" />
                    </a>
                  )}
                  {l.email && (
                    <a
                      href={`mailto:${l.email}`}
                      className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-blue-100 hover:text-blue-700"
                      title={`Email a ${l.email}`}
                    >
                      <Mail className="h-4 w-4" />
                    </a>
                  )}
                  {mapsUrl && (
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noopener"
                      className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-primary/10 hover:text-primary"
                      title="Ver en Google Maps"
                    >
                      <MapPin className="h-4 w-4" />
                    </a>
                  )}
                  {l.status !== "converted" && (
                    <Link
                      href={
                        (l.trial_id
                          ? `/pruebas-gratuitas/${l.trial_id}`
                          : `/pruebas-gratuitas/nueva?lead_id=${l.id}`) as never
                      }
                      className="flex h-8 w-8 items-center justify-center rounded-md text-emerald-700 hover:bg-emerald-100"
                      title={l.trial_id ? "Ver la prueba gratuita" : "Pedir prueba gratuita"}
                      aria-label={l.trial_id ? "Ver la prueba gratuita" : "Pedir prueba gratuita"}
                    >
                      <Gift className="h-4 w-4" />
                    </Link>
                  )}
                  {l.has_proposals && (
                    <Link
                      href={`/propuestas?lead=${l.id}` as never}
                      className="flex h-8 w-8 items-center justify-center rounded-md text-violet-600 hover:bg-violet-100"
                      title="Ver propuesta"
                    >
                      <FileText className="h-4 w-4" />
                    </Link>
                  )}
                  {l.has_proposals ? (
                    <button
                      type="button"
                      onClick={() => openLostModal(l.id, l.display_name)}
                      disabled={pending}
                      className="flex h-8 w-8 items-center justify-center rounded-md text-destructive hover:bg-destructive/10"
                      title="Marcar como venta perdida"
                    >
                      <XCircle className="h-4 w-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onDelete(l.id, l.display_name)}
                      disabled={pending}
                      className="flex h-8 w-8 items-center justify-center rounded-md text-destructive hover:bg-destructive/10"
                      title="Eliminar lead"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </li>
            );
          })
        )}
      </ul>

      {/* Desktop: tabla densa */}
      <div className="hidden overflow-x-auto rounded-lg border bg-card xl:block">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              {canBulkReassign && (
                <th className="w-10 px-3 py-3">
                  <input
                    type="checkbox"
                    checked={selected.size === visible.length && visible.length > 0}
                    onChange={toggleAll}
                    className="h-4 w-4"
                  />
                </th>
              )}
              <th className="px-3 py-3 text-left">Contacto</th>
              <th className="px-3 py-3 text-left">Ubicación</th>
              <th className="px-3 py-3 text-left">Provincia</th>
              <th className="px-3 py-3 text-left">Origen</th>
              <th className="px-3 py-3 text-left">Estado</th>
              <th className="px-3 py-3 text-right">Días</th>
              <th className="px-3 py-3 text-right">Acciones</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {visible.length === 0 ? (
              <tr>
                <td
                  colSpan={canBulkReassign ? 8 : 7}
                  className="p-8 text-center text-muted-foreground"
                >
                  No hay leads.
                </td>
              </tr>
            ) : (
              visible.map((l) => {
                const mapsUrl = buildMapsSearchUrl({
                  lat: l.address_lat,
                  lng: l.address_lng,
                  street: l.address_street,
                  city: l.address_city,
                  province: l.address_province,
                });
                const isCompany = l.party_kind === "company";
                const isAutonomo = isCompany && Boolean(l.is_autonomo);
                const kindLabel = isAutonomo
                  ? "Autónomo"
                  : isCompany
                    ? "Empresa"
                    : "Particular";
                const kindIcon = (
                  <span
                    title={kindLabel}
                    className="inline-flex items-center"
                    aria-label={kindLabel}
                  >
                    {isAutonomo ? (
                      <IdCard className="h-4 w-4 shrink-0 text-amber-600" />
                    ) : isCompany ? (
                      <Briefcase className="h-4 w-4 shrink-0 text-indigo-600" />
                    ) : (
                      <User className="h-4 w-4 shrink-0 text-sky-600" />
                    )}
                  </span>
                );
                return (
                  <tr key={l.id} className={rowBg(l.status)}>
                    {canBulkReassign && (
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          checked={selected.has(l.id)}
                          onChange={() => toggle(l.id)}
                          className="h-4 w-4"
                        />
                      </td>
                    )}

                    {/* CONTACTO — particular: solo nombre. Empresa: razón
                        social/comercial en negrita + persona contacto debajo */}
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {kindIcon}
                        <Link
                          href={`/leads/${l.id}` as never}
                          className="font-bold text-primary hover:underline"
                        >
                          {l.display_name}
                        </Link>
                        {/* "Nuevo" ya sale en la columna ESTADO. Aquí
                            reservamos espacio para indicadores propios del
                            lead que NO se reflejan en el status oficial. */}
                        {l.tags?.includes("reabierto") && (
                          <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-800">
                            ↻ Reabierto
                          </span>
                        )}
                        {l.tags?.includes("enlace_enviado") && (
                          <span
                            title="Alta a distancia: se le ha enviado el enlace para rellenar y firmar"
                            className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-sky-800"
                          >
                            Enlace enviado
                          </span>
                        )}
                        {(l.has_active_trial || l.has_pending_trial) && (
                          <ChipPruebaLead
                            activa={!!l.has_active_trial}
                            diasRestantes={l.trial_days_left}
                            trialId={l.trial_id}
                          />
                        )}
                        {l.has_open_incident && (
                          <span
                            title="Incidencia abierta en la prueba"
                            className="rounded-full bg-red-100 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-red-700"
                          >
                            🚨 Incidencia
                          </span>
                        )}
                        {l.bloqueado && (
                          <span
                            title="La oficina rechazó su alta a distancia"
                            className="rounded-full bg-red-800 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white"
                          >
                            Bloqueado
                          </span>
                        )}
                      </div>
                      {isCompany && l.contact_name && (
                        <div className="text-xs text-muted-foreground">
                          {l.contact_name}
                        </div>
                      )}
                    </td>

                    {/* UBICACIÓN — calle + ciudad */}
                    <td className="px-3 py-2.5 text-xs">
                      <div className="min-w-0">
                        {l.address_street && (
                          <div className="truncate">{l.address_street}</div>
                        )}
                        <div className="font-semibold truncate">
                          {l.address_city ?? "—"}
                        </div>
                      </div>
                    </td>

                    {/* PROVINCIA — separada y resaltada */}
                    <td className="px-3 py-2.5 text-xs font-semibold">
                      {l.address_province ?? "—"}
                    </td>

                    {/* ORIGEN */}
                    <td className="px-3 py-2.5 text-xs">{etiquetaOrigen(l.origin, l.origen_id, nombresOrigenes)}</td>

                    {/* ESTADO */}
                    <td className="px-3 py-2.5">
                      <StatusPill
                        label={STATUS_LABEL[l.status]}
                        tone={LEAD_TONE[l.status] ?? "info"}
                      />
                    </td>

                    {/* DÍAS */}
                    <td
                      className={`px-3 py-2.5 text-right text-xs tabular-nums ${ageClass(l.status, l.days_since_created)}`}
                    >
                      {l.days_since_created}d
                    </td>

                    {/* ACCIONES — ojo, tlf, email, mapa, propuesta (si tiene),
                        eliminar/perdido (rojo) */}
                    <td className="px-3 py-2.5">
                      <div className="flex items-center justify-end gap-0.5">
                        <Link
                          href={`/leads/${l.id}` as never}
                          className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-primary/10 hover:text-primary"
                          title="Ver ficha"
                        >
                          <Eye className="h-4 w-4" />
                        </Link>
                        {l.phone_primary && (
                          <a
                            href={`tel:${l.phone_primary}`}
                            className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-emerald-100 hover:text-emerald-700"
                            title={`Llamar ${l.phone_primary}`}
                          >
                            <Phone className="h-4 w-4" />
                          </a>
                        )}
                        {l.email && (
                          <a
                            href={`mailto:${l.email}`}
                            className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-blue-100 hover:text-blue-700"
                            title={`Email a ${l.email}`}
                          >
                            <Mail className="h-4 w-4" />
                          </a>
                        )}
                        {mapsUrl && (
                          <a
                            href={mapsUrl}
                            target="_blank"
                            rel="noopener"
                            className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-primary/10 hover:text-primary"
                            title="Ver en Google Maps"
                          >
                            <MapPin className="h-4 w-4" />
                          </a>
                        )}
                        {l.status !== "converted" && (
                          <Link
                            href={
                              (l.trial_id
                                ? `/pruebas-gratuitas/${l.trial_id}`
                                : `/pruebas-gratuitas/nueva?lead_id=${l.id}`) as never
                            }
                            className="flex h-8 w-8 items-center justify-center rounded-md text-emerald-700 hover:bg-emerald-100"
                            title={l.trial_id ? "Ver la prueba gratuita" : "Pedir prueba gratuita"}
                            aria-label={l.trial_id ? "Ver la prueba gratuita" : "Pedir prueba gratuita"}
                          >
                            <Gift className="h-4 w-4" />
                          </Link>
                        )}
                        {l.has_proposals && (
                          <Link
                            href={`/propuestas?lead=${l.id}` as never}
                            className="flex h-8 w-8 items-center justify-center rounded-md text-violet-600 hover:bg-violet-100"
                            title="Ver propuesta"
                          >
                            <FileText className="h-4 w-4" />
                          </Link>
                        )}
                        {l.has_proposals ? (
                          <button
                            type="button"
                            onClick={() => openLostModal(l.id, l.display_name)}
                            disabled={pending}
                            className="flex h-8 w-8 items-center justify-center rounded-md text-destructive hover:bg-destructive/10"
                            title="Marcar como venta perdida (rechaza propuestas)"
                          >
                            <XCircle className="h-4 w-4" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onDelete(l.id, l.display_name)}
                            disabled={pending}
                            className="flex h-8 w-8 items-center justify-center rounded-md text-destructive hover:bg-destructive/10"
                            title="Eliminar lead"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
