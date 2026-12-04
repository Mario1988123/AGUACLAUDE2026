"use client";

// Ficha del contrato firmado: de qué mes es la 1ª cuota (inicio después del
// 15) y, para administración, cambiarlo mientras el mes de inicio y el
// siguiente no tengan cuota generada (Mario 2026-12-04).

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Lock, Save } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { notify } from "@/shared/hooks/use-toast";
import { mesDeFecha, mesSiguienteDe, nombreMesConAnyo, prorrateoMesInicio } from "@/modules/invoices/primera-cuota";
import { EleccionPrimeraCuota } from "./fecha-inicio-ui";
import { cambiarPrimeraCuotaContratoSafeAction } from "./primera-cuota-actions";

export function PrimeraCuotaContratoFicha({
  contractId,
  fechaInicio,
  mesSiguiente,
  cambio,
}: {
  contractId: string;
  /** Fecha con la que decide el generador (inicio del servicio o, si no, la acordada). */
  fechaInicio: string;
  mesSiguiente: boolean;
  /** puede = admin y sin cuota generada; motivo solo se enseña si está bloqueado por cuota. */
  cambio: { puede: boolean; motivoBloqueo?: string };
}) {
  const router = useRouter();
  const [editando, setEditando] = useState(false);
  const [valor, setValor] = useState(mesSiguiente);
  const [pending, startTransition] = useTransition();
  const mesInicio = mesDeFecha(fechaInicio);
  if (!mesInicio) return null;
  const mesSig = mesSiguienteDe(mesInicio);
  const prorrateo = prorrateoMesInicio(fechaInicio, false, 1);

  function guardar() {
    startTransition(async () => {
      const r = await cambiarPrimeraCuotaContratoSafeAction(contractId, valor);
      if (!r.ok) {
        notify.error("No se pudo cambiar la primera cuota", r.error);
        return;
      }
      notify.success("Primera cuota cambiada");
      setEditando(false);
      router.refresh();
    });
  }

  if (editando) {
    return (
      <div className="mt-2 space-y-3 rounded-xl border p-3">
        <EleccionPrimeraCuota
          id="ficha-primera-cuota"
          fecha={fechaInicio}
          mesSiguiente={valor}
          onChange={setValor}
          disabled={pending}
        />
        <p className="text-xs text-muted-foreground">
          No genera ni anula cobros: la cuota de cada mes se calculará con la elección nueva.
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => {
              setValor(mesSiguiente);
              setEditando(false);
            }}
            disabled={pending}
          >
            Cancelar
          </Button>
          <Button type="button" className="min-h-11" onClick={guardar} disabled={pending || valor === mesSiguiente}>
            <Save className="h-4 w-4" /> {pending ? "Guardando…" : "Guardar"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-1 text-sm">
      <div className="flex flex-wrap items-center gap-x-2">
        <span>
          <strong>Primera cuota:</strong>{" "}
          {mesSiguiente
            ? `del mes siguiente (${nombreMesConAnyo(mesSig)}); ${nombreMesConAnyo(mesInicio)} no se cobra.`
            : `de este mes (${nombreMesConAnyo(mesInicio)})${
                prorrateo ? `, en parte proporcional (del ${prorrateo.diaDesde} al ${prorrateo.diaHasta})` : ""
              }.`}
        </span>
        {cambio.puede && (
          <button
            type="button"
            onClick={() => {
              setValor(mesSiguiente);
              setEditando(true);
            }}
            className="inline-flex min-h-11 items-center px-1 text-xs font-semibold text-primary hover:underline"
          >
            Cambiar
          </button>
        )}
      </div>
      {!cambio.puede && cambio.motivoBloqueo && (
        <p className="mt-0.5 flex items-start gap-1.5 text-xs text-muted-foreground">
          <Lock aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>No se puede cambiar: {cambio.motivoBloqueo}</span>
        </p>
      )}
    </div>
  );
}
