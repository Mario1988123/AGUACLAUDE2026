"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { notify } from "@/shared/hooks/use-toast";
import { cn } from "@/shared/lib/utils";
import { etiquetaFormaPago, formasPagoDelPlan, type FormaPagoCuotas } from "./forma-pago";
import { fijarFormaPagoCuotasAction } from "./forma-pago-actions";

/**
 * Elección controlada: domiciliación, transferencia y, en renting,
 * «Financiera» (objetivos de 44 px).
 */
export function EleccionFormaPago({
  valor,
  onChange,
  disabled,
  id,
  error,
  plan,
}: {
  valor: FormaPagoCuotas | null;
  onChange: (f: FormaPagoCuotas) => void;
  disabled?: boolean;
  id?: string;
  error?: string | null;
  /** Plan del contrato: «Financiera» solo se ofrece en renting. */
  plan?: string | null;
}) {
  const formas = formasPagoDelPlan(plan);
  return (
    <div>
      <div
        id={id}
        tabIndex={-1}
        role="radiogroup"
        aria-label="Forma de pago de las cuotas"
        className={cn("grid grid-cols-1 gap-2", formas.length > 2 ? "sm:grid-cols-3" : "sm:grid-cols-2")}
      >
        {formas.map((f) => (
          <button
            key={f.valor}
            type="button"
            role="radio"
            aria-checked={valor === f.valor}
            disabled={disabled}
            onClick={() => onChange(f.valor)}
            className={cn(
              "flex min-h-11 flex-col items-start justify-center rounded-xl border px-3 py-2 text-left disabled:opacity-60",
              valor === f.valor ? "border-primary bg-primary/10 ring-1 ring-primary" : "border-border bg-card",
            )}
          >
            <span className="text-sm font-semibold">{f.etiqueta}</span>
            <span className="text-xs text-muted-foreground">{f.detalle}</span>
          </button>
        ))}
      </div>
      {error && <p className="mt-1 text-sm font-medium text-destructive">{error}</p>}
    </div>
  );
}

/**
 * Forma de pago del contrato que se guarda al pulsar (ficha, «Completar
 * contrato», modal de firma). Vacía: aviso «Falta la forma de pago».
 */
export function FormaPagoContrato({
  contractId,
  actual,
  editable,
  onGuardada,
  titulo = true,
  plan,
}: {
  contractId: string;
  actual: FormaPagoCuotas | null;
  editable: boolean;
  onGuardada?: (f: FormaPagoCuotas) => void;
  titulo?: boolean;
  /** Plan del contrato: «Financiera» solo se ofrece en renting. */
  plan?: string | null;
}) {
  const router = useRouter();
  const [pendiente, startTransition] = useTransition();
  const [valor, setValor] = useState<FormaPagoCuotas | null>(actual);

  function elegir(f: FormaPagoCuotas) {
    if (f === valor || pendiente) return;
    startTransition(async () => {
      const r = await fijarFormaPagoCuotasAction({ contractId, forma: f });
      if (!r.ok) {
        notify.error("No se pudo guardar la forma de pago", r.error);
        router.refresh();
        return;
      }
      setValor(r.forma);
      notify.success("Forma de pago guardada", etiquetaFormaPago(r.forma));
      onGuardada?.(r.forma);
      router.refresh();
    });
  }

  return (
    <div
      className={cn(
        "space-y-2 rounded-xl border p-3",
        valor ? "border-border" : "border-amber-500/60 bg-amber-50 dark:bg-amber-950/30",
      )}
    >
      {titulo && (
        <p className="flex items-center gap-1.5 text-sm font-bold">
          {!valor && <AlertTriangle aria-hidden className="h-4 w-4 text-amber-600" />}
          {valor ? `Forma de pago de las cuotas: ${etiquetaFormaPago(valor)}` : "Falta la forma de pago"}
        </p>
      )}
      {!valor && (
        <p className="text-xs text-muted-foreground">
          Todo contrato con cuota mensual tiene que tenerla. Mientras falte, las cuotas se tratan como domiciliadas.
        </p>
      )}
      {editable ? (
        <EleccionFormaPago valor={valor} onChange={elegir} disabled={pendiente} plan={plan} />
      ) : (
        !valor && <p className="text-xs text-muted-foreground">Pide a administración que la indique.</p>
      )}
    </div>
  );
}
