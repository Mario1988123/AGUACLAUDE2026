"use client";

import { useState, useTransition } from "react";
import { ExternalLink, Heart, Star, UserPlus } from "lucide-react";
import { etiquetaNota } from "./logica";
import { marcarResenaPulsadaAction, recomendarAmigoAction, responderValoracionAction } from "./publico-actions";

interface Props {
  token: string;
  /** Ya respondida al cargar la página. */
  notaInicial: number | null;
  googleUrl: string | null;
  puedeRecomendarInicial: boolean;
  telefonoEmpresa: string | null;
}

/**
 * Formulario público de valoración (B3/B4). Sin sesión: todo pasa por el
 * token. Botones grandes (móvil primero) y una sola respuesta.
 */
export function ValorarCliente({ token, notaInicial, googleUrl, puedeRecomendarInicial, telefonoEmpresa }: Props) {
  const [pending, startTransition] = useTransition();
  const [nota, setNota] = useState<number | null>(notaInicial);
  const [enviada, setEnviada] = useState(notaInicial != null);
  const [comentario, setComentario] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [puedeRecomendar, setPuedeRecomendar] = useState(puedeRecomendarInicial);

  const positiva = nota != null && nota >= 4;

  function enviar() {
    if (nota == null) {
      setError("Elige una nota del 1 al 5");
      return;
    }
    setError(null);
    startTransition(async () => {
      const r = await responderValoracionAction({ token, nota, comentario });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setEnviada(true);
      setPuedeRecomendar(r.positiva);
    });
  }

  if (!enviada) {
    return (
      <div className="space-y-5">
        <fieldset>
          <legend className="text-base font-semibold">¿Qué nota le pones?</legend>
          <div className="mt-3 grid grid-cols-5 gap-2" role="radiogroup" aria-label="Nota del 1 al 5">
            {[1, 2, 3, 4, 5].map((n) => {
              const activa = nota != null && n <= nota;
              return (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={nota === n}
                  aria-label={`${n} de 5: ${etiquetaNota(n)}`}
                  onClick={() => setNota(n)}
                  className={`flex aspect-square min-h-14 flex-col items-center justify-center rounded-2xl border-2 transition-colors active:scale-[0.97] ${
                    activa ? "border-amber-400 bg-amber-50" : "border-slate-200 bg-white hover:border-slate-300"
                  }`}
                >
                  <Star
                    className={`h-7 w-7 ${activa ? "fill-amber-400 text-amber-500" : "text-slate-300"}`}
                    aria-hidden="true"
                  />
                  <span className="mt-0.5 text-xs font-semibold text-slate-600">{n}</span>
                </button>
              );
            })}
          </div>
          <p className="mt-2 h-5 text-center text-sm font-medium text-slate-700" aria-live="polite">
            {nota != null ? etiquetaNota(nota) : ""}
          </p>
        </fieldset>

        <div>
          <label htmlFor="comentario" className="text-sm font-semibold">
            {nota != null && nota <= 2 ? "¿Qué falló? Te llamaremos para arreglarlo" : "¿Algo que quieras contarnos? (opcional)"}
          </label>
          <textarea
            id="comentario"
            value={comentario}
            onChange={(e) => setComentario(e.target.value)}
            maxLength={2000}
            rows={3}
            className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-200"
          />
        </div>

        {error && (
          <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={enviar}
          disabled={pending}
          className="flex min-h-12 w-full items-center justify-center rounded-xl bg-sky-800 px-4 text-base font-bold text-white hover:bg-sky-900 disabled:opacity-60"
        >
          {pending ? "Enviando…" : "Enviar valoración"}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-center">
        <Heart className="mx-auto h-6 w-6 text-emerald-600" aria-hidden="true" />
        <p className="mt-1 font-bold text-emerald-900">¡Gracias por tu valoración!</p>
        <p className="text-sm text-emerald-800">
          {positiva
            ? "Nos alegra mucho que haya ido bien."
            : "Sentimos que no haya ido como esperabas. Te llamaremos para arreglarlo."}
        </p>
        {!positiva && telefonoEmpresa && (
          <a href={`tel:${telefonoEmpresa}`} className="mt-2 inline-block text-sm font-bold text-emerald-900 underline">
            O llámanos tú: {telefonoEmpresa}
          </a>
        )}
      </div>

      {positiva && googleUrl && (
        <a
          href={googleUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => {
            void marcarResenaPulsadaAction(token);
          }}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-slate-300 bg-white px-4 text-base font-bold text-slate-900 hover:border-slate-400"
        >
          Déjanos una reseña en Google
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
        </a>
      )}

      {positiva && puedeRecomendar && <Recomendar token={token} onAgotado={() => setPuedeRecomendar(false)} />}
    </div>
  );
}

function Recomendar({ token, onAgotado }: { token: string; onAgotado: () => void }) {
  const [pending, startTransition] = useTransition();
  const [nombre, setNombre] = useState("");
  const [telefono, setTelefono] = useState("");
  const [acepta, setAcepta] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<string | null>(null);

  function enviar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const r = await recomendarAmigoAction({ token, nombre, telefono, acepta });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setHecho(r.duplicado ? `Ya teníamos a ${nombre}. ¡Gracias igualmente!` : `¡Gracias! Llamaremos a ${nombre} pronto.`);
      setNombre("");
      setTelefono("");
      setAcepta(false);
      if (r.quedan <= 0) onAgotado();
    });
  }

  return (
    <form onSubmit={enviar} className="space-y-3 rounded-2xl border border-sky-200 bg-sky-50 p-4">
      <div className="flex items-center gap-2">
        <UserPlus className="h-5 w-5 text-sky-800" aria-hidden="true" />
        <h2 className="text-base font-bold text-sky-950">Recomienda a un amigo</h2>
      </div>
      <p className="text-sm text-sky-900">¿Conoces a alguien a quien le vendría bien? Déjanos su nombre y su teléfono y le llamamos.</p>
      {hecho && (
        <p role="status" className="rounded-lg bg-white px-3 py-2 text-sm font-medium text-emerald-800">
          {hecho}
        </p>
      )}
      <div>
        <label htmlFor="amigo-nombre" className="text-sm font-semibold">
          Nombre
        </label>
        <input
          id="amigo-nombre"
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
          autoComplete="off"
          maxLength={120}
          className="mt-1 h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base"
        />
      </div>
      <div>
        <label htmlFor="amigo-telefono" className="text-sm font-semibold">
          Teléfono
        </label>
        <input
          id="amigo-telefono"
          type="tel"
          inputMode="tel"
          value={telefono}
          onChange={(e) => setTelefono(e.target.value)}
          autoComplete="off"
          maxLength={30}
          placeholder="600 123 456"
          className="mt-1 h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base"
        />
      </div>
      <label className="flex cursor-pointer items-start gap-3 text-sm text-slate-800">
        <input
          type="checkbox"
          checked={acepta}
          onChange={(e) => setAcepta(e.target.checked)}
          className="mt-0.5 h-5 w-5 shrink-0 accent-sky-800"
        />
        <span>Mi amigo sabe que le vais a llamar y está de acuerdo.</span>
      </label>
      {error && (
        <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="flex min-h-12 w-full items-center justify-center rounded-xl bg-sky-800 px-4 text-base font-bold text-white hover:bg-sky-900 disabled:opacity-60"
      >
        {pending ? "Enviando…" : "Enviar recomendación"}
      </button>
    </form>
  );
}
