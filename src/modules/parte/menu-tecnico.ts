/**
 * Menú del técnico (fase 8 del parte nuevo; secciones 5.13 y 13 de
 * docs/DISENO_INSTALACIONES_MOVIL.md: en táctil SUSTITUYE a la barra inferior).
 *
 * Funciones puras, como las del comercial (src/modules/asistente/menu-comercial.ts):
 * qué entradas tiene, a quién se le pone y qué entradas ve cada usuario. Las
 * dos llaves de servidor («Visión apps = AS» y `extra.parte_tecnico`) las lee
 * el layout; el «solo en táctil» lo decide el CSS (variante `tactil`).
 *
 * Cada entrada cuelga de un módulo del catálogo (`MODULES`) y pasa el MISMO
 * filtro que el sidebar (`moduloVisible`): módulo apagado en la empresa,
 * override del usuario y roles. Si el módulo no existe, no sale (falla cerrado).
 */

import { MODULES, type ModuleEntry } from "@/shared/lib/modules";
import { moduloVisible, modulosVisibles, type ContextoModulos } from "@/shared/lib/modulos-visibles";
import { usaMenuComercial } from "@/modules/asistente/menu-comercial";

export type IconoMenuTecnico =
  | "mi_dia"
  | "agenda"
  | "instalaciones"
  | "mantenimientos"
  | "furgoneta"
  | "clientes"
  | "fichajes"
  | "chat";

export interface EntradaMenuTecnico {
  clave: IconoMenuTecnico;
  etiqueta: string;
  href: string;
  /** Módulo del catálogo que la gobierna. */
  modulo: string;
  /** Clave del contador de avisos (mismas claves que los badges del sidebar). */
  aviso?: string;
}

/** Orden de la sección 5.13. Rutas y claves comprobadas en `MODULES`. */
export const ENTRADAS_MENU_TECNICO: readonly EntradaMenuTecnico[] = [
  { clave: "mi_dia", etiqueta: "Mi día", href: "/mi-dia", modulo: "my_day" },
  { clave: "agenda", etiqueta: "Agenda", href: "/agenda", modulo: "agenda" },
  { clave: "instalaciones", etiqueta: "Instalaciones", href: "/instalaciones", modulo: "installations" },
  { clave: "mantenimientos", etiqueta: "Mantenimientos", href: "/mantenimientos", modulo: "maintenance" },
  { clave: "furgoneta", etiqueta: "Furgoneta", href: "/mi-furgoneta", modulo: "my_van" },
  { clave: "clientes", etiqueta: "Clientes", href: "/clientes", modulo: "customers" },
  { clave: "fichajes", etiqueta: "Fichajes", href: "/fichajes", modulo: "time_tracking" },
  { clave: "chat", etiqueta: "Chat", href: "/chat", modulo: "chat", aviso: "chat" },
];

/**
 * ¿Se le pone el menú del técnico? Al técnico puro: solo `installer`. Es el
 * complemento exacto de `usaMenuComercial` entre quienes son técnicos, así
 * que nunca salen los dos menús a la vez. Coincide con `esSoloTecnico` para
 * los roles conocidos (un rol desconocido junto a `installer` se queda con el
 * menú del comercial, como hasta hoy).
 */
export function usaMenuTecnico(roles: readonly string[]): boolean {
  return roles.includes("installer") && !usaMenuComercial(roles);
}

/** Entradas que ve el usuario, en el orden del menú. */
export function entradasMenuTecnico(ctx: ContextoModulos): EntradaMenuTecnico[] {
  return ENTRADAS_MENU_TECNICO.filter((e) => {
    const m = MODULES.find((x) => x.key === e.modulo);
    if (!m) return false;
    return moduloVisible(m, ctx);
  });
}

/** «Más»: el menú completo de siempre (los mismos módulos que el sidebar). */
export function menuCompletoTecnico(ctx: ContextoModulos): ModuleEntry[] {
  return modulosVisibles(MODULES, ctx);
}

export type MenuTactilElegido = "comercial" | "tecnico" | null;

/**
 * Qué menú táctil se monta (nunca los dos). Con «Visión apps» apagado, null:
 * el marco es el de siempre. El del técnico pide además `parte_tecnico`.
 */
export function menuTactilDe({
  asistente,
  parteTecnico,
  roles,
}: {
  asistente: boolean;
  parteTecnico: boolean;
  roles: readonly string[];
}): MenuTactilElegido {
  if (!asistente) return null;
  if (usaMenuComercial(roles)) return "comercial";
  if (parteTecnico && usaMenuTecnico(roles)) return "tecnico";
  return null;
}
