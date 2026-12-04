"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { AlertTriangle, ExternalLink, Send } from "lucide-react";
import type { DedupeMatch } from "@/shared/lib/dedupe/check-dedupe";
import {
  agruparDuplicados,
  isBlockingDuplicate,
  rutaFichaDuplicado,
  type PartyKind,
} from "@/shared/lib/dedupe/rules";
import { pedirTraspasoDuplicadoAction } from "@/shared/lib/dedupe/traspaso-actions";
import { notify } from "@/shared/hooks/use-toast";

const FIELD_LABEL: Record<DedupeMatch["field"], string> = {
  tax_id: "DNI/CIF",
  email: "email",
  phone: "teléfono",
};

/** id del aviso: los formularios lo enfocan cuando el alta se bloquea. */
export const ID_AVISO_DUPLICADO = "aviso-duplicado";

/**
 * Aviso de duplicado con salida (A6, 2026-12-04).
 *  · Ficha que el usuario puede ver → «Ya existe: [Nombre] · Abrir ficha».
 *  · Ficha de otro comercial (o sin comercial, para un nivel 3) → «Ya existe y
 *    lo lleva otro comercial» + «Pedir traspaso», que avisa al admin. Ni el
 *    nombre ni el id llegan al navegador (los recorta checkDedupe).
 *
 * `partyKind` = tipo de titular que se está dando de alta: distingue lo que
 * bloquea de lo que no (misma persona dándose de alta como empresa).
 * `contacto` = datos que se están dando de alta; sin él no se ofrece el traspaso.
 */
export function DedupeWarning({
  matches,
  partyKind,
  contacto,
}: {
  matches: DedupeMatch[];
  partyKind?: PartyKind;
  contacto?: { tax_id?: string | null; email?: string | null; phone?: string | null };
}) {
  const [pedido, setPedido] = useState(false);
  const [enviando, startTransition] = useTransition();
  if (matches.length === 0) return null;
  const grupos = agruparDuplicados(matches);

  function pedirTraspaso() {
    if (!contacto) return;
    startTransition(async () => {
      const r = await pedirTraspasoDuplicadoAction({ ...contacto, party_kind: partyKind ?? null });
      if (!r.ok) {
        notify.error("No se pudo pedir el traspaso", r.error);
        return;
      }
      setPedido(true);
      notify.success("Traspaso pedido", "Hemos avisado al administrador para que te lo pase si procede.");
    });
  }

  return (
    <div
      id={ID_AVISO_DUPLICADO}
      tabIndex={-1}
      role="status"
      className="space-y-2 rounded-xl border-2 border-warning bg-warning/10 p-3 outline-none"
    >
      <div className="flex items-center gap-2 text-sm font-bold">
        <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden />
        Ya existe
      </div>
      <ul className="space-y-2 text-sm">
        {grupos.map((m, i) => {
          const campos = m.campos.map((c) => FIELD_LABEL[c]).join(" y ");
          const que = m.entity === "lead" ? "lead" : "cliente";
          const noBloquea = partyKind ? !isBlockingDuplicate(m, partyKind) : false;
          const ruta = rutaFichaDuplicado(m);
          return (
            <li key={`${m.entity}-${m.id || "oculto"}-${i}`} className="space-y-1">
              {ruta ? (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>
                    Ya existe el {que} <strong>{m.display_name}</strong>
                    <span className="text-muted-foreground"> · coincide en {campos}</span>
                    {m.assigned_user_name && (
                      <span className="text-muted-foreground"> · lo lleva {m.assigned_user_name}</span>
                    )}
                  </span>
                  <Link
                    href={ruta as never}
                    target="_blank"
                    className="inline-flex min-h-11 items-center gap-1 font-semibold text-primary hover:underline"
                  >
                    Abrir ficha <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                </div>
              ) : (
                <div className="space-y-1">
                  <p>
                    Ya existe un {que} con ese {campos}{" "}
                    {m.assigned_user_id
                      ? `y lo lleva otro comercial${m.assigned_user_name ? ` (${m.assigned_user_name})` : ""}.`
                      : "y aún no tiene comercial."}
                  </p>
                  {contacto && !noBloquea && (
                    <button
                      type="button"
                      onClick={pedirTraspaso}
                      disabled={enviando || pedido}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-sm font-semibold hover:bg-muted disabled:opacity-60"
                    >
                      <Send className="h-4 w-4" aria-hidden />
                      {pedido ? "Traspaso pedido" : enviando ? "Enviando…" : "Pedir traspaso"}
                    </button>
                  )}
                </div>
              )}
              {noBloquea && (
                <p className="text-xs text-muted-foreground">
                  No bloquea: es otro tipo de titular ({m.party_kind === "company" ? "empresa" : "particular"} ↔{" "}
                  {partyKind === "company" ? "empresa" : "particular"}).
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Lleva la vista al aviso «Ya existe» (tras un alta bloqueada por duplicado). */
export function enfocarAvisoDuplicado(): void {
  if (typeof document === "undefined") return;
  const el = document.getElementById(ID_AVISO_DUPLICADO);
  if (!el) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.focus({ preventScroll: true });
}
