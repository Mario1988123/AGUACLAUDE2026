/**
 * Estado del parte nuevo del técnico (fase 1 de
 * docs/DISENO_INSTALACIONES_MOVIL.md, secciones 5.3 y 9).
 *
 * El paso NO se guarda en ninguna tabla: se calcula de las filas de siempre
 * (instalación, firmas, fotos, pagos). Así un parte empezado en el clásico se
 * sigue aquí y al revés, y apagar el parte nuevo no deja nada huérfano.
 *
 * COPIA de las reglas de paso de `InstallationWizard`
 * (src/modules/installations/installation-wizard.tsx, bloque «GATING DE
 * PASOS»: step1Done … step5Done). Si cambias una regla allí, cámbiala aquí:
 * `estado-paridad.test.ts` evalúa el bloque del clásico tal cual y falla si
 * dejan de dar lo mismo. Diferencia deliberada (B7 del diseño): aquí el
 * estado del sitio sin contestar (`has_previous_damage` nulo) NO cuenta como
 * hecho; el clásico lo da por hecho porque lee `?? false`.
 *
 * Funciones puras: sin BD, sin React.
 */

import { cobroGestionado, eurosCierre, pagoSinCobrarAlCerrar } from "@/modules/installations/cobros-gestionados";
import type { FaltaItem, PasoAsistente } from "@/modules/asistente/tipos";
import { firmaParaInstalar } from "@/modules/contracts/firma-para-instalar";

/** Orden de la sección 13 (respuesta 1): se instala, se cobra, se firma. */
export const PASOS_PARTE: PasoAsistente[] = [
  { id: 1, etiqueta: "Llegada" },
  { id: 2, etiqueta: "Estado del sitio" },
  { id: 3, etiqueta: "Equipos y fotos" },
  { id: 4, etiqueta: "Cobro" },
  { id: 5, etiqueta: "Firma" },
  { id: 6, etiqueta: "Cierre" },
];

export type PagoParte = {
  id: string;
  concept: string;
  amount_cents: number;
  method: string;
  moment: string | null;
  status: string;
  contract_item_id?: string | null;
  cobrar_en_oficina?: boolean | null;
};

export type DatosEstadoParte = {
  status: string;
  /** null = nadie ha contestado todavía el estado del sitio. */
  has_previous_damage: boolean | null;
  needs_countertop_drilling: boolean | null;
  firmas: Array<{ signer_role: string; context: string | null }>;
  fotos: Array<{ category: string }>;
  /** Pagos del alcance de esta instalación (ya recortados con `pagosDelAlcance`). */
  pagos: PagoParte[];
};

export type HechosParte = {
  llegada: boolean;
  sitio: boolean;
  fotos: boolean;
  cobro: boolean;
  firma: boolean;
};

const INICIADO = new Set(["in_progress", "paused", "completed"]);

export function sitioRespondido(d: Pick<DatosEstadoParte, "has_previous_damage">): boolean {
  return d.has_previous_damage !== null && d.has_previous_damage !== undefined;
}

export function sitioPideFirma(d: Pick<DatosEstadoParte, "has_previous_damage" | "needs_countertop_drilling">): boolean {
  return Boolean(d.has_previous_damage) || Boolean(d.needs_countertop_drilling);
}

export function tieneFirma(firmas: DatosEstadoParte["firmas"], context: "initial_state" | "final"): boolean {
  return firmas.some((s) => s.signer_role === "customer" && s.context === context);
}

export function tieneFoto(fotos: DatosEstadoParte["fotos"], categoria: "equipment" | "connection"): boolean {
  return fotos.some((p) => p.category === categoria);
}

/** Qué está hecho, con las reglas del clásico (salvo B7, ver cabecera). */
export function hechosParte(d: DatosEstadoParte): HechosParte {
  return {
    llegada: INICIADO.has(d.status),
    sitio: sitioRespondido(d) && (!sitioPideFirma(d) || tieneFirma(d.firmas, "initial_state")),
    fotos: tieneFoto(d.fotos, "equipment") && tieneFoto(d.fotos, "connection"),
    cobro: d.pagos.every(cobroGestionado),
    firma: tieneFirma(d.firmas, "final"),
  };
}

