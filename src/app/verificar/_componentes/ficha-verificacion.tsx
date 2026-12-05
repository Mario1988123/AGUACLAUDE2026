import { CheckCircle2, Clock, ShieldCheck } from "lucide-react";
import { ESTADO_SELLO_LABEL, type DocumentoVerificado } from "@/modules/firma-remota/verificacion";

/** Componente sin estado: se usa en la página del código y en la búsqueda por huella. */

export function horaMadrid(iso: string): string {
  return new Date(iso).toLocaleString("es-ES", {
    timeZone: "Europe/Madrid",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function MarcoVerificar({ children }: { children: React.ReactNode }) {
  return (
    <div className="marco-pt marco-pb min-h-dvh bg-slate-50 pl-[var(--safe-left)] pr-[var(--safe-right)] [--marco-pad:1.25rem]">
      <div className="mx-auto w-full max-w-xl space-y-4 px-4">{children}</div>
    </div>
  );
}

export function CabeceraVerificar({ subtitulo }: { subtitulo: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border bg-white p-4">
      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
        <ShieldCheck className="h-6 w-6" />
      </div>
      <div className="min-w-0">
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{subtitulo}</div>
        <h1 className="text-lg font-bold text-slate-900">Verificar un documento firmado</h1>
      </div>
    </div>
  );
}

function Fila({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{etiqueta}</dt>
      <dd className="text-base text-slate-900">{children}</dd>
    </div>
  );
}

export function FichaVerificacion({
  doc,
  coincide,
  enlaceTsr,
}: {
  doc: DocumentoVerificado;
  coincide?: "final" | "presentado";
  enlaceTsr?: string | null;
}) {
  const sello = doc.sello;
  return (
    <div className="space-y-3 rounded-2xl border bg-white p-4">
      {coincide && (
        <div
          className={
            coincide === "final"
              ? "flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900"
              : "flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
          }
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {coincide === "final"
              ? "Coincide con el documento firmado (con su hoja de firma y certificado)."
              : "Coincide con el documento que se presentó para firmar, sin la hoja de firma ni el certificado."}
          </span>
        </div>
      )}
      <dl className="grid gap-3">
        <Fila etiqueta="Código del envío">
          <span className="font-mono font-semibold">{doc.codigo ?? "—"}</span>
        </Fila>
        <Fila etiqueta="Firmado el">{horaMadrid(doc.firmadoAt)} (hora de Madrid)</Fila>
        <Fila etiqueta="Huella SHA-256 del documento firmado">
          <span className="break-all font-mono text-xs">{doc.huellaFinal}</span>
        </Fila>
        <Fila etiqueta="Sello de tiempo">
          {sello.estado === "sellado" ? (
            <span className="flex items-start gap-1.5">
              <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-emerald-600" />
              <span>
                Sellado el {sello.selladoAt ? horaMadrid(sello.selladoAt) : "—"}
                {sello.tsa ? ` por ${sello.tsa}` : ""}
                {sello.numeroSerie ? ` · n.º de serie ${sello.numeroSerie}` : ""}
                {enlaceTsr && (
                  <>
                    {" · "}
                    <a href={enlaceTsr} className="font-semibold text-emerald-800 underline">
                      Descargar el sello (.tsr)
                    </a>
                  </>
                )}
              </span>
            </span>
          ) : (
            <span className="flex items-start gap-1.5 text-slate-700">
              <Clock className="mt-1 h-4 w-4 shrink-0" />
              {ESTADO_SELLO_LABEL[sello.estado]}
            </span>
          )}
        </Fila>
      </dl>
    </div>
  );
}
