import "server-only";

import { datosRecorridoCliente } from "./recorrido-datos";
import { pasoDeRecorrido } from "./recorrido";
import { pagosIniciales, ventaTerminada, type PagoInicial } from "./paso-cobro";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { DOMICILIACION_NO_DISPONIBLE, type EstadoDomiciliacion } from "./domiciliacion";
import { leerEstadoDomiciliacion } from "./domiciliacion-servidor";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export type ContratoPaso5 = {
  id: string;
  reference_code: string | null;
  status: string;
  signed_at: string | null;
  plan_type: string | null;
};

export type DatosPaso5 = {
  /** null = el recorrido todavía no tiene un contrato firmado (se firma en el paso 4). */
  contrato: ContratoPaso5 | null;
  /** Pagos iniciales del contrato (a la firma y al instalar), en el orden del contrato. */
  pagos: PagoInicial[];
  /** No queda nada «a la firma» por decidir (lo mismo que da «fin» en el recorrido). */
  terminada: boolean;
  /** GoCardless activo en la empresa y estado de la autorización del cliente. */
  domiciliacion: EstadoDomiciliacion;
};

/**
 * Datos del paso 5, todo con la RLS del usuario: el contrato que el recorrido
 * manda a «Pago inicial» (o a «fin») y sus pagos iniciales, con la misma
 * lectura de `contract_payments` que la ficha del contrato y la instalación.
 */
export async function leerDatosPaso5(
  db: Db,
  companyId: string,
  customerId: string,
  desde?: string | null,
): Promise<DatosPaso5> {
  const recorrido = await datosRecorridoCliente(customerId, db, desde);
  const p = recorrido ? pasoDeRecorrido(recorrido) : null;
  const contratoId = p && (p.paso === 5 || p.paso === "fin") ? p.contratoId : null;
  if (!contratoId) return { contrato: null, pagos: [], terminada: false, domiciliacion: DOMICILIACION_NO_DISPONIBLE };

  const [fila, filasPagos] = await Promise.all([
    db
      .from("contracts")
      .select("id, reference_code, status, signed_at, plan_type")
      .eq("id", contratoId)
      .eq("company_id", companyId)
      .maybeSingle(),
    db
      .from("contract_payments")
      .select("id, concept, amount_cents, method, moment, status")
      .eq("contract_id", contratoId)
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: true }),
  ]);
  if (fila.error) throw new Error(fila.error.message);
  if (filasPagos.error) throw new Error(filasPagos.error.message);
  const contrato = fila.data as ContratoPaso5 | null;
  if (!contrato) return { contrato: null, pagos: [], terminada: false, domiciliacion: DOMICILIACION_NO_DISPONIBLE };

  const pagos = pagosIniciales((filasPagos.data ?? []) as PagoInicial[]);
  // El cliente ya se ha leído con la RLS del usuario (recorrido); GoCardless,
  // con admin, filtrado por empresa y cliente y solo columnas sin secretos.
  const domiciliacion = await leerEstadoDomiciliacion(createAdminClient(), companyId, customerId).catch((e) => {
    console.error("[asistente paso 5] estado de domiciliación:", e);
    return DOMICILIACION_NO_DISPONIBLE;
  });
  return { contrato, pagos, terminada: ventaTerminada(pagos), domiciliacion };
}
