import { describe, it, expect } from "vitest";
import { avisoDocumento, cuantasFaltan, evaluarPreFirma, queFaltaPaso1, type DatosQueFalta } from "./que-falta";

const COMPLETO: DatosQueFalta = {
  tipo: "particular",
  nombre: "Marta",
  telefono: "+34 612 345 678",
  email: "marta@example.com",
  taxId: "12345678Z",
  direccion: { calle: "Mar", cp: "07150", poblacion: "Andratx" },
  fiscal: null,
};

const pendientes = (d: DatosQueFalta) =>
  queFaltaPaso1(d)
    .filter((i) => !i.hecho)
    .map((i) => i.texto);

describe("queFaltaPaso1", () => {
  it("todo relleno → nada pendiente", () => {
    expect(pendientes(COMPLETO)).toEqual([]);
    expect(cuantasFaltan(queFaltaPaso1(COMPLETO))).toBe(0);
  });

  it("vacío → nombre, teléfono, dirección, DNI y email, con las palabras del campo", () => {
    const vacio: DatosQueFalta = {
      ...COMPLETO,
      nombre: "",
      telefono: "",
      email: "",
      taxId: "",
      direccion: { calle: "", cp: "", poblacion: "" },
    };
    expect(pendientes(vacio)).toEqual(["Nombre", "Teléfono", "Dirección de instalación", "DNI / NIE", "Email"]);
  });

  it("DNI con la letra mal → «DNI / NIE válido»", () => {
    expect(pendientes({ ...COMPLETO, taxId: "12345678B" })).toEqual(["DNI / NIE válido"]);
  });

  it("empresa: razón social y CIF; el autónomo usa DNI", () => {
    const empresa = { ...COMPLETO, tipo: "empresa" as const, nombre: "", taxId: "12345678Z" };
    expect(pendientes(empresa)).toEqual(["Razón social", "CIF válido"]);
    expect(pendientes({ ...empresa, nombre: "Aguas SL", taxId: "B12345678" })).toEqual([]);
    expect(pendientes({ ...COMPLETO, tipo: "autonomo" })).toEqual([]);
  });

  it("fiscal distinta: añade «Dirección fiscal» y la exige completa", () => {
    const d = { ...COMPLETO, fiscal: { calle: "Sol", cp: "", poblacion: "Palma" } };
    expect(pendientes(d)).toEqual(["Dirección fiscal"]);
    expect(queFaltaPaso1({ ...d, fiscal: { calle: "Sol", cp: "07001", poblacion: "Palma" } }).map((i) => i.clave)).toContain(
      "fiscal",
    );
  });

  it("dirección sin CP o sin población no cuenta (como la pre-firma)", () => {
    expect(pendientes({ ...COMPLETO, direccion: { calle: "Mar", cp: "", poblacion: "Andratx" } })).toEqual([
      "Dirección de instalación",
    ]);
  });
});

describe("avisoDocumento", () => {
  it("dice la letra que toca", () => {
    expect(avisoDocumento("particular", "12345678B")).toMatch(/«Z»/);
    expect(avisoDocumento("particular", "12345678Z")).toBeNull();
    expect(avisoDocumento("particular", "X1234567L")).toBeNull();
    expect(avisoDocumento("empresa", "B12345678")).toBeNull();
    expect(avisoDocumento("empresa", "12345678Z")).toMatch(/CIF/);
    expect(avisoDocumento("particular", "")).toBeNull();
  });
});

describe("evaluarPreFirma (copia de getContractPreSignReadiness)", () => {
  it("alquiler sin dirección ni IBAN bloquea; contado no", () => {
    const base = {
      cliente: { party_kind: "individual" as const, is_autonomo: false, tax_id: "", email: "", phone_primary: "" },
      direccion: null,
      banco: null,
      tieneFotoDni: false,
    };
    expect(evaluarPreFirma({ ...base, plan: "rental" }).blockers).toEqual([
      "Dirección de instalación",
      "IBAN del cliente (puede ser ES00 pendiente)",
    ]);
    expect(evaluarPreFirma({ ...base, plan: "cash" }).blockers).toEqual([]);
  });
});
