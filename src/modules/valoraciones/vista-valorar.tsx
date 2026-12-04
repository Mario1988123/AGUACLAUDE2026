import { ShieldCheck } from "lucide-react";
import { ValorarCliente } from "./valorar-cliente";
import { estadoEnlace, puedeRecomendar, textoTrabajo } from "./logica";
import type { VistaValoracion } from "./servidor";

/** Cuerpo de /valorar/[token] (también lo usa la captura con datos de ejemplo). */
export function VistaValorar({ token, v }: { token: string; v: VistaValoracion | null }) {
  const estado = v ? estadoEnlace(v) : null;

  if (!v || estado === "caducada") {
    return (
      <Marco>
        <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-sm">
          <h1 className="text-xl font-bold text-rose-700">Enlace no válido</h1>
          <p className="mt-2 text-sm text-slate-600">Este enlace no existe o ha caducado. Si quieres contarnos algo, llámanos.</p>
          {v?.empresa_telefono && (
            <a href={`tel:${v.empresa_telefono}`} className="mt-4 inline-block font-bold text-sky-800 underline">
              {v.empresa_telefono}
            </a>
          )}
        </div>
      </Marco>
    );
  }

  const fecha = v.fecha_trabajo
    ? new Date(v.fecha_trabajo).toLocaleDateString("es-ES", { timeZone: "Europe/Madrid", day: "numeric", month: "long" })
    : null;

  return (
    <Marco>
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8">
        <div className="mb-5 flex items-center gap-3">
          {v.empresa_logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={v.empresa_logo} alt="" className="h-10 w-auto max-w-[8rem] object-contain" />
          ) : (
            <ShieldCheck className="h-6 w-6 text-emerald-600" aria-hidden="true" />
          )}
          <span className="text-sm font-semibold text-slate-600">{v.empresa}</span>
        </div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
          {v.cliente_nombre ? `Hola, ${v.cliente_nombre}` : "Hola"}
        </h1>
        <p className="mt-1.5 text-base text-slate-600">
          {estado === "respondida"
            ? "Ya tenemos tu valoración. ¡Gracias!"
            : `¿Qué tal fue ${textoTrabajo(v.tipo_trabajo)}${fecha ? ` del ${fecha}` : ""}?`}
        </p>
        <div className="mt-6">
          <ValorarCliente
            token={token}
            notaInicial={v.nota}
            googleUrl={v.google_resenas_url}
            puedeRecomendarInicial={puedeRecomendar(v)}
            telefonoEmpresa={v.empresa_telefono}
          />
        </div>
      </div>
      <p className="mt-4 text-center text-xs text-slate-500">
        Enlace personal de un solo uso. Tus datos solo los usa {v.empresa} para mejorar su servicio.
      </p>
    </Marco>
  );
}

function Marco({ children }: { children: React.ReactNode }) {
  return (
    <div className="marco-px marco-pt marco-pb [--marco-pad:1rem] min-h-dvh bg-slate-50 text-slate-900">
      <main className="mx-auto w-full max-w-md py-6">{children}</main>
    </div>
  );
}
