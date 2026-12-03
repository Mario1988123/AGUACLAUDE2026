"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Send, CheckCircle2, Ban, FileMinus } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Label } from "@/shared/ui/label";
import { notify } from "@/shared/hooks/use-toast";
import { useConfirm } from "@/shared/components/confirm-dialog";
import { MoneyInput } from "@/shared/components/money-input";
import {
  markInvoiceIssuedSafeAction,
  markInvoicePaidSafeAction,
  cancelInvoiceSafeAction,
  createCreditNoteSafeAction,
  type InvoiceStatus,
  type InvoiceKind,
} from "./actions";

function eur(c: number): string {
  return new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(c / 100);
}

export function InvoiceActions({
  invoiceId,
  status,
  kind,
  pendingCents,
  esCuota = false,
}: {
  invoiceId: string;
  status: InvoiceStatus;
  kind: InvoiceKind;
  pendingCents: number;
  /** Factura de una cuota mensual de contrato (billing_period): al anularla
   *  se cancela su cobro domiciliado y se puede pedir que se regenere (I3). */
  esCuota?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [paying, setPaying] = useState(false);
  const [amountCents, setAmountCents] = useState<number>(pendingCents);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [regenerarCuota, setRegenerarCuota] = useState(false);
  const router = useRouter();
  const ask = useConfirm();

  function issue() {
    startTransition(async () => {
      const r = await markInvoiceIssuedSafeAction(invoiceId);
      if (!r.ok) {
        notify.error("No se pudo emitir", r.error);
        return;
      }
      notify.success("Factura emitida");
      router.refresh();
    });
  }

  function pay() {
    const amt = amountCents;
    if (!Number.isInteger(amt) || amt <= 0) {
      notify.warning("Importe inválido");
      return;
    }
    if (amt > pendingCents) {
      notify.warning("El cobro no puede superar lo pendiente");
      return;
    }
    startTransition(async () => {
      const r = await markInvoicePaidSafeAction(invoiceId, amt);
      if (!r.ok) {
        notify.error("No se pudo cobrar", r.error);
        return;
      }
      notify.success("Cobro registrado");
      setPaying(false);
      router.refresh();
    });
  }

  function confirmCancel() {
    const reason = cancelReason.trim();
    startTransition(async () => {
      const r = await cancelInvoiceSafeAction(invoiceId, reason, { regenerarCuota: esCuota && regenerarCuota });
      if (!r.ok) {
        notify.error("No se pudo cancelar", r.error);
        return;
      }
      notify.success("Factura cancelada");
      setCancelOpen(false);
      setCancelReason("");
      setRegenerarCuota(false);
      router.refresh();
    });
  }

  async function rectify() {
    const ok = await ask({
      message:
        "Crear factura rectificativa que anula esta. Las líneas se copiarán en negativo. ¿Continuar?",
      confirmText: "Crear rectificativa",
      variant: "warning",
    });
    if (!ok) return;
    // I3: una cuota sin cobrar que se anula deja de domiciliarse. ¿Se vuelve
    // a generar ese mes (p. ej. porque la factura tenía un error) o no?
    const regenerar =
      esCuota && status !== "paid"
        ? await ask({
            message:
              "Es la factura de una cuota mensual: su cobro domiciliado se cancela. ¿Quieres que el proceso nocturno vuelva a generar la cuota de este mes? Si no, ese mes queda sin cobrar.",
            confirmText: "Sí, volver a generarla",
            cancelText: "No",
            variant: "warning",
          })
        : false;
    startTransition(async () => {
      const r = await createCreditNoteSafeAction(invoiceId, { regenerarCuota: regenerar });
      if (!r.ok) {
        notify.error("No se pudo crear rectificativa", r.error);
        return;
      }
      notify.success("Rectificativa creada");
      router.push(`/facturas/${r.id}` as never);
    });
  }

  return (
    <div className="space-y-2">
      {status === "draft" && (
        <Button onClick={issue} disabled={pending} className="w-full gap-2" variant="success">
          <Send className="h-4 w-4" /> Emitir
        </Button>
      )}
      {(status === "issued" || status === "overdue") && pendingCents > 0 && (
        <>
          {!paying ? (
            <Button onClick={() => setPaying(true)} disabled={pending} className="w-full gap-2">
              <CheckCircle2 className="h-4 w-4" /> Marcar cobrada ({eur(pendingCents)})
            </Button>
          ) : (
            <div className="space-y-2 rounded-xl border border-border bg-muted/30 p-3">
              <Label className="text-xs">Importe del cobro (€)</Label>
              <MoneyInput valueCents={amountCents} onChangeCents={setAmountCents} />
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setPaying(false)}>
                  Cancelar
                </Button>
                <Button size="sm" onClick={pay} disabled={pending} variant="success">
                  Confirmar
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Crea una entrada de wallet validada por el importe indicado.
              </p>
            </div>
          )}
        </>
      )}
      {/* Solo se rectifica lo EMITIDO; un borrador se borra o se anula (C4). */}
      {kind === "invoice" && (status === "issued" || status === "overdue" || status === "paid") && (
        <Button onClick={rectify} disabled={pending} variant="outline" className="w-full gap-2">
          <FileMinus className="h-4 w-4" /> Crear rectificativa
        </Button>
      )}
      {/* Cancelar solo borradores: una factura emitida se rectifica (C4). */}
      {status === "draft" && (
        <Button
          onClick={() => setCancelOpen(true)}
          disabled={pending}
          variant="ghost"
          className="w-full gap-2 text-destructive"
        >
          <Ban className="h-4 w-4" /> Cancelar
        </Button>
      )}

      {cancelOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-2 sm:p-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))]"
          onClick={() => {
            if (!pending) {
              setCancelOpen(false);
              setCancelReason("");
            }
          }}
        >
          <div
            className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div className="flex-1 space-y-3 overflow-y-auto p-5">
              <h2 className="text-base font-bold">Cancelar factura</h2>
              <p className="text-sm text-muted-foreground">
                Indica el motivo (opcional). Esta acción no se puede deshacer.
              </p>
              <textarea
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                rows={3}
                autoFocus
                placeholder="Motivo de la cancelación…"
                className="w-full resize-none rounded-xl border border-input bg-background px-3 py-2 text-base md:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              />
              {esCuota && (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={regenerarCuota}
                    onChange={(e) => setRegenerarCuota(e.target.checked)}
                    className="mt-0.5 h-5 w-5 shrink-0"
                  />
                  <span>
                    Volver a generar la cuota de este mes. Su cobro domiciliado se cancela
                    igualmente; si no lo marcas, ese mes queda sin cobrar.
                  </span>
                </label>
              )}
            </div>
            <div className="flex shrink-0 justify-end gap-2 border-t bg-muted/20 p-3">
              <Button
                variant="outline"
                onClick={() => {
                  setCancelOpen(false);
                  setCancelReason("");
                }}
                disabled={pending}
              >
                Volver
              </Button>
              <Button variant="destructive" onClick={confirmCancel} disabled={pending}>
                Cancelar factura
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
