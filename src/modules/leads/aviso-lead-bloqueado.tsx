"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { borrarLeadBloqueadoAction, desbloquearLeadAction } from "./bloqueo-actions";

/**
 * Aviso en la ficha de un lead BLOQUEADO (alta a distancia rechazada por la
 * oficina). Admin y director ven «Desbloquear» y «Borrar»; el comercial solo
 * el motivo. Móvil primero: botones de 48 px apilados en 390 px.
 */
export function AvisoLeadBloqueado({
  leadId,
  motivo,
  puedeGestionar,
}: {
  leadId: string;
  motivo: string | null;
  puedeGestionar: boolean;
}) {
  const router = useRouter();
  const [confirmarBorrado, setConfirmarBorrado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function desbloquear() {
    setError(null);
    startTransition(async () => {
      const r = await desbloquearLeadAction({ lead_id: leadId });
      if (!r.ok) setError(r.error);
      else router.refresh();
    });
  }
  function borrar() {
    setError(null);
    startTransition(async () => {
      const r = await borrarLeadBloqueadoAction({ lead_id: leadId });
      if (!r.ok) setError(r.error);
      else router.push("/leads");
    });
  }

  return (
    <div role="status" className="space-y-3 rounded-2xl border border-red-300 bg-red-50 p-4 text-red-900">
      <div className="flex items-start gap-2">
        <Lock aria-hidden className="mt-0.5 h-5 w-5 shrink-0" />
        <div className="min-w-0">
          <p className="font-semibold">Lead bloqueado</p>
          <p className="text-sm">
            La oficina rechazó su alta a distancia. No se puede trabajar ni enviar nada desde este lead
            {puedeGestionar ? "." : " hasta que administración o dirección comercial lo desbloquee."}
          </p>
          {motivo && <p className="mt-1 break-words text-sm">{motivo}</p>}
        </div>
      </div>
      {puedeGestionar && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            onClick={desbloquear}
            disabled={pending}
            className="flex min-h-12 flex-1 items-center justify-center rounded-xl bg-red-800 px-4 text-base font-semibold text-white disabled:opacity-50"
          >
            Desbloquear
          </button>
          {confirmarBorrado ? (
            <button
              type="button"
              onClick={borrar}
              disabled={pending}
              className="flex min-h-12 flex-1 items-center justify-center rounded-xl border border-red-800 bg-white px-4 text-base font-semibold text-red-800 disabled:opacity-50"
            >
              Sí, borrar el lead
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmarBorrado(true)}
              disabled={pending}
              className="flex min-h-12 flex-1 items-center justify-center rounded-xl border border-red-300 bg-white px-4 text-base font-semibold text-red-800 disabled:opacity-50"
            >
              Borrar
            </button>
          )}
        </div>
      )}
      {error && <p className="text-sm font-semibold">{error}</p>}
    </div>
  );
}
