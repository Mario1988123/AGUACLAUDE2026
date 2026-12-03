import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { bloqueosInicio } from "./estado";
import { RETIRADA_VACIA } from "./borrador";
import { firmaRetiradaCompleta, fotosRetiradaHechas, hechosRetirada, notasCierreRetirada } from "./retirada";

/**
 * Paridad: las reglas de la retirada del parte nuevo (`retirada.ts`) contra
 * `UninstallWizard` TAL CUAL está en el fichero. Se recortan del código
 * fuente las expresiones de cada paso y el bloque `notesFinal`, se ejecutan
 * con los mismos datos y se comparan. Si alguien cambia una regla en un
 * sitio y no en el otro, esto falla.
 */

const FUENTE = readFileSync(fileURLToPath(new URL("../installations/uninstall-wizard.tsx", import.meta.url)), "utf8");

function expresion(re: RegExp, que: string): string {
  const m = re.exec(FUENTE);
  if (!m?.[1]) throw new Error(`No encuentro ${que} en uninstall-wizard.tsx: revisa la paridad.`);
  return m[1];
}

function evaluar(expr: string, ctx: Record<string, unknown>): unknown {
  const nombres = Object.keys(ctx);
  return new Function(...nombres, `return (${expr});`)(...nombres.map((n) => ctx[n]));
}

const exprFotos = expresion(/onClick=\{\(\) => setStep\(4\)\}\s*disabled=\{([^}]+)\}/, "la regla del paso de fotos");
const exprFirma = expresion(/onClick=\{\(\) => setStep\(5\)\}\s*disabled=\{([^}]+)\}/, "la regla del paso de firma");
const exprEmpezar = expresion(/function startParte\(\) \{\s*if \(([^)]+)\) \{/, "la regla de empezar");
const exprCerrar = expresion(/onClick=\{finishUninstall\}\s*disabled=\{([^}]+)\}/, "la regla de cerrar");
const exprCerrarFirma = expresion(/function finishUninstall\(\) \{\s*if \(([^)]+)\) \{/, "la firma al cerrar");

function notasDelClasico(): (ctx: Record<string, unknown>) => string {
  const ini = FUENTE.indexOf("const notesFinal = [");
  const fin = FUENTE.indexOf('.join("\\n");', ini);
  if (ini < 0 || fin < 0) throw new Error("No encuentro `notesFinal` en uninstall-wizard.tsx: revisa la paridad.");
  const bloque = FUENTE.slice(ini, fin + '.join("\\n");'.length);
  const js = ts.transpileModule(
    `function fabricar(ctx) {
      const { equipState, customerDamage, damageDesc, retrievalNotes, destWarehouse } = ctx;
      ${bloque}
      return notesFinal;
    }`,
    { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.None } },
  ).outputText;
  return new Function(`${js}; return fabricar;`)() as (ctx: Record<string, unknown>) => string;
}

const notasClasico = notasDelClasico();
const DESTINO = "0b7c0d3e-1111-4222-8333-444455556666";

describe("retirada: paridad con UninstallWizard", () => {
  it("notas de cierre idénticas", () => {
    const casos = [
      { estado: "operative", desperfecto: false, desperfectoTexto: "", notas: "", destino: DESTINO },
      { estado: "damaged", desperfecto: true, desperfectoTexto: "", notas: "", destino: DESTINO },
      { estado: "needs_review", desperfecto: true, desperfectoTexto: "Golpe en el lateral", notas: "Sin grifo", destino: DESTINO },
      // El texto del desperfecto sin marcar no sale (como en el clásico).
      { estado: "operative", desperfecto: false, desperfectoTexto: "olvidado", notas: "  espacios  ", destino: DESTINO },
    ];
    for (const c of casos) {
      const clasico = notasClasico({
        equipState: c.estado,
        customerDamage: c.desperfecto,
        damageDesc: c.desperfectoTexto,
        retrievalNotes: c.notas,
        destWarehouse: c.destino,
      });
      expect(notasCierreRetirada(c)).toBe(clasico);
    }
  });

  it("fotos: hace falta al menos una (de cualquier tipo)", () => {
    for (const fotos of [[], [{ category: "equipment" }], [{ category: "damage" }], [{ category: "extra" }, { category: "extra" }]]) {
      const bloqueadoClasico = evaluar(exprFotos, { photos: fotos }) as boolean;
      expect(!fotosRetiradaHechas(fotos)).toBe(bloqueadoClasico);
    }
  });

  it("firma: nombre y trazo", () => {
    for (const [nombre, firma] of [
      ["Ana", "data:image/png;base64,x"],
      ["  ", "data:image/png;base64,x"],
      ["Ana", null],
      ["", null],
    ] as Array<[string, string | null]>) {
      const bloqueadoClasico = evaluar(exprFirma, { signatureData: firma, signerName: nombre }) as boolean;
      expect(!firmaRetiradaCompleta(nombre, firma)).toBe(bloqueadoClasico);
    }
  });

  it("empezar: sin fecha no se empieza", () => {
    for (const scheduledAt of [null, "2026-12-03T09:00:00.000Z"]) {
      const bloqueadoClasico = evaluar(exprEmpezar, { scheduledAt }) as boolean;
      const nuevo = bloqueosInicio({
        status: "scheduled",
        contratoId: null,
        contratoEstado: null,
        incidenciaAbierta: false,
        scheduledAt,
        ahora: Date.parse("2026-12-03T08:00:00.000Z"),
      });
      expect(nuevo.some((b) => b.clave === "sin_fecha")).toBe(bloqueadoClasico);
    }
  });

  it("cerrar: hace falta la firma del cliente y el almacén de destino", () => {
    for (const destino of [null, DESTINO]) {
      const bloqueadoClasico = evaluar(exprCerrar, { pending: false, destWarehouse: destino ?? "" }) as boolean;
      const h = hechosRetirada({
        status: "in_progress",
        fotos: [],
        firmas: [],
        borrador: { ...RETIRADA_VACIA, destino },
      });
      expect(!h.destino).toBe(bloqueadoClasico);
    }
    for (const firmada of [false, true]) {
      const bloqueadoClasico = evaluar(exprCerrarFirma, { signatureData: firmada ? "data:image/png;base64,x" : null }) as boolean;
      const h = hechosRetirada({
        status: "in_progress",
        fotos: [],
        firmas: firmada ? [{ signer_role: "customer", context: "final" }] : [],
        borrador: RETIRADA_VACIA,
      });
      expect(!h.firma).toBe(bloqueadoClasico);
    }
  });

  it("los dos mandan el almacén de descarga elegido al cerrar (2026-12-03)", () => {
    const nuevo = readFileSync(fileURLToPath(new URL("./retirada-pantalla.tsx", import.meta.url)), "utf8");
    expect(FUENTE).toMatch(/almacen_descarga_id: destWarehouse,/);
    expect(nuevo).toMatch(/almacen_descarga_id: r\.destino,/);
    // Y proponen el mismo por defecto (el de la orden), con la misma función.
    expect(FUENTE).toMatch(/destinoPropuestoRetirada\(/);
    expect(nuevo).toMatch(/destinoPropuestoRetirada\(datos\.almacenes, datos\.destinoOrden\)/);
  });
});
