"use client";

import { useEffect, useState, useTransition } from "react";
import { corregirAltaFirmadaAction, datosParaCorregirAltaAction } from "./alta-actions";
import {
  ETIQUETA_CAMPO_CORRECCION,
  TIPOS_VIA,
  camposCorregidos,
  cambiaTitular,
  type CampoCorreccion,
  type DatosCorregibles,
} from "./alta";

/**
 * Corregir datos de un alta YA FIRMADA que la oficina aún no ha decidido
 * (Mario 2026-12-05: «Decidir si tiene que volver a firmar. Si no, lo corrige
 * y ya, porque a veces puede haber fallos insignificantes. Si cambia el
 * titular, sí hay que cambiarlo»). Se puede corregir todo; quien corrige
 * elige con un interruptor si el cliente vuelve a firmar. Sin volver a
 * firmar, el documento firmado no cambia y la corrección queda en la pista y
 * como aviso para la oficina. Volviendo a firmar: anular y enviar de nuevo,
 * con el envío nuevo ya relleno. Si cambia el titular es obligatorio (el
 * servidor lo impone también, y con el IBAN si el mandato SEPA ya está firmado).
 */

/** Lo que se rellena en el envío nuevo al anular para volver a firmar. */
export interface RellenoReenvio {
  nombre: string;
  telefono: string;
  tipo: "individual" | "company";
}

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
  esPrueba = false,
  onHecho,
  onAnularParaReenviar,
}: {
  sobreId: string;
  /** Prueba gratuita: no lleva cuenta bancaria (sin campo IBAN). */
  esPrueba?: boolean;
  onHecho: () => void;
  onAnularParaReenviar: (motivo: string, relleno: RellenoReenvio) => void;
}) {
  const [original, setOriginal] = useState<DatosCorregibles | null>(null);
  const [datos, setDatos] = useState<DatosCorregibles | null>(null);
  const [volverAFirmar, setVolverAFirmar] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reenvio, setReenvio] = useState<CampoCorreccion[] | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let vivo = true;
    datosParaCorregirAltaAction({ sobre_id: sobreId }).then((r) => {
      if (!vivo) return;
      if (r.ok) {
        setOriginal(r.datos);
        setDatos(r.datos);
      } else setError(r.error);
    });
    return () => {
      vivo = false;
    };
  }, [sobreId]);

  if (!datos || !original) {
    return <p className="text-sm text-muted-foreground">{error ?? "Cargando datos…"}</p>;
  }
  const d = datos;
  const cambio = (nuevos: DatosCorregibles) => {
    setDatos(nuevos);
    setReenvio(null);
    setError(null);
  };
  const set = <K extends keyof DatosCorregibles>(k: K, v: DatosCorregibles[K]) => cambio({ ...d, [k]: v });
  const setDir = (k: keyof DatosCorregibles["direccion"], v: string) => cambio({ ...d, direccion: { ...d.direccion, [k]: v } });
  const empresa = d.party_kind === "company";
  const campos = camposCorregidos(original, d);
  const titular = cambiaTitular(campos);
  // Titular cambiado: volver a firmar es obligatorio (sin opción).
  const firmaDeNuevo = titular.length > 0 || volverAFirmar;
  const relleno: RellenoReenvio = {
    nombre: empresa ? d.legal_name.trim() : `${d.first_name} ${d.last_name}`.trim(),
    telefono: d.phone,
    tipo: d.party_kind,
  };
  const motivo = (cs: readonly CampoCorreccion[]) =>
    `Corrección para volver a firmar: ${(cs.length ? cs : campos).map((c) => ETIQUETA_CAMPO_CORRECCION[c]).join(", ") || "datos"}`;

  function guardar() {
    setError(null);
    setReenvio(null);
    if (campos.length === 0) {
      setError("No has cambiado ningún dato.");
      return;
    }
    if (firmaDeNuevo) {
      // Nada se aplica: se anula y se envía de nuevo con los datos corregidos.
      onAnularParaReenviar(motivo(titular), relleno);
      return;
    }
    startTransition(async () => {
      const r = await corregirAltaFirmadaAction({ sobre_id: sobreId, datos: d, volver_a_firmar: false });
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
        Puedes corregir cualquier dato. Tú decides si el cliente tiene que volver a firmar; si no, se corrige y la
        oficina verá qué has cambiado (el documento firmado no cambia). Si cambias el titular, tendrá que volver a firmar.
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
      {!esPrueba && (
        <Campo
          id={`c-iban-${sobreId}`}
          etiqueta="IBAN nuevo (déjalo vacío para no cambiarlo)"
          valor={d.iban}
          onCambio={(v) => set("iban", v.toUpperCase())}
        />
      )}

      <label className="flex min-h-12 items-start gap-3 rounded-xl border border-border bg-background p-3 text-sm">
        <input
          type="checkbox"
          role="switch"
          aria-checked={firmaDeNuevo}
          checked={firmaDeNuevo}
          disabled={titular.length > 0}
          onChange={(e) => {
            setVolverAFirmar(e.target.checked);
            setReenvio(null);
          }}
          className="mt-0.5 h-5 w-5 shrink-0"
        />
        <span>
          <span className="block font-semibold text-foreground">El cliente tiene que volver a firmar</span>
          <span className="block text-muted-foreground">
            {titular.length > 0
              ? `Obligatorio: cambia el titular (${titular.map((c) => ETIQUETA_CAMPO_CORRECCION[c]).join(", ")}).`
              : "Déjalo apagado para fallos sin importancia: se corrige y ya."}
          </span>
        </span>
      </label>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {reenvio && reenvio.length > 0 ? (
        <button
          type="button"
          onClick={() => onAnularParaReenviar(motivo(reenvio), relleno)}
          className={`${BOTON} w-full bg-destructive text-destructive-foreground`}
        >
          Anular y volver a enviar
        </button>
      ) : (
        <button
          type="button"
          disabled={pending}
          onClick={guardar}
          className={`${BOTON} w-full ${firmaDeNuevo ? "bg-destructive text-destructive-foreground" : "bg-primary text-primary-foreground"}`}
        >
          {pending ? "Guardando…" : firmaDeNuevo ? "Anular y volver a enviar" : "Guardar corrección"}
        </button>
      )}
    </div>
  );
}
