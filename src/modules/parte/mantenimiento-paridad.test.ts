import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  COBRO_INICIAL,
  baseACobrar,
  cobroParaEnviar,
  errorCobro,
  hayQueCobrar,
  type ConfigCobroCierre,
  type EstadoCobro,
} from "@/modules/mant-incluido/bloque-cobro";
import { centimosAEuros, pagoEfectivo, totalConIva, type PagoEstado, type Tarifa } from "@/modules/mant-incluido/logica";
import type { DecisionCierre, DecisionCobro } from "@/modules/mant-por-maquina/logica";
import { cobroDeLaVisita, configCierreMant, type ConfigCierreMant, type VisitaCobroMant } from "./mantenimiento";
import {
  cobroElegido,
  cobroTrasCobrado,
  cobroTrasTarifa,
  entradaCierreMant,
  faltasMant,
  motivoNoCierre,
  puedeCerrarMant,
  type FormMant,
} from "./mantenimiento-cierre";

/**
 * Paridad del parte nuevo de mantenimiento con el clásico, ejecutando el
 * código del clásico TAL CUAL está en los ficheros:
 *
 * - `complete-form.tsx`: el cobro según la decisión, las faltas, el aviso,
 *   el `disabled` del botón, `elegirAlcance`, el relleno del importe de
 *   `bloque-cobro.tsx` y el OBJETO que se envía a
 *   `completeMaintenanceSafeAction`.
 * - `mantenimientos/[id]/page.tsx`: la configuración del cobro de la visita
 *   y las props con las que abre el formulario.
 *
 * Si alguien cambia una regla en un sitio y no en el otro, esto falla.
 */

const FORM = readFileSync(fileURLToPath(new URL("../maintenance/complete-form.tsx", import.meta.url)), "utf8");
const PAGINA = readFileSync(fileURLToPath(new URL("../../app/(tenant)/mantenimientos/[id]/page.tsx", import.meta.url)), "utf8");
const BLOQUE_COBRO = readFileSync(fileURLToPath(new URL("../mant-incluido/bloque-cobro.tsx", import.meta.url)), "utf8");

function expresion(fuente: string, re: RegExp, que: string): string {
  const m = re.exec(fuente);
  if (!m?.[1]) throw new Error(`No encuentro ${que}: revisa la paridad.`);
  return m[1];
}

/** Desde `inicio` (que acaba en «{»), el texto hasta su llave de cierre, incluida. */
function llaves(fuente: string, inicio: string, que: string): string {
  const i = fuente.indexOf(inicio);
  if (i < 0) throw new Error(`No encuentro ${que}: revisa la paridad.`);
  const desde = i + inicio.length - 1;
  let n = 0;
  for (let k = desde; k < fuente.length; k++) {
    if (fuente[k] === "{") n++;
    else if (fuente[k] === "}") {
      n--;
      if (n === 0) return fuente.slice(desde, k + 1);
    }
  }
  throw new Error(`Llaves sin cerrar en ${que}.`);
}

function trozo(fuente: string, desde: string, hasta: string, que: string): string {
  const i = fuente.indexOf(desde);
  const j = fuente.indexOf(hasta, i);
  if (i < 0 || j < 0) throw new Error(`No encuentro ${que}: revisa la paridad.`);
  return fuente.slice(i, j);
}

function js(codigo: string): string {
  return ts.transpileModule(codigo, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.None } }).outputText;
}

// Se transpila una vez por expresión y juego de nombres (son miles de casos).
const compiladas = new Map<string, (...args: unknown[]) => unknown>();

function evaluar(expr: string, ctx: Record<string, unknown>): unknown {
  const nombres = Object.keys(ctx);
  const clave = `${nombres.join(",")}::${expr}`;
  let fn = compiladas.get(clave);
  if (!fn) {
    fn = new Function(...nombres, `return (${js(`(${expr})`).trim().replace(/;$/, "")});`) as (...args: unknown[]) => unknown;
    compiladas.set(clave, fn);
  }
  return fn(...nombres.map((n) => ctx[n]));
}

// --- complete-form.tsx --------------------------------------------------------

