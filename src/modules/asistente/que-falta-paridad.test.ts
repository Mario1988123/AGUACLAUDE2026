import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Paridad: `evaluarPreFirma` (asistente, función pura) contra
 * `getContractPreSignReadiness` (contrato clásico, lee de BD). Se llama a la
 * acción real con una BD de mentira que sirve las mismas filas y se exige el
 * mismo resultado (checks, blockers y warnings) en todos los casos. Si
 * alguien cambia una regla en un sitio y no en el otro, esto falla.
 */

type Fila = Record<string, unknown> | null;
let filas: {
  contrato: Fila;
  cliente: Fila;
  direccion: Fila;
  banco: Fila;
  fotos: number;
} = { contrato: null, cliente: null, direccion: null, banco: null, fotos: 0 };

function fakeDb() {
  return {
    from(tabla: string) {
      const resolver = () => {
        if (tabla === "contracts") return { data: filas.contrato, error: null };
        if (tabla === "customers") return { data: filas.cliente, error: null };
        if (tabla === "addresses") return { data: filas.direccion, error: null };
        if (tabla === "customer_bank_accounts") return { data: filas.banco, error: null };
        if (tabla === "documents") return { count: filas.fotos, error: null };
        return { data: null, error: null };
      };
      const cadena: Record<string, unknown> = {};
      for (const m of ["select", "eq", "is", "order", "limit", "in"]) cadena[m] = () => cadena;
      cadena.single = () => Promise.resolve(resolver());
      cadena.maybeSingle = () => Promise.resolve(resolver());
      cadena.then = (ok: (v: unknown) => unknown) => Promise.resolve(resolver()).then(ok);
      return cadena;
    },
  };
}

