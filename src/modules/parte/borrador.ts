"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Borrador local del parte (sección 5.9, regla «Nada se pierde»): lo único
 * que no llega al servidor hasta el cierre es la valoración del cliente, su
 * comentario y las notas finales. Se guardan en el dispositivo 24 h, con una
 * clave por empresa, usuario e instalación, y se borran al cerrar.
 *
 * Retirada (fase 9) y prueba gratuita (fase 11) guardan aquí además lo que
 * sus partes clásicos solo tienen en el navegador hasta el último botón:
 * estado del equipo, desperfecto y destino; tipo de instalación y firmante
 * de la prueba. El DNI y la firma del cliente NO se escriben en el
 * dispositivo (auditoría 2026-12-03, M2): viven solo en memoria y, si se
 * recarga la página, el cliente vuelve a firmar.
 *
 * Limpieza: al montar se barren las claves `parte-borrador:*` caducadas, y
 * al cerrar sesión se borran todas (`borrarBorradoresParte`).
 *
 * Mantenimiento (fase 10): recambios, alcance, decisión y cobro, con la
 * clave `claveBorrador(empresa, usuario, "mant:" + id)`.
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
  /** Solo en una retirada (fase 9). */
  retirada?: BorradorRetirada;
  /** Solo en una prueba gratuita (fase 11). */
  prueba?: BorradorPrueba;
  /** Solo en un mantenimiento (fase 10); las notas del técnico van en `notas`. */
  mant?: BorradorMant;
};

/** Valores de estado del equipo del parte clásico (`uninstall-wizard.tsx`, STATES). */
export type EstadoEquipoRetirada = "operative" | "damaged" | "needs_review";

export type BorradorRetirada = {
  /** null = sin contestar. */
  estado: EstadoEquipoRetirada | null;
  /** ¿Desperfectos provocados por el cliente? null = sin contestar. */
  desperfecto: boolean | null;
  desperfectoTexto: string;
  /** Almacén de destino elegido; null = sin elegir. */
  destino: string | null;
};

export const RETIRADA_VACIA: BorradorRetirada = { estado: null, desperfecto: null, desperfectoTexto: "", destino: null };

export type BorradorPrueba = {
  /** Instalación provisional (true) o definitiva (false); null = sin contestar. */
  provisional: boolean | null;
  firmante: string;
  dni: string;
  /** Firma del cliente (data URL PNG) hasta «Firmar e instalar». */
  firmaCliente: string | null;
};

export const PRUEBA_VACIA: BorradorPrueba = { provisional: null, firmante: "", dni: "", firmaCliente: null };

/**
 * Mantenimiento (fase 10): lo que el formulario clásico (`complete-form.tsx`)
 * solo tiene en el navegador hasta «Completar mantenimiento».
 */
export type BorradorMant = {
  /** `nombre`: solo para enseñarlo (el recambio se elige con el buscador en servidor). */
  items: Array<{ product_id: string; quantity: number; nombre?: string }>;
  /** Alcance de ósmosis o tarifa del cobro; null = sin elegir. */
  alcance: "solo_filtros" | "filtros_membrana" | null;
  alcanceMotivo: string;
  /** Visita extra «pendiente de decidir»; null = sin elegir. */
  decision: "cobrar" | "garantia" | null;
  cobro: { cobrado: boolean | null; metodo: "cash" | "card" | null; importe: string; motivo: string };
  /** El técnico ha pasado por Trabajo / Cobro con «Siguiente». */
  vistoTrabajo: boolean;
  vistoCobro: boolean;
};

export const MANT_VACIO: BorradorMant = {
  items: [],
  alcance: null,
  alcanceMotivo: "",
  decision: null,
  cobro: { cobrado: null, metodo: null, importe: "", motivo: "" },
  vistoTrabajo: false,
  vistoCobro: false,
};

function leerMant(v: unknown): BorradorMant | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const items = Array.isArray(o.items)
    ? (o.items as unknown[]).flatMap((x) => {
        const it = (x ?? {}) as Record<string, unknown>;
        const q = Number(it.quantity);
        return typeof it.product_id === "string" && it.product_id && Number.isInteger(q) && q >= 1 && q <= 999
          ? [
              {
                product_id: it.product_id,
                quantity: q,
                ...(typeof it.nombre === "string" ? { nombre: it.nombre.slice(0, 200) } : {}),
              },
            ]
          : [];
      })
    : [];
  const c = (o.cobro && typeof o.cobro === "object" ? o.cobro : {}) as Record<string, unknown>;
  return {
    items,
    alcance: o.alcance === "solo_filtros" || o.alcance === "filtros_membrana" ? o.alcance : null,
    alcanceMotivo: typeof o.alcanceMotivo === "string" ? o.alcanceMotivo : "",
    decision: o.decision === "cobrar" || o.decision === "garantia" ? o.decision : null,
    cobro: {
      cobrado: typeof c.cobrado === "boolean" ? c.cobrado : null,
      metodo: c.metodo === "cash" || c.metodo === "card" ? c.metodo : null,
      importe: typeof c.importe === "string" ? c.importe : "",
      motivo: typeof c.motivo === "string" ? c.motivo : "",
    },
    vistoTrabajo: o.vistoTrabajo === true,
    vistoCobro: o.vistoCobro === true,
  };
}

