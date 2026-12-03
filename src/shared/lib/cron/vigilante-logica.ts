/**
 * Vigilante de crons (superauditoría 2026-12-03, I6). Lógica pura, sin BD.
 *
 * Por qué: `voice-retention` falló 22 días seguidos y el `daily` murió a los
 * 300 s otras 22 noches sin que nadie se enterara. Aquí se decide, a partir de
 * los horarios de `vercel.json` (en UTC, como los ejecuta Vercel) y de las
 * filas de `cron_runs`, qué crons no se han ejecutado en su ventana, cuáles se
 * quedaron sin terminar y cuáles terminaron con errores.
 */

/** Margen tras la hora prevista antes de dar un cron por no ejecutado. */
export const GRACIA_SIN_EJECUTAR_MS = 20 * 60 * 1000;
/** Una ejecución sin `ended_at` pasado este tiempo murió (maxDuration ≤ 300 s). */
export const LIMITE_SIN_FIN_MS = 10 * 60 * 1000;
/**
 * Cuánto hacia atrás mira el cron horario los fallos y las ejecuciones sin
 * fin. Corto a propósito: tiene que ser menor que `ESPERA_ENTRE_AVISOS_MS`
 * para que un mismo fallo no se avise dos veces.
 */
export const VENTANA_REVISION_MS = 3 * 60 * 60 * 1000;
/** Tras avisar de un cron, no se vuelve a avisar de él en este tiempo. */
export const ESPERA_ENTRE_AVISOS_MS = 20 * 60 * 60 * 1000;

interface CampoCron {
  valores: Set<number>;
  comodin: boolean;
}

function parsearCampo(txt: string, min: number, max: number): CampoCron {
  const valores = new Set<number>();
  const comodin = txt === "*";
  for (const parte of txt.split(",")) {
    const [rango = "", pasoTxt] = parte.split("/");
    const paso = pasoTxt ? Number(pasoTxt) : 1;
    if (!Number.isInteger(paso) || paso <= 0) throw new Error(`Paso no válido: ${parte}`);
    let desde: number;
    let hasta: number;
    if (rango === "*") {
      desde = min;
      hasta = max;
    } else if (rango.includes("-")) {
      const [a = NaN, b = NaN] = rango.split("-").map(Number);
      desde = a;
      hasta = b;
    } else {
      desde = Number(rango);
      hasta = pasoTxt ? max : desde;
    }
    if (!Number.isInteger(desde) || !Number.isInteger(hasta) || desde < min || hasta > max || desde > hasta) {
      throw new Error(`Campo de cron no válido: ${txt}`);
    }
    for (let v = desde; v <= hasta; v += paso) valores.add(v);
  }
  return { valores, comodin };
}

export interface ExpresionCron {
  minutos: CampoCron;
  horas: CampoCron;
  diasMes: CampoCron;
  meses: CampoCron;
  diasSemana: CampoCron;
}

/** Cron de 5 campos (minuto hora día-mes mes día-semana), en UTC. */
export function parsearCron(expr: string): ExpresionCron {
  const [cMin, cHora, cDiaMes, cMes, cDiaSem, ...resto] = expr.trim().split(/\s+/);
  if (!cMin || !cHora || !cDiaMes || !cMes || !cDiaSem || resto.length > 0) {
    throw new Error(`Expresión de cron no válida: ${expr}`);
  }
  const diasSemana = parsearCampo(cDiaSem, 0, 7);
  if (diasSemana.valores.has(7)) diasSemana.valores.add(0); // 7 = domingo
  return {
    minutos: parsearCampo(cMin, 0, 59),
    horas: parsearCampo(cHora, 0, 23),
    diasMes: parsearCampo(cDiaMes, 1, 31),
    meses: parsearCampo(cMes, 1, 12),
    diasSemana,
  };
}

function diaCoincide(e: ExpresionCron, d: Date): boolean {
  if (!e.meses.valores.has(d.getUTCMonth() + 1)) return false;
  const dm = e.diasMes.valores.has(d.getUTCDate());
  const ds = e.diasSemana.valores.has(d.getUTCDay());
  // Regla clásica de cron: si los dos están restringidos, basta uno.
  if (!e.diasMes.comodin && !e.diasSemana.comodin) return dm || ds;
  return dm && ds;
}

