/**
 * Rutas que el middleware deja pasar SIN sesión (solo afecta a GET; los POST
 * nunca se redirigen al login, ver middleware.ts).
 *
 * Fichero aparte para poder probarlo sin montar el middleware de Next.
 */

// Rutas públicas (solo aplica a GET):
//  · /login + recuperación de contraseña
//  · /api/health para uptime checks
//  · /m/[token] — confirmación pública de mantenimiento por cliente
//  · /i/[token] — confirmación pública de instalación por cliente
//  · /firmar-contrato — firma remota de contrato
export const PUBLIC_PATHS: readonly string[] = [
  "/login",
  "/recuperar-password",
  "/restablecer-password",
  "/api/health",
  "/m/",
  "/i/",
  "/firmar-contrato",
  "/baja", // baja de comunicaciones comerciales (link en emails de campaña)
  // Enlaces que la empresa manda al cliente (auditoría 2026-10-01 I19: hasta
  // ahora redirigían al login del CRM). Todas validan un token de
  // product_public_shares / contract_remote_signatures (caducidad y
  // revocación) ANTES de leer nada; ninguna enseña datos sin token válido.
  // Van con barra final para no abrir rutas hermanas por prefijo.
  "/catalogo/", //            /catalogo/[token]  (página del catálogo)
  "/datasheet/", //           /datasheet/[token] y /datasheet/[token]/pdf
  "/api/pdf/catalog-v2/", //  /api/pdf/catalog-v2/[token] (PDF del catálogo)
  "/api/pdf/contract/public/", // PDF del contrato desde la firma remota
  "/api/webhooks/", // webhooks externos (Resend, GoCardless) verifican su propia firma
  "/api/track/", // tracking de aperturas/clics SMTP (pixel + redirect)
  // Crons de Vercel: llegan sin cookie de sesión, así que el middleware los
  // redirigía a /login con un 307 y el handler NUNCA llegaba a ejecutarse
  // (cron_runs vacía, VeriFactu sin enviar, recordatorios sin salir).
  // No abre ningún agujero: cada ruta empieza por verifyCronAuth(), que exige
  // el CRON_SECRET y es fail-closed si la variable no está definida.
  "/api/cron/",
  // Portal de clientes: solo la pantalla de entrada y la salida son públicas.
  // El resto de /portal exige sesión de cliente (requireSesionPortal).
  "/portal/entrar",
  "/portal/salir",
  // Política de privacidad: la exigen App Store y Google Play sin sesión.
  "/privacidad",
  // Propuesta de captación por WhatsApp: /p/[codigo], /p/[codigo]/pdf y la
  // imagen de vista previa /p/og/[empresa]. La credencial es el código (60
  // bits) y la página comprueba caducidad y revocación antes de enseñar nada.
  "/p/",
  // Firma de la autorización de domiciliación en GoCardless (asistente AS,
  // A2): el cliente firma desde SU móvil, sin sesión. El callback solo
  // completa el flujo si el `session_token` (48 hex aleatorios, guardado en
  // gocardless_redirect_flows) coincide; sin él, error y nada más. Antes
  // exigía sesión y el mandato solo se recuperaba con «Sincronizar».
  // La página de «gracias» no lee ningún dato.
  "/api/gocardless/callback",
  "/domiciliacion-firmada",
  // Valoración del servicio (B3/B4): /valorar/[token]. La credencial es el
  // token (24 bytes aleatorios, 192 bits) de la tabla `valoraciones`; con
  // plazo de 30 días y una sola respuesta. Sin token válido no enseña nada.
  "/valorar/",
  // Verificación pública de documentos firmados a distancia (fase 3):
  // /verificar/[codigo], /verificar/[codigo]/sello (.tsr) y /verificar/huella.
  // Solo enseñan código, fecha de firma, huellas y estado del sello de
  // tiempo; nunca datos personales. Con barra final: NO abre /verificar-acceso.
  "/verificar/",
];

/** ¿Se puede abrir esta ruta sin sesión? Comparación por prefijo. */
export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname.startsWith(p));
}
