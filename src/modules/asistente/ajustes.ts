/**
 * Interruptor «Visión apps» de la empresa (fase 0 del asistente AS,
 * docs/DISENO_ASISTENTE_VENTA_MOVIL.md, sección 17 punto 0).
 *
 * Se guarda en `company_settings.extra.vision_apps`:
 *   - "as"      → en tablet y móvil se usa el asistente nuevo.
 *   - "default" → todo como siempre (pantallas clásicas).
 *
 * Sin lista de usuarios: vale para toda la empresa. FALLA CERRADO: cualquier
 * valor ausente, raro o ilegible cuenta como "default".
 *
 * Funciones puras (sin acceso a BD) para poder probarlas; la lectura en
 * servidor está en `ajustes-servidor.ts`.
 */

export const VISIONES_APPS = ["as", "default"] as const;
export type VisionApps = (typeof VISIONES_APPS)[number];

export const VISION_APPS_POR_DEFECTO: VisionApps = "default";

export const ETIQUETA_VISION_APPS: Record<VisionApps, string> = {
  as: "AS",
  default: "Por defecto",
};

export function esVisionApps(v: unknown): v is VisionApps {
  return typeof v === "string" && (VISIONES_APPS as readonly string[]).includes(v);
}

/** Lee la visión del jsonb `extra`. Cualquier cosa que no sea "as" → "default". */
export function visionAppsDesdeExtra(extra: unknown): VisionApps {
  if (!extra || typeof extra !== "object" || Array.isArray(extra)) {
    return VISION_APPS_POR_DEFECTO;
  }
  const v = (extra as Record<string, unknown>).vision_apps;
  return esVisionApps(v) ? v : VISION_APPS_POR_DEFECTO;
}

/**
 * Devuelve el `extra` nuevo con la visión cambiada, SIN tocar el resto de
 * claves (avisos_desactivados, email_resend…). `extra` es un jsonb compartido.
 */
export function extraConVisionApps(extra: unknown, vision: VisionApps): Record<string, unknown> {
  const base =
    extra && typeof extra === "object" && !Array.isArray(extra)
      ? (extra as Record<string, unknown>)
      : {};
  return { ...base, vision_apps: vision };
}

/**
 * Interruptor «Varias direcciones» (fase 14, secciones 5.6, 10 y 17.2):
 * `company_settings.extra.multi_direccion`. ENCENDIDO por defecto en todas
 * las empresas (decisión de Mario, 2026-12-02); solo se apaga con el booleano
 * `false` explícito. Exige además «Visión apps» en AS (sin asistente no hay
 * dónde elegir direcciones). Un contrato con una sola dirección sigue igual.
 */
export function multiDireccionDesdeExtra(extra: unknown): boolean {
  if (visionAppsDesdeExtra(extra) !== "as") return false;
  return (extra as Record<string, unknown>).multi_direccion !== false;
}

/**
 * Interruptor «Parte nuevo del técnico» (docs/DISENO_INSTALACIONES_MOVIL.md,
 * sección 8.1): `company_settings.extra.parte_tecnico`. APAGADO por defecto:
 * solo cuenta el booleano `true` explícito, y exige además «Visión apps» en
 * AS. Sirve para retirar el parte nuevo sin apagar el asistente de venta.
 */
export function parteTecnicoDesdeExtra(extra: unknown): boolean {
  if (visionAppsDesdeExtra(extra) !== "as") return false;
  return (extra as Record<string, unknown>).parte_tecnico === true;
}
