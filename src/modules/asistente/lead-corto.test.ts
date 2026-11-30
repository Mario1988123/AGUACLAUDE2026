import { describe, expect, it } from "vitest";
import { redirect } from "next/navigation";
import {
  camposFormularioLead,
  esErrorDuplicado,
  idLeadDeRedireccion,
  nombreVisibleLead,
  validarLeadCorto,
  type DatosLeadCorto,
} from "./lead-corto";

const ID = "3f2b8c1e-5a6d-4e7f-9a0b-1c2d3e4f5a6b";
const ORIGEN_PROPIO = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";

function datos(p: Partial<DatosLeadCorto> = {}): DatosLeadCorto {
  return {
    tipo: "individual",
    nombre: "María José",
    apellidos: "García López",
    telefono: "+34 612345678",
    email: "",
    origen: "door_to_door",
    nota: "",
    ...p,
  };
}

describe("validarLeadCorto", () => {
  it("datos completos → sin errores", () => {
    expect(validarLeadCorto(datos())).toEqual([]);
  });

  it("vacío → nombre, teléfono y origen, en el orden de la pantalla", () => {
    const e = validarLeadCorto(datos({ nombre: " ", telefono: "", origen: "" }));
    expect(e.map((x) => x.campo)).toEqual(["nombre", "telefono", "origen"]);
  });

  it("empresa pide el nombre de la empresa", () => {
    const e = validarLeadCorto(datos({ tipo: "company", nombre: "" }));
    expect(e[0]).toEqual({ campo: "nombre", texto: "Nombre de la empresa" });
  });

  it("solo el prefijo cuenta como teléfono vacío", () => {
    expect(validarLeadCorto(datos({ telefono: "+34 " }))[0]?.texto).toBe("Teléfono");
  });

  it("teléfono español mal formado → «Teléfono válido»", () => {
    expect(validarLeadCorto(datos({ telefono: "+34 512345678" }))[0]?.texto).toBe(
      "Teléfono válido",
    );
    expect(validarLeadCorto(datos({ telefono: "+34 61234" }))[0]?.texto).toBe("Teléfono válido");
  });

  it("teléfono de otro país europeo: validación laxa, igual que la clásica", () => {
    expect(validarLeadCorto(datos({ telefono: "+33 612345678" }))).toEqual([]);
  });

  it("email opcional, pero si se escribe tiene que tener forma de email", () => {
    expect(validarLeadCorto(datos({ email: "" }))).toEqual([]);
    expect(validarLeadCorto(datos({ email: "hola@dominio.es" }))).toEqual([]);
    expect(validarLeadCorto(datos({ email: "hola@" }))[0]?.campo).toBe("email");
  });

  it("origen propio con uuid válido vale; uno roto no", () => {
    expect(validarLeadCorto(datos({ origen: `propio:${ORIGEN_PROPIO}` }))).toEqual([]);
    expect(validarLeadCorto(datos({ origen: "propio:xx" }))[0]?.campo).toBe("origen");
    expect(validarLeadCorto(datos({ origen: "inventado" }))[0]?.campo).toBe("origen");
  });
});

describe("camposFormularioLead (paridad con el alta clásica)", () => {
  it("persona: nombre y apellidos por separado, sin razón social", () => {
    const c = camposFormularioLead(datos({ nota: "  Llamar tarde " }));
    expect(c).toMatchObject({
      party_kind: "individual",
      is_autonomo: "false",
      legal_name: "",
      trade_name: "",
      first_name: "María José",
      last_name: "García López",
      phone_primary: "+34 612345678",
      origin: "door_to_door",
      origen_id: "",
      potential: "unknown",
      notes: "Llamar tarde",
      address_street: "",
      address_postal_code: "",
    });
  });

  it("empresa: el nombre va a la razón social y se ignoran los apellidos", () => {
    const c = camposFormularioLead(
      datos({ tipo: "company", nombre: "Bar Pepe SL", apellidos: "resto" }),
    );
    expect(c.legal_name).toBe("Bar Pepe SL");
    expect(c.first_name).toBe("");
    expect(c.last_name).toBe("");
    expect(c.party_kind).toBe("company");
  });

  it("origen propio → origin 'other' + origen_id, como la clásica", () => {
    const c = camposFormularioLead(datos({ origen: `propio:${ORIGEN_PROPIO}` }));
    expect(c.origin).toBe("other");
    expect(c.origen_id).toBe(ORIGEN_PROPIO);
  });

  it("sin dirección: calle y CP vacíos para que el servidor no la guarde", () => {
    const c = camposFormularioLead(datos());
    expect(c.address_street).toBe("");
    expect(c.address_postal_code).toBe("");
  });
});

describe("idLeadDeRedireccion", () => {
  it("lee el id del digest real que genera redirect() de Next", () => {
    let digest: unknown = null;
    try {
      redirect(`/leads/${ID}?address=open` as never);
    } catch (e) {
      digest = (e as { digest?: unknown }).digest;
    }
    expect(typeof digest).toBe("string");
    expect(idLeadDeRedireccion(digest)).toBe(ID);
  });

  it("también sin ?address=open", () => {
    expect(idLeadDeRedireccion(`NEXT_REDIRECT;push;/leads/${ID};303;`)).toBe(ID);
  });

  it("cualquier otra cosa → null", () => {
    expect(idLeadDeRedireccion(undefined)).toBeNull();
    expect(idLeadDeRedireccion("NEXT_NOT_FOUND")).toBeNull();
    expect(idLeadDeRedireccion(`NEXT_REDIRECT;push;/clientes/${ID};303;`)).toBeNull();
    expect(idLeadDeRedireccion("NEXT_REDIRECT;push;/leads/nuevo;303;")).toBeNull();
  });
});

describe("esErrorDuplicado y nombreVisibleLead", () => {
  it("reconoce el aviso de duplicado de createLeadAction", () => {
    expect(esErrorDuplicado('Duplicado: teléfono ya registrado en lead "Ana"')).toBe(true);
    expect(esErrorDuplicado("Ese origen está desactivado")).toBe(false);
  });

  it("nombre visible de persona y de empresa", () => {
    expect(nombreVisibleLead({ party_kind: "individual", first_name: "Ana", last_name: "Ruiz" })).toBe(
      "Ana Ruiz",
    );
    expect(nombreVisibleLead({ party_kind: "company", legal_name: "Bar Pepe SL" })).toBe(
      "Bar Pepe SL",
    );
    expect(nombreVisibleLead({ party_kind: "company", trade_name: "Bar Pepe", legal_name: "X SL" })).toBe(
      "Bar Pepe",
    );
    expect(nombreVisibleLead({ party_kind: "individual" })).toBe("Sin nombre");
  });
});
