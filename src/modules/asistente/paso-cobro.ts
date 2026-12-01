/**
 * Paso 5 «Pago inicial» del asistente AS (fase 9, sección 18 del diseño y
 * respuestas 1 y 3 de Mario).
 *
 * Lista los pagos iniciales del contrato ya firmado (fianza, primera cuota,
 * pago al contado, instalación…) y, para cada concepto, el comercial elige
 * cuándo se cobra (ahora o al instalar) y con qué forma de pago. Cobrar en el
 * acto NO es obligatorio.
 *
 * Se cobra con `collectContractPaymentSafeAction`, la misma acción que el
 * clásico (`CollectInline` en «Completar contrato» y en la instalación), con
 * la misma entrada: así el cobro y el wallet («Mi caja») quedan igual.
 *
 * Funciones puras: sin BD, sin React.
 */

import type { FaltaItem } from "./tipos";

/** Formas de pago que admite hoy `collectContractPaymentSafeAction`. */
export type MetodoCobro = "cash" | "card" | "bizum" | "transfer";
/** Lo que se ofrece en pantalla: las cuatro de siempre y la domiciliación. */
export type FormaPago = MetodoCobro | "direct_debit";
export type Cuando = "now" | "on_installation";

export const METODOS_COBRO: MetodoCobro[] = ["cash", "card", "bizum", "transfer"];

export const TEXTO_FORMA: Record<FormaPago, string> = {
  cash: "Efectivo",
  card: "Tarjeta",
  bizum: "Bizum",
  transfer: "Transferencia",
  direct_debit: "Domiciliación",
};

export const TEXTO_CUANDO: Record<Cuando, string> = {
  now: "Ahora",
  on_installation: "Al instalar",
};

/**
 * Domiciliación del pago inicial (respuesta 3): DESACTIVADA. No se puede
 * añadir sin tocar lo clásico:
 * - el asistente de instalación exige que cada pago pendiente sea «al
 *   instalar» o esté cobrado, así que un pago domiciliado a la firma
 *   bloquearía la instalación hasta pasar la remesa;
 * - el técnico (o la ficha del contrato) podría cobrarlo en mano mientras ya
 *   está en una remesa: `collectContractPaymentAction` no mira
 *   `sepa_batch_id` → doble cobro;
 * - la remesa solo lo carga con mandato SEPA firmado (alquiler con
 *   domiciliación); sin él lo salta para siempre.
 */
export const DOMICILIACION_INICIAL_ACTIVA = false;

export const NOTA_DOMICILIACION =
  "La domiciliación del pago inicial todavía no está disponible. Si el cliente lo quiere domiciliado, elige «Al instalar» y avisa a administración.";

/** La nota que pone el clásico al posponer un cobro (`CollectInline`). */
export const NOTA_POSPUESTO = "Cobro pospuesto · pendiente de validación";

export type PagoInicial = {
  id: string;
  concept: string;
  amount_cents: number;
  method: string;
  moment: string;
  status: string;
};

/** Momentos que son «pago inicial» (lo periódico y lo intermedio, no). */
const MOMENTO_INICIAL = new Set(["on_signature", "on_installation"]);

/** Los pagos iniciales del contrato, sin los cancelados ni rechazados. */
export function pagosIniciales<T extends PagoInicial>(pagos: T[]): T[] {
  return pagos.filter((p) => MOMENTO_INICIAL.has(p.moment) && p.status !== "cancelled" && p.status !== "rejected");
}

/** Pendiente de cobrar, sin decidir nada todavía. */
export function estaPendiente(p: PagoInicial): boolean {
  return p.status === "pending";
}

/**
 * Hay que decidir qué hacer con él: «a la firma» y sin cobrar. Es lo mismo
 * que cuenta el recorrido (`recorrido-datos.ts`) para mandar al paso 5.
 */
export function porDecidir(p: PagoInicial): boolean {
  return p.status === "pending" && p.moment === "on_signature";
}

/** No queda nada «a la firma» por decidir: la venta está terminada. */
export function ventaTerminada(pagos: PagoInicial[]): boolean {
  return !pagos.some(porDecidir);
}

export type Decision = { cuando: Cuando | null; metodo: FormaPago | null };
export type Decisiones = Record<string, Decision>;

function metodoValido(m: string): MetodoCobro | null {
  return (METODOS_COBRO as string[]).includes(m) ? (m as MetodoCobro) : null;
}

/**
 * Punto de partida de cada concepto pendiente:
 * - «a la firma»: sin elegir (la forma de pago de la fila es la que pone el
 *   contrato por defecto, no una elección del cliente);
 * - ya «al instalar» (la instalación, o algo pospuesto antes): se queda así,
 *   con su forma de pago.
 */
export function decisionInicial(p: PagoInicial): Decision {
  if (p.moment === "on_installation") return { cuando: "on_installation", metodo: metodoValido(p.method) };
  return { cuando: null, metodo: null };
}

export function decisionesIniciales(pagos: PagoInicial[]): Decisiones {
  const d: Decisiones = {};
  for (const p of pagos) if (estaPendiente(p)) d[p.id] = decisionInicial(p);
  return d;
}

export type CampoCobro = "cuando" | "metodo";
export type ErrorCobro = { pagoId: string; campo: CampoCobro; texto: string };

