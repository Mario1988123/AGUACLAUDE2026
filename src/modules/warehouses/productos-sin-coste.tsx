"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { notify } from "@/shared/hooks/use-toast";
import { ponerCosteProductoSafeAction } from "./coste-actions";
import type { ProductoSinCoste } from "./import-actions";
import { parsearNumeroEs } from "@/modules/products/proforma/parser";

/** «12,50», «12.50» o «1.250» → céntimos. null si no es un número > 0. */
function aCentimos(texto: string): number | null {
  const n = parsearNumeroEs(texto);
  return n != null && n > 0 ? Math.round(n * 100) : null;
}

/**
 * Aviso dentro de la tarjeta de valoración: productos con stock que no
 * suman porque no tienen coste. Quien edita productos lo pone aquí mismo.
 */
export function ProductosSinCoste({
  productos,
  puedeEditar,
}: {
  productos: ProductoSinCoste[];
  puedeEditar: boolean;
}) {
  const router = useRouter();
  const [valores, setValores] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  if (productos.length === 0) return null;

  function guardar(p: ProductoSinCoste) {
    const cents = aCentimos(valores[p.product_id] ?? "");
    if (cents == null) {
      notify.warning("Escribe un coste mayor que 0 (por ejemplo 125,50)");
      return;
    }
    setGuardando(p.product_id);
    startTransition(async () => {
      const r = await ponerCosteProductoSafeAction({ product_id: p.product_id, coste_cents: cents });
      setGuardando(null);
      if (!r.ok) {
        notify.error("No se pudo guardar el coste", r.error);
        return;
      }
      notify.success(`Coste guardado: ${p.nombre}`);
      router.refresh();
    });
  }

  const n = productos.length;
  return (
    <div className="mb-4 rounded-xl border border-warning/50 bg-warning/10 p-3">
      <p className="flex items-start gap-2 text-sm font-semibold">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        {n === 1
          ? "1 producto con stock no tiene coste y no suma en la valoración."
          : `${n} productos con stock no tienen coste y no suman en la valoración.`}
      </p>
      {puedeEditar && (
        <p className="mt-1 text-xs text-muted-foreground">
          Pon el coste de compra por unidad, sin IVA.
        </p>
      )}
      <ul className="mt-3 divide-y">
        {productos.map((p) => (
          <li key={p.product_id} className="flex flex-wrap items-center gap-2 py-2">
            <Link
              href={`/productos/${p.product_id}` as never}
              className="min-w-0 flex-1 truncate text-sm font-medium hover:underline"
            >
              {p.nombre}
              <span className="ml-1 text-xs font-normal text-muted-foreground">· {p.unidades} ud</span>
            </Link>
            {puedeEditar && (
              <div className="flex items-center gap-2">
                <Input
                  inputMode="decimal"
                  placeholder="0,00 €"
                  aria-label={`Coste de ${p.nombre}`}
                  value={valores[p.product_id] ?? ""}
                  onChange={(e) => setValores((v) => ({ ...v, [p.product_id]: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") guardar(p);
                  }}
                  className="h-10 w-28 text-base"
                />
                <Button
                  size="sm"
                  onClick={() => guardar(p)}
                  disabled={guardando === p.product_id}
                >
                  {guardando === p.product_id ? "…" : "Guardar"}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