/**
 * Última hora prevista de ejecución que sea <= `limite` (UTC). Busca como mucho
 * 40 días hacia atrás; null si no hay ninguna.
 */
export function ultimaEjecucionPrevista(expr: string | ExpresionCron, limite: Date): Date | null {
  const e = typeof expr === "string" ? parsearCron(expr) : expr;
  const horas = Array.from(e.horas.valores).sort((a, b) => b - a);
  const minutos = Array.from(e.minutos.valores).sort((a, b) => b - a);
  const tope = limite.getTime();
  const dia = new Date(Date.UTC(limite.getUTCFullYear(), limite.getUTCMonth(), limite.getUTCDate()));
  for (let i = 0; i <= 40; i++) {
    if (diaCoincide(e, dia)) {
      for (const h of horas) {
        for (const m of minutos) {
          const t = dia.getTime() + h * 3600_000 + m * 60_000;
          if (t <= tope) return new Date(t);
        }
      }
    }
    dia.setUTCDate(dia.getUTCDate() - 1);
  }
  return null;
}

/** Nombre del job en `cron_runs` a partir de la ruta de `vercel.json`. */
export function jobDeRuta(ruta: string): string {
  const partes = (ruta.split("?")[0] ?? "").split("/").filter(Boolean);
  return partes[partes.length - 1] ?? ruta;
}

export interface FilaCronRun {
  job: string;
  started_at: string;
  ended_at: string | null;
  ok: boolean | null;
  errors_count: number | null;
}

export type TipoProblemaCron = "sin_ejecutar" | "sin_fin" | "fallo";

export interface ProblemaCron {
  job: string;
  tipo: TipoProblemaCron;
  detalle: string;
}

/**
 * Problemas de UN cron. `ultimaFila` es su ejecución más reciente (cualquier
 * fecha) y `recientes` las de las últimas `VENTANA_REVISION_MS`.
 *
 * Un cron que no ha registrado NUNCA nada no se da por caído: así los que
 * acaban de estrenar telemetría no saltan antes de su primera ejecución.
 */
export function problemasDeCron(input: {
  job: string;
  horario: string;
  ahora: Date;
  ultimaFila: FilaCronRun | null;
  recientes: FilaCronRun[];
}): ProblemaCron[] {
  const out: ProblemaCron[] = [];
  const ahora = input.ahora.getTime();

  if (input.ultimaFila) {
    const prevista = ultimaEjecucionPrevista(input.horario, new Date(ahora - GRACIA_SIN_EJECUTAR_MS));
    // Se admite que arranque hasta 2 min antes de la hora prevista.
    if (prevista && new Date(input.ultimaFila.started_at).getTime() < prevista.getTime() - 120_000) {
      out.push({
        job: input.job,
        tipo: "sin_ejecutar",
        detalle: `No se ha ejecutado desde ${input.ultimaFila.started_at}; tocaba el ${prevista.toISOString()} (${input.horario} UTC).`,
      });
    }
  }

  const desde = ahora - VENTANA_REVISION_MS;
  for (const f of input.recientes) {
    const ini = new Date(f.started_at).getTime();
    if (isNaN(ini) || ini < desde) continue;
    if (!f.ended_at && ahora - ini > LIMITE_SIN_FIN_MS) {
      out.push({
        job: input.job,
        tipo: "sin_fin",
        detalle: `La ejecución del ${f.started_at} no terminó (probable corte por tiempo).`,
      });
    } else if (f.ended_at && (f.ok === false || (f.errors_count ?? 0) > 0)) {
      out.push({
        job: input.job,
        tipo: "fallo",
        detalle: `La ejecución del ${f.started_at} terminó con ${f.errors_count ?? 0} error(es)${f.ok === false ? " (ok=false)" : ""}.`,
      });
    }
  }
  return out;
}

/** Huella del aviso: `cron:<job>:<día de Madrid>`. */
export function huellaAvisoCron(job: string, diaMadrid: string): string {
  return `cron:${job}:${diaMadrid}`;
}

/** Prefijo de las huellas de un cron (para buscar avisos anteriores). */
export function prefijoHuellaCron(job: string): string {
  return `cron:${job}:`;
}
