"use client";

import { useRef, useState, type RefObject } from "react";
import { guardarPaso3AsistenteAction } from "./paso-pago-actions";
import type { DatosPaso3 } from "./paso-pago-servidor";
import {
  entradaCuenta,
  estadoIban,
  estadoInicialPago,
  ibanLimpio,
  ibanObligatorio,
  queFaltaPaso3,
  vaAGuardar,
  validarPago,
  type CampoPago,
  type CuentaPago,
  type EstadoPago,
} from "./paso-pago";

/** Huella de lo que dice el servidor: si cambia, manda el servidor (sección 8). */
function huellaServidor(d: DatosPaso3 | null): string {
  if (!d) return "";
  return `${d.cuenta?.id ?? ""}|${d.totalCuentas}|${d.plan ?? ""}`;
}

export type RefsPaso3 = Record<CampoPago, RefObject<HTMLInputElement | null>>;

/**
 * Estado del paso 3 «Datos de pago». Se inicia con la cuenta principal del
 * cliente (si la tiene, «Usar esta cuenta») y se vuelve a iniciar si el
 * servidor trae otra cosa. Lo escrito sin guardar se conserva mientras el
 * servidor no cambie.
 */
export function usePasoPago({
  pago,
  titularDefecto,
  customerId,
  onGuardado,
}: {
  /** null cuando la página no está en el paso 3 (se conserva lo último). */
  pago: DatosPaso3 | null;
  titularDefecto: string;
  customerId: string | null;
  onGuardado: () => void;
}) {
  const [datos, setDatos] = useState<DatosPaso3 | null>(pago);
  const [cuenta, setCuenta] = useState<CuentaPago | null>(pago?.cuenta ?? null);
  const [totalCuentas, setTotalCuentas] = useState(pago?.totalCuentas ?? 0);
  const [estado, setEstado] = useState<EstadoPago>(() => estadoInicialPago(pago?.cuenta ?? null, titularDefecto));
  const [huella, setHuella] = useState(() => huellaServidor(pago));
  const [intentado, setIntentado] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Datos nuevos del servidor (cada vez que la página vuelve al paso 3).
  if (pago && pago !== datos) {
    setDatos(pago);
    const h = huellaServidor(pago);
    if (h !== huella) {
      setHuella(h);
      setCuenta(pago.cuenta);
      setTotalCuentas(pago.totalCuentas);
      setEstado(estadoInicialPago(pago.cuenta, titularDefecto));
      setIntentado(false);
      setError(null);
    }
  }

  const refs: RefsPaso3 = {
    iban: useRef<HTMLInputElement>(null),
    titular: useRef<HTMLInputElement>(null),
  };

  const obligatorio = ibanObligatorio(datos?.plan);
  const errores = validarPago(estado, cuenta, obligatorio);
  const errorDe = (c: CampoPago) => (intentado ? (errores.find((e) => e.campo === c)?.texto ?? null) : null);
  const faltas = datos ? queFaltaPaso3(estado, cuenta, obligatorio) : [];
  const hecho = Boolean(cuenta) || (Boolean(datos) && !obligatorio);

  function enfocar(c: CampoPago) {
    const el = refs[c].current;
    el?.focus();
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  /**
   * Guarda al pulsar «Siguiente». Devuelve true si se puede avanzar. Con la
   * cuenta de siempre elegida, o al contado sin IBAN, no escribe nada.
   */
  async function guardar(): Promise<boolean> {
    setIntentado(true);
    if (errores.length > 0) {
      enfocar(errores[0]!.campo);
      return false;
    }
    if (!vaAGuardar(estado, cuenta, obligatorio)) return true;
    if (!customerId || !datos) {
      setError("Primero hay que guardar los datos del cliente (paso 1).");
      return false;
    }

    setGuardando(true);
    setError(null);
    try {
      const r = await guardarPaso3AsistenteAction({ customerId, cuenta: entradaCuenta(estado, customerId) });
      if (!r.ok) {
        setError(r.error);
        return false;
      }
      // Si no se pudo releer, se enseña lo escrito (enmascarado al pintarlo).
      const nueva: CuentaPago = r.cuenta ?? {
        id: "",
        iban: ibanLimpio(estado.iban),
        titular: estado.titular.trim() || null,
        banco: estado.banco.trim() || null,
        pendiente: estadoIban(estado.iban).state === "pending",
      };
      setCuenta(nueva);
      setTotalCuentas(r.cuenta ? r.totalCuentas : totalCuentas + 1);
      setEstado(estadoInicialPago(nueva, titularDefecto));
      setIntentado(false);
      onGuardado();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo conectar con el servidor.");
      return false;
    } finally {
      setGuardando(false);
    }
  }

  return {
    datos,
    cuenta,
    totalCuentas,
    obligatorio,
    estado,
    setEstado,
    refs,
    errorDe,
    faltas,
    hecho,
    guardando,
    error,
    guardar,
  };
}
