"use client";

/**
 * Botón y ventana «Dividir instalación» (varias direcciones, Mario
 * 2026-12-02): quien agenda elige qué equipos se hacen OTRO día; pasan a una
 * instalación nueva del mismo contrato y la misma dirección, sin agendar. Solo
 * se pinta cuando el servidor dice que se puede (contextoDivision).
 */

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Minus, Plus, Split } from "lucide-react";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { notify } from "@/shared/hooks/use-toast";
import { cn } from "@/shared/lib/utils";
import { equiposElegibles, hijosDe, planDivision, unidadesDeEquipo } from "./dividir-instalacion";
import { dividirInstalacionSafeAction } from "./dividir-actions";

export type EquipoDivisible = {
  id: string;
  product_id: string;
  product_name: string;
  quantity: number;
  parent_item_id: string | null;
};

function equipos(n: number): string {
  return n === 1 ? "1 equipo" : `${n} equipos`;
}

export function DividirInstalacionButton({
  installationId,
  items,
}: {
  installationId: string;
  items: EquipoDivisible[];
}) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [pending, startTransition] = useTransition();
  const [seleccion, setSeleccion] = useState<Record<string, number>>({});
  const [hecha, setHecha] = useState<{ id: string; ref: string | null } | null>(null);

  const elegibles = useMemo(() => equiposElegibles(items), [items]);
  const total = unidadesDeEquipo(items);
  const movidas = elegibles.reduce((s, it) => s + (seleccion[it.id] ?? 0), 0);
  const plan = planDivision(items, seleccion);

  function abrir(v: boolean) {
    setAbierto(v);
    if (v) {
      setSeleccion({});
      setHecha(null);
    }
  }

  function poner(id: string, n: number) {
    setSeleccion((s) => ({ ...s, [id]: n }));
  }

  function confirmar() {
    if (!plan.ok) return;
    const mover = Object.entries(seleccion)
      .filter(([, n]) => n > 0)
      .map(([item_id, cantidad]) => ({ item_id, cantidad }));
    startTransition(async () => {
      const r = await dividirInstalacionSafeAction({ installation_id: installationId, mover });
      if (!r.ok) {
        notify.error("No se pudo dividir la instalación", r.error);
        return;
      }
      setHecha({ id: r.id, ref: r.reference_code });
      router.refresh();
    });
  }

  return (
    <>
      <Button variant="outline" onClick={() => abrir(true)} className="gap-2">
        <Split aria-hidden className="h-4 w-4" /> Dividir instalación
      </Button>
      <Dialog open={abierto} onOpenChange={abrir}>
        <DialogContent className="max-w-xl">
          {hecha ? (
            <>
              <DialogHeader>
                <DialogTitle>Instalación dividida</DialogTitle>
                <DialogDescription>
                  {`La instalación ${hecha.ref ?? "nueva"} lleva ${equipos(movidas)} y está sin agendar. Agéndala desde su ficha.`}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={() => abrir(false)}>
                  Seguir aquí
                </Button>
                <Button onClick={() => router.push(`/instalaciones/${hecha.id}` as never)}>
                  Ir a la nueva instalación
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Dividir instalación</DialogTitle>
                <DialogDescription>
                  Elige los equipos que se instalan otro día. Pasan a una instalación nueva en la misma
                  dirección, sin agendar.
                </DialogDescription>
              </DialogHeader>

              <ul className="divide-y rounded-xl border">
                {elegibles.map((it) => {
                  const n = seleccion[it.id] ?? 0;
                  const hijos = hijosDe(items, it.id);
                  const porUnidades = it.quantity > 1 && hijos.length === 0;
                  const marcado = n > 0;
                  return (
                    <li key={it.id} className="p-3">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={marcado}
                          aria-label={`Pasar ${it.product_name} a la nueva instalación`}
                          onClick={() => poner(it.id, marcado ? 0 : it.quantity)}
                          className="-m-2.5 flex h-11 w-11 shrink-0 items-center justify-center"
                        >
                          <span
                            aria-hidden
                            className={cn(
                              "flex h-6 w-6 items-center justify-center rounded-md border-2 transition-colors",
                              marcado
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-muted-foreground/40 bg-background",
                            )}
                          >
                            {marcado && <Check className="h-4 w-4" />}
                          </span>
                        </button>
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-sm font-medium text-foreground">
                            {it.product_name}
                            <span className="ml-1 text-muted-foreground">×{it.quantity}</span>
                          </p>
                          {hijos.length > 0 && (
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              Pack: va entero con {hijos.map((h) => h.product_name).join(", ")}
                            </p>
                          )}
                        </div>
                        {porUnidades && (
                          <div className="flex shrink-0 items-center gap-1" aria-label="Unidades que pasan">
                            <button
                              type="button"
                              aria-label="Una unidad menos"
                              disabled={n === 0}
                              onClick={() => poner(it.id, Math.max(0, n - 1))}
                              className="flex h-9 w-9 items-center justify-center rounded-lg border bg-background disabled:opacity-40"
                            >
                              <Minus aria-hidden className="h-4 w-4" />
                            </button>
                            <span className="w-6 text-center text-sm font-semibold tabular-nums">{n}</span>
                            <button
                              type="button"
                              aria-label="Una unidad más"
                              disabled={n >= it.quantity}
                              onClick={() => poner(it.id, Math.min(it.quantity, n + 1))}
                              className="flex h-9 w-9 items-center justify-center rounded-lg border bg-background disabled:opacity-40"
                            >
                              <Plus aria-hidden className="h-4 w-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>

              <p
                className={cn(
                  "rounded-lg p-2 text-xs",
                  movidas > 0 && !plan.ok ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground",
                )}
              >
                {movidas === 0
                  ? `Esta instalación tiene ${equipos(total)}.`
                  : plan.ok
                    ? `Pasan ${equipos(movidas)} a la nueva instalación; aquí quedan ${equipos(total - movidas)}.`
                    : plan.error}
              </p>

              <DialogFooter>
                <Button variant="outline" onClick={() => abrir(false)} disabled={pending}>
                  Cancelar
                </Button>
                <Button onClick={confirmar} disabled={!plan.ok || pending} loading={pending}>
                  Dividir
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