const exprCobro = expresion(FORM, /const cobro = (decisionCobro[\s\S]*?: cobroBase);/, "`const cobro` en complete-form.tsx");
const exprFaltaAlcance = expresion(FORM, /const faltaAlcance = ([^;]+);/, "`faltaAlcance` en complete-form.tsx");
const exprFaltaDecision = expresion(FORM, /const faltaDecision = ([^;]+);/, "`faltaDecision` en complete-form.tsx");
const exprErrCobro = expresion(FORM, /const errCobro = ([^;]+);/, "`errCobro` en complete-form.tsx");
const exprEntrada = llaves(FORM, "completeMaintenanceSafeAction({", "la entrada de completeMaintenanceSafeAction");
const exprDisabled = expresion(FORM, /onClick=\{submit\}\s*disabled=\{([^}]+)\}/, "el disabled de «Completar mantenimiento»");
const exprMostrarAviso = expresion(
  FORM,
  /\{\((identificacionPendiente \|\| faltaDecision \|\| faltaAlcance \|\| errCobro)\) && \(/,
  "la condición del aviso",
);
const exprAviso = expresion(FORM, /\{(identificacionPendiente\s*\?[\s\S]*?: errCobro)\}\s*<\/p>/, "el texto del aviso");
const cuerpoElegirAlcance = llaves(FORM, "function elegirAlcance(v: \"solo_filtros\" | \"filtros_membrana\") {", "elegirAlcance");
const exprImporteCobrado = expresion(
  BLOQUE_COBRO,
  /cobrado: v,\s*importe: ([^\n]+?),?\n/,
  "el importe al marcar «Cobrado» en bloque-cobro.tsx",
);

type CtxForm = {
  cfg: ConfigCierreMant;
  f: FormMant;
};

function contextoClasico({ cfg, f }: CtxForm) {
  const cobro = evaluar(exprCobro, { decisionCobro: cfg.decisionCobro, decision: f.decision, cobroBase: cfg.cobro }) as
    | ConfigCobroCierre
    | null;
  const base = { pedirAlcance: cfg.pedirAlcance, alcance: f.alcance, decisionCobro: cfg.decisionCobro, decision: f.decision };
  const faltaAlcance = evaluar(exprFaltaAlcance, base) as boolean;
  const faltaDecision = evaluar(exprFaltaDecision, base) as boolean;
  const errCobro = evaluar(exprErrCobro, { errorCobro, cobro, alcance: f.alcance, estadoCobro: f.estadoCobro }) as string | null;
  return { cobro, faltaAlcance, faltaDecision, errCobro };
}

function entradaClasica(id: string, { cfg, f }: CtxForm) {
  const { cobro } = contextoClasico({ cfg, f });
  return evaluar(exprEntrada, {
    maintenanceId: id,
    notes: f.notas,
    items: f.items,
    pedirAlcance: cfg.pedirAlcance,
    alcance: f.alcance,
    alcanceMotivo: f.alcanceMotivo,
    cobro,
    hayQueCobrar,
    cobroParaEnviar,
    estadoCobro: f.estadoCobro,
    decisionCobro: cfg.decisionCobro,
    decision: f.decision,
  });
}

/** `elegirAlcance` del clásico con `setAlcance` y `setEstadoCobro` de mentira. */
const fabricarElegirAlcance = new Function(
  "ctx",
  js(`const { cobro, baseACobrar, centimosAEuros, totalConIva, setAlcance, setEstadoCobro } = ctx;
      return function elegirAlcance(v) ${cuerpoElegirAlcance};`),
) as (ctx: Record<string, unknown>) => (v: Tarifa) => void;

function elegirAlcanceClasico(cobro: ConfigCobroCierre | null, v: Tarifa, st: EstadoCobro): EstadoCobro {
  let estado = st;
  fabricarElegirAlcance({
    cobro,
    baseACobrar,
    centimosAEuros,
    totalConIva,
    setAlcance: () => undefined,
    setEstadoCobro: (fn: (s: EstadoCobro) => EstadoCobro) => {
      estado = fn(estado);
    },
  })(v);
  return estado;
}

// --- Casos --------------------------------------------------------------------

const PRECIOS = { solo_filtros: 3000, filtros_membrana: 5500 };
const COBRAR: ConfigCobroCierre = { modo: "cobrar", precios: PRECIOS, iva: 21, pagadoTarifa: null, pagadoCents: null };
const COBRAR_SIN_PRECIO: ConfigCobroCierre = {
  modo: "cobrar",
  precios: { solo_filtros: null, filtros_membrana: null },
  iva: 10,
  pagadoTarifa: null,
  pagadoCents: null,
};
const OFICINA: ConfigCobroCierre = { modo: "oficina", precios: PRECIOS, iva: 21, pagadoTarifa: "solo_filtros", pagadoCents: 3000 };
const OFICINA_MEMBRANA: ConfigCobroCierre = {
  modo: "oficina",
  precios: PRECIOS,
  iva: 21,
  pagadoTarifa: "filtros_membrana",
  pagadoCents: 5500,
};

const COBROS: Array<ConfigCobroCierre | null> = [null, COBRAR, COBRAR_SIN_PRECIO, OFICINA, OFICINA_MEMBRANA];
const DECISIONES_CFG: ConfigCierreMant["decisionCobro"][] = [
  null,
  { siSeCobra: COBRAR, siGarantia: null },
  { siSeCobra: COBRAR_SIN_PRECIO, siGarantia: OFICINA },
  { siSeCobra: null, siGarantia: null },
];
const ESTADOS_COBRO: EstadoCobro[] = [
  COBRO_INICIAL,
  { cobrado: true, metodo: "cash", importe: "36,30", motivo: "" },
  { cobrado: true, metodo: null, importe: "12", motivo: "x" },
  { cobrado: true, metodo: "card", importe: "", motivo: "" },
  { cobrado: false, metodo: "card", importe: "5", motivo: "  Pagará en oficina " },
  { cobrado: false, metodo: null, importe: "", motivo: "   " },
];
const ITEMS: FormMant["items"][] = [[], [{ product_id: "0b7c0d3e-1111-4222-8333-444455556666", quantity: 2 }]];

function* casos(): Generator<CtxForm> {
  for (const identificacionPendiente of [false, true])
    for (const pedirAlcance of [false, true])
      for (const cobro of COBROS)
        for (const decisionCobro of DECISIONES_CFG)
          for (const alcance of [null, "solo_filtros", "filtros_membrana"] as Array<Tarifa | null>)
            for (const decision of [null, "cobrar", "garantia"] as Array<DecisionCierre | null>)
              for (const estadoCobro of ESTADOS_COBRO)
                for (const [notas, alcanceMotivo, items] of [
                  ["", "", ITEMS[0]!],
                  ["Cambio de filtros", "  membrana sucia ", ITEMS[1]!],
                  ["", "   ", ITEMS[1]!],
                ] as Array<[string, string, FormMant["items"]]>)
                  yield {
                    cfg: { identificacionPendiente, pedirAlcance, cobro, decisionCobro },
                    f: { items, notas, alcance, alcanceMotivo, decision, estadoCobro },
                  };
}

const TODOS = Array.from(casos());
const ID = "11111111-2222-4333-8444-555555555555";

describe("mantenimiento: paridad con complete-form.tsx", () => {
  it(`hay muchos casos (${TODOS.length})`, () => {
    expect(TODOS.length).toBeGreaterThan(10_000);
  });

  it("el cobro según la decisión y las faltas, iguales", () => {
    for (const c of TODOS) {
      const cl = contextoClasico(c);
      expect(cobroElegido(c.cfg, c.f.decision)).toBe(cl.cobro);
      expect(faltasMant(c.cfg, c.f)).toStrictEqual({ faltaAlcance: cl.faltaAlcance, faltaDecision: cl.faltaDecision, errCobro: cl.errCobro });
    }
  });

  it("se puede cerrar exactamente cuando el clásico deja pulsar «Completar mantenimiento»", () => {
    for (const c of TODOS) {
      const cl = contextoClasico(c);
      const disabled = evaluar(exprDisabled, { pending: false, identificacionPendiente: c.cfg.identificacionPendiente, ...cl });
      expect(puedeCerrarMant(c.cfg, c.f)).toBe(!disabled);
    }
  });

  it("el aviso que impide cerrar es el mismo texto", () => {
    for (const c of TODOS) {
      const cl = contextoClasico(c);
      const ctx = { identificacionPendiente: c.cfg.identificacionPendiente, ...cl };
      const esperado = evaluar(exprMostrarAviso, ctx) ? evaluar(exprAviso, ctx) : null;
      expect(motivoNoCierre(c.cfg, c.f)).toBe(esperado);
    }
  });

  it("la ENTRADA de completeMaintenanceSafeAction es idéntica", () => {
    for (const c of TODOS) {
      expect(entradaCierreMant(ID, c.cfg, c.f)).toStrictEqual(entradaClasica(ID, c));
    }
  });

  it("elegir tarifa rellena el mismo importe", () => {
    for (const cobro of COBROS)
      for (const st of ESTADOS_COBRO)
        for (const v of ["solo_filtros", "filtros_membrana"] as Tarifa[]) {
          expect(cobroTrasTarifa(cobro, v, st)).toStrictEqual(elegirAlcanceClasico(cobro, v, st));
        }
  });

  it("marcar «Cobrado» / «No cobrado» rellena el mismo importe que bloque-cobro.tsx", () => {
    for (const cobro of COBROS.filter((x): x is ConfigCobroCierre => !!x))
      for (const st of ESTADOS_COBRO)
        for (const tarifa of [null, "solo_filtros", "filtros_membrana"] as Array<Tarifa | null>)
          for (const v of [true, false]) {
            const base = baseACobrar(cobro, tarifa);
            const total = base != null ? totalConIva(base, cobro.iva) : null;
            const importe = evaluar(exprImporteCobrado, { valor: st, total, centimosAEuros });
            expect(cobroTrasCobrado(cobro, tarifa, st, v)).toStrictEqual({ ...st, cobrado: v, importe });
          }
  });
});

// --- mantenimientos/[id]/page.tsx ------------------------------------------------

const bloquePrecios = trozo(PAGINA, "const preciosVisita = {", "// Visita extra: decisión y motivo", "el cobro de la visita en la ficha");
const bloqueDecision = trozo(PAGINA, "const decisionPendiente =", "const puedeMarcarPagado", "la decisión en la ficha");
const propIdentificacion = expresion(PAGINA, /identificacionPendiente=\{([^}]+)\}/, "la prop identificacionPendiente");
const propPedirAlcance = expresion(PAGINA, /pedirAlcance=\{([^}]+)\}/, "la prop pedirAlcance");
const propCobro = expresion(PAGINA, /\bcobro=\{([^}]+)\}/, "la prop cobro");
const propDecision = llaves(PAGINA, "decisionCobro={", "la prop decisionCobro").slice(1, -1);

