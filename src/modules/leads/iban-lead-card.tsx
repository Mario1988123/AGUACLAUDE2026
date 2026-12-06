"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Landmark, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { notify } from "@/shared/hooks/use-toast";
import { useConfirm } from "@/shared/components/confirm-dialog";
import { IbanInput } from "@/shared/components/iban-input";
import { checkIbanLive } from "@/shared/lib/validations/iban-partial";
import { guardarIbanLeadAction, quitarIbanLeadAction, revelarIbanLeadAction } from "./iban-lead-actions";

/**
 * IBAN del lead (Mario 2026-12-04). Llega enmascarado; el admin puede verlo
 * entero (queda en el registro de acciones sensibles) o quitarlo. Cualquiera
 * que vea el lead puede añadirlo o cambiarlo. Al convertir el lead en cliente
 * pasa a su cuenta bancaria.
 */
export function IbanLeadCard({
  leadId,
  enmascarado,
  disponible,
  esAdmin,
  bloqueado = false,
}: {
  leadId: string;
  enmascarado: string | null;
  disponible: boolean;
  esAdmin: boolean;
  /** Lead bloqueado: el servidor rechaza añadir o cambiar el IBAN. */
  bloqueado?: boolean;
}) {
  const router = useRouter();
  const ask = useConfirm();
  const [pending, startTransition] = useTransition();
  const [editando, setEditando] = useState(false);
  const [valor, setValor] = useState("");
  const [completo, setCompleto] = useState<string | null>(null);

  function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (checkIbanLive(valor).state !== "valid") {
      notify.warning("IBAN no válido", "Revisa los dígitos: tiene que cuadrar el dígito de control.");
      return;
    }
    startTransition(async () => {
      const r = await guardarIbanLeadAction(leadId, valor);
      if (!r.ok) {
        notify.error("No se pudo guardar el IBAN", r.error);
        return;
      }
      notify.success("IBAN guardado");
      setValor("");
      setEditando(false);
      setCompleto(null);
      router.refresh();
    });
  }

  function alternarVer() {
    if (completo) {
      setCompleto(null);
      return;
    }
    startTransition(async () => {
      const r = await revelarIbanLeadAction(leadId);
      if (!r.ok) {
        notify.error("No se pudo mostrar el IBAN", r.error);
        return;
      }
      setCompleto(r.iban);
    });
  }

  async function quitar() {
    const ok = await ask({ message: "¿Quitar el IBAN de este lead?", confirmText: "Quitar", variant: "destructive" });
    if (!ok) return;
    startTransition(async () => {
      const r = await quitarIbanLeadAction(leadId);
      if (!r.ok) {
        notify.error("No se pudo quitar", r.error);
        return;
      }
      notify.success("IBAN quitado");
      setCompleto(null);
      router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Landmark className="h-4 w-4" aria-hidden />
          Cuenta bancaria
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {!disponible ? (
          <p className="text-sm text-muted-foreground">
            Disponible en cuanto se aplique una actualización pendiente de la base de datos.
          </p>
        ) : editando ? (
          <form onSubmit={guardar} className="space-y-3">
            <IbanInput id="iban-lead" value={valor} onChange={setValor} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setEditando(false)} disabled={pending}>
                Cancelar
              </Button>
              <Button type="submit" className="min-h-11" disabled={pending || !valor}>
                {pending ? "Guardando..." : "Guardar IBAN"}
              </Button>
            </div>
          </form>
        ) : (
          <>
            <p className="break-all font-mono text-sm">
              {completo ?? enmascarado ?? <span className="font-sans text-muted-foreground">Sin IBAN</span>}
            </p>
            <div className="flex flex-wrap gap-2">
              {esAdmin && enmascarado && (
                <Button type="button" variant="outline" className="min-h-11" onClick={alternarVer} disabled={pending}>
                  {completo ? <EyeOff className="mr-1.5 h-4 w-4" /> : <Eye className="mr-1.5 h-4 w-4" />}
                  {completo ? "Ocultar" : "Ver entero"}
                </Button>
              )}
              {!bloqueado && (
                <Button type="button" variant="outline" className="min-h-11" onClick={() => setEditando(true)} disabled={pending}>
                  <Pencil className="mr-1.5 h-4 w-4" />
                  {enmascarado ? "Cambiar" : "Añadir IBAN"}
                </Button>
              )}
              {esAdmin && enmascarado && (
                <Button type="button" variant="outline" className="min-h-11 text-destructive" onClick={quitar} disabled={pending}>
                  <Trash2 className="mr-1.5 h-4 w-4" />
                  Quitar
                </Button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Solo el administrador ve el número entero. Al convertir el lead en cliente pasa a su cuenta bancaria.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
