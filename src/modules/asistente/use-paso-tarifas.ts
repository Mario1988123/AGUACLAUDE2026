"use client";

import { useRef, useState, type RefObject } from "react";
import { guardarPaso2AsistenteAction } from "./paso-tarifas-actions";
import type { DatosPaso2, PropuestaPaso2 } from "./paso-tarifas-servidor";
import {
  claveTarifas,
  entradaPropuesta,
  estadoDesdePropuesta,
  motivoSoloLectura,
  planDeModalidad,
  queFaltaPaso2,
  validarTarifas,
  validezPorDefecto,
  type CampoTarifas,
  type EstadoTarifas,
} from "./paso-tarifas";

/** Huella de lo que dice el servidor: si cambia, manda el servidor (sección 8). */
function huellaServidor(t: DatosPaso2 | null): string {
  if (!t) return "";
  const p = t.propuesta;
  return `${p?.id ?? ""}|${p?.status ?? ""}|${claveTarifas(estadoDesdePropuesta(p))}`;
}

export type RefsPaso2 = Record<CampoTarifas, RefObject<HTMLDivElement | null>>;

/**
 * Estado del paso 2 «Tarifas». Se inicia con la propuesta del recorrido (la
 * que diga el servidor) y se vuelve a iniciar si el servidor trae otra cosa
 * (alguien siguió desde otra tablet). Lo elegido sin guardar se conserva
 * mientras el servidor no cambie.
 */
export function usePasoTarifas({
  tarifas,
  customerId,
  onGuardado,
}: {
  /** null cuando la página no está en el paso 2 (se conserva lo último). */
  tarifas: DatosPaso2 | null;
  customerId: string | null;
  onGuardado: () => void;
}) {
  const [datos, setDatos] = useState<DatosPaso2 | null>(tarifas);
  const [propuesta, setPropuesta] = useState<PropuestaPaso2 | null>(tarifas?.propuesta ?? null);
  const [estado, setEstado] = useState<EstadoTarifas>(() => estadoDesdePropuesta(tarifas?.propuesta ?? null));
  const [huella, setHuella] = useState(() => huellaServidor(tarifas));
  const [guardadoClave, setGuardadoClave] = useState<string | null>(() =>
    tarifas?.propuesta ? claveTarifas(estadoDesdePropuesta(tarifas.propuesta)) : null,
  );
  const [intentado, setIntentado] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Datos nuevos del servidor (cada vez que la página vuelve al paso 2).
  if (tarifas && tarifas !== datos) {
    setDatos(tarifas);
    const h = huellaServidor(tarifas);
    if (h !== huella) {
      const e = estadoDesdePropuesta(tarifas.propuesta);
      setHuella(h);
      setPropuesta(tarifas.propuesta);
      setEstado(e);
      setGuardadoClave(tarifas.propuesta ? claveTarifas(e) : null);
      setIntentado(false);
      setError(null);
    }
  }

  const refs: RefsPaso2 = {
    modalidad: useRef<HTMLDivElement>(null),
    duracion: useRef<HTMLDivElement>(null),
    equipos: useRef<HTMLDivElement>(null),
  };

  const soloLectura = propuesta ? motivoSoloLectura(propuesta) : null;
  const errores = validarTarifas(estado);
  const errorDe = (c: CampoTarifas) => (intentado ? (errores.find((e) => e.campo === c)?.texto ?? null) : null);
  const faltas = soloLectura ? [] : queFaltaPaso2(estado);
  const hecho = Boolean(propuesta && propuesta.lineas.length > 0 && guardadoClave !== null);

  function enfocar(c: CampoTarifas) {
    const el = refs[c].current;
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.focus({ preventScroll: true });
  }

  /**
   * Guarda al pulsar «Siguiente». Devuelve true si se puede avanzar. Sin
   * cambios desde lo guardado no vuelve a escribir.
   */
  async function guardar(): Promise<boolean> {
    if (soloLectura) return true;
    setIntentado(true);
    if (errores.length > 0) {
      enfocar(errores[0]!.campo);
      return false;
    }
    if (!customerId || !datos) {
      setError("Primero hay que guardar los datos del cliente (paso 1).");
      return false;
    }
    if (propuesta && claveTarifas(estado) === guardadoClave) return true;

    setGuardando(true);
    setError(null);
    try {
      const entrada = entradaPropuesta(estado, {
        customerId,
        validityUntil: propuesta ? propuesta.validity_until : validezPorDefecto(datos.diasValidez),
        notes: propuesta?.notes ?? "",
        multiDireccion: datos.multi?.multiDireccion ?? false,
      });
      const r = await guardarPaso2AsistenteAction({
        customerId,
        proposalId: propuesta?.id ?? null,
        propuesta: entrada,
      });
      if (!r.ok) {
        setError(r.error);
        return false;
      }
      setPropuesta({
        id: r.proposal_id,
        reference_code: propuesta?.reference_code ?? null,
        status: r.status,
        chosen_plan_type: planDeModalidad(estado.modalidad),
        chosen_duration_months: entrada.chosen_duration_months,
        validity_until: entrada.validity_until ?? null,
        notes: entrada.notes,
        lineas: estado.lineas,
      });
      setGuardadoClave(claveTarifas(estado));
      onGuardado();
      // Bajo el mínimo autorizado: queda esperando aprobación y no se avanza.
      return r.status !== "pending_approval";
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo conectar con el servidor.");
      return false;
    } finally {
      setGuardando(false);
    }
  }

  return {
    datos,
    propuesta,
    estado,
    setEstado,
    refs,
    soloLectura,
    errorDe,
    faltas,
    hecho,
    guardando,
    error,
    guardar,
  };
}