const fabricaFicha = new Function(
  "ctx",
  js(`const { mantVisita, job, decisionVisita, pagoEfectivo } = ctx;
      ${bloquePrecios}
      ${bloqueDecision}
      return { cobroCierre, decisionPendiente, cobroSiSeCobra, cobroSiGarantia };`),
) as (ctx: Record<string, unknown>) => ReturnType<typeof cobroDeLaVisita>;

function resumen(iva: number, solo: number | null, memb: number | null) {
  return {
    iva,
    aplicado: { solo_filtros: { cents: solo, origen: null }, filtros_membrana: { cents: memb, origen: null } },
  } as unknown as VisitaCobroMant["resumen"];
}

const ESTADOS_PAGO: PagoEstado[] = ["incluido", "pendiente", "pagado_oficina", "cobrado_tecnico", "no_cobrado"];
const RESUMENES: Array<VisitaCobroMant["resumen"]> = [null, resumen(21, 3000, 5500), resumen(10, null, 5000), resumen(21, 2000, null)];

function* visitas(): Generator<VisitaCobroMant | null> {
  yield null;
  for (const r of RESUMENES)
    for (const guardado of ESTADOS_PAGO)
      for (const efectivo of ESTADOS_PAGO)
        for (const oficina of [null, { tarifa: "solo_filtros" as Tarifa, cents: 3000, metodo: "cash", at: "2026-12-01" }, { tarifa: null, cents: null, metodo: null, at: "x" }])
          yield { resumen: r, pagoGuardado: guardado, pagoEfectivo: efectivo, pagadoOficina: oficina };
}