vi.mock("server-only", () => ({}));
vi.mock("@/shared/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/shared/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb() }));
vi.mock("@/shared/lib/auth/session", () => ({
  requireSession: async () => ({ company_id: "co", user_id: "u", roles: ["company_admin"], is_superadmin: false }),
}));
// Las firmas dibujadas dependen del contrato y no se copian (fase 8).
vi.mock("@/modules/contracts/firmas-dibujadas", () => ({ firmasQueFaltan: async () => [] }));

import { getContractPreSignReadiness } from "@/modules/contracts/pre-sign-actions";
import { evaluarPreFirma, type PlanFirma } from "./que-falta";

type Caso = {
  nombre: string;
  plan: PlanFirma;
  party_kind: "individual" | "company";
  is_autonomo: boolean | null;
  tax_id: string | null;
  email: string | null;
  phone_primary: string | null;
  direccion: { street: string | null; postal_code: string | null; city: string | null } | null;
  banco: { is_validated: boolean } | null;
  fotos: number;
};

const BASE: Caso = {
  nombre: "particular completo en alquiler",
  plan: "rental",
  party_kind: "individual",
  is_autonomo: false,
  tax_id: "12345678Z",
  email: "a@b.es",
  phone_primary: "+34 612345678",
  direccion: { street: "Mar", postal_code: "07150", city: "Andratx" },
  banco: { is_validated: true },
  fotos: 1,
};

const CASOS: Caso[] = [
  BASE,
  { ...BASE, nombre: "DNI con letra mal", tax_id: "12345678B" },
  { ...BASE, nombre: "DNI en minúsculas y con espacio", tax_id: " 12345678z " },
  { ...BASE, nombre: "NIE válido", tax_id: "X1234567L" },
  { ...BASE, nombre: "DNI comodín de contado", tax_id: "12345678A", plan: "cash" },
  { ...BASE, nombre: "sin DNI", tax_id: null },
  { ...BASE, nombre: "sin DNI (vacío)", tax_id: "   " },
  { ...BASE, nombre: "empresa con CIF", party_kind: "company", tax_id: "B12345678" },
  { ...BASE, nombre: "empresa con DNI", party_kind: "company", tax_id: "12345678Z" },
  { ...BASE, nombre: "autónomo con DNI", party_kind: "company", is_autonomo: true, tax_id: "12345678Z" },
  { ...BASE, nombre: "autónomo con CIF", party_kind: "company", is_autonomo: true, tax_id: "B12345678" },
  { ...BASE, nombre: "autónomo null", party_kind: "company", is_autonomo: null, tax_id: "B12345678" },
  { ...BASE, nombre: "sin email ni teléfono", email: null, phone_primary: "" },
  { ...BASE, nombre: "sin dirección en alquiler", direccion: null },
  { ...BASE, nombre: "dirección sin CP", direccion: { street: "Mar", postal_code: null, city: "Andratx" } },
  { ...BASE, nombre: "dirección sin dirección en contado", plan: "cash", direccion: null, banco: null },
  { ...BASE, nombre: "renting sin IBAN", plan: "renting", banco: null },
  { ...BASE, nombre: "IBAN pendiente ES00", banco: { is_validated: false } },
  { ...BASE, nombre: "sin foto del DNI", fotos: 0 },
  { ...BASE, nombre: "plan desconocido", plan: null, banco: null, direccion: null },
];

beforeEach(() => {
  filas = { contrato: null, cliente: null, direccion: null, banco: null, fotos: 0 };
});

describe("paridad evaluarPreFirma ↔ getContractPreSignReadiness", () => {
  for (const c of CASOS) {
    it(c.nombre, async () => {
      filas = {
        // La forma de pago de las cuotas va aparte en el asistente (como las
        // firmas dibujadas): aquí, ya puesta.
        contrato: { customer_id: "cli", plan_type: c.plan, payment_method_recurring: "direct_debit" },
        cliente: {
          id: "cli",
          party_kind: c.party_kind,
          is_autonomo: c.is_autonomo,
          legal_name: null,
          trade_name: null,
          first_name: "X",
          last_name: null,
          email: c.email,
          phone_primary: c.phone_primary,
          phone_secondary: null,
          tax_id: c.tax_id,
          notes: null,
        },
        direccion: c.direccion ? { id: "d", street_type: "calle", ...c.direccion } : null,
        banco: c.banco ? { id: "b", iban: "ES0000000000000000000000", account_holder_name: null, ...c.banco } : null,
        fotos: c.fotos,
      };
      const clasico = await getContractPreSignReadiness("contrato");
      const puro = evaluarPreFirma({
        cliente: {
          party_kind: c.party_kind,
          is_autonomo: c.is_autonomo,
          tax_id: c.tax_id,
          email: c.email,
          phone_primary: c.phone_primary,
        },
        direccion: c.direccion,
        banco: c.banco,
        tieneFotoDni: c.fotos > 0,
        plan: c.plan,
      });
      expect(clasico).not.toBeNull();
      expect(puro.checks).toEqual(clasico!.checks);
      expect(puro.blockers).toEqual(clasico!.blockers);
      expect(puro.warnings).toEqual(clasico!.warnings);
    });
  }
});

describe("forma de pago de las cuotas (Mario 2026-12-04)", () => {
  it("alquiler sin forma de pago: bloquea la firma; contado no", async () => {
    const cliente = {
      id: "cli",
      party_kind: "individual",
      is_autonomo: false,
      legal_name: null,
      trade_name: null,
      first_name: "X",
      last_name: null,
      email: "a@b.es",
      phone_primary: "+34 612345678",
      phone_secondary: null,
      tax_id: "12345678Z",
      notes: null,
    };
    const resto = {
      cliente,
      direccion: { id: "d", street_type: "calle", street: "Mar", postal_code: "07150", city: "Andratx" },
      banco: { id: "b", iban: "ES0000000000000000000000", account_holder_name: null, is_validated: true },
      fotos: 1,
    };
    filas = { ...resto, contrato: { customer_id: "cli", plan_type: "rental", monthly_cents: 3290, payment_method_recurring: null } };
    const sin = await getContractPreSignReadiness("contrato");
    expect(sin!.blockers).toContain("Forma de pago de las cuotas");
    expect(sin!.forma_pago).toEqual({ necesaria: true, actual: null, plan: "rental" });

    filas = { ...resto, contrato: { customer_id: "cli", plan_type: "rental", monthly_cents: 3290, payment_method_recurring: "transfer" } };
    const con = await getContractPreSignReadiness("contrato");
    expect(con!.blockers).not.toContain("Forma de pago de las cuotas");
    expect(con!.forma_pago).toEqual({ necesaria: true, actual: "transfer", plan: "rental" });

    // «Financiera» solo vale en renting: en un alquiler cuenta como que falta.
    filas = { ...resto, contrato: { customer_id: "cli", plan_type: "rental", monthly_cents: 3290, payment_method_recurring: "financing" } };
    const finAlquiler = await getContractPreSignReadiness("contrato");
    expect(finAlquiler!.blockers).toContain("Forma de pago de las cuotas");
    expect(finAlquiler!.forma_pago.actual).toBeNull();

    filas = { ...resto, contrato: { customer_id: "cli", plan_type: "renting", monthly_cents: 3290, payment_method_recurring: "financing" } };
    const finRenting = await getContractPreSignReadiness("contrato");
    expect(finRenting!.blockers).not.toContain("Forma de pago de las cuotas");
    expect(finRenting!.forma_pago).toEqual({ necesaria: true, actual: "financing", plan: "renting" });

    filas = { ...resto, contrato: { customer_id: "cli", plan_type: "cash", payment_method_recurring: null } };
    const contado = await getContractPreSignReadiness("contrato");
    expect(contado!.forma_pago.necesaria).toBe(false);
    expect(contado!.blockers).not.toContain("Forma de pago de las cuotas");
  });
});