const ESTADOS_EQUIPO: EstadoEquipoRetirada[] = ["operative", "damaged", "needs_review"];

function leerRetirada(v: unknown): BorradorRetirada | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  return {
    estado: ESTADOS_EQUIPO.includes(o.estado as EstadoEquipoRetirada) ? (o.estado as EstadoEquipoRetirada) : null,
    desperfecto: typeof o.desperfecto === "boolean" ? o.desperfecto : null,
    desperfectoTexto: typeof o.desperfectoTexto === "string" ? o.desperfectoTexto : "",
    destino: typeof o.destino === "string" && o.destino ? o.destino : null,
  };
}

function leerPrueba(v: unknown): BorradorPrueba | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  // DNI y firma nunca se recuperan del dispositivo (ni los de borradores
  // anteriores a este cambio).
  return {
    provisional: typeof o.provisional === "boolean" ? o.provisional : null,
    firmante: typeof o.firmante === "string" ? o.firmante : "",
    dni: "",
    firmaCliente: null,
  };
}

export const BORRADOR_VACIO: BorradorParte = { valoracion: null, comentario: "", notas: "", alcance: "esta" };

export const CADUCIDAD_BORRADOR_MS = 24 * 3600 * 1000;

export const PREFIJO_BORRADOR = "parte-borrador:";

export function claveBorrador(companyId: string, userId: string, installationId: string): string {
  return `${PREFIJO_BORRADOR}${companyId}:${userId}:${installationId}`;
}

/** ¿Lo guardado está caducado, roto o con fecha imposible? */
export function borradorCaducado(texto: string | null, ahora: number): boolean {
  if (!texto) return true;
  try {
    const o = JSON.parse(texto) as Record<string, unknown>;
    const en = typeof o.guardadoEn === "number" ? o.guardadoEn : 0;
    return !(ahora - en < CADUCIDAD_BORRADOR_MS) || en > ahora + 60_000;
  } catch {
    return true;
  }
}

/** Lo mínimo de `Storage` que hace falta (para poder probarlo sin navegador). */
type AlmacenLocal = Pick<Storage, "length" | "key" | "getItem" | "removeItem">;

/**
 * Borra los borradores del parte del dispositivo: los caducados o, con
 * `todos`, cualquiera (al cerrar sesión). Nunca lanza.
 */
export function barrerBorradoresParte(
  ahora: number,
  opciones: { todos?: boolean; almacen?: AlmacenLocal } = {},
): void {
  try {
    const ls = opciones.almacen ?? window.localStorage;
    const claves: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k && k.startsWith(PREFIJO_BORRADOR)) claves.push(k);
    }
    for (const k of claves) {
      if (opciones.todos || borradorCaducado(ls.getItem(k), ahora)) ls.removeItem(k);
    }
  } catch {
    /* sin almacenamiento */
  }
}

/** Al cerrar sesión: el siguiente usuario del dispositivo no ve nada. */
export function borrarBorradoresParte(): void {
  barrerBorradoresParte(Date.now(), { todos: true });
}

/** Lee lo guardado; caducado, roto o de otra forma → vacío. */
export function leerBorrador(texto: string | null, ahora: number): BorradorParte {
  if (!texto) return BORRADOR_VACIO;
  try {
    const o = JSON.parse(texto) as Record<string, unknown>;
    if (borradorCaducado(texto, ahora)) return BORRADOR_VACIO;
    const v = typeof o.valoracion === "number" && o.valoracion >= 1 && o.valoracion <= 5 ? Math.round(o.valoracion) : null;
    return {
      valoracion: v,
      comentario: typeof o.comentario === "string" ? o.comentario : "",
      notas: typeof o.notas === "string" ? o.notas : "",
      alcance: o.alcance === "todo" ? "todo" : "esta",
      retirada: leerRetirada(o.retirada),
      prueba: leerPrueba(o.prueba),
      mant: leerMant(o.mant),
    };
  } catch {
    return BORRADOR_VACIO;
  }
}

export function escribirBorrador(b: BorradorParte, ahora: number): string {
  // El DNI y la firma del cliente de la prueba no salen de la memoria.
  const guardable = b.prueba ? { ...b, prueba: { ...b.prueba, dni: "", firmaCliente: null } } : b;
  return JSON.stringify({ ...guardable, guardadoEn: ahora });
}

/**
 * Hook del borrador. Arranca vacío (igual en servidor y cliente, sin
 * desajuste de hidratación) y carga lo guardado al montar.
 */
export function useBorradorParte(clave: string) {
  const [borrador, setBorrador] = useState<BorradorParte>(BORRADOR_VACIO);
  const [cargado, setCargado] = useState(false);

  useEffect(() => {
    barrerBorradoresParte(Date.now());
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
