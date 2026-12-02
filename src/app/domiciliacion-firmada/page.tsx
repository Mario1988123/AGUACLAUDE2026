import type { Metadata } from "next";
import { AlertCircle, CheckCircle2 } from "lucide-react";

/**
 * Página pública de «gracias» tras firmar la autorización de domiciliación
 * en GoCardless (asistente AS, fase A2). El callback
 * `/api/gocardless/callback` guarda el mandato y redirige aquí con
 * `?gocardless=ok` o `?gocardless_error=<código>`. No lee ni enseña ningún
 * dato: el cliente que firma desde su móvil no tiene sesión en el CRM.
 * Ruta abierta en public-paths.ts.
 */

export const metadata: Metadata = {
  title: "Autorización de domiciliación",
  robots: { index: false, follow: false },
};

export default async function DomiciliacionFirmadaPage({
  searchParams,
}: {
  searchParams: Promise<{ gocardless?: string; gocardless_error?: string }>;
}) {
  const sp = await searchParams;
  const fallo = Boolean(sp.gocardless_error);
  return (
    <main className="marco-px marco-pt marco-pb [--marco-pad:1rem] flex min-h-dvh items-center justify-center bg-gray-50">
      <article className="w-full max-w-md rounded-2xl border bg-white p-6 text-center shadow-sm">
        {fallo ? (
          <>
            <AlertCircle aria-hidden className="mx-auto h-12 w-12 text-amber-600" />
            <h1 className="mt-3 text-xl font-bold text-gray-900">No hemos podido confirmar la autorización</h1>
            <p className="mt-2 text-[15px] leading-relaxed text-gray-700">
              Si has terminado los pasos en GoCardless, es posible que se haya guardado igualmente: la empresa
              lo comprobará. Si no, pídele que te envíe un enlace nuevo.
            </p>
          </>
        ) : (
          <>
            <CheckCircle2 aria-hidden className="mx-auto h-12 w-12 text-emerald-600" />
            <h1 className="mt-3 text-xl font-bold text-gray-900">Autorización firmada</h1>
            <p className="mt-2 text-[15px] leading-relaxed text-gray-700">
              Gracias. La autorización de domiciliación ha quedado registrada. Ya puedes cerrar esta página.
            </p>
          </>
        )}
      </article>
    </main>
  );
}
