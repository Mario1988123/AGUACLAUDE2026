/**
 * Siguiente visita de un contrato «por contrato» que se ha quedado sin visita
 * viva: paso P2-D del cron diario (superauditoría 2026-12-03, I4). Lógica
 * pura, sin BD, para poder probarla.
 *
 * Antes P2-D creaba una visita a 6 meses fijos de la última, sin mirar lo
 * contratado: un alquiler de 12 meses con revisión anual (0 visitas según la
 * regla de cobertura) recibía una visita cada 6 meses mientras siguiera
 * activo. Ahora respeta la misma regla que la serie del contrato (4a-bis,
 * `ensureMaintenanceWindow`):
 *  - Periodicidad: la del contrato. Sin periodicidad, no se crea nada.
 *  - Total de visitas: `totalVisitasCobertura(meses, periodicidad)`, con
 *    meses = maintenance_months_included ?? duration_months ?? 12.
 *  - [decide] Cuentan como consumidas las visitas de la serie ('contracted')
 *    completadas Y canceladas: una cancelada por la oficina no se vuelve a
 *    crear cada noche (la serie 4a-bis también las da por existentes).
 *  - Si hay cualquier visita viva del contrato (aunque esté vencida), no se
 *    crea otra: antes solo miraba las de hoy en adelante y duplicaba la
 *    visita atrasada.
 *  - Cliente de baja o sin fecha de inicio de servicio: nada.
 *  - Fecha: día de la última consumida (Madrid) + periodicidad, o inicio +
 *    periodicidad si no hay ninguna, a las 09:00 de Madrid; si cae en el
 *    pasado, a 14 días. Nunca en o después del fin de la cobertura
 *    (inicio + meses): ahí ya no toca visita.
 */
import { totalVisitasCobertura } from "@/modules/mant-por-maquina/logica";
import {
  claveDiaMadrid,
  nueveMadrid,
  sumarDiasClave,
  sumarMesesClave,
} from "@/modules/scheduling/fechas-madrid";

export interface DatosContratoP2D {
  periodicidadMeses: number | null;
  mesesIncluidos: number | null;
  duracionMeses: number | null;
  /** service_start_date («AAAA-MM-DD») o null. */
  inicioServicio: string | null;
  clienteActivo: boolean;
  /** Nº de visitas vivas del contrato, de cualquier fecha. */
  visitasVivas: number;
  /** Nº de visitas 'contracted' completadas o canceladas. */
  visitasConsumidas: number;
  /** Instante de la última consumida (completed_at o, si no, scheduled_at). */
  ultimaConsumida: string | null;
}

export type MotivoNoP2D =
  | "sin_periodicidad"
  | "sin_inicio"
  | "cliente_inactivo"
  | "ya_hay_visita"
  | "cobertura_agotada"
  | "fuera_de_cobertura";

export function decidirVisitaContratoP2D(
  d: DatosContratoP2D,
  ahora: Date = new Date(),
): { crear: true; fecha: Date } | { crear: false; motivo: MotivoNoP2D } {
  const per = d.periodicidadMeses;
  if (typeof per !== "number" || !Number.isFinite(per) || per <= 0) {
    return { crear: false, motivo: "sin_periodicidad" };
  }
  if (!d.inicioServicio || !/^\d{4}-\d{2}-\d{2}/.test(d.inicioServicio)) {
    return { crear: false, motivo: "sin_inicio" };
  }
  if (!d.clienteActivo) return { crear: false, motivo: "cliente_inactivo" };
  if (d.visitasVivas > 0) return { crear: false, motivo: "ya_hay_visita" };

  const meses = d.mesesIncluidos ?? d.duracionMeses ?? 12;
  const total = totalVisitasCobertura(meses, per);
  if (d.visitasConsumidas >= total) return { crear: false, motivo: "cobertura_agotada" };

  const inicio = d.inicioServicio.slice(0, 10);
  const finCobertura = sumarMesesClave(inicio, meses);
  const base = d.ultimaConsumida ? claveDiaMadrid(d.ultimaConsumida) : inicio;
  let clave = sumarMesesClave(base, per);
  const hoy = claveDiaMadrid(ahora);
  if (clave < hoy) clave = sumarDiasClave(hoy, 14);
  if (clave >= finCobertura) return { crear: false, motivo: "fuera_de_cobertura" };
  return { crear: true, fecha: nueveMadrid(clave) };
}
