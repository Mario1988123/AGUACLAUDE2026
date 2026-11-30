"use client";

import { useCallback, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { pasoDesdeUrl } from "./tipos";

/**
 * El paso va en la URL (`?paso=2`) para que el botón atrás de Android, el
 * gesto de iOS y Capacitor retrocedan un paso (sección 9.1 del diseño).
 *
 * - `siguiente` / `irA` hacia delante hacen push: el atrás del sistema vuelve.
 * - `anterior` usa `router.back()` solo si el paso anterior lo pusimos
 *   nosotros; si se entró directo a `?paso=3`, sustituye la URL para no
 *   sacar al usuario del asistente.
 */
export function usePasoUrl(total: number) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const paso = pasoDesdeUrl(params.get("paso"), total);
  const pila = useRef<number[]>([]);

  const urlDe = useCallback(
    (n: number) => {
      const p = new URLSearchParams(params.toString());
      p.set("paso", String(n));
      return `${pathname}?${p.toString()}`;
    },
    [params, pathname],
  );

  const irA = useCallback(
    (n: number) => {
      const destino = Math.min(Math.max(1, n), total);
      if (destino === paso) return;
      if (destino > paso) {
        pila.current.push(paso);
        router.push(urlDe(destino) as never, { scroll: false });
      } else {
        pila.current = pila.current.filter((x) => x < destino);
        router.replace(urlDe(destino) as never, { scroll: false });
      }
    },
    [paso, router, total, urlDe],
  );

  const anterior = useCallback(() => {
    if (paso <= 1) return;
    const ultimo = pila.current[pila.current.length - 1];
    if (ultimo === paso - 1) {
      pila.current.pop();
      router.back();
    } else {
      router.replace(urlDe(paso - 1) as never, { scroll: false });
    }
  }, [paso, router, urlDe]);

  const siguiente = useCallback(() => irA(paso + 1), [irA, paso]);

  return { paso, irA, anterior, siguiente, esPrimero: paso === 1, esUltimo: paso === total };
}
