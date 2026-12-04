import "server-only";

import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { claveDiaMadrid, rangoMesMadridUtc } from "@/modules/scheduling/fechas-madrid";
import { registrarCuotaMensualContrato } from "./create-core";
import { cuotaLaCobraLaFinanciera } from "@/modules/contracts/forma-pago";
import {
  MESES_RECUPERACION_CUOTAS,
  cuotaMesYaGestionada,
  mesesCuotaPendientes,
  periodoDeConceptoCuota,
  sumarMesesPeriodo,
  ultimoDiaMes,
} from "./cuotas-logica";

/**
 * Cuotas mensuales de alquiler/renting desde el cron DIARIO.
 *
 * I4 (superauditoría 2026-12-03): antes el bloque solo corría el día 1. Si
 * ese día fallaba (despliegue, timeout, Supabase), el mes no se cobraba nunca
 * y nadie se enteraba. Ahora corre todos los días y genera, por contrato, las
 * cuotas que falten del mes en curso y de los MESES_RECUPERACION_CUOTAS
 * anteriores, con la misma regla que el día 1 (tenía que estar facturándose
 * ese día 1; ver `contratoFacturableEnMes`). Es idempotente: lee antes qué
 * meses ya están gestionados y `registrarCuotaMensualContrato` lo vuelve a
 * comprobar por (contrato, mes) antes de crear nada (y el índice único
 * contrato + periodo de contract_payments lo garantiza en la BD).
 *
 * Contratos domiciliados (Mario 2026-12-04): la cuota nace cobrada, «Pasada
 * por Tadossi», sin factura del CRM (ver registrarCuotaMensualContrato).
 */
export interface ResultadoCuotasCron {
  contracts: number;
  generated: number;
  /** Cuotas de meses anteriores recuperadas (subconjunto de generated). */
  recovered: number;
  errors: number;
  payments_created: number;
  /** Cuotas de contratos domiciliados dadas por cobradas («Pasada por Tadossi»). */
  tadossi: number;
  /** Contratos con error, para el aviso al admin. */
  fallos: Array<{ company_id: string; referencia: string; mes: string; error: string }>;
}

type Contrato = {
  id: string;
  company_id: string;
  customer_id: string;
  monthly_cents: number;
  reference_code: string | null;
  plan_type: string;
  paused_at?: string | null;
  billing_starts_at?: string | null;
  service_start_date?: string | null;
  financier_id?: string | null;
  payment_method_recurring?: string | null;
  primera_cuota_mes_siguiente?: boolean | null;
};

const TRAMO_IDS = 150;

