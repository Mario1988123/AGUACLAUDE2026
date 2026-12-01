"use client";

// Disponibilidad del cliente en la ficha del contrato (fase 12, 17.1): la que
// indicó el comercial en el asistente. Se ve y, quien puede, la cambia. Es una
// preferencia para agendar la instalación, no una restricción.
// La página solo la pinta si el contrato tiene valor (los clásicos no cambian).

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Save } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { notify } from "@/shared/hooks/use-toast";
import { DisponibilidadEditor } from "@/modules/free-trials/disponibilidad-editor";
import {
  resumenDisponibilidad,
  validarDisponibilidad,
  type Disponibilidad,
} from "@/modules/free-trials/disponibilidad";
import { guardarDisponibilidadContratoSafeAction } from "./disponibilidad-actions";

export function DisponibilidadContratoFicha({
  contractId,
  inicial,
  editable,
}: {
  contractId: string;
  inicial: Disponibilidad;
  editable: boolean;
}) {
  const router = useRouter();
  const [editando, setEditando] = useState(false);
  const [valor, setValor] = useState<Disponibilidad | null>(inicial);
  const [pending, startTransition] = useTransition();
  const lineas = resumenDisponibilidad(inicial);

  function guardar() {
    const error = validarDisponibilidad(valor);
    if (error) {
      notify.warning(error);
      return;
    }
    startTransition(async () => {
      const r = await guardarDisponibilidadContratoSafeAction(contractId, valor);
      if (!r.ok) {
        notify.error("No se pudo guardar", r.error);
        return;
      }
      notify.success(valor ? "Disponibilidad guardada" : "Disponibilidad quitada");
      setEditando(false);
      router.refresh();
    });
  }

  if (editando) {
    return (
      <div className="space-y-3 rounded-xl border p-3">
        <strong className="text-sm">Disponibilidad del cliente</strong>
        <DisponibilidadEditor inicial={inicial} onChange={setValor} />
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setValor(inicial);
              setEditando(false);
            }}
          >
            Cancelar
          </Button>
          <Button type="button" size="sm" onClick={guardar} disabled={pending}>
            <Save className="h-4 w-4" /> {pending ? "Guardando…" : "Guardar"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="text-sm">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <strong>Disponibilidad del cliente:</strong>
        {editable && (
          <button
            type="button"
            onClick={() => {
              setValor(inicial);
              setEditando(true);
            }}
            className="text-xs font-semibold text-primary hover:underline"
          >
            Cambiar
          </button>
        )}
      </div>
      <ul className="mt-1 space-y-0.5">
        {lineas.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-muted-foreground">
        Preferencia del cliente: ayuda a elegir el día, no impide agendar otro.
      </p>
    </div>
  );
}
