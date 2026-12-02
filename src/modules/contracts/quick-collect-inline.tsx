"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Banknote,
  CreditCard,
  Smartphone,
  Building2,
  Coins,
  CheckCircle2,
  Pencil,
  Briefcase,
  Landmark,
} from "lucide-react";
import { Button } from "@/shared/ui/button";
import { notify } from "@/shared/hooks/use-toast";
import { collectContractPaymentSafeAction } from "./actions";
import { TEXTO_DOMICILIADO_INLINE, esPagoDomiciliado, metodoInicialInline } from "./cobro-inline-logica";

// "now" = se cobra ahora (firma o instalación).
// "at_office" = se pospone (puede ser en la instalación posterior, en
// la oficina, o más tarde). El backend lo persiste como
// when=on_installation con nota "pendiente de cobro real".
type When = "now" | "at_office";
type Method = "cash" | "card" | "bizum" | "transfer";

const METHOD_LABEL: Record<Method, string> = {
  cash: "Efectivo",
  card: "Tarjeta",
  bizum: "Bizum",
  transfer: "Transferencia",
};

const METHOD_ICON: Record<Method, React.ComponentType<{ className?: string }>> = {
  cash: Banknote,
  card: CreditCard,
  bizum: Smartphone,
  transfer: Building2,
};

/**
 * Versión inline del cobro para usar dentro del wizard. Sin modal: dos
 * botones de momento + 4 botones de método + confirmar. Compacto.
 */
export function CollectInline({
  paymentId,
  status,
  defaultMethod,
  amountLabel,
  canEditAfterCollect = false,
}: {
  paymentId: string;
  status: string;
  defaultMethod?: string;
  amountLabel?: string;
  /** Solo admin/director puede editar un cobro ya cobrado/validado. */
  canEditAfterCollect?: boolean;
}) {
  const isEdit = status !== "pending";
  // Domiciliado (guarda 7): lo cobra administración; si el cliente prefiere
  // pagar en mano, se cobra «ahora» y deja de estar domiciliado.
  const domiciliado = esPagoDomiciliado(status, defaultMethod);
  const [open, setOpen] = useState(false);
  const [when, setWhen] = useState<When>("now");
  const [method, setMethod] = useState<Method>(metodoInicialInline(defaultMethod));
  const [pending, startTransition] = useTransition();
  const [lastError, setLastError] = useState<string | null>(null);
  const router = useRouter();
  // Sin permiso para editar cobros ya cobrados → no se renderiza
  if (isEdit && !canEditAfterCollect) {
    return null;
  }

  function confirm() {
    setLastError(null);
    startTransition(async () => {
      const input =
        when === "at_office"
          ? {
              when: "on_installation" as const,
              method,
              notes: "Cobro pospuesto · pendiente de validación",
            }
          : { when: "now" as const, method };
      const r = await collectContractPaymentSafeAction(paymentId, input);
      if (!r.ok) {
        // Error PERSISTENTE en pantalla además del toast — para
        // diagnosticar cuando el cobro falla silenciosamente y el badge
        // se queda en "Pendiente" sin pista de por qué.
        setLastError(r.error || "Error desconocido");
        notify.error("No se pudo cobrar", r.error);
        return;
      }
      notify.success(
        when === "at_office"
          ? "Cobro pospuesto registrado"
          : "Cobrado · pendiente de validar",
      );
      setOpen(false);
      router.refresh();
    });
  }

  if (!open && domiciliado) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 p-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <Landmark className="h-4 w-4 shrink-0" /> {TEXTO_DOMICILIADO_INLINE}
        </span>
        <Button size="sm" variant="outline" onClick={() => setOpen(true)} disabled={pending}>
          <Coins className="h-3 w-3" /> Cobrar en mano
        </Button>
      </div>
    );
  }

  if (!open) {
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} disabled={pending}>
        {isEdit ? (
          <>
            <Pencil className="h-3 w-3" /> Editar cobro
          </>
        ) : (
          <>
            <Coins className="h-3 w-3" /> Marcar cobro
          </>
        )}
      </Button>
    );
  }

  return (
    <div className="space-y-3 rounded-xl border-2 border-primary/30 bg-primary/5 p-3">
      {amountLabel && (
        <div className="text-xs text-muted-foreground">
          Importe: <strong className="tabular-nums text-foreground">{amountLabel}</strong>
        </div>
      )}
      {domiciliado && (
        <p className="rounded-lg border border-border bg-card p-2 text-[11px] text-foreground">
          Estaba domiciliado. Al cobrarlo en mano deja de estarlo y administración ya no lo pasará por el banco.
        </p>
      )}
      {!domiciliado && (
      <div>
        <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-muted-foreground">
          ¿Cuándo?
        </p>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setWhen("now")}
            className={`flex flex-col items-center gap-1 rounded-xl border-2 p-2 text-xs font-bold ${
              when === "now"
                ? "border-emerald-500 bg-emerald-50 text-emerald-700"
                : "border-border bg-card hover:border-emerald-300"
            }`}
          >
            <Coins className="h-4 w-4" /> Ahora
          </button>
          <button
            type="button"
            onClick={() => setWhen("at_office")}
            className={`flex flex-col items-center gap-1 rounded-xl border-2 p-2 text-xs font-bold ${
              when === "at_office"
                ? "border-blue-500 bg-blue-50 text-blue-700"
                : "border-border bg-card hover:border-blue-300"
            }`}
          >
            <Briefcase className="h-4 w-4" /> Posponer
          </button>
        </div>
      </div>
      )}
      {when === "at_office" && (
        <p className="rounded-lg border border-blue-200 bg-blue-50 p-2 text-[11px] text-blue-800">
          ℹ El cobro queda como pendiente. Se podrá materializar más adelante
          (en la instalación, en la oficina, o cuando el cliente lo abone).
        </p>
      )}
      <div>
        <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-muted-foreground">
          Método
        </p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(Object.keys(METHOD_LABEL) as Method[]).map((m) => {
            const Icon = METHOD_ICON[m];
            return (
              <button
                key={m}
                type="button"
                onClick={() => setMethod(m)}
                className={`flex flex-col items-center gap-0.5 rounded-xl border-2 p-2 text-xs font-bold ${
                  method === m
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border bg-card hover:border-primary/40"
                }`}
              >
                <Icon className="h-4 w-4" />
                {METHOD_LABEL[m]}
              </button>
            );
          })}
        </div>
      </div>
      {lastError && (
        <div className="rounded-lg border-2 border-rose-300 bg-rose-50 p-2 text-xs text-rose-900">
          <strong>No se pudo cobrar:</strong> {lastError}
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
          Cancelar
        </Button>
        <Button size="sm" onClick={confirm} disabled={pending} variant="success">
          <CheckCircle2 className="h-3 w-3" />
          {pending ? "Guardando…" : isEdit ? "Guardar cambios" : "Confirmar cobro"}
        </Button>
      </div>
    </div>
  );
}
