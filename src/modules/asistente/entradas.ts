/**
 * Entradas al asistente AS y «Seguir donde lo dejé» (fase 11, secciones 9.2,
 * 9.3 y 18 de docs/DISENO_ASISTENTE_VENTA_MOVIL.md).
 *
 * Funciones puras: deciden a dónde lleva cada enlace (al asistente y a su
 * pantalla clásica equivalente). Quién ve qué enlace lo decide el servidor
 * (interruptor «Visión apps») y el CSS (variante `tactil`), nunca JS.
 *
 * Ante un caso que no se reconoce no se inventa paso: se lleva al inicio del
 * asistente (que recalcula el paso él solo) o a la pantalla clásica.
 */

import { numeroDePaso, type PasoRecorrido } from "./recorrido";
import { PASOS_CONTRATO, type ModoAlta } from "./tipos";
import { rutaClasicaPrueba } from "./paso-prueba";

/** Rutas del asistente que existen hoy. */
export const RUTA_ASISTENTE_LEAD = "/asistente/lead";
export const RUTA_ASISTENTE_ALTA = "/asistente/alta";

function q(v: string): string {
  return encodeURIComponent(v);
}

/** Asistente de un cliente. Con `paso` reconocido lo lleva a ese paso; sin él,
 *  la propia pantalla calcula el paso del recorrido (no se inventa nada). */
export function hrefAsistenteCliente(customerId: string, paso?: PasoRecorrido | null): string {
  const base = `${RUTA_ASISTENTE_ALTA}?customer_id=${q(customerId)}`;
  if (!paso || paso.paso === "lead") return base;
  return `${base}&paso=${numeroDePaso(paso)}`;
}

/** Asistente de un lead: sin convertir → lead corto («Pasar a cliente»);
 *  convertido → recorrido de su cliente. */
export function hrefAsistenteLead(lead: {
  id: string;
  status?: string | null;
  converted_to_customer_id?: string | null;
}): string {
  if (lead.status === "converted") {
    return lead.converted_to_customer_id
      ? hrefAsistenteCliente(lead.converted_to_customer_id)
      : RUTA_ASISTENTE_LEAD;
  }
  return `${RUTA_ASISTENTE_LEAD}?lead_id=${q(lead.id)}`;
}

/** Prueba gratuita en el asistente, con el mismo lead o cliente. */
export function hrefAsistentePrueba(dueno: { tipo: "lead" | "customer"; id: string }): string {
  return dueno.tipo === "customer"
    ? `/asistente/prueba?customer_id=${q(dueno.id)}`
    : `/asistente/prueba?lead_id=${q(dueno.id)}`;
}

/** Texto del acceso principal de la ficha de cliente según el paso calculado. */
export function textoSeguir(paso: PasoRecorrido | null | undefined): { titulo: string; detalle: string } {
  if (!paso) return { titulo: "Abrir en el asistente", detalle: "Empieza por el primer paso pendiente" };
  if (paso.paso === "lead") return { titulo: "Abrir en el asistente", detalle: "Pasar a cliente" };
  if (paso.paso === "fin") return { titulo: "Ver la venta en el asistente", detalle: "Venta firmada y cobrada" };
  const etiqueta = PASOS_CONTRATO.find((p) => p.id === paso.paso)?.etiqueta ?? "";
  if (paso.paso === 2 && paso.motivo === "esperando_aprobacion") {
    return { titulo: "Seguir donde lo dejé", detalle: "Paso 2 · Tarifas (esperando aprobación)" };
  }
  return { titulo: "Seguir donde lo dejé", detalle: `Paso ${paso.paso} · ${etiqueta}` };
}

/**
 * Pantalla clásica equivalente a la del asistente de alta, con el mismo
 * cliente (enlace «Abrir formulario clásico», sección 15).
 */
export function rutaClasicaAlta(e: {
  modo: ModoAlta;
  paso: number;
  customerId: string | null;
  propuestaId?: string | null;
  contratoId?: string | null;
}): string {
  if (e.modo === "prueba") {
    return e.customerId ? rutaClasicaPrueba({ tipo: "customer", id: e.customerId }) : "/pruebas-gratuitas/nueva";
  }
  if (!e.customerId) return "/clientes/nuevo";
  const ficha = `/clientes/${q(e.customerId)}`;
  switch (e.paso) {
    case 2:
      return e.propuestaId
        ? `/propuestas/${q(e.propuestaId)}`
        : `/propuestas/nueva?customer_id=${q(e.customerId)}`;
    case 4:
      if (e.contratoId) return `/contratos/${q(e.contratoId)}`;
      return e.propuestaId ? `/propuestas/${q(e.propuestaId)}` : ficha;
    case 5:
      return e.contratoId ? `/contratos/${q(e.contratoId)}` : ficha;
    // Paso 1 (datos y dirección) y 3 (cuenta bancaria) viven en la ficha.
    default:
      return ficha;
  }
}

/** Equivalente clásico del lead corto. */
export function rutaClasicaLead(leadId: string | null | undefined): string {
  return leadId ? `/leads/${q(leadId)}` : "/leads/nuevo";
}

/** Equivalente clásico del selector Prueba (ya pedida → su ficha). */
export function rutaClasicaPruebaAsistente(
  dueno: { tipo: "lead" | "customer"; id: string } | null,
  creadaId?: string | null,
): string {
  if (creadaId) return `/pruebas-gratuitas/${q(creadaId)}`;
  return dueno ? rutaClasicaPrueba(dueno) : "/pruebas-gratuitas/nueva";
}