/**
 * Pasos hechos, para la barra (ids de PASOS_PARTE). El cobro se marca hecho
 * solo si no queda nada que «Qué falta» pida cobrar (un pago «al instalar»
 * pendiente cuenta como gestionado para avanzar, pero no está cobrado).
 */
export function pasosHechos(d: DatosEstadoParte): Set<number> {
  const h = hechosParte(d);
  const s = new Set<number>();
  if (h.llegada) s.add(1);
  if (h.sitio) s.add(2);
  if (h.fotos) s.add(3);
  if (h.cobro && pagosPorCobrar(d.pagos).length === 0) s.add(4);
  if (h.firma) s.add(5);
  return s;
}

export type PasoParte = {
  /** Donde se retoma: el primer paso sin hacer. */
  paso: number;
  /**
   * Hasta dónde se puede ir. El cobro NO frena (respuesta 1: se puede dejar
   * para después; el cierre lo pide). Llegada, sitio, fotos y firma, sí.
   */
  alcanzable: number;
};

export function pasoDeParte(d: DatosEstadoParte): PasoParte {
  const h = hechosParte(d);
  let paso = 6;
  if (!h.llegada) paso = 1;
  else if (!h.sitio) paso = 2;
  else if (!h.fotos) paso = 3;
  else if (!h.cobro) paso = 4;
  else if (!h.firma) paso = 5;

  let alcanzable = 6;
  if (!h.llegada) alcanzable = 1;
  else if (!h.sitio) alcanzable = 2;
  else if (!h.fotos) alcanzable = 3;
  else if (!h.firma) alcanzable = 5;
  return { paso, alcanzable };
}

/** Pagos que «Qué falta» enseña: sin gestionar o que el cierre pedirá cobrar. */
export function pagosPorCobrar(pagos: PagoParte[]): PagoParte[] {
  return pagos.filter((p) => !cobroGestionado(p) || pagoSinCobrarAlCerrar(p));
}

/**
 * «Qué falta» del parte (Regla de la Matriz): en el orden de los pasos, con
 * las palabras del campo. Lo hecho se queda en la lista, en gris.
 */
export function queFaltaParte(d: DatosEstadoParte): FaltaItem[] {
  const h = hechosParte(d);
  const items: FaltaItem[] = [{ clave: "llegada", texto: "Empezar el parte", hecho: h.llegada }];

  items.push({ clave: "sitio", texto: "Contestar el estado del sitio", hecho: sitioRespondido(d) });
  if (sitioRespondido(d) && sitioPideFirma(d)) {
    items.push({
      clave: "sitio_firma",
      texto: "Firma del cliente sobre el estado del sitio",
      hecho: tieneFirma(d.firmas, "initial_state"),
    });
  }

  items.push({ clave: "foto_equipo", texto: "Foto del equipo", hecho: tieneFoto(d.fotos, "equipment") });
  items.push({ clave: "foto_conexion", texto: "Foto de la conexión", hecho: tieneFoto(d.fotos, "connection") });

  const porCobrar = pagosPorCobrar(d.pagos);
  if (porCobrar.length === 0) {
    items.push({ clave: "cobro", texto: "Cobros de hoy", hecho: true });
  } else {
    for (const p of porCobrar) {
      items.push({
        clave: `cobro_${p.id}`,
        texto: `Cobrar ${p.concept} · ${eurosCierre(p.amount_cents)}`,
        hecho: false,
      });
    }
  }

  items.push({ clave: "firma", texto: "Firma final del cliente", hecho: h.firma });
  return items;
}

/** Lo que el cargador del servidor trae, en la forma que piden las reglas. */
export function estadoDesdeDatos(d: {
  status: string;
  hasPreviousDamage: boolean | null;
  needsCountertopDrilling: boolean | null;
  firmas: DatosEstadoParte["firmas"];
  fotos: DatosEstadoParte["fotos"];
  pagos: PagoParte[];
}): DatosEstadoParte {
  return {
    status: d.status,
    has_previous_damage: d.hasPreviousDamage,
    needs_countertop_drilling: d.needsCountertopDrilling,
    firmas: d.firmas,
    fotos: d.fotos,
    pagos: d.pagos,
  };
}

export function cuantasFaltan(items: FaltaItem[]): number {
  return items.filter((i) => !i.hecho).length;
}