export async function generarCuotasMensualesCron(args: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any;
  /** Empresas en servicio. */
  empresas: string[];
  /** Empresas con el módulo de facturación apagado. */
  sinFacturacion: ReadonlySet<string>;
  ahora?: Date;
  /** Para avisar de errores sin parar el resto. */
  alFallar?: (etiqueta: string, e: unknown) => void;
}): Promise<ResultadoCuotasCron> {
  const { admin } = args;
  const ahora = args.ahora ?? new Date();
  const res: ResultadoCuotasCron = {
    contracts: 0,
    generated: 0,
    recovered: 0,
    errors: 0,
    payments_created: 0,
    tadossi: 0,
    fallos: [],
  };
  if (args.empresas.length === 0) return res;

  const hoyMadrid = claveDiaMadrid(ahora);
  const mesActual = hoyMadrid.slice(0, 7);
  const primerMes = sumarMesesPeriodo(mesActual, -MESES_RECUPERACION_CUOTAS);
  const desdeVentana = rangoMesMadridUtc(Number(primerMes.slice(0, 4)), Number(primerMes.slice(5, 7))).desde;
  // [decide] Vencimiento de todas las cuotas que se generan hoy: último día
  // del mes EN CURSO (una cuota recuperada no nace vencida).
  const vencimiento = ultimoDiaMes(mesActual);

  // Contratos: query defensiva por columnas de migraciones tardías.
  const COLS_COMPLETAS =
    "id, company_id, customer_id, monthly_cents, reference_code, plan_type, paused_at, billing_starts_at, service_start_date, financier_id, payment_method_recurring";
  // Con la elección «1ª cuota este mes / el siguiente» (migración 20261204170000).
  const COLS_CON_PRIMERA = `${COLS_COMPLETAS}, primera_cuota_mes_siguiente`;
  const COLS_MINIMAS = "id, company_id, customer_id, monthly_cents, reference_code, plan_type";
  const leer = (cols: string) =>
    fetchAllRows<Contrato>(
      (from, to) =>
        admin
          .from("contracts")
          .select(cols)
          .eq("status", "active")
          .in("plan_type", ["renting", "rental"])
          .gt("monthly_cents", 0)
          .is("deleted_at", null)
          .in("company_id", args.empresas)
          .order("id")
          .range(from, to),
      { label: "cron-cuotas-contratos" },
    );
  let contratos: Contrato[];
  {
    let cols = COLS_CON_PRIMERA;
    if ((await admin.from("contracts").select(cols).limit(1)).error) {
      cols = (await admin.from("contracts").select(COLS_COMPLETAS).limit(1)).error ? COLS_MINIMAS : COLS_COMPLETAS;
    }
    contratos = await leer(cols);
  }
  contratos = contratos.filter(
    (c) =>
      !c.paused_at &&
      !args.sinFacturacion.has(c.company_id) &&
      // Renting con financiera (asignada o forma de pago «Financiera»): la
      // cuota la cobra la financiera (registrarCuotaMensualContrato la
      // omitiría igualmente).
      !cuotaLaCobraLaFinanciera(c),
  );
  if (contratos.length === 0) return res;

  // Meses ya gestionados y pausas terminadas, leídos por tramos.
  const facturados = new Map<string, Set<string>>();
  const cobros = new Map<string, Map<string, Array<{ status: string; notes: string | null }>>>();
  const pausas = new Map<string, Array<{ desde: string; hasta: string }>>();
  const ids = contratos.map((c) => c.id);
  for (let i = 0; i < ids.length; i += TRAMO_IDS) {
    const tramo = ids.slice(i, i + TRAMO_IDS);
    const [invs, cps, evs] = await Promise.all([
      fetchAllRows<{ id: string; contract_id: string; billing_period: string }>(
        (from, to) =>
          admin
            .from("invoices")
            .select("id, contract_id, billing_period")
            .in("contract_id", tramo)
            .eq("kind", "invoice")
            .gte("billing_period", primerMes)
            .not("status", "in", "(cancelled,void)")
            .is("deleted_at", null)
            .order("id")
            .range(from, to),
        { label: "cron-cuotas-facturas" },
      ),
      fetchAllRows<{ id: string; contract_id: string; concept: string; status: string; notes: string | null }>(
        (from, to) =>
          admin
            .from("contract_payments")
            .select("id, contract_id, concept, status, notes")
            .in("contract_id", tramo)
            .ilike("concept", "Cuota mensual%")
            .gte("created_at", desdeVentana)
            .order("id")
            .range(from, to),
        { label: "cron-cuotas-cobros" },
      ),
      fetchAllRows<{ id: string; subject_id: string; occurred_at: string; payload: { paused_at?: string | null } | null }>(
        (from, to) =>
          admin
            .from("events")
            .select("id, subject_id, occurred_at, payload")
            .eq("subject_type", "contract")
            .eq("kind", "contract.rental_resumed")
            .in("subject_id", tramo)
            .gte("occurred_at", desdeVentana)
            .order("id")
            .range(from, to),
        { label: "cron-cuotas-pausas" },
      ),
    ]);
    for (const f of invs) {
      if (!facturados.has(f.contract_id)) facturados.set(f.contract_id, new Set());
      facturados.get(f.contract_id)!.add(f.billing_period);
    }
    for (const p of cps) {
      const mes = periodoDeConceptoCuota(p.concept);
      if (!mes) continue;
      if (!cobros.has(p.contract_id)) cobros.set(p.contract_id, new Map());
      const porMes = cobros.get(p.contract_id)!;
      if (!porMes.has(mes)) porMes.set(mes, []);
      porMes.get(mes)!.push({ status: p.status, notes: p.notes });
    }
    for (const e of evs) {
      const desde = e.payload?.paused_at;
      if (!desde) continue;
      if (!pausas.has(e.subject_id)) pausas.set(e.subject_id, []);
      pausas.get(e.subject_id)!.push({ desde: claveDiaMadrid(desde), hasta: claveDiaMadrid(e.occurred_at) });
    }
  }

  for (const c of contratos) {
    res.contracts += 1;
    const gestionados = new Set(facturados.get(c.id) ?? []);
    for (const [mes, lista] of cobros.get(c.id) ?? []) {
      if (cuotaMesYaGestionada(lista)) gestionados.add(mes);
    }
    const meses = mesesCuotaPendientes({
      mesActual,
      contrato: {
        billing_starts_at: c.billing_starts_at ?? null,
        service_start_date: c.service_start_date ?? null,
        pausas: pausas.get(c.id) ?? [],
        primera_cuota_mes_siguiente: c.primera_cuota_mes_siguiente === true,
      },
      mesesGestionados: gestionados,
      // El prorrateo del mes de inicio (inicio del 2 al 31, «este mes») se
      // genera en cuanto llega el día de inicio.
      hoy: hoyMadrid,
    });
    for (const mes of meses) {
      try {
        const r = await registrarCuotaMensualContrato({
          admin,
          companyId: c.company_id,
          contract: {
            id: c.id,
            customer_id: c.customer_id,
            monthly_cents: c.monthly_cents,
            reference_code: c.reference_code,
          },
          monthLabel: mes,
          dueDate: vencimiento,
        });
        if (r.estado === "creada") {
          res.generated += 1;
          res.payments_created += 1;
          if (r.tadossi) res.tadossi += 1;
          if (mes !== mesActual) res.recovered += 1;
        } else if (r.estado === "omitida") {
          console.warn("[cron/cuotas] omitida:", c.id, mes, r.motivo);
        }
      } catch (e) {
        res.errors += 1;
        res.fallos.push({
          company_id: c.company_id,
          referencia: c.reference_code ?? c.id.slice(0, 8),
          mes,
          error: e instanceof Error ? e.message : String(e),
        });
        args.alFallar?.("monthly-invoice", e);
      }
    }
  }
  return res;
}
