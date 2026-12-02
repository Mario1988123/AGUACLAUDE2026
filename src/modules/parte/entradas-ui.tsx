import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, Wrench } from "lucide-react";
import { EntradaDoble } from "@/modules/asistente/entradas-ui";

/**
 * Entradas al parte nuevo (fase 7, sección 8.3). Sin `entrada` (subllave
 * apagada, sin AS, otra clase de instalación o cerrada) devuelven el clásico
 * TAL CUAL: mismo HTML que antes (prueba en entradas-ui.test.ts). Con
 * `entrada`, `EntradaDoble` enseña el parte nuevo solo en táctil.
 *
 * Sin "use client" a propósito: valen en componentes de servidor.
 */

export type EntradaParteUi = { href: string; verbo: string };

/** Botón principal de la tarjeta de Mi día, con el verbo real. */
export function BotonParteMiDia({ entrada, children }: { entrada: EntradaParteUi | null | undefined; children: ReactNode }) {
  return (
    <EntradaDoble
      activo={!!entrada}
      asistente={
        entrada ? (
          <Link
            href={entrada.href as never}
            prefetch={false}
            className="flex min-h-14 flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-base font-semibold text-primary-foreground transition-transform duration-[110ms] active:scale-[.97] motion-reduce:transition-none sm:flex-none"
          >
            {entrada.verbo}
            <ArrowRight aria-hidden className="h-5 w-5" />
          </Link>
        ) : null
      }
    >
      {children}
    </EntradaDoble>
  );
}

/** «Trabajos contigo» de la ficha reducida del técnico. */
export function EnlaceParteTrabajo({
  entrada,
  detalle,
  children,
}: {
  entrada: EntradaParteUi | null | undefined;
  /** «Instalación · 03/12/2026 · programado». */
  detalle: string;
  children: ReactNode;
}) {
  return (
    <EntradaDoble
      activo={!!entrada}
      asistente={
        entrada ? (
          <Link
            href={entrada.href as never}
            prefetch={false}
            className="border-border flex min-h-14 items-center gap-2 rounded-xl border px-3 text-sm font-medium transition-transform duration-[110ms] active:scale-[.98] motion-reduce:transition-none"
          >
            <Wrench aria-hidden className="text-primary h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1">{detalle}</span>
            <span className="text-primary flex shrink-0 items-center gap-1 font-semibold">
              {entrada.verbo}
              <ArrowRight aria-hidden className="h-4 w-4" />
            </span>
          </Link>
        ) : null
      }
    >
      {children}
    </EntradaDoble>
  );
}