/**
 * Lo que bloquea «Terminar venta»: cada concepto pendiente tiene que decir
 * cuándo; si es ahora, también con qué. Al instalar la forma de pago es
 * opcional (la elige el cliente ese día; el técnico la marca al cobrar).
 */
export function validarCobro(pagos: PagoInicial[], decisiones: Decisiones): ErrorCobro[] {
  const errores: ErrorCobro[] = [];
  for (const p of pagos) {
    if (!estaPendiente(p)) continue;
    const d = decisiones[p.id] ?? decisionInicial(p);
    if (!d.cuando) {
      errores.push({ pagoId: p.id, campo: "cuando", texto: `cuándo se cobra «${p.concept}»` });
      continue;
    }
    if (d.metodo === "direct_debit" && !DOMICILIACION_INICIAL_ACTIVA) {
      errores.push({ pagoId: p.id, campo: "metodo", texto: `otra forma de pago para «${p.concept}» (domiciliación no disponible)` });
      continue;
    }
    if (d.cuando === "now" && !d.metodo) {
      errores.push({ pagoId: p.id, campo: "metodo", texto: `forma de pago de «${p.concept}»` });
    }
  }
  return errores;
}

/** «Qué falta» del paso 5, con las mismas reglas que bloquean. */
export function queFaltaPaso5(pagos: PagoInicial[], decisiones: Decisiones): FaltaItem[] {
  const errores = validarCobro(pagos, decisiones);
  return pagos.filter(estaPendiente).map((p) => {
    const e = errores.find((x) => x.pagoId === p.id);
    return {
      clave: `cobro-${p.id}`,
      texto: e ? e.texto : `«${p.concept}» decidido`,
      hecho: !e,
    };
  });
}

/** Entrada de `collectContractPaymentSafeAction`, la misma que manda el clásico. */
export type EntradaCobro = {
  when: Cuando;
  method?: MetodoCobro;
  notes?: string;
};

/**
 * Qué hay que mandar al servidor para un concepto, o null si no hay nada que
 * cambiar (p. ej. la instalación que ya era «al instalar» y sigue igual).
 *
 * - Ahora: `{ when: "now", method }` (como «Confirmar cobro» con «Ahora»).
 * - Al instalar: `{ when: "on_installation", method?, notes }` (como
 *   «Posponer» del clásico, que pone la misma nota).
 */
export function entradaCobro(p: PagoInicial, d: Decision): EntradaCobro | null {
  if (!estaPendiente(p) || !d.cuando) return null;
  if (d.metodo === "direct_debit") return null;
  const metodo = d.metodo ?? undefined;
  if (d.cuando === "now") {
    return metodo ? { when: "now", method: metodo } : null;
  }
  // Ya estaba «al instalar» con esa misma forma de pago (o sin elegir otra): nada que hacer.
  if (p.moment === "on_installation" && (!metodo || metodo === p.method)) return null;
  return metodo
    ? { when: "on_installation", method: metodo, notes: NOTA_POSPUESTO }
    : { when: "on_installation", notes: NOTA_POSPUESTO };
}

/** Lo que pasa en «Mi caja» al cobrar ahora (como `collectContractPaymentAction`). */
export function efectoEnCaja(metodo: MetodoCobro): string {
  return metodo === "cash"
    ? "queda en tu caja hasta que lo liquides"
    : "queda cobrado, pendiente de que administración lo valide";
}

/** Una línea legible de lo que se va a registrar, para la confirmación. */
export function textoDecision(p: PagoInicial, d: Decision): string {
  if (d.cuando === "now" && d.metodo && d.metodo !== "direct_debit") {
    return `Se cobra ahora en ${TEXTO_FORMA[d.metodo].toLowerCase()}: ${efectoEnCaja(d.metodo)}.`;
  }
  if (d.cuando === "on_installation") {
    const forma = d.metodo ? ` (${TEXTO_FORMA[d.metodo].toLowerCase()})` : "";
    return `Queda pendiente para la instalación${forma}: no entra en tu caja hasta que se cobre.`;
  }
  return "Sin decidir.";
}

/** Estado de un pago ya gestionado, en palabras. */
export function textoEstadoPago(p: PagoInicial): string {
  const forma = TEXTO_FORMA[p.method as FormaPago] ?? p.method;
  if (p.status === "validated") return `Cobrado y validado · ${forma}`;
  if (p.status === "collected_pending_validation") return `Cobrado · ${forma} · pendiente de validar`;
  if (p.status === "pending" && p.moment === "on_installation") return `Pendiente · al instalar · ${forma}`;
  if (p.status === "pending") return `Pendiente · ${forma}`;
  return p.status;
}

/** Sumas para el resumen: lo cobrado ahora y lo que queda para la instalación. */
export function totalesCobro(pagos: PagoInicial[], decisiones: Decisiones): { ahora: number; alInstalar: number; yaCobrado: number } {
  let ahora = 0;
  let alInstalar = 0;
  let yaCobrado = 0;
  for (const p of pagos) {
    if (!estaPendiente(p)) {
      yaCobrado += p.amount_cents;
      continue;
    }
    const d = decisiones[p.id] ?? decisionInicial(p);
    if (d.cuando === "now") ahora += p.amount_cents;
    else if (d.cuando === "on_installation") alInstalar += p.amount_cents;
  }
  return { ahora, alInstalar, yaCobrado };
}
