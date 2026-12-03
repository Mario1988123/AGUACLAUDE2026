import type { NextConfig } from "next";
import withSerwistInit from "@serwist/next";

const withSerwist = withSerwistInit({
  swSrc: "src/app/sw.ts",
  swDest: "public/sw.js",
  cacheOnNavigation: true,
  reloadOnOnline: true,
  // DESACTIVADO 2026-06-13: el SW (cacheOnNavigation) cacheaba navegaciones y
  // servía listas/páginas viejas tras mutaciones → borrar/desactivar parecía
  // "no se actualiza". Confirmado en incógnito (sin SW funciona perfecto).
  // Lo apagamos del todo; public/sw.js es ahora un kill-switch que desinstala
  // el SW antiguo y limpia la caché en todos los navegadores. (Pausa también
  // las push; reversible con un SW mínimo solo-push si se quiere.)
  disable: true,
});

/** Host del proyecto de Supabase (sale de la URL pública; si falta, el de producción). */
const HOST_SUPABASE = (() => {
  try {
    const h = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname;
    if (h.endsWith(".supabase.co")) return h;
  } catch {
    /* sin variable: el de producción */
  }
  return "pkgvzwunazzkstlfubnq.supabase.co";
})();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  typedRoutes: true,
  // satori (HTML→SVG) y sharp (SVG→PNG) generan la ficha técnica IAGUA. Se
  // marcan como externos para no romper su bundling (sharp es nativo; satori
  // lleva wasm). Y empaquetamos las fuentes Poppins + el asset del hero en la
  // función del endpoint de la ficha (si no, en Vercel faltan en runtime).
  serverExternalPackages: ["satori", "sharp"],
  outputFileTracingIncludes: {
    "/api/pdf/product-datasheet/[id]": [
      "./src/modules/products/fonts/**",
      "./src/modules/products/assets/**",
    ],
  },
  // El default de Next es 1 MB para Server Actions. Subimos a 10 MB porque
  // recibimos firmas (PNG base64), DNIs y fotos del wizard de instalación/
  // pruebas gratuitas y se reventaba con "Body exceeded 1 MB limit".
  // Las fotos grandes ya usan FormData + Storage directo (no llegan aquí),
  // pero firmas pad + DNI base64 suman.
  experimental: {
    serverActions: {
      bodySizeLimit: "10mb",
    },
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        // Solo el proyecto propio (auditoría 2026-12-03, M7): con el comodín
        // el optimizador de imágenes aceptaba fotos de cualquier proyecto de
        // Supabase y el gasto corría de nuestra cuenta.
        hostname: HOST_SUPABASE,
        pathname: "/storage/v1/object/**",
      },
    ],
    formats: ["image/avif", "image/webp"],
  },
  // Headers de seguridad (decisión 2026-05-20)
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          // SAMEORIGIN (no DENY) para permitir el iframe del PDF preview
          // del propio CRM en modales. Sigue bloqueando clickjacking de
          // sitios externos. Cambio 2026-06-02.
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value:
              "geolocation=(self), camera=(self), microphone=(self), payment=(), usb=()",
          },
        ],
      },
      // Propuesta de captación (docs/DISENO_PROPUESTA_CAPTACION.md §5.7): fuera
      // de los buscadores (el PDF no puede llevar <meta>), sin referente hacia
      // wa.me ni la política de privacidad, y sin caché compartida. Va después
      // de la regla general: la última gana para la misma cabecera.
      {
        source: "/p/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "private, no-store" },
        ],
      },
    ];
  },
};

export default withSerwist(nextConfig);
