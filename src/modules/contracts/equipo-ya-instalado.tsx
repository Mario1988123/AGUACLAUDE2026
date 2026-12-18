"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Home } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { notify } from "@/shared/hooks/use-toast";
import {
  deshacerEquipoYaInstaladoAction,
  marcarEquipoYaInstaladoAction,
} from "./equipo-ya-instalado-actions";
import type { EstadoYaInstalado } from "./equipo-ya-instalado-servidor";

function fechaCorta(clave: string | null): string | null {
  const m = clave ? /^(\d{4})-(\d{2})-(\d{2})/.exec(clave) : null;
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
}

/**
 * Ficha del contrato, antes de firmar: «¿El equipo ya está instalado?»
 * (2026-12-18). Enlaza los equipos que el cliente ya tiene en casa a las
 * líneas del contrato; al firmar no se crea otra instalación ni se reserva
 * stock, y el contrato queda activo.
 */
export function EquipoYaInstalado({
  contractId,
  customerId,
  estado,
}: {
  contractId: string;
  customerId: string | null;
  estado: EstadoYaInstalado;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  // Propuesta inicial: a cada línea, un equipo libre del mismo producto.
  const inicial = useMemo(() => {
    const out: Record<string, string> = {};
    if (estado.tipo !== "disponible") return out;
    const usados = new Set<string>();
    for (const l of estado.lineas) {
      const c = estado.candidatos.find((k) => k.productId && k.productId === l.productId && !usados.has(k.id));
      if (c) {
        out[l.id] = c.id;
        usados.add(c.id);
      }
    }
    return out;
  }, [estado]);
  const [eleccion, setEleccion] = useState<Record<string, string>>(inicial);

  if (estado.tipo === "no_aplica") return null;

  if (estado.tipo === "marcado") {
    const desde = fechaCorta(estado.instaladoEl);
    return (
      <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
        <div className="flex items-start gap-3">
          <CheckCircle2 aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-semibold">
              Equipo ya instalado{desde ? ` desde el ${desde}` : ""}
            </p>
            <p className="break-words text-sm">
              {estado.equipos.map((e) => e.nombre).join(", ") || "Sin equipos enlazados"}
            </p>
            <p className="text-sm text-emerald-900/80">
              Al firmar, el contrato queda activo sin instalación nueva ni reserva de stock.
            </p>
          </div>
        </div>
        <div className="mt-3 flex justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const r = await deshacerEquipoYaInstaladoAction(contractId);
                if (!r.ok) {
                  notify.error("No se pudo deshacer", r.error);
                  return;
                }
                notify.success("Deshecho: el contrato vuelve a necesitar instalación");
                router.refresh();
              })
            }
          >
            Deshacer
          </Button>
        </div>
      </section>
    );
  }

  const { lineas, candidatos } = estado;
  const nombreDe = new Map(candidatos.map((c) => [c.id, c]));
  const elegidos = Object.entries(eleccion).filter(([, eq]) => !!eq);
  const repetido = new Set(elegidos.map(([, eq]) => eq)).size !== elegidos.length;

  function marcar() {
    if (elegidos.length === 0) {
      notify.warning("Elige qué equipo corresponde al menos a una línea");
      return;
    }
    if (repetido) {
      notify.warning("Has elegido el mismo equipo para dos líneas");
      return;
    }
    startTransition(async () => {
      const r = await marcarEquipoYaInstaladoAction({
        contractId,
        enlaces: elegidos.map(([contractItemId, equipmentId]) => ({ contractItemId, equipmentId })),
      });
      if (!r.ok) {
        notify.error("No se pudo marcar", r.error);
        return;
      }
      notify.success("Marcado: al firmar no se creará otra instalación");
      router.refresh();
    });
  }

  return (
    <details className="group rounded-2xl border bg-card">
      <summary className="flex cursor-pointer list-none items-center gap-3 p-4 [&::-webkit-details-marker]:hidden">
        <Home aria-hidden className="h-5 w-5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">¿El equipo ya está instalado en casa del cliente?</span>
          <span className="block text-sm text-muted-foreground">
            Por ejemplo, una prueba que se queda y no se registró en el CRM.
          </span>
        </span>
        <span aria-hidden className="text-muted-foreground transition group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="space-y-4 border-t p-4">
        <p className="text-sm text-muted-foreground">
          Elige qué equipo del cliente corresponde a cada línea. Al firmar no se creará otra
          instalación ni se reservará stock, y el contrato quedará activo.
        </p>
        {candidatos.length === 0 ? (
          <p className="rounded-lg bg-muted/40 p-3 text-sm">
            Este cliente no tiene equipos sin contrato. Añade primero el equipo en su ficha
            {customerId ? (
              <>
                {" "}
                (
                <Link href={`/clientes/${customerId}`} className="font-medium underline underline-offset-2">
                  ir al cliente
                </Link>
                )
              </>
            ) : null}{" "}
            y vuelve aquí.
          </p>
        ) : (
          <>
            <ul className="space-y-3">
              {lineas.map((l) => {
                const elegido = eleccion[l.id] ? nombreDe.get(eleccion[l.id]!) : undefined;
                const otroModelo = !!elegido && !!l.productId && elegido.productId !== l.productId;
                return (
                  <li key={l.id} className="space-y-1.5">
                    <label htmlFor={`ya-${l.id}`} className="block text-sm font-medium">
                      {l.nombre}
                      {l.cantidad > 1 ? ` · ${l.cantidad} uds.` : ""}
                    </label>
                    <select
                      id={`ya-${l.id}`}
                      value={eleccion[l.id] ?? ""}
                      onChange={(e) => setEleccion((prev) => ({ ...prev, [l.id]: e.target.value }))}
                      className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base md:text-sm"
                    >
                      <option value="">— Hay que instalarlo —</option>
                      {candidatos.map((c) => {
                        const f = fechaCorta(c.instaladoEl);
                        return (
                          <option key={c.id} value={c.id}>
                            {c.nombre}
                            {f ? ` · instalado el ${f}` : ""}
                            {c.serie ? ` · nº ${c.serie}` : ""}
                          </option>
                        );
                      })}
                    </select>
                    {otroModelo && (
                      <p className="flex items-start gap-1.5 text-sm text-amber-800">
                        <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>
                          El equipo es «{elegido!.nombre}» y la línea dice «{l.nombre}». Si no es el
                          mismo modelo, corrige antes la propuesta.
                        </span>
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
            {repetido && (
              <p className="text-sm text-destructive">Has elegido el mismo equipo para dos líneas.</p>
            )}
            <div className="flex justify-end">
              <Button type="button" onClick={marcar} disabled={pending || elegidos.length === 0 || repetido}>
                {pending ? "Guardando…" : "Marcar como ya instalado"}
              </Button>
            </div>
          </>
        )}
      </div>
    </details>
  );
}
