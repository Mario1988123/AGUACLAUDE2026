"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Borrador local del parte (sección 5.9, regla «Nada se pierde»): lo único
 * que no llega al servidor hasta el cierre es la valoración del cliente, su
 * comentario y las notas finales. Se guardan en el dispositivo 24 h, con una
 * clave por empresa, usuario e instalación, y se borran al cerrar.
 *
 * Todo acceso a `localStorage` va en try/catch: en privado, sin espacio o en
 * la app sin almacenamiento, el parte funciona igual (solo no recuerda).
 */

export type BorradorParte = {
  /** 1 a 5; null = sin contestar. */
  valoracion: number | null;
  comentario: string;
  notas: string;
  /** Alcance del cobro elegido (varias direcciones). */
  alcance: "esta" | "todo";
};

export const BORRADOR_VACIO: BorradorParte = { valoracion: null, comentario: "", notas: "", alcance: "esta" };

export const CADUCIDAD_BORRADOR_MS = 24 * 3600 * 1000;

export function claveBorrador(companyId: string, userId: string, installationId: string): string {
  return `parte-borrador:${companyId}:${userId}:${installationId}`;
}

/** Lee lo guardado; caducado, roto o de otra forma → vacío. */
export function leerBorrador(texto: string | null, ahora: number): BorradorParte {
  if (!texto) return BORRADOR_VACIO;
  try {
    const o = JSON.parse(texto) as Record<string, unknown>;
    const en = typeof o.guardadoEn === "number" ? o.guardadoEn : 0;
    if (!(ahora - en < CADUCIDAD_BORRADOR_MS) || en > ahora + 60_000) return BORRADOR_VACIO;
    const v = typeof o.valoracion === "number" && o.valoracion >= 1 && o.valoracion <= 5 ? Math.round(o.valoracion) : null;
    return {
      valoracion: v,
      comentario: typeof o.comentario === "string" ? o.comentario : "",
      notas: typeof o.notas === "string" ? o.notas : "",
      alcance: o.alcance === "todo" ? "todo" : "esta",
    };
  } catch {
    return BORRADOR_VACIO;
  }
}

export function escribirBorrador(b: BorradorParte, ahora: number): string {
  return JSON.stringify({ ...b, guardadoEn: ahora });
}

/**
 * Hook del borrador. Arranca vacío (igual en servidor y cliente, sin
 * desajuste de hidratación) y carga lo guardado al montar.
 */
export function useBorradorParte(clave: string) {
  const [borrador, setBorrador] = useState<BorradorParte>(BORRADOR_VACIO);
  const [cargado, setCargado] = useState(false);

  useEffect(() => {
    let texto: string | null = null;
    try {
      texto = window.localStorage.getItem(clave);
    } catch {
      /* sin almacenamiento */
    }
    setBorrador(leerBorrador(texto, Date.now()));
    setCargado(true);
  }, [clave]);

  const cambiar = useCallback(
    (parcial: Partial<BorradorParte>) => {
      setBorrador((b) => {
        const nuevo = { ...b, ...parcial };
        try {
          window.localStorage.setItem(clave, escribirBorrador(nuevo, Date.now()));
        } catch {
          /* sin almacenamiento: se queda en memoria */
        }
        return nuevo;
      });
    },
    [clave],
  );

  const borrar = useCallback(() => {
    try {
      window.localStorage.removeItem(clave);
    } catch {
      /* nada */
    }
    setBorrador(BORRADOR_VACIO);
  }, [clave]);

  return { borrador, cargado, cambiar, borrar };
}
