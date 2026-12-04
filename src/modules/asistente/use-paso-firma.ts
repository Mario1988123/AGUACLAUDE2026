"use client";

import type { FormaPagoCuotas } from "@/modules/contracts/forma-pago";
import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { aceptarYGenerarContratoAsistenteAction, firmarContratoAsistenteAction } from "./paso-firma-actions";
import { guardarDisponibilidadContratoSafeAction } from "@/modules/contracts/disponibilidad-actions";
import { validarDisponibilidad, type Disponibilidad } from "@/modules/free-trials/disponibilidad";
import { guardarFechaInicioContratoSafeAction } from "@/modules/contracts/fecha-inicio-actions";
import { primeraCuotaMesSiguienteAGuardar } from "@/modules/invoices/primera-cuota";
import { fechaInicioAGuardar, leerFechaInicio } from "@/modules/contracts/fecha-inicio";
import type { DatosPaso4 } from "./paso-firma-servidor";
import { guardarRepartoInstalacionSafeAction } from "./reparto-actions";
import {
  pideReparto,
  repartoDesdeContrato,
  valorRepartoContrato,
  type RepartoInstalacion,
} from "./direcciones-entrega";
import {
  consentimientosAFirmar,
  disponibilidadAGuardar,
  entradaPreferencia,
  estadoInicialFirma,
  faseFirma,
  firmasAGuardar,
  queFaltaPaso4,
  validarFirma,
  type CampoFirma,
  type EstadoFirma,
  type FaseFirma,
  type FirmaGuardada,
} from "./paso-firma";

/** Huella de lo que dice el servidor: si cambia, manda el servidor (sección 8). */
function huellaServidor(d: DatosPaso4 | null): string {
  if (!d) return "";
  return JSON.stringify([
    d.propuesta?.id ?? null,
    d.propuesta?.status ?? null,
    d.contrato?.id ?? null,
    d.contrato?.status ?? null,
    d.contrato?.signed_at ?? null,
    d.firmas.map((f) => [f.rol, f.fecha]),
  ]);
}

function inicial(d: DatosPaso4 | null): EstadoFirma {
  return estadoInicialFirma({
    guardadas: d?.firmas ?? [],
    nombreCliente: d?.cliente.nombre ?? "",
    documentoCliente: d?.cliente.documento ?? null,
    nombreComercial: d?.nombreComercial ?? "",
    preferencia: d?.contrato?.preferencia ?? null,
  });
}

/** La guardada en el contrato o, sin ella, hoy (el día de la firma). */
function fechaInicioDe(d: DatosPaso4 | null): string {
  return d?.contrato?.fechaInicio ?? d?.hoy ?? "";
}

export type ErrorFirma = { titulo: string; texto: string };

const TITULO_FASE: Record<string, string> = {
  aceptar: "No se pudo aceptar la propuesta",
  contrato: "No se pudo generar el contrato",
  preferencia: "No se pudo guardar la preferencia de instalación",
  firmas: "No se pudo guardar una firma",
  comprobacion: "Todavía no se puede firmar",
  consentimiento: "No se pudo registrar el consentimiento",
  firma: "No se pudo firmar el contrato",
};

/**
 * Estado del paso 4 «Resumen y firma». La primera pulsación de «Firmar
 * contrato» valida y pide confirmación (Un compromiso, una confirmación);
 * la segunda ejecuta la secuencia del clásico en dos tramos:
 * aceptar + generar contrato, y preferencia + firmas + firma.
 */
