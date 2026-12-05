"use client";

import { useState, useTransition } from "react";
import { CheckCircle2, FileUp, XCircle } from "lucide-react";
import { compararHuella, normalizarHuella, type DocumentoVerificado } from "@/modules/firma-remota/verificacion";
import { verificarHuellaAction } from "@/modules/firma-remota/verificacion-actions";
import { FichaVerificacion } from "./ficha-verificacion";

/**
 * Comprueba un PDF o una huella. El PDF NUNCA sale del navegador: se calcula
 * su SHA-256 aquí (Web Crypto) y solo se compara la huella.
 *  - Con `esperadas` (página de un código): se compara en el navegador.
 *  - Sin ellas (/verificar/huella): se pregunta al servidor por la huella.
 */

async function sha256DeFichero(f: File): Promise<string> {
  const buf = await f.arrayBuffer();
  const dig = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(dig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

type Resultado =
  | { tipo: "local"; huella: string; coincide: "final" | "presentado" | null }
  | { tipo: "servidor"; huella: string; docs: Array<DocumentoVerificado & { coincide: "final" | "presentado" }> };

export function ComprobarHuella({
  esperadas,
}: {
  esperadas?: { final: string | null; presentado: string | null };
}) {
  const [texto, setTexto] = useState("");
  const [nombreFichero, setNombreFichero] = useState<string | null>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function comprobar(huellaEntrada: string) {
    setError(null);
    setResultado(null);
    const h = normalizarHuella(huellaEntrada);
    if (!h) {
      setError("La huella son 64 caracteres hexadecimales (0-9, a-f).");
      return;
    }
    if (esperadas) {
      setResultado({ tipo: "local", huella: h, coincide: compararHuella(h, esperadas) });
      return;
    }
    startTransition(async () => {
      const r = await verificarHuellaAction(h);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setResultado({ tipo: "servidor", huella: h, docs: r.resultados });
    });
  }

  async function alElegirFichero(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setNombreFichero(f.name);
    setError(null);
    try {
      const h = await sha256DeFichero(f);
      setTexto(h);
      comprobar(h);
    } catch {
      setError("No se ha podido leer el fichero.");
    }
  }

  return (
    <div className="space-y-4 rounded-2xl border bg-white p-4">
      <div>
        <h2 className="text-base font-bold text-slate-900">Comprobar un PDF</h2>
        <p className="mt-1 text-sm text-slate-600">
          Elige el PDF que te enviaron. Se calcula su huella en tu dispositivo: el fichero no se envía a ningún sitio.
        </p>
      </div>
      <label className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-3 text-base font-bold text-slate-900">
        <FileUp className="h-5 w-5" />
        {nombreFichero ? "Elegir otro PDF" : "Elegir el PDF"}
        <input type="file" accept="application/pdf,.pdf" className="sr-only" onChange={alElegirFichero} />
      </label>
      {nombreFichero && <p className="break-all text-xs text-slate-500">Fichero: {nombreFichero}</p>}

      <div>
        <label htmlFor="huella" className="block text-sm font-semibold text-slate-700">
          O pega la huella SHA-256
        </label>
        <div className="mt-1 flex flex-col gap-2 sm:flex-row">
          <input
            id="huella"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            inputMode="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="64 caracteres: 0-9 y a-f"
            className="h-12 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 font-mono text-base"
          />
          <button
            type="button"
            onClick={() => comprobar(texto)}
            disabled={pending}
            className="min-h-12 shrink-0 rounded-xl bg-emerald-700 px-4 text-base font-bold text-white disabled:opacity-50"
          >
            {pending ? "Comprobando…" : "Comprobar"}
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {resultado?.tipo === "local" &&
        (resultado.coincide ? (
          <div role="status" className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-base text-emerald-900">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
            <span>
              <strong>Coincide.</strong>{" "}
              {resultado.coincide === "final"
                ? "Es exactamente el documento firmado."
                : "Es el documento que se presentó para firmar (sin hoja de firma ni certificado)."}
            </span>
          </div>
        ) : (
          <NoCoincide />
        ))}

      {resultado?.tipo === "servidor" &&
        (resultado.docs.length === 0 ? (
          <NoCoincide />
        ) : (
          <div className="space-y-3">
            {resultado.docs.map((d, i) => (
              <FichaVerificacion key={`${d.codigo}-${i}`} doc={d} coincide={d.coincide} />
            ))}
          </div>
        ))}
    </div>
  );
}

function NoCoincide() {
  return (
    <div role="status" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-base text-red-900">
      <XCircle className="mt-0.5 h-5 w-5 shrink-0" />
      <span>
        <strong>No coincide.</strong> Este fichero no es ninguno de los documentos firmados que conocemos: puede haberse
        modificado o ser otro documento.
      </span>
    </div>
  );
}
