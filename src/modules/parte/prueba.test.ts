import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PRUEBA_VACIA } from "./borrador";
import { firmanteValido, firmasCompletas, frasePrueba, lineaOrigenPrueba, pasoDePrueba, pasosHechosPrueba } from "./prueba";
import { textosEntrada } from "./entradas";

/**
 * Paridad con `SignAndInstallButton` (sign-install-modal.tsx): se recortan
 * del fuente las condiciones que frenan cada paso y el envío, y se comparan
 * con las del parte nuevo.
 */
const FUENTE = readFileSync(fileURLToPath(new URL("../free-trials/sign-install-modal.tsx", import.meta.url)), "utf8");

function expresion(re: RegExp, que: string): string {
  const m = re.exec(FUENTE);
  if (!m?.[1]) throw new Error(`No encuentro ${que} en sign-install-modal.tsx: revisa la paridad.`);
  return m[1];
}

function evaluar(expr: string, ctx: Record<string, unknown>): boolean {
  const nombres = Object.keys(ctx);
  return new Function(...nombres, `return (${expr});`)(...nombres.map((n) => ctx[n])) as boolean;
}

const exprFirmante = expresion(/if \(step === 3\) \{\s*if \(([^{]+)\) \{/, "la regla del firmante");
const exprFirmaCliente = expresion(/if \(step === 4\) \{\s*if \(([^{]+)\) \{/, "la regla de la firma del cliente");
const exprEnvio = expresion(/function submit\(\) \{\s*if \(([^{]+)\) \{/, "la regla del envío");

describe("prueba gratuita: paridad con el diálogo clásico", () => {
  it("el firmante necesita nombre", () => {
    for (const n of ["Ana", "", "   "]) {
      expect(!firmanteValido(n)).toBe(evaluar(exprFirmante, { signerName: n }));
    }
  });
  it("hace falta la firma del cliente para seguir", () => {
    for (const f of [null, "data:image/png;base64,x"]) {
      const b = { ...PRUEBA_VACIA, provisional: true, firmante: "Ana", firmaCliente: f };
      expect(pasoDePrueba(b).alcanzable < 4).toBe(evaluar(exprFirmaCliente, { customerSig: f }));
    }
  });
  it("el envío pide las dos firmas", () => {
    for (const c of [null, "data:image/png;base64,c"]) {
      for (const t of [null, "data:image/png;base64,t"]) {
        expect(!firmasCompletas(c, t)).toBe(evaluar(exprEnvio, { customerSig: c, repSig: t }));
      }
    }
  });
});

describe("prueba gratuita: se retoma donde se dejó", () => {
  it("nada contestado → llegada, se puede ir a equipos", () => {
    expect(pasoDePrueba(PRUEBA_VACIA)).toEqual({ paso: 1, alcanzable: 2 });
    expect([...pasosHechosPrueba(PRUEBA_VACIA)]).toEqual([]);
  });
  it("tipo elegido → firma; firmado → cierre", () => {
    expect(pasoDePrueba({ ...PRUEBA_VACIA, provisional: false })).toEqual({ paso: 3, alcanzable: 3 });
    const firmada = { ...PRUEBA_VACIA, provisional: true, firmante: "Ana", firmaCliente: "data:image/png;base64,x" };
    expect(pasoDePrueba(firmada)).toEqual({ paso: 4, alcanzable: 4 });
    expect([...pasosHechosPrueba(firmada)]).toEqual([1, 2, 3]);
  });
  it("una firma sin nombre no cuenta", () => {
    expect(pasoDePrueba({ ...PRUEBA_VACIA, provisional: true, firmaCliente: "data:image/png;base64,x" }).paso).toBe(3);
  });
});

describe("prueba gratuita: textos", () => {
  it("frase del albarán", () => {
    expect(frasePrueba(1, 10)).toBe("Recibo el equipo en depósito para probarlo 10 días y acepto las condiciones del albarán.");
    expect(frasePrueba(2, null)).toBe("Recibo los 2 equipos en depósito y acepto las condiciones del albarán.");
  });
  it("de dónde sale (lo que haya)", () => {
    const furgo = { nombre: "Furgo 1", esLaMia: true };
    expect(lineaOrigenPrueba({ almacen: furgo, hay: 3, necesita: 1 })).toEqual({ texto: "Sale de tu furgoneta · quedan 3", falta: false });
    expect(lineaOrigenPrueba({ almacen: furgo, hay: 0, necesita: 1 }).falta).toBe(true);
    expect(lineaOrigenPrueba({ almacen: { nombre: "Central", esLaMia: false }, hay: 1, necesita: 2 }).texto).toBe(
      "Solo queda 1: se descuenta lo que haya y se avisará a la oficina para cuadrar el stock.",
    );
    expect(lineaOrigenPrueba({ almacen: null, hay: 0, necesita: 1 }).falta).toBe(true);
  });

  it("furgoneta vacía: sale del almacén principal (I3)", () => {
    const furgo = { nombre: "Furgo", esLaMia: true };
    expect(lineaOrigenPrueba({ almacen: furgo, hay: 0, necesita: 1, respaldo: { nombre: "Andratx", hay: 4 } })).toEqual({
      texto: "En tu furgoneta no queda ninguno: sale de Andratx · quedan 4",
      falta: false,
    });
    expect(lineaOrigenPrueba({ almacen: furgo, hay: 1, necesita: 2, respaldo: { nombre: "Andratx", hay: 4 } }).falta).toBe(false);
    expect(lineaOrigenPrueba({ almacen: furgo, hay: 0, necesita: 1, respaldo: { nombre: "Andratx", hay: 0 } }).falta).toBe(true);
  });
});

describe("entradas por tipo (Regla del Verbo)", () => {
  it("instalación normal: los textos de la fase 7, sin cambios", () => {
    expect(textosEntrada({ kind: "normal", status: "scheduled", paso: null })).toEqual({
      verbo: "Empezar",
      titulo: "Empezar el parte",
      detalle: "Parte paso a paso. El parte clásico sigue abajo.",
      etiqueta: "Parte de instalación",
    });
    expect(textosEntrada({ kind: null, status: "in_progress", paso: 4 })?.titulo).toBe("Seguir · paso 4 Cobro");
    expect(textosEntrada({ kind: "normal", status: "completed", paso: null })).toBeNull();
  });
  it("retirada: empezar o seguir; pausada o cerrada, nada", () => {
    expect(textosEntrada({ kind: "uninstall", status: "scheduled", paso: null })?.verbo).toBe("Empezar retirada");
    expect(textosEntrada({ kind: "uninstall", status: "in_progress", paso: null })?.verbo).toBe("Seguir la retirada");
    expect(textosEntrada({ kind: "uninstall", status: "paused", paso: null })).toBeNull();
    expect(textosEntrada({ kind: "uninstall", status: "completed", paso: null })).toBeNull();
  });
  it("prueba: solo sin instalar y si quien mira la puede instalar", () => {
    const base = { kind: "free_trial", status: "scheduled", paso: null };
    expect(textosEntrada({ ...base, prueba: { estado: "scheduled", puedeInstalar: true } })?.verbo).toBe("Instalar la prueba");
    expect(textosEntrada({ ...base, prueba: { estado: "scheduled", puedeInstalar: false } })).toBeNull();
    expect(textosEntrada({ ...base, prueba: { estado: "installed", puedeInstalar: true } })).toBeNull();
    expect(textosEntrada({ ...base, prueba: null })).toBeNull();
    expect(textosEntrada({ kind: "relocation", status: "scheduled", paso: null })).toBeNull();
  });
});
