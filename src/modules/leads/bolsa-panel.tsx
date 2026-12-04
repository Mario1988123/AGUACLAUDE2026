"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Hand, MapPin, Shuffle, UserRound } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { notify } from "@/shared/hooks/use-toast";
import { quedarmeLeadAction, repartirBolsaAction } from "./bolsa-actions";
import { pedirAvisosEnBuenMomento } from "@/modules/notifications/peticion-avisos";
import type { LeadBolsa } from "./bolsa-logica";

interface Props {
  leads: Array<LeadBolsa & { dias: number }>;
  comerciales: Array<{ user_id: string; nombre: string }>;
  puedeRepartir: boolean;
  puedeQuedarse: boolean;
}

function textoDias(d: number): string {
  if (d === 0) return "hoy";
  if (d === 1) return "hace 1 día";
  return `hace ${d} días`;
}

/**
 * Lista de la bolsa con selección y reparto (A4). Móvil primero: tarjetas
 * apiladas y la barra de acciones pegada abajo cuando hay selección.
 */
export function BolsaPanel({ leads, comerciales, puedeRepartir, puedeQuedarse }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [modo, setModo] = useState<"uno" | "turnos">("uno");
  const [destino, setDestino] = useState("");
  const [turnos, setTurnos] = useState<Set<string>>(new Set());
  const [cogidos, setCogidos] = useState<Set<string>>(new Set());

  const todosMarcados = leads.length > 0 && leads.every((l) => sel.has(l.id));
  const seleccionados = useMemo(() => leads.filter((l) => sel.has(l.id)).map((l) => l.id), [leads, sel]);

  function alternar(id: string) {
    setSel((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  function alternarTurno(id: string) {
    setTurnos((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  function repartir() {
    const userIds = modo === "uno" ? (destino ? [destino] : []) : Array.from(turnos);
    if (userIds.length === 0) {
      notify.warning(modo === "uno" ? "Elige el comercial" : "Marca al menos un comercial");
      return;
    }
    startTransition(async () => {
      const r = await repartirBolsaAction({ lead_ids: seleccionados, user_ids: userIds });
      if (!r.ok) {
        notify.error("No se pudo repartir", r.error);
        return;
      }
      const faltan = seleccionados.length - r.asignados;
      notify.success(
        `Repartidos ${r.asignados} lead${r.asignados === 1 ? "" : "s"}`,
        [r.resumen, faltan > 0 ? `${faltan} ya los había cogido otra persona` : ""].filter(Boolean).join(". "),
      );
      setSel(new Set());
      router.refresh();
    });
  }

  function quedarme(id: string) {
    startTransition(async () => {
      const r = await quedarmeLeadAction(id);
      if (!r.ok) {
        notify.error("No se pudo", r.error);
        router.refresh();
        return;
      }
      setCogidos((prev) => new Set(prev).add(id));
      notify.success("Es tuyo", "Ya lo tienes en tu cartera de leads.");
      // Buen momento para ofrecer los avisos (C2).
      pedirAvisosEnBuenMomento("Ese lead ya es tuyo.");
      router.refresh();
    });
  }

  if (leads.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed bg-card p-8 text-center">
        <p className="font-semibold">No hay leads en la bolsa con estos filtros</p>
        <p className="mt-1 text-sm text-muted-foreground">Prueba a quitar algún filtro.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {puedeRepartir && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            {sel.size > 0 ? `${sel.size} seleccionado${sel.size === 1 ? "" : "s"}` : "Marca los que quieras repartir"}
          </p>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => setSel(todosMarcados ? new Set() : new Set(leads.map((l) => l.id)))}
          >
            {todosMarcados ? "Quitar selección" : `Seleccionar los ${leads.length}`}
          </Button>
        </div>
      )}

      <ul className="grid gap-2 lg:grid-cols-2">
        {leads.map((l) => {
          const marcado = sel.has(l.id);
          const zona = [l.poblacion, l.codigo_postal].filter(Boolean).join(" · ");
          const cogido = cogidos.has(l.id);
          return (
            <li
              key={l.id}
              className={`flex items-start gap-3 rounded-xl border bg-card p-3 transition-colors ${
                marcado ? "border-primary bg-primary/5" : ""
              }`}
            >
              {puedeRepartir && (
                <label className="-m-1 flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center">
                  <input
                    type="checkbox"
                    checked={marcado}
                    onChange={() => alternar(l.id)}
                    aria-label={`Seleccionar ${l.nombre}`}
                    className="h-5 w-5 accent-primary"
                  />
                </label>
              )}
              <div className="min-w-0 flex-1">
                {puedeRepartir ? (
                  <Link
                    href={`/leads/${l.id}` as never}
                    prefetch={false}
                    className="block truncate font-semibold text-foreground hover:text-primary hover:underline"
                  >
                    {l.nombre}
                  </Link>
                ) : (
                  <p className="truncate font-semibold">{l.nombre}</p>
                )}
                <p className="mt-0.5 flex items-center gap-1 truncate text-sm text-muted-foreground">
                  <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {zona || "Sin dirección"}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="rounded-full border bg-background px-2 py-0.5 font-medium">{l.origen_nombre}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 font-medium ${
                      l.dias > 30 ? "bg-amber-100 text-amber-900" : "border bg-background text-muted-foreground"
                    }`}
                  >
                    {textoDias(l.dias)}
                  </span>
                </div>
              </div>
              {puedeQuedarse && (
                <Button
                  type="button"
                  size="sm"
                  variant={cogido ? "outline" : "default"}
                  disabled={pending || cogido}
                  onClick={() => quedarme(l.id)}
                  className="min-h-11 shrink-0"
                >
                  {cogido ? <Check className="h-4 w-4" aria-hidden="true" /> : <Hand className="h-4 w-4" aria-hidden="true" />}
                  {cogido ? "Tuyo" : "Me lo quedo"}
                </Button>
              )}
            </li>
          );
        })}
      </ul>

      {puedeRepartir && sel.size > 0 && (
        <div className="sticky bottom-0 z-20 -mx-1 rounded-t-2xl border bg-card/95 p-3 shadow-[0_-8px_24px_-12px_rgba(0,0,0,0.25)] backdrop-blur pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="mb-2 grid grid-cols-2 gap-1 rounded-xl bg-muted p-1" role="tablist" aria-label="Cómo repartir">
            <button
              type="button"
              role="tab"
              aria-selected={modo === "uno"}
              onClick={() => setModo("uno")}
              className={`flex min-h-10 items-center justify-center gap-1.5 rounded-lg text-sm font-semibold ${
                modo === "uno" ? "bg-card shadow-sm" : "text-muted-foreground"
              }`}
            >
              <UserRound className="h-4 w-4" aria-hidden="true" /> A un comercial
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={modo === "turnos"}
              onClick={() => setModo("turnos")}
              className={`flex min-h-10 items-center justify-center gap-1.5 rounded-lg text-sm font-semibold ${
                modo === "turnos" ? "bg-card shadow-sm" : "text-muted-foreground"
              }`}
            >
              <Shuffle className="h-4 w-4" aria-hidden="true" /> Por turnos
            </button>
          </div>

          {modo === "uno" ? (
            <select
              value={destino}
              onChange={(e) => setDestino(e.target.value)}
              aria-label="Comercial que recibe los leads"
              className="h-11 w-full rounded-md border border-input bg-background px-3 text-base md:text-sm"
            >
              <option value="">Elige comercial…</option>
              {comerciales.map((c) => (
                <option key={c.user_id} value={c.user_id}>
                  {c.nombre}
                </option>
              ))}
            </select>
          ) : (
            <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto" aria-label="Comerciales del turno">
              {comerciales.map((c) => {
                const on = turnos.has(c.user_id);
                return (
                  <button
                    key={c.user_id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => alternarTurno(c.user_id)}
                    className={`min-h-10 rounded-full border px-3 text-sm font-medium ${
                      on ? "border-primary bg-primary text-primary-foreground" : "bg-background"
                    }`}
                  >
                    {c.nombre}
                  </button>
                );
              })}
            </div>
          )}

          <Button type="button" onClick={repartir} disabled={pending} className="mt-2 min-h-11 w-full">
            {pending
              ? "Repartiendo…"
              : modo === "turnos" && turnos.size > 1
                ? `Repartir ${sel.size} entre ${turnos.size}`
                : `Asignar ${sel.size} lead${sel.size === 1 ? "" : "s"}`}
          </Button>
        </div>
      )}
    </div>
  );
}
