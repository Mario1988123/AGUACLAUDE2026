import { describe, it, expect } from "vitest";
import {
  camposAltaCliente,
  claveEntrada,
  entradaDireccion,
  formularioDesdeCliente,
  formularioVacio,
  patchCliente,
  validarPaso1,
  type ClientePaso1,
  type DireccionGuardada,
  type FormPaso1,
} from "./paso-datos";

const DIR: DireccionGuardada = {
  id: "d1",
  kind: "home",
  label: null,
  is_primary: true,
  contact_name: "Portero",
  contact_phone: "600111222",
  street_type: "calle",
  street: "Mar",
  street_number: "12",
  portal: null,
  floor: "2",
  door: "B",
  postal_code: "07150",
  city: "Andratx",
  province: "Illes Balears",
  latitude: 39.5,
  longitude: 2.4,
  notes: "Llave en el bar",
};

const CLIENTE: ClientePaso1 = {
  id: "c1",
  party_kind: "individual",
  is_autonomo: false,
  legal_name: null,
  trade_name: null,
  first_name: "Marta",
  last_name: "Ferrer",
  email: "marta@example.com",
  phone_primary: "+34612345678",
  phone_secondary: null,
  tax_id: "12345678Z",
  notes: null,
  principal: DIR,
  fiscal: null,
  otrasDirecciones: 0,
};

function relleno(): FormPaso1 {
  const f = formularioVacio();
  return {
    ...f,
    nombre: "Marta",
    telefono: "+34 612 345 678",
    direccion: { ...f.direccion, calle: "Mar", cp: "07150", poblacion: "Andratx" },
  };
}

describe("camposAltaCliente (igual que el alta clásica)", () => {
  it("particular", () => {
    expect(camposAltaCliente({ ...relleno(), apellidos: " Ferrer ", taxId: "12345678 z", notas: " nota " })).toEqual({
      party_kind: "individual",
      is_autonomo: "false",
      legal_name: "",
      trade_name: "",
      first_name: "Marta",
      last_name: "Ferrer",
      tax_id: "12345678Z",
      email: "",
      phone_primary: "+34 612 345 678",
      phone_secondary: "",
      notes: "nota",
    });
  });
  it("autónomo: company + is_autonomo y razón social «nombre apellidos»", () => {
    const c = camposAltaCliente({ ...relleno(), tipo: "autonomo", apellidos: "Ferrer", nombreComercial: "X" });
    expect(c).toMatchObject({ party_kind: "company", is_autonomo: "true", legal_name: "Marta Ferrer", trade_name: "" });
  });
  it("empresa: razón social y nombre comercial; nombre = persona de contacto", () => {
    const c = camposAltaCliente({ ...relleno(), tipo: "empresa", razonSocial: "Aguas SL", nombreComercial: "Aguas" });
    expect(c).toMatchObject({ party_kind: "company", is_autonomo: "false", legal_name: "Aguas SL", trade_name: "Aguas", first_name: "Marta" });
  });
});

describe("patchCliente", () => {
  it("sin cambios → null (no se llama a updateCustomer)", () => {
    expect(patchCliente(CLIENTE, formularioDesdeCliente(CLIENTE))).toBeNull();
  });
  it("solo lo que cambia; vaciar manda cadena vacía", () => {
    const f = { ...formularioDesdeCliente(CLIENTE), email: "", taxId: "87654321x" };
    expect(patchCliente(CLIENTE, f)).toEqual({ email: "", tax_id: "87654321X" });
  });
  it("no toca razón social de un particular", () => {
    const f = { ...formularioDesdeCliente(CLIENTE), razonSocial: "Algo" };
    expect(patchCliente(CLIENTE, f)).toBeNull();
  });
  it("autónomo: sincroniza la razón social solo si era «nombre apellidos»", () => {
    const aut = { ...CLIENTE, party_kind: "company" as const, is_autonomo: true, legal_name: "Marta Ferrer" };
    expect(patchCliente(aut, { ...formularioDesdeCliente(aut), apellidos: "Soler" })).toEqual({
      last_name: "Soler",
      legal_name: "Marta Soler",
    });
    const propia = { ...aut, legal_name: "Marta Ferrer Instalaciones" };
    expect(patchCliente(propia, { ...formularioDesdeCliente(propia), apellidos: "Soler" })).toEqual({ last_name: "Soler" });
  });
});

describe("validarPaso1", () => {
  it("formulario mínimo válido", () => {
    expect(validarPaso1(relleno())).toEqual([]);
  });
  it("vacío → nombre, teléfono y dirección (DNI y email no bloquean)", () => {
    expect(validarPaso1(formularioVacio()).map((e) => e.campo)).toEqual(["nombre", "telefono", "calle", "cp", "poblacion"]);
  });
  it("formatos: teléfono, CP, email; fiscal solo si es distinta", () => {
    const f = {
      ...relleno(),
      telefono: "+34 12",
      email: "no-es-email",
      direccion: { ...relleno().direccion, cp: "071" },
      fiscalMisma: false,
    };
    expect(validarPaso1(f).map((e) => e.campo)).toEqual(["telefono", "email", "cp", "fiscal_calle", "fiscal_cp", "fiscal_poblacion"]);
  });
  it("empresa pide razón social", () => {
    expect(validarPaso1({ ...relleno(), tipo: "empresa" })[0]).toEqual({ campo: "nombre", texto: "Razón social" });
  });
});

describe("direcciones", () => {
  it("conserva lo que el paso no enseña (contacto y notas) al actualizar", () => {
    const e = entradaDireccion(formularioDesdeCliente(CLIENTE).direccion, true);
    expect(e).toMatchObject({
      id: "d1",
      kind: "home",
      is_primary: true,
      contact_name: "Portero",
      contact_phone: "600111222",
      notes: "Llave en el bar",
      street: "Mar",
      latitude: 39.5,
    });
  });
  it("la fiscal va con kind 'fiscal' y sin principal; sin id no manda id", () => {
    const f = formularioVacio();
    const e = entradaDireccion({ ...f.fiscal, kind: "home" }, false);
    expect(e.kind).toBe("fiscal");
    expect(e.is_primary).toBe(false);
    expect("id" in e).toBe(false);
  });
  it("con fiscal guardada, la casilla sale desmarcada", () => {
    const f = formularioDesdeCliente({ ...CLIENTE, fiscal: { ...DIR, id: "d2", kind: "fiscal", is_primary: false } });
    expect(f.fiscalMisma).toBe(false);
    expect(f.fiscal.id).toBe("d2");
  });
  it("claveEntrada detecta cambios", () => {
    const d = formularioDesdeCliente(CLIENTE).direccion;
    expect(claveEntrada(entradaDireccion(d, true))).toBe(claveEntrada(entradaDireccion({ ...d }, true)));
    expect(claveEntrada(entradaDireccion(d, true))).not.toBe(claveEntrada(entradaDireccion({ ...d, piso: "3" }, true)));
  });
});
