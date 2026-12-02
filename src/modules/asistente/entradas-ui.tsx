import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

/**
 * Entradas al asistente AS (fase 11, sección 9.2 del diseño: dos llaves).
 *
 * 1. Interruptor (servidor): `activo` viene de `entradasAsistenteActivas()`.
 * 2. Dispositivo táctil (CSS): variante `tactil` de globals.css
 *    (`(pointer: coarse), (max-width: 1023px)`). Sin JS ni user-agent.
 *
 * Sin «Visión apps = AS» devuelve el clásico TAL CUAL (mismo JSX, mismo HTML).
 * Con AS se pintan los dos: el clásico envuelto en `display: contents` (no
 * cambia la maquetación) y oculto en táctil; el del asistente, solo en táctil.
 *
 * Sin "use client" a propósito: vale en componentes de servidor y de cliente.
 */
export function EntradaDoble({
  activo,
  asistente,
  children,
}: {
  activo: boolean;
  /** Enlace al asistente; solo se pinta con el interruptor encendido. */
  asistente: ReactNode;
  /** Enlace clásico de siempre. */
  children: ReactNode;
}) {
  if (!activo) return <>{children}</>;
  return (
    <>
      <span className="contents tactil:hidden">{children}</span>
      <span className="hidden tactil:contents">{asistente}</span>
    </>
  );
}

/**
 * Acceso principal al asistente en las fichas de lead y cliente («Seguir
 * donde lo dejé»). Solo se renderiza con el interruptor encendido y solo se
 * ve en táctil; los botones clásicos de la ficha siguen debajo.
 */
export function AccesoAsistente({
  href,
  titulo,
  detalle,
  secundarios = [],
  etiqueta = "Asistente de venta",
}: {
  href: string;
  titulo: string;
  detalle: string;
  secundarios?: Array<{ href: string; texto: string }>;
  /** Nombre accesible del bloque (el parte del técnico pasa el suyo). */
  etiqueta?: string;
}) {
  return (
    <nav aria-label={etiqueta} className="hidden flex-col gap-2 tactil:flex sm:flex-row">
      <Link
        href={href as never}
        prefetch={false}
        className="bg-primary text-primary-foreground flex min-h-14 flex-1 items-center gap-3 rounded-2xl px-4 py-2.5 shadow-sm transition-transform duration-[110ms] active:scale-[.98] motion-reduce:transition-none"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-base font-bold">{titulo}</span>
          <span className="block truncate text-sm opacity-90">{detalle}</span>
        </span>
        <ArrowRight aria-hidden className="h-5 w-5 shrink-0" />
      </Link>
      {secundarios.map((s) => (
        <Link
          key={s.href}
          href={s.href as never}
          prefetch={false}
          className="border-border bg-card text-foreground flex min-h-14 items-center justify-center rounded-2xl border px-4 text-base font-semibold transition-transform duration-[110ms] active:scale-[.98] motion-reduce:transition-none"
        >
          {s.texto}
        </Link>
      ))}
    </nav>
  );
}
