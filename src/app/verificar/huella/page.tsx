import type { Metadata } from "next";
import { CabeceraVerificar, MarcoVerificar } from "../_componentes/ficha-verificacion";
import { ComprobarHuella } from "../_componentes/comprobar-huella";

export const metadata: Metadata = { title: "Verificar documento firmado", robots: { index: false, follow: false } };

/** Verificación pública por huella, sin conocer el código del envío. */
export default function VerificarHuellaPage() {
  return (
    <MarcoVerificar>
      <CabeceraVerificar subtitulo="Por huella" />
      <ComprobarHuella />
      <p className="px-1 text-xs text-slate-500">
        Solo se muestran el código del envío, la fecha de firma, la huella y el estado del sello de tiempo. Nunca datos
        personales.
      </p>
    </MarcoVerificar>
  );
}
