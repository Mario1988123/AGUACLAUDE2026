import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { cobroGestionado } from "@/modules/installations/cobros-gestionados";
import { pagosDelAlcance } from "@/modules/contracts/instalaciones-por-direccion";
import { hechosParte, type DatosEstadoParte, type PagoParte } from "./estado";

/**
 * Paridad: `hechosParte` (parte nuevo, función pura) contra el bloque
 * «GATING DE PASOS» de `InstallationWizard` TAL CUAL está en el fichero.
 * Se recorta el bloque del código fuente (de `const initialStateSig` a
 * `function tryGoTo`), se transpila y se ejecuta con los mismos datos. Si
 * alguien cambia una regla en un sitio y no en el otro, esto falla.
 *
 * Correspondencia (el orden de pasos cambia, las reglas no):
 *   step1Done ↔ llegada · step2Done ↔ sitio · step3Done ↔ cobro ·
 *   step4Done ↔ fotos · step5Done ↔ firma.
 * Única diferencia deliberada (B7): sitio sin contestar (has_previous_damage
 * nulo) aquí no está hecho; el clásico lee `?? false` y lo da por hecho.
 */

const RUTA_WIZARD = fileURLToPath(new URL("../installations/installation-wizard.tsx", import.meta.url));

type Firma = { signer_role: string; context: string | null };
type Clasico = {
  step1Done: boolean;
  step2Done: boolean;
  step3Done: boolean;
  step4Done: boolean;
  step5Done: boolean;
};
type Fabrica = (ctx: Record<string, unknown>) => Clasico;

function fabricaDelClasico(): Fabrica {
  const fuente = readFileSync(RUTA_WIZARD, "utf8");
  const ini = fuente.indexOf("const initialStateSig = signatures.find(");
  const fin = fuente.indexOf("function tryGoTo(");
  if (ini < 0 || fin < 0 || fin < ini) {
    throw new Error("No encuentro el bloque de pasos en installation-wizard.tsx: revisa la paridad.");
  }
  const bloque = fuente.slice(ini, fin);
  const envuelto = `function fabricar(ctx) {
    const { signatures, status, hasPreviousDamage, needsCountertopDrilling, isUninstall,
      cobroPorInstalacion, payments, pagosDelAlcance, useState, cobroGestionado, photos,
      finalSignatureSaved, step } = ctx;
    ${bloque}
    void canGoTo;
    return { step1Done, step2Done, step3Done, step4Done, step5Done };
  }`;
  const js = ts.transpileModule(envuelto, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.None },
  }).outputText;
  return new Function(`${js}; return fabricar;`)() as Fabrica;
}

const fabricar = fabricaDelClasico();

type Caso = {
  nombre: string;
  status: string;
  dano: boolean | null;
  agujero: boolean | null;
  firmas: Firma[];
  fotos: string[];
  pagos: PagoParte[];
  lineasDeEsta?: string[];
};

function clasico(c: Caso): Clasico {
  return fabricar({
    signatures: c.firmas,
    status: c.status,
    // Lo que le pasa la ficha clásica: `?? false`.
    hasPreviousDamage: c.dano ?? false,
    needsCountertopDrilling: c.agujero ?? false,
    isUninstall: false,
    cobroPorInstalacion: c.lineasDeEsta ? { lineasDeEsta: c.lineasDeEsta } : null,
    payments: c.pagos,
    pagosDelAlcance,
    useState: (v: unknown) => [v, () => {}],
    cobroGestionado,
    photos: c.fotos.map((category) => ({ category })),
    // Igual que el useState inicial del wizard.
    finalSignatureSaved: Boolean(c.firmas.find((s) => s.signer_role === "customer" && s.context === "final")),
    step: 1,
  });
}

function nuevo(c: Caso) {
  const datos: DatosEstadoParte = {
    status: c.status,
    has_previous_damage: c.dano,
    needs_countertop_drilling: c.agujero,
    firmas: c.firmas,
    fotos: c.fotos.map((category) => ({ category })),
    // El cargador recorta al alcance «esta» como el clásico al abrir.
    pagos: c.lineasDeEsta ? pagosDelAlcance(c.pagos, new Set(c.lineasDeEsta), "esta") : c.pagos,
  };
  return hechosParte(datos);
}

