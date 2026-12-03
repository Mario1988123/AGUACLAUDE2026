/**
 * Devuelve la URL base del sitio (CRM) para construir enlaces absolutos en
 * emails, webhooks salientes, etc.
 *
 * Orden de prioridad:
 *  1) NEXT_PUBLIC_SITE_URL     (lo que el admin configura en Vercel)
 *  2) NEXT_PUBLIC_APP_URL      (nombre antiguo de la variable)
 *  3) VERCEL_URL               (URL preview de Vercel, ej. aguaclaude2026.vercel.app)
 *  4) http://localhost:3000    (dev)
 *
 * Protección: si la URL acaba siendo de Vercel preview (*.vercel.app), la
 * sustituimos por el dominio público del CRM. El cliente nunca debe llegar
 * a la URL preview porque Vercel le pide login.
 */
/** Dominio público del CRM (el que debe figurar en Supabase Auth). */
export const URL_CRM_PRODUCCION = "https://crm.hidromanager.es";

/**
 * Base para los enlaces de los correos de Supabase Auth (recuperar
 * contraseña). En local se queda en localhost; en cualquier otro sitio
 * (vercel.app, la app Capacitor) va al dominio del CRM, que es el que está en
 * la lista de redirecciones permitidas de Supabase. Auditoría 2026-12-03, I4.
 */
export function urlBaseCorreosAuth(origenActual: string): string {
  try {
    const host = new URL(origenActual).hostname;
    if (host === "localhost" || host === "127.0.0.1") return origenActual.replace(/\/+$/, "");
  } catch {
    /* origen raro: dominio del CRM */
  }
  return URL_CRM_PRODUCCION;
}

export function siteBaseUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "") ||
    "http://localhost:3000";

  // Sanea: si ha caído al preview de Vercel, devolver el dominio real.
  if (/\.vercel\.app$/i.test(new URL(raw).hostname)) {
    return URL_CRM_PRODUCCION;
  }
  return raw.replace(/\/+$/, ""); // sin trailing slash
}
