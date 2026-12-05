import type { Metadata, Route } from "next";
import Link from "next/link";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { verificarPorCodigo } from "@/modules/firma-remota/verificacion-servidor";
import { normalizarCodigoSobre } from "@/modules/firma-remota/verificacion";
import { CabeceraVerificar, FichaVerificacion, MarcoVerificar } from "../_componentes/ficha-verificacion";
import { ComprobarHuella } from "../_componentes/comprobar-huella";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Verificar documento firmado", robots: { index: false, follow: false } };

/**
 * Verificación PÚBLICA de un documento firmado a distancia (fase 3). Sin
 * datos personales: código, fecha de firma, huella y estado del sello.
 * El enlace va impreso en el certificado de evidencias.
 */
export default async function VerificarCodigoPage({ params }: { params: Promise<{ codigo: string }> }) {
  const { codigo: crudo } = await params;
  const codigo = normalizarCodigoSobre(crudo);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const docs = codigo ? await verificarPorCodigo(admin, codigo) : [];

  return (
    <MarcoVerificar>
      <CabeceraVerificar subtitulo={codigo ? `Envío ${codigo}` : "Verificación"} />
      {docs.length === 0 ? (
        <div className="rounded-2xl border bg-white p-4 text-base text-slate-700">
          No hay ningún documento firmado con ese código. Revisa que esté bien escrito (por ejemplo,{" "}
          <span className="font-mono">FR-2026-ABC234</span>) o{" "}
          <Link href={"/verificar/huella" as Route} className="font-semibold text-emerald-800 underline">
            comprueba el PDF por su huella
          </Link>
          .
        </div>
      ) : (
        docs.map((d) => (
          <div key={d.huellaFinal} className="space-y-4">
            <FichaVerificacion
              doc={d}
              enlaceTsr={
                d.sello.estado === "sellado" && d.codigo
                  ? `/verificar/${encodeURIComponent(d.codigo)}/sello?huella=${d.huellaFinal}`
                  : null
              }
            />
            <ComprobarHuella esperadas={{ final: d.huellaFinal, presentado: d.huellaPresentado }} />
          </div>
        ))
      )}
      <p className="px-1 text-xs text-slate-500">
        La huella SHA-256 identifica el fichero: si se cambia un solo carácter del PDF, la huella deja de coincidir. El
        sello de tiempo lo emite un servicio gratuito y no cualificado; se puede validar con OpenSSL (
        <span className="font-mono">openssl ts -verify</span>).
      </p>
    </MarcoVerificar>
  );
}
