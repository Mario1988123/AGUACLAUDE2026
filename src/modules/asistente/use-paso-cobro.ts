"use client";

import { useRef, useState } from "react";
import { cobrarPagoInicialAsistenteAction, domiciliarPagoInicialAsistenteAction } from "./paso-cobro-actions";
import type { DatosPaso5 } from "./paso-cobro-servidor";
import {
  aplicarDecision,
  decisionInicial,
  decisionesIniciales,
  entradaCobro,
  queFaltaPaso5,
  quiereDomiciliar,
  validarCobro,
  type CampoCobro,
  type Decision,
  type Decisiones,
} from "./paso-cobro";

/** Huella de lo que dice el servidor: si cambia, manda el servidor (sección 8). */
function huellaServidor(d: DatosPaso5 | null): string {
  if (!d) return "";
  return JSON.stringify([d.contrato?.id ?? null, d.terminada, d.pagos.map((p) => [p.id, p.status, p.moment, p.method])]);
}

/**
 * Estado del paso 5 «Pago inicial». La primera pulsación de «Terminar venta»
 * valida y pide confirmación (Un compromiso, una confirmación); la segunda
 * registra cada concepto, uno a uno, con la acción del clásico. Lo que ya se
 * registró no se repite al reintentar.
 */
export function usePasoCobro({
  cobro,
  customerId,
  onGuardado,
}: {
  /** null cuando la página no está en el paso 5 (se conserva lo último). */
  cobro: DatosPaso5 | null;
  customerId: string | null;
  onGuardado: () => void;
}) {
  const [datos, setDatos] = useState<DatosPaso5 | null>(cobro);
  const [huella, setHuella] = useState(() => huellaServidor(cobro));
  const [decisiones, setDecisionesBase] = useState<Decisiones>(() => decisionesIniciales(cobro?.pagos ?? []));
  const [hechos, setHechos] = useState<Set<string>>(() => new Set());
  const [erroresServidor, setErroresServidor] = useState<Record<string, string>>({});
  const [terminadaAqui, setTerminadaAqui] = useState(false);
  const [intentado, setIntentado] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const confirmacionRef = useRef<HTMLDivElement>(null);

  if (cobro && cobro !== datos) {
    setDatos(cobro);
    const h = huellaServidor(cobro);
    if (h !== huella) {
      setHuella(h);
      setDecisionesBase(decisionesIniciales(cobro.pagos));
      setHechos(new Set());
      setErroresServidor({});
      setIntentado(false);
      setConfirmando(false);
      if (!cobro.terminada) setTerminadaAqui(false);
    }
  }

  // Lo registrado aquí cuenta como gestionado aunque el servidor no haya releído aún.
  const pagos = (datos?.pagos ?? []).filter((p) => !hechos.has(p.id));
  const domiciliacionActiva = Boolean(datos?.domiciliacion.disponible);
  const errores = validarCobro(pagos, decisiones, domiciliacionActiva);
  const errorDe = (pagoId: string, c: CampoCobro) =>
    intentado ? (errores.find((e) => e.pagoId === pagoId && e.campo === c)?.texto ?? null) : null;
  const terminada = Boolean(datos?.contrato) && (terminadaAqui || Boolean(datos?.terminada));
  const faltas = datos?.contrato && !terminada ? queFaltaPaso5(pagos, decisiones, domiciliacionActiva) : [];

  function decidir(pagoId: string, cambio: Partial<Decision>) {
    setConfirmando(false);
    setDecisionesBase((d) => {
      const pago = datos?.pagos.find((p) => p.id === pagoId);
      const actual = d[pagoId] ?? (pago ? decisionInicial(pago) : { cuando: null, metodo: null });
      return { ...d, [pagoId]: aplicarDecision(actual, cambio) };
    });
  }

  function enfocar(pagoId: string, c: CampoCobro) {
    const el = document.getElementById(`pc-${c}-${pagoId}`);
    el?.focus?.();
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  /**
   * «Terminar venta». «pide»: no se mandó nada (falta algo o se pide
   * confirmación); «fallo»: algún concepto no se registró; «hecho»: terminada.
   */
  async function terminar(): Promise<"pide" | "fallo" | "hecho"> {
    if (terminada) return "hecho";
    if (!datos?.contrato || !customerId) return "pide";
    setIntentado(true);
    if (errores.length > 0) {
      setConfirmando(false);
      enfocar(errores[0]!.pagoId, errores[0]!.campo);
      return "pide";
    }
    if (!confirmando) {
      setConfirmando(true);
      requestAnimationFrame(() => {
        confirmacionRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
        confirmacionRef.current?.focus();
      });
      return "pide";
    }

    setGuardando(true);
    setErroresServidor({});
    const fallos: Record<string, string> = {};
    const nuevos = new Set(hechos);
    try {
      for (const p of pagos) {
        const d = decisiones[p.id] ?? decisionInicial(p);
        const domiciliar = quiereDomiciliar(p, d);
        const entrada = domiciliar ? null : entradaCobro(p, d);
        if (!domiciliar && !entrada) continue;
        try {
          const base = { customerId, contractId: datos.contrato.id, paymentId: p.id };
          const r = domiciliar
            ? await domiciliarPagoInicialAsistenteAction(base)
            : await cobrarPagoInicialAsistenteAction({ ...base, entrada: entrada! });
          if (r.ok) nuevos.add(p.id);
          else fallos[p.id] = r.error;
        } catch (e) {
          fallos[p.id] = e instanceof Error ? e.message : "No se pudo conectar con el servidor.";
        }
      }
    } finally {
      setHechos(nuevos);
      setErroresServidor(fallos);
      setConfirmando(false);
      setGuardando(false);
    }
    if (nuevos.size > hechos.size) onGuardado();
    if (Object.keys(fallos).length > 0) return "fallo";
    setTerminadaAqui(true);
    return "hecho";
  }

  return {
    datos,
    decisiones,
    decidir,
    registrados: hechos,
    errorDe,
    erroresServidor,
    faltas,
    terminada,
    hecho: terminada,
    confirmando,
    cancelarConfirmacion: () => setConfirmando(false),
    confirmacionRef,
    guardando,
    terminar,
  };
}
