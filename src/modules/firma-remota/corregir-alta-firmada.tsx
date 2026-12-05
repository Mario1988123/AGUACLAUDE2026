"use client";

import { useEffect, useState, useTransition } from "react";
import { corregirAltaFirmadaAction, datosParaCorregirAltaAction } from "./alta-actions";
import { ETIQUETA_CAMPO_CORRECCION, TIPOS_VIA, type CampoCorreccion, type DatosCorregibles } from "./alta";

/**
 * Corregir datos de un alta YA FIRMADA que la oficina aún no ha decidido
 * (Mario 2026-12-05). El documento firmado no cambia: la corrección queda en
 * la pista y como aviso para la oficina. Si se toca lo firmado (titular,
 * documento o IBAN), no se aplica: se ofrece anular y enviar de nuevo para
 * que vuelva a firmar.
 */

const CAMPO = "mt-1 h-12 w-full rounded-xl border border-border bg-background px-3 text-base";
const BOTON = "flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 text-base font-semibold disabled:opacity-50";

function Campo({
  id,
  etiqueta,
  valor,
  onCambio,
  inputMode,
}: {
  id: string;
  etiqueta: string;
  valor: string;
  onCambio: (v: string) => void;
  inputMode?: "text" | "numeric" | "tel";
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold text-foreground">
        {etiqueta}
      </label>
      <input id={id} value={valor} inputMode={inputMode} onChange={(e) => onCambio(e.target.value)} autoComplete="off" className={CAMPO} />
    </div>
  );
}

export function CorregirAltaFirmada({
  sobreId,
  onHecho,
  onAnularParaReenviar,
}: {
  sobreId: string;
  onHecho: () => void;
  onAnularParaReenviar: (motivo: string) => void;
}) {
  const [datos, setDatos] = useState<DatosCorregibles | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reenvio, setReenvio] = useState<CampoCorreccion[] | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let vivo = true;
    datosParaCorregirAltaAction({ sobre_id: sobreId }).then((r) => {
      if (!vivo) return;
      if (r.ok) setDatos(r.datos);
      else setError(r.error);
    });
    return () => {
      vivo = false;
    };
  }, [sobreId]);

  if (!datos) {
    return <p className="text-sm text-muted-foreground">{error ?? "Cargando datos…"}</p>;
  }
  const d = datos;
  const set = <K extends keyof DatosCorregibles>(k: K, v: DatosCorregibles[K]) => setDatos({ ...d, [k]: v });
  const setDir = (k: keyof DatosCorregibles["direccion"], v: string) => setDatos({ ...d, direccion: { ...d.direccion, [k]: v } });
  const empresa = d.party_kind === "company";

  function guardar() {
    setError(null);
    setReenvio(null);
    startTransition(async () => {
      const r = await corregirAltaFirmadaAction({ sobre_id: sobreId, datos: d });
      if (r.ok) {
        onHecho();
        return;
      }
      setError(r.error);
      if (r.requiere_reenvio) setReenvio((r.campos ?? []) as CampoCorreccion[]);
    });
  }

  return (
    <div className="space-y-3 rounded-xl border border-border bg-muted/30 p-3">
      <p className="text-sm text-muted-foreground">
        El teléfono y la dirección se corrigen sin tocar lo firmado (la oficina verá qué has cambiado). Si cambias el
        titular, su documento o el IBAN, el cliente tendrá que volver a firmar.
      </p>
      {empresa ? (
        <Campo id={`c-legal-${sobreId}`} etiqueta="Razón social" valor={d.legal_name} onCambio={(v) => set("legal_name", v)} />
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Campo id={`c-nombre-${sobreId}`} etiqueta="Nombre" valor={d.first_name} onCambio={(v) => set("first_name", v)} />
          <Campo id={`c-apellidos-${sobreId}`} etiqueta="Apellidos" valor={d.last_name} onCambio={(v) => set("last_name", v)} />
        </div>
      )}
      <Campo id={`c-doc-${sobreId}`} etiqueta={empresa ? "CIF" : "DNI o NIE"} valor={d.tax_id} onCambio={(v) => set("tax_id", v.toUpperCase())} />
      <Campo id={`c-tel-${sobreId}`} etiqueta="Teléfono" valor={d.phone} inputMode="tel" onCambio={(v) => set("phone", v)} />
      <div>
        <label htmlFor={`c-via-${sobreId}`} className="block text-sm font-semibold text-foreground">
          Tipo de vía
        </label>
        <select id={`c-via-${sobreId}`} value={d.direccion.street_type} onChange={(e) => setDir("street_type", e.target.value)} className={CAMPO}>
          {TIPOS_VIA.map((v) => (
            <option key={v} value={v}>
              {v.charAt(0).toUpperCase() + v.slice(1)}
            </option>
          ))}
        </select>
      </div>
      <Campo id={`c-calle-${sobreId}`} etiqueta="Calle" valor={d.direccion.street} onCambio={(v) => setDir("street", v)} />
      <div className="grid grid-cols-3 gap-2">
        <Campo id={`c-num-${sobreId}`} etiqueta="Número" valor={d.direccion.street_number} onCambio={(v) => setDir("street_number", v)} />
        <Campo id={`c-piso-${sobreId}`} etiqueta="Piso" valor={d.direccion.floor} onCambio={(v) => setDir("floor", v)} />
        <Campo id={`c-puerta-${sobreId}`} etiqueta="Puerta" valor={d.direccion.door} onCambio={(v) => setDir("door", v)} />
      </div>
      <Campo
        id={`c-cp-${sobreId}`}
        etiqueta="Código postal"
        valor={d.direccion.postal_code}
        inputMode="numeric"
        onCambio={(v) => setDir("postal_code", v.replace(/\D/g, "").slice(0, 5))}
      />
      <Campo id={`c-pob-${sobreId}`} etiqueta="Población" valor={d.direccion.city} onCambio={(v) => setDir("city", v)} />
      <Campo id={`c-prov-${sobreId}`} etiqueta="Provincia" valor={d.direccion.province} onCambio={(v) => setDir("province", v)} />
      <Campo id={`c-iban-${sobreId}`} etiqueta="IBAN nuevo (déjalo vacío para no cambiarlo)" valor={d.iban} onCambio={(v) => set("iban", v.toUpperCase())} />

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {reenvio && reenvio.length > 0 ? (
        <button
          type="button"
          onClick={() =>
            onAnularParaReenviar(`Corrección de lo firmado: ${reenvio.map((c) => ETIQUETA_CAMPO_CORRECCION[c]).join(", ")}`)
          }
          className={`${BOTON} w-full bg-destructive text-destructive-foreground`}
        >
          Anular y volver a enviar
        </button>
      ) : (
        <button type="button" disabled={pending} onClick={guardar} className={`${BOTON} w-full bg-primary text-primary-foreground`}>
          {pending ? "Guardando…" : "Guardar corrección"}
        </button>
      )}
    </div>
  );
}