export function usePasoFirma({
  firma,
  customerId,
  onGuardado,
}: {
  /** null cuando la página no está en el paso 4 (se conserva lo último). */
  firma: DatosPaso4 | null;
  customerId: string | null;
  onGuardado: () => void;
}) {
  const [datos, setDatos] = useState<DatosPaso4 | null>(firma);
  const [huella, setHuella] = useState(() => huellaServidor(firma));
  const [estado, setEstadoBase] = useState<EstadoFirma>(() => inicial(firma));
  const [guardadas, setGuardadas] = useState<FirmaGuardada[]>(firma?.firmas ?? []);
  const [contratoId, setContratoId] = useState<string | null>(firma?.contrato?.id ?? null);
  const [firmadoComo, setFirmadoComo] = useState<string | null>(null);
  const [intentado, setIntentado] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<ErrorFirma | null>(null);
  // La propuesta quedó aceptada aunque fallase generar el contrato: el
  // resumen ya no debe avisar de «punto sin retorno» como si no lo estuviera.
  const [aceptadaAqui, setAceptadaAqui] = useState(false);
  const confirmacionRef = useRef<HTMLDivElement>(null);
  // Disponibilidad del cliente (17.1): opcional, no bloquea; aparte del
  // estado de firma para no tocar sus reglas. `dispGuardada` = lo que ya
  // tiene el contrato (para no reescribirla si no cambió).
  const [disponibilidad, setDisponibilidadBase] = useState<Disponibilidad | null>(firma?.contrato?.disponibilidad ?? null);
  const [dispGuardada, setDispGuardada] = useState<Disponibilidad | null>(firma?.contrato?.disponibilidad ?? null);
  const [avisoDisponibilidad, setAvisoDisponibilidad] = useState<string | null>(null);
  // Fecha de inicio acordada: por defecto la de hoy (día de la firma); se
  // guarda al firmar con una acción aparte y, si falla, se avisa sin bloquear.
  const [fechaInicio, setFechaInicioBase] = useState<string>(() => fechaInicioDe(firma));
  const [fechaGuardada, setFechaGuardada] = useState<string | null>(firma?.contrato?.fechaInicio ?? null);
  const [avisoFechaInicio, setAvisoFechaInicio] = useState<string | null>(null);
  // 1ª cuota «este mes / el siguiente» (Mario 2026-12-04): solo si no empieza
  // el día 1; por defecto «este mes». Se guarda al firmar con la fecha.
  const [primeraCuotaMesSiguiente, setPrimeraCuotaMesSiguienteBase] = useState<boolean>(
    firma?.contrato?.primeraCuotaMesSiguiente === true,
  );
  const [mesSigGuardado, setMesSigGuardado] = useState<boolean>(firma?.contrato?.primeraCuotaMesSiguiente === true);
  // Fase 14 (17.2): una instalación por dirección o una sola. Solo se guarda
  // con el interruptor y equipos en dos o más direcciones.
  const [reparto, setRepartoBase] = useState<RepartoInstalacion>(() => repartoDesdeContrato(firma?.contrato?.reparto));
  // Forma de pago de las cuotas (Mario 2026-12-04): obligatoria si el plan
  // tiene cuota mensual; se guarda al firmar, antes de la comprobación previa.
  const [formaPago, setFormaPagoBase] = useState<FormaPagoCuotas | null>(firma?.formaPagoActual ?? null);

  // Datos nuevos del servidor (cada vez que la página vuelve al paso 4).
  if (firma && firma !== datos) {
    setDatos(firma);
    const h = huellaServidor(firma);
    if (h !== huella) {
      setHuella(h);
      setEstadoBase(inicial(firma));
      setGuardadas(firma.firmas);
      setContratoId(firma.contrato?.id ?? null);
      setFirmadoComo(null);
      setAceptadaAqui(false);
      setDisponibilidadBase(firma.contrato?.disponibilidad ?? null);
      setDispGuardada(firma.contrato?.disponibilidad ?? null);
      setAvisoDisponibilidad(null);
      setFechaInicioBase(fechaInicioDe(firma));
      setFechaGuardada(firma.contrato?.fechaInicio ?? null);
      setAvisoFechaInicio(null);
      setPrimeraCuotaMesSiguienteBase(firma.contrato?.primeraCuotaMesSiguiente === true);
      setMesSigGuardado(firma.contrato?.primeraCuotaMesSiguiente === true);
      setRepartoBase(repartoDesdeContrato(firma.contrato?.reparto));
      setFormaPagoBase(firma.formaPagoActual ?? null);
      setIntentado(false);
      setConfirmando(false);
      setError(null);
    }
  }

  // Cualquier cambio después de pedir confirmación la retira: se confirma lo que se ve.
  const setEstado: Dispatch<SetStateAction<EstadoFirma>> = (v) => {
    setConfirmando(false);
    setEstadoBase(v);
  };
  const setFechaInicio = (f: string) => {
    setConfirmando(false);
    setFechaInicioBase(f);
  };
  const setPrimeraCuotaMesSiguiente = (v: boolean) => {
    setConfirmando(false);
    setPrimeraCuotaMesSiguienteBase(v);
  };
  const setFormaPago = (f: FormaPagoCuotas) => {
    setConfirmando(false);
    setFormaPagoBase(f);
  };
  const setReparto = (r: RepartoInstalacion) => {
    setConfirmando(false);
    setRepartoBase(r);
  };
  const setDisponibilidad = (d: Disponibilidad | null) => {
    setConfirmando(false);
    setDisponibilidadBase(d);
  };

  const fase: FaseFirma = firmadoComo
    ? "firmado"
    : datos
      ? faseFirma({
          propuesta: datos.propuesta ? { status: datos.propuesta.status, lineas: datos.propuesta.lineas.length } : null,
          contrato: datos.contrato,
        })
      : "sin_propuesta";
  const estadoContrato = firmadoComo ?? datos?.contrato?.status ?? null;
  const errores = datos ? validarFirma(estado, guardadas, datos.preFirma) : [];
  const errorDe = (c: CampoFirma) => (intentado ? (errores.find((e) => e.campo === c)?.texto ?? null) : null);
  // Sin indicar no es error; indicada, tiene que estar bien (horas en orden…).
  const errorDisp = validarDisponibilidad(disponibilidad);
  const errorFecha = leerFechaInicio(fechaInicio) ? null : "la fecha de inicio (elige un día válido)";
  const pideFormaPago = datos?.pideFormaPago === true;
  const errorFormaPago = pideFormaPago && !formaPago ? "Elige cómo pagará las cuotas" : null;
  const faltas =
    datos && fase === "por_firmar"
      ? [
          ...queFaltaPaso4(estado, guardadas, datos.preFirma),
          ...(pideFormaPago ? [{ clave: "forma_pago", texto: "Forma de pago de las cuotas", hecho: !!formaPago }] : []),
        ]
      : [];

  function enfocarId(domId: string) {
    const el = document.getElementById(domId);
    el?.focus?.();
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  function enfocar(c: CampoFirma) {
    // Cada campo de la pantalla lleva el id `pf-<campo>`.
    enfocarId(`pf-${c}`);
  }

  /**
   * Pulsar «Firmar contrato». Devuelve true cuando el contrato ha quedado
   * firmado. Primera pulsación: valida y pide confirmación.
   */
  async function firmar(): Promise<boolean> {
    if (fase === "firmado") return true;
    if (!datos || fase !== "por_firmar" || !customerId) return false;
    setIntentado(true);
    if (errores.length > 0) {
      setConfirmando(false);
      enfocar(errores[0]!.campo);
      return false;
    }
    if (errorFecha) {
      setConfirmando(false);
      enfocarId("pf-fecha_inicio");
      return false;
    }
    if (errorFormaPago) {
      setConfirmando(false);
      enfocarId("pf-forma_pago");
      return false;
    }
    if (errorDisp) {
      setConfirmando(false);
      const el = document.getElementById("pf-disponibilidad");
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      return false;
    }
    if (!confirmando) {
      setConfirmando(true);
      requestAnimationFrame(() => {
        confirmacionRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
        confirmacionRef.current?.focus();
      });
      return false;
    }

    setGuardando(true);
    setError(null);
    try {
      // Tramo 1: aceptar la propuesta y generar el contrato (o retomar el que hay).
      let id = contratoId;
      if (!id) {
        if (!datos.propuesta) return false;
        const r = await aceptarYGenerarContratoAsistenteAction({ customerId, proposalId: datos.propuesta.id });
        if (!r.ok) {
          if (r.fase === "contrato") setAceptadaAqui(true);
          setError({ titulo: TITULO_FASE[r.fase]!, texto: r.error });
          setConfirmando(false);
          return false;
        }
        id = r.contract_id;
        setContratoId(id);
        onGuardado();
      }

      // Disponibilidad (opcional): solo se escribe si hay valor y cambió. Si
      // falla (p. ej. la columna aún no existe), se avisa y se sigue firmando.
      const disp = disponibilidadAGuardar(disponibilidad, dispGuardada);
      if (disp) {
        try {
          const rd = await guardarDisponibilidadContratoSafeAction(id, disp);
          if (rd.ok) {
            setDispGuardada(disp);
            setAvisoDisponibilidad(null);
          } else {
            setAvisoDisponibilidad(rd.error);
          }
        } catch {
          setAvisoDisponibilidad("No se pudo guardar la disponibilidad. Se puede indicar después en la ficha del contrato.");
        }
      }

      // Fecha de inicio: solo se escribe si es válida y cambió. Si falla
      // (p. ej. la columna aún no existe), se avisa y se sigue firmando.
      // Con la elección de la 1ª cuota: se guarda también si solo cambió ella.
      // Si se eligió «el mes siguiente» y NO queda guardado, no se firma: se
      // cobraría como «este mes» y el cliente pagaría dos veces el siguiente.
      const ofreceCuota = datos.ofrecePrimeraCuota === true;
      const mesSigAGuardar = ofreceCuota && primeraCuotaMesSiguienteAGuardar(fechaInicio, primeraCuotaMesSiguiente);
      const cambiaCuota = ofreceCuota && mesSigAGuardar !== mesSigGuardado;
      const fecha = fechaInicioAGuardar(fechaInicio, fechaGuardada) ?? (cambiaCuota ? leerFechaInicio(fechaInicio) : null);
      if (fecha) {
        let cuotaGuardada = !cambiaCuota;
        try {
          const rf = await guardarFechaInicioContratoSafeAction(
            id,
            fecha,
            cambiaCuota ? { primeraCuotaMesSiguiente: mesSigAGuardar } : undefined,
          );
          if (rf.ok) {
            setFechaGuardada(fecha);
            setAvisoFechaInicio(rf.aviso ?? null);
            if (rf.primeraCuotaMesSiguiente !== undefined) {
              setMesSigGuardado(rf.primeraCuotaMesSiguiente);
              cuotaGuardada = rf.primeraCuotaMesSiguiente === mesSigAGuardar;
            }
          } else {
            setAvisoFechaInicio(rf.error);
          }
        } catch {
          setAvisoFechaInicio("No se pudo guardar la fecha de inicio. Se puede indicar después en la ficha del contrato.");
        }
        if (cambiaCuota && !cuotaGuardada) {
          setError({
            titulo: "No se pudo guardar la primera cuota",
            texto: mesSigAGuardar
              ? "No se ha podido guardar que la primera cuota es del mes siguiente, así que no se firma todavía. Inténtalo de nuevo o elige «Este mes»."
              : "No se ha podido guardar que la primera cuota es de este mes, así que no se firma todavía. Inténtalo de nuevo.",
          });
          setConfirmando(false);
          return false;
        }
      }

      // Fase 14 (17.2): cómo se instala. Con «una instalación por dirección»
      // tiene que quedar guardado ANTES de firmar (al firmar se crean las
      // instalaciones); si falla, no se firma. «Una sola» es lo de siempre:
      // si no se pudo guardar, se sigue.
      if (pideReparto(datos.multi?.multiDireccion ?? false, datos.propuesta?.lineas ?? [], datos.multi?.direcciones ?? [])) {
        const rr = await guardarRepartoInstalacionSafeAction(id, valorRepartoContrato(reparto));
        if (!rr.ok && reparto.modo === "por_direccion") {
          setError({ titulo: "No se pudo guardar cómo se instala", texto: rr.error });
          setConfirmando(false);
          return false;
        }
      }

      // Tramo 2: preferencia, firmas, comprobación, consentimientos y firma.
      // La preferencia se reenvía entera en cada intento (sobrescribe, no duplica).
      const pref = entradaPreferencia(estado.preferencia);
      const firmas = firmasAGuardar(estado, guardadas, id);
      const r = await firmarContratoAsistenteAction({
        contractId: id,
        preferencia: pref,
        firmas,
        consentimientos: consentimientosAFirmar(estado.consentimientos),
        formaPago: pideFormaPago ? formaPago : null,
      });
      if (!r.ok) {
        // Lo que sí se guardó queda como firmado: reintentar no lo repite.
        if (r.firmasGuardadas.length > 0) {
          const ahora = new Date().toISOString();
          const nuevas = firmas
            .filter((f) => r.firmasGuardadas.includes(f.signer_role))
            .map<FirmaGuardada>((f) => ({
              rol: f.signer_role,
              nombre: f.signer_name,
              documento: f.signer_tax_id,
              imagen: f.signature_data_url,
              fecha: ahora,
            }));
          setGuardadas((g) => [...g.filter((x) => !r.firmasGuardadas.includes(x.rol)), ...nuevas]);
          setEstadoBase((s) => ({
            ...s,
            cliente: r.firmasGuardadas.includes("customer") ? { ...s.cliente, dibujo: null, rehacer: false } : s.cliente,
            comercial: r.firmasGuardadas.includes("representative")
              ? { ...s.comercial, dibujo: null, rehacer: false }
              : s.comercial,
          }));
        }
        setError({ titulo: TITULO_FASE[r.fase]!, texto: r.error });
        setConfirmando(false);
        return false;
      }
      setFirmadoComo(r.status);
      setConfirmando(false);
      onGuardado();
      return true;
    } catch (e) {
      setError({
        titulo: "No se pudo firmar",
        texto: e instanceof Error ? e.message : "No se pudo conectar con el servidor.",
      });
      return false;
    } finally {
      setGuardando(false);
    }
  }

  const datosVista: DatosPaso4 | null =
    aceptadaAqui && datos?.propuesta ? { ...datos, propuesta: { ...datos.propuesta, status: "accepted" } } : datos;

  return {
    datos: datosVista,
    estado,
    setEstado,
    guardadas,
    fase,
    estadoContrato,
    contratoId,
    errorDe,
    faltas,
    hecho: fase === "firmado",
    confirmando,
    cancelarConfirmacion: () => setConfirmando(false),
    confirmacionRef,
    disponibilidad,
    setDisponibilidad,
    errorDisponibilidad: intentado ? errorDisp : null,
    avisoDisponibilidad,
    claveDisponibilidad: huella,
    fechaInicio,
    setFechaInicio,
    errorFechaInicio: intentado ? errorFecha : null,
    avisoFechaInicio,
    ofrecePrimeraCuota: datos?.ofrecePrimeraCuota === true,
    primeraCuotaMesSiguiente,
    setPrimeraCuotaMesSiguiente,
    reparto,
    setReparto,
    pideFormaPago,
    formaPago,
    setFormaPago,
    errorFormaPago: intentado ? errorFormaPago : null,
    guardando,
    error,
    firmar,
  };
}
