/**
 * Vista elegida en ESTE dispositivo (2026-12-04, petición de Mario): desde el
 * ordenador cualquier rol puede ver la vista AS o la de siempre.
 *
 * Se guarda en la cookie `hm_vista` del navegador (cada equipo recuerda la
 * suya) y solo cuenta si la empresa tiene «Visión apps = AS» y el rol tiene
 * menú táctil. Valores:
 *   - ausente / raro → "auto": AS en móvil y tablet, la de siempre en ordenador.
 *   - "as"           → AS también en ordenador (clase `vista-as`).
 *   - "default"      → la de siempre también en móvil y tablet (`vista-clasica`).
 *
 * La variante CSS `tactil` de globals.css lee esas dos clases.
 */

export const COOKIE_VISTA = "hm_vista";

export const VISTAS_DISPOSITIVO = ["auto", "as", "default"] as const;
export type VistaDispositivo = (typeof VISTAS_DISPOSITIVO)[number];

export const ETIQUETA_VISTA_DISPOSITIVO: Record<VistaDispositivo, string> = {
  auto: "Automática",
  as: "AS",
  default: "Por defecto",
};

export function vistaDesdeCookie(valor: string | null | undefined): VistaDispositivo {
  return valor === "as" || valor === "default" ? valor : "auto";
}

/** Clase del marco: fuerza o anula la variante `tactil`. Sin AS, nada. */
export function claseVista(vista: VistaDispositivo, hayMenuTactil: boolean): string {
  if (!hayMenuTactil) return "";
  if (vista === "as") return "vista-as";
  if (vista === "default") return "vista-clasica";
  return "";
}
