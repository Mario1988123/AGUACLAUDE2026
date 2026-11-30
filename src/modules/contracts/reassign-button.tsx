"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { UserPlus } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Label } from "@/shared/ui/label";
import { notify } from "@/shared/hooks/use-toast";
import { reassignContractSafeAction } from "./actions";

/** Valor del selector para «Oficina» (no choca con un uuid). */
const OFICINA = "__oficina__";

/**
 * Vendedor del contrato (Mario 2026-11-30): toda venta es de un comercial,
 * de un admin o de «Oficina». Solo el admin de empresa lo cambia.
 */
export function ReassignContractButton({
  contractId,
  currentUserId,
  ventaOficina,
  vendedores,
}: {
  contractId: string;
  currentUserId: string | null;
  ventaOficina: boolean;
  vendedores: { user_id: string; nombre: string; rol: string }[];
}) {
  const inicial = currentUserId ?? (ventaOficina ? OFICINA : "");
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState(inicial);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  // Si el vendedor actual ya no está en la lista (otro rol, desactivado…),
  // se enseña igualmente para no perderlo al abrir.
  const actualFuera =
    !!currentUserId && !vendedores.some((v) => v.user_id === currentUserId);

  function save() {
    if (!target) {
      notify.warning("Elige un comercial, un admin u Oficina");
      return;
    }
    startTransition(async () => {
      const oficina = target === OFICINA;
      const r = await reassignContractSafeAction(contractId, oficina ? null : target, { oficina });
      if (!r.ok) {
        notify.error("No se pudo cambiar el vendedor", r.error);
        return;
      }
      notify.success(oficina ? "Venta de Oficina" : "Vendedor cambiado");
      setOpen(false);
      router.refresh();
    });
  }

  if (!open) {
    return (
      <Button variant="outline" size="sm" className="w-full" onClick={() => setOpen(true)}>
        <UserPlus className="h-4 w-4" /> Cambiar vendedor
      </Button>
    );
  }

  return (
    <div className="space-y-2 rounded-xl border-2 border-primary bg-primary/5 p-3">
      <Label className="text-xs" htmlFor="vendedor-contrato">
        Vendido por
      </Label>
      <select
        id="vendedor-contrato"
        value={target}
        onChange={(e) => setTarget(e.target.value)}
        disabled={pending}
        className="h-11 w-full rounded-xl border border-input bg-background px-3 text-base md:text-sm"
      >
        {!inicial && <option value="">— Elige —</option>}
        <option value={OFICINA}>Oficina (sin comercial concreto)</option>
        {actualFuera && currentUserId && (
          <option value={currentUserId}>Vendedor actual</option>
        )}
        {vendedores.map((u) => (
          <option key={u.user_id} value={u.user_id}>
            {u.nombre}
            {u.rol ? ` · ${u.rol}` : ""}
          </option>
        ))}
      </select>
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => setOpen(false)} disabled={pending}>
          Cancelar
        </Button>
        <Button size="sm" onClick={save} disabled={pending}>
          {pending ? "..." : "Guardar"}
        </Button>
      </div>
    </div>
  );
}