describe("mantenimiento: paridad con mantenimientos/[id]/page.tsx", () => {
  it("configuración del cobro de la visita idéntica", () => {
    let n = 0;
    for (const mantVisita of visitas())
      for (const status of ["scheduled", "in_progress", "completed"])
        for (const decisionVisita of [null, "pendiente_decidir", "cobrar", "garantia"] as Array<DecisionCobro | null>) {
          const esperado = fabricaFicha({ mantVisita, job: { status }, decisionVisita, pagoEfectivo });
          expect(cobroDeLaVisita({ mantVisita, status, decisionVisita })).toStrictEqual(esperado);
          n++;
        }
    expect(n).toBeGreaterThan(1000);
  });

  it("las props del formulario de cierre, idénticas", () => {
    for (const hayModelo of [false, true])
      for (const identificacionPendiente of [false, true])
        for (const tipoEquipo of [null, "fuente", "osmosis", "horeca"] as const)
          for (const decisionPendiente of [false, true])
            for (const [cobroCierre, cobroSiSeCobra, cobroSiGarantia] of [
              [null, null, null],
              [COBRAR, COBRAR, null],
              [OFICINA, COBRAR_SIN_PRECIO, OFICINA],
            ] as Array<[ConfigCobroCierre | null, ConfigCobroCierre | null, ConfigCobroCierre | null]>) {
              const ctx = { hayModelo, identificacionPendiente, tipoEquipo, decisionPendiente, cobroCierre, cobroSiSeCobra, cobroSiGarantia };
              expect(configCierreMant(ctx)).toStrictEqual({
                identificacionPendiente: evaluar(propIdentificacion, ctx),
                pedirAlcance: evaluar(propPedirAlcance, ctx),
                cobro: evaluar(propCobro, ctx),
                decisionCobro: evaluar(propDecision, ctx),
              });
            }
  });
});