const pago = (p: Partial<PagoParte> & { id: string }): PagoParte => ({
  concept: "Fianza",
  amount_cents: 7900,
  method: "cash",
  moment: "on_signature",
  status: "pending",
  ...p,
});

const FIRMA_INICIAL: Firma = { signer_role: "customer", context: "initial_state" };
const FIRMA_FINAL: Firma = { signer_role: "customer", context: "final" };
const FIRMA_TECNICO: Firma = { signer_role: "representative", context: "final" };

const ESTADOS = ["scheduled", "in_progress", "paused", "completed", "incident_pending", "unscheduled"];
const SITIOS: Array<[boolean, boolean]> = [
  [false, false],
  [true, false],
  [false, true],
  [true, true],
];
const FIRMAS: Firma[][] = [[], [FIRMA_INICIAL], [FIRMA_FINAL], [FIRMA_INICIAL, FIRMA_FINAL], [FIRMA_TECNICO]];
const FOTOS: string[][] = [[], ["equipment"], ["connection"], ["equipment", "connection"], ["extra", "damage"]];
const PAGOS: PagoParte[][] = [
  [],
  [pago({ id: "a" })],
  [pago({ id: "a", status: "paid" })],
  [pago({ id: "a", moment: "on_installation" })],
  [pago({ id: "a", method: "direct_debit" })],
  [pago({ id: "a", cobrar_en_oficina: true })],
  [pago({ id: "a", status: "paid" }), pago({ id: "b", moment: "periodic", status: "pending" })],
];

function casos(): Caso[] {
  const out: Caso[] = [];
  for (const status of ESTADOS)
    for (const [dano, agujero] of SITIOS)
      for (const firmas of FIRMAS)
        for (const fotos of FOTOS)
          for (const pagos of PAGOS)
            out.push({ nombre: `${status}/${dano}/${agujero}/${firmas.length}/${fotos.join("+")}/${pagos.length}`, status, dano, agujero, firmas, fotos, pagos });
  return out;
}

describe("paridad del estado del parte con InstallationWizard", () => {
  it("el bloque del clásico se encuentra y se ejecuta", () => {
    const r = clasico({ nombre: "x", status: "scheduled", dano: false, agujero: false, firmas: [], fotos: [], pagos: [] });
    expect(r.step1Done).toBe(false);
  });

  it("mismo resultado en todas las combinaciones con el sitio contestado", () => {
    const lista = casos();
    expect(lista.length).toBeGreaterThan(4000);
    for (const c of lista) {
      const a = clasico(c);
      const b = nuevo(c);
      const par = {
        llegada: [a.step1Done, b.llegada],
        sitio: [a.step2Done, b.sitio],
        cobro: [a.step3Done, b.cobro],
        fotos: [a.step4Done, b.fotos],
        firma: [a.step5Done, b.firma],
      };
      for (const [k, [x, y]] of Object.entries(par)) {
        if (x !== y) throw new Error(`${c.nombre}: «${k}» clásico=${x} nuevo=${y}`);
      }
    }
  });

  it("varias direcciones: el alcance «esta» deja fuera los pagos de la otra instalación", () => {
    const pagos = [
      pago({ id: "a", contract_item_id: "l1", status: "paid" }),
      pago({ id: "b", contract_item_id: "l2" }),
    ];
    for (const lineasDeEsta of [["l1"], ["l2"], ["l1", "l2"], []]) {
      const c: Caso = { nombre: "dir", status: "in_progress", dano: false, agujero: false, firmas: [], fotos: [], pagos, lineasDeEsta };
      expect(nuevo(c).cobro).toBe(clasico(c).step3Done);
    }
  });

  it("diferencia deliberada (B7): sitio sin contestar no está hecho aquí", () => {
    const c: Caso = { nombre: "nulo", status: "in_progress", dano: null, agujero: null, firmas: [], fotos: [], pagos: [] };
    expect(clasico(c).step2Done).toBe(true);
    expect(nuevo(c).sitio).toBe(false);
  });
});