// ---------------------------------------------------------------------------
// Bloqueos para empezar el parte (paso 1)
// ---------------------------------------------------------------------------

export type BloqueoInicio = {
  clave: "contrato" | "incidencia" | "sin_fecha" | "pronto" | "pasada";
  texto: string;
  /** Lo que dice el botón de empezar mientras espera. */
  corto: string;
  detalle: string;
  /** Acción que lo resuelve, si el técnico puede hacerla. */
  accion?: { texto: string; href: string };
};

const HORA = 3600 * 1000;

/**
 * COPIA de los bloqueos del paso 1 de `InstallationWizard` (contrato sin
 * firmar, incidencia abierta, sin agendar y ventana de ±24 h). Si cambias uno
 * allí, cámbialo aquí. El servidor (`startInstallationAction`) repite la
 * incidencia, la fecha y la ventana, y deja pasar a nivel 1/2; aquí se
 * bloquea igual que en el clásico.
 */
export function bloqueosInicio(e: {
  status: string;
  contratoId: string | null;
  contratoEstado: string | null;
  /** signed_at del contrato: con pending_data y firma, se deja instalar (I6). */
  contratoFirmadoEn?: string | null;
  incidenciaAbierta: boolean;
  scheduledAt: string | null;
  ahora: number;
}): BloqueoInicio[] {
  const out: BloqueoInicio[] = [];
  if (firmaParaInstalar(e.contratoEstado, e.contratoFirmadoEn) === "sin_firmar") {
    out.push({
      clave: "contrato",
      texto: "El cliente tiene que firmar el contrato",
      corto: "Falta firmar el contrato",
      detalle: "Abre el contrato y pásale el dispositivo para que firme.",
      accion: e.contratoId ? { texto: "Abrir contrato para firmar", href: `/contratos/${e.contratoId}` } : undefined,
    });
  }
  if (INICIADO.has(e.status)) return out;
  if (e.incidenciaAbierta) {
    out.push({
      clave: "incidencia",
      texto: "Hay una incidencia abierta sin resolver",
      corto: "Incidencia sin resolver",
      detalle: "La resuelve la oficina o el director técnico. Después se puede empezar.",
    });
  }
  if (!e.scheduledAt) {
    out.push({
      clave: "sin_fecha",
      texto: "La instalación no tiene fecha",
      corto: "Sin fecha",
      detalle: "Pide a un director que la agende.",
    });
  } else {
    const sched = new Date(e.scheduledAt).getTime();
    if (sched > e.ahora + 24 * HORA) {
      out.push({
        clave: "pronto",
        texto: `Faltan unas ${Math.round((sched - e.ahora) / HORA)} h`,
        corto: "Aún es pronto",
        detalle: "Solo se puede empezar en las 24 horas previas. Si hay que adelantarla, pide al director que cambie la fecha.",
      });
    } else if (sched < e.ahora - 24 * HORA) {
      out.push({
        clave: "pasada",
        texto: "La fecha pasó hace más de 24 h",
        corto: "Fecha pasada",
        detalle: "Pide a un director que la reprograme antes de empezar.",
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// GPS del inicio, escrito y persistente (sección 8.4)
// ---------------------------------------------------------------------------

export type GpsInicio = {
  /** geo_started_lat / lng de la instalación. */
  lat: number | null;
  lng: number | null;
  /** geo_distance_to_address_m. */
  metros: number | null;
  /** started_far_from_address. */
  lejos: boolean | null;
};

export function textoGps(g: GpsInicio): { texto: string; tono: "bien" | "aviso" | "neutro" } {
  if (g.lat == null || g.lng == null) return { texto: "Sin GPS del dispositivo", tono: "neutro" };
  if (g.metros == null) return { texto: "Sin dirección para comparar", tono: "neutro" };
  if (g.lejos) {
    return { texto: `A ${g.metros} m de la dirección: fuera de rango. Se ha avisado a la oficina.`, tono: "aviso" };
  }
  return { texto: `A ${g.metros} m de la dirección`, tono: "bien" };
}

// ---------------------------------------------------------------------------
// De dónde sale cada equipo (Regla de lo que Sale, sección 5.5)
// ---------------------------------------------------------------------------

/**
 * Línea de solo lectura bajo cada equipo. `hay` son las unidades que constan
 * ahora en el almacén principal (el stock se descuenta al cerrar). Si no
 * llega, avisa de que el cierre preguntará «¿De dónde lo has cogido?»
 * (fase 0, `OrigenStockCierre`).
 */
export function lineaOrigen(o: {
  principal: { nombre: string; esFurgoneta: boolean; esLaMia: boolean } | null;
  hay: number;
  necesita: number;
}): { texto: string; falta: boolean } {
  if (!o.principal) {
    return {
      texto: "No tienes furgoneta asignada. Al cerrar te preguntará de dónde lo has cogido.",
      falta: true,
    };
  }
  const donde = o.principal.esLaMia ? "tu furgoneta" : o.principal.nombre;
  if (o.hay >= o.necesita) {
    return { texto: `Sale de ${donde} · quedan ${o.hay}`, falta: false };
  }
  return {
    texto: `En ${donde} ${o.hay === 0 ? "no queda ninguno" : o.hay === 1 ? "solo queda 1" : `solo quedan ${o.hay}`}. Al cerrar te preguntará de dónde lo has cogido.`,
    falta: true,
  };
}

// ---------------------------------------------------------------------------
// Paso 4 · Cobro: tres grupos y el total de hoy (sección 5.6, Regla del Total)
// ---------------------------------------------------------------------------

export type GruposCobro<T extends PagoParte = PagoParte> = {
  /** Pendientes que se cobran en la visita (o que hay que gestionar). */
  hoy: T[];
  /** Pendientes domiciliados: los cobra administración por el banco. */
  domiciliado: T[];
  /** Dejados para la oficina en un cierre anterior. */
  oficina: T[];
  /** Ya cobrados o validados (lectura). */
  cobrado: T[];
  /** Cuotas periódicas pendientes: van en cada recibo, no se cobran hoy. */
  periodicas: T[];
  /** Anulados o rechazados (lectura): ni se cobran ni cuentan como cobrados. */
  anulados: T[];
  /** Suma de «A cobrar hoy», en céntimos. */
  totalHoyCents: number;
};

/**
 * Reparte los pagos del alcance en los grupos del paso de cobro. Misma
 * lectura que `CollectInline` (`esPagoDomiciliado`: pendiente + direct_debit)
 * y que el cierre (`cobrar_en_oficina`). No decide nada de negocio: solo
 * dónde se pinta cada pago.
 */
export function gruposCobro<T extends PagoParte>(pagos: T[]): GruposCobro<T> {
  const g: GruposCobro<T> = {
    hoy: [],
    domiciliado: [],
    oficina: [],
    cobrado: [],
    periodicas: [],
    anulados: [],
    totalHoyCents: 0,
  };
  for (const p of pagos) {
    // Auditoría 2026-12-03 (M5): anulado/rechazado no es «cobrado» y la cuota
    // periódica no suma al total de hoy (igual que `pagoSinCobrarAlCerrar`).
    if (p.status === "cancelled" || p.status === "rejected") g.anulados.push(p);
    else if (p.status !== "pending") g.cobrado.push(p);
    else if (p.method === "direct_debit") g.domiciliado.push(p);
    else if (p.moment === "periodic") g.periodicas.push(p);
    else if (p.cobrar_en_oficina) g.oficina.push(p);
    else {
      g.hoy.push(p);
      g.totalHoyCents += Math.max(0, p.amount_cents);
    }
  }
  return g;
}

// ---------------------------------------------------------------------------
// Entradas (fase 7): el verbo real del botón (Regla del Verbo)
// ---------------------------------------------------------------------------

/**
 * «Empezar», «Seguir · paso 4 Cobro» o «Reanudar». `paso` es el que daría
 * `pasoDeParte` (solo hace falta si está en curso). Null si la instalación no
 * se puede abrir en el parte nuevo (cerrada, cancelada, parada…).
 */
export function verboEntrada(status: string, paso: number | null): string | null {
  if (status === "scheduled") return "Empezar";
  if (status === "paused") return "Reanudar";
  if (status === "in_progress") {
    const p = PASOS_PARTE.find((x) => x.id === paso);
    return p ? `Seguir · paso ${p.id} ${p.etiqueta}` : "Seguir";
  }
  return null;
}
