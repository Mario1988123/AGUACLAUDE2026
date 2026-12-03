/**
 * Menú del comercial (fase 13, decisión 17.9 y respuestas de la sección 18 de
 * docs/DISENO_ASISTENTE_VENTA_MOVIL.md).
 *
 * Funciones puras: qué entradas tiene el menú, a quién se le cambia el marco
 * y qué entradas ve cada usuario. El interruptor «Visión apps» lo lee el
 * servidor y el «solo en táctil» lo decide el CSS (variante `tactil`).
 *
 * Cada entrada cuelga de un módulo del catálogo (`MODULES`) y pasa el MISMO
 * filtro que el menú clásico (`moduloVisible`): módulo apagado en la empresa,
 * override del usuario y roles permitidos. Si el módulo no existe en el
 * catálogo, la entrada no sale (falla cerrado).
 */

import { MODULES, type ModuleEntry } from "@/shared/lib/modules";
import { moduloVisible, modulosVisibles, type ContextoModulos } from "@/shared/lib/modulos-visibles";
import { RUTA_ASISTENTE_ALTA } from "./entradas";

export type IconoMenuComercial =
  | "nuevo"
  | "datos"
  | "referidos"
  | "calendario"
  | "mensajes"
  | "caja"
  | "panel"
  | "ajustes"
  | "midia"
  | "furgoneta";

export interface EntradaMenuComercial {
  clave: IconoMenuComercial;
  etiqueta: string;
  href: string;
  /** Módulo del catálogo que la gobierna; null = siempre (Ajustes → /perfil). */
  modulo: string | null;
  /** Clave del contador de avisos (mismas claves que los badges del sidebar). */
  aviso?: string;
}

/**
 * Orden del prototipo de Mario. «Base de datos» NO se pone (sección 18,
 * respuesta 5: no existe). Mi caja = wallet, Mi panel = puntos.
 */
export const ENTRADAS_MENU_COMERCIAL: readonly EntradaMenuComercial[] = [
  // El asistente da de alta cliente, propuesta y contrato: va con el módulo
  // de contratos (mismos roles que /contratos).
  { clave: "nuevo", etiqueta: "Nuevo contrato", href: RUTA_ASISTENTE_ALTA, modulo: "contracts" },
  { clave: "datos", etiqueta: "Mis datos", href: "/clientes", modulo: "customers" },
  { clave: "referidos", etiqueta: "Mis referidos", href: "/referidos", modulo: "referrals" },
  { clave: "calendario", etiqueta: "Mi calendario", href: "/agenda", modulo: "agenda" },
  { clave: "mensajes", etiqueta: "Mis mensajes", href: "/chat", modulo: "chat", aviso: "chat" },
  { clave: "caja", etiqueta: "Mi caja", href: "/wallet", modulo: "wallet" },
  { clave: "panel", etiqueta: "Mi panel", href: "/puntos", modulo: "points" },
  { clave: "ajustes", etiqueta: "Ajustes", href: "/perfil", modulo: null },
];

/**
 * Entradas de quien además instala (Superauditoría 2026-12-03, M3): el admin
 * o el comercial con trabajos de campo asignados ven «Mi día» y «Mi
 * furgoneta» en el menú táctil, justo detrás de «Nuevo contrato». «Mi
 * furgoneta» es un módulo solo de `installer`; aquí se da por el hecho de
 * instalar (la página enseña SU furgoneta o «No tienes furgoneta asignada»).
 * Un override `false` del admin sigue quitándolas.
 */
export const ENTRADAS_QUIEN_INSTALA: readonly EntradaMenuComercial[] = [
  { clave: "midia", etiqueta: "Mi día", href: "/mi-dia", modulo: "my_day" },
  { clave: "furgoneta", etiqueta: "Mi furgoneta", href: "/mi-furgoneta", modulo: "my_van" },
];

/**
 * ¿Se le cambia el marco a este usuario? A todos los que venden o gestionan
 * (comercial, teleoperador, admin, directores), decisión de Mario del
 * 2026-12-01: en tablet y móvil también admin y directores. Lo que no está en
 * las 8 entradas sigue a mano en «Más» (el menú completo de siempre).
 * El técnico puro (solo `installer`) mantiene su marco.
 */
export function usaMenuComercial(roles: readonly string[]): boolean {
  return roles.some((r) => r !== "installer");
}

/**
 * Entradas que ve el usuario, en el orden del menú. Con `instala` (tiene
 * trabajos de campo asignados) se añaden «Mi día» y «Mi furgoneta» (M3).
 */
export function entradasMenuComercial(
  ctx: ContextoModulos,
  opciones: { instala?: boolean } = {},
): EntradaMenuComercial[] {
  const base = ENTRADAS_MENU_COMERCIAL.filter((e) => {
    if (e.modulo === null) return true;
    const m = MODULES.find((x) => x.key === e.modulo);
    if (!m) return false;
    return moduloVisible(m, ctx);
  });
  if (!opciones.instala) return base;
  const extra = ENTRADAS_QUIEN_INSTALA.filter((e) => {
    const m = MODULES.find((x) => x.key === e.modulo);
    if (!m) return false;
    // Sin el filtro de roles (my_van es de installer), con el resto igual.
    return moduloVisible({ key: m.key, group: m.group, rolesAllowed: undefined }, ctx);
  });
  const i = base.findIndex((e) => e.clave === "nuevo");
  return [...base.slice(0, i + 1), ...extra, ...base.slice(i + 1)];
}

/** ¿Está activa la entrada para esta ruta? (misma regla que el sidebar). */
export function entradaActiva(href: string, pathname: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * «Más»: el menú completo de siempre. Son EXACTAMENTE los módulos del sidebar
 * clásico para el mismo contexto (mismo filtro compartido, roles y overrides).
 */
export function menuCompletoComercial(ctx: ContextoModulos): ModuleEntry[] {
  return modulosVisibles(MODULES, ctx);
}
