import { describe, it, expect } from "vitest";
import {
  agruparDuplicados,
  isBlockingDuplicate,
  recortarNoVisibles,
  rutaFichaDuplicado,
  textoDuplicado,
} from "./rules";
import type { DedupeMatch } from "./tipos";

function match(
  field: DedupeMatch["field"],
  party_kind: DedupeMatch["party_kind"],
): DedupeMatch {
  return {
    field,
    entity: "customer",
    party_kind,
    id: "1",
    display_name: "X",
    assigned_user_id: null,
    assigned_user_name: null,
    visible: true,
  };
}

describe("isBlockingDuplicate", () => {
  it("el DNI/CIF repetido bloquea siempre, aunque cambie el tipo de titular", () => {
    expect(isBlockingDuplicate(match("tax_id", "individual"), "company")).toBe(true);
    expect(isBlockingDuplicate(match("tax_id", "company"), "individual")).toBe(true);
  });

  it("email/teléfono repetidos bloquean si es el mismo tipo de titular", () => {
    expect(isBlockingDuplicate(match("email", "individual"), "individual")).toBe(true);
    expect(isBlockingDuplicate(match("phone", "company"), "company")).toBe(true);
  });

  it("la particular que se da de alta como empresa (o al revés) NO se bloquea", () => {
    expect(isBlockingDuplicate(match("email", "individual"), "company")).toBe(false);
    expect(isBlockingDuplicate(match("phone", "individual"), "company")).toBe(false);
    expect(isBlockingDuplicate(match("phone", "company"), "individual")).toBe(false);
  });

  it("sin saber el tipo de titular, se bloquea igual que antes", () => {
    expect(isBlockingDuplicate(match("email", "individual"), null)).toBe(true);
  });
});

describe("duplicados con salida (A6)", () => {
  const base: DedupeMatch = {
    field: "phone",
    entity: "lead",
    party_kind: "individual",
    id: "lead-1",
    display_name: "Ana Pérez",
    assigned_user_id: "u-luis",
    assigned_user_name: "Luis",
    visible: true,
  };

  it("recorta nombre e id de lo que el usuario no ve", () => {
    const [m] = recortarNoVisibles([base], ["u-ana"]);
    expect(m).toMatchObject({ visible: false, id: "", display_name: "", assigned_user_name: "Luis" });
  });

  it("deja ver lo suyo, y todo al admin (visibles = null)", () => {
    expect(recortarNoVisibles([base], ["u-luis"])[0]).toMatchObject({ visible: true, display_name: "Ana Pérez" });
    expect(recortarNoVisibles([base], null)[0]).toMatchObject({ visible: true, id: "lead-1" });
  });

  it("lo que no tiene comercial solo lo ve quien lo ve todo", () => {
    const sinDueno = { ...base, assigned_user_id: null, assigned_user_name: null };
    expect(recortarNoVisibles([sinDueno], ["u-ana"])[0]!.visible).toBe(false);
    expect(recortarNoVisibles([sinDueno], null)[0]!.visible).toBe(true);
  });

  it("el texto no lleva el nombre del cliente si no es visible", () => {
    expect(textoDuplicado(base)).toBe(
      'Duplicado: ese teléfono ya está en el lead "Ana Pérez" (lo lleva Luis). Ábrelo desde el aviso «Ya existe».',
    );
    const oculto = recortarNoVisibles([base], [])[0]!;
    expect(textoDuplicado(oculto)).not.toContain("Ana");
    expect(textoDuplicado(oculto)).toMatch(/^Duplicado: .*otro comercial \(Luis\)/);
    expect(textoDuplicado({ ...oculto, assigned_user_id: null, assigned_user_name: null })).toMatch(/sin comercial/);
  });

  it("ruta de la ficha solo si es visible", () => {
    expect(rutaFichaDuplicado(base)).toBe("/leads/lead-1");
    expect(rutaFichaDuplicado({ ...base, entity: "customer" })).toBe("/clientes/lead-1");
    expect(rutaFichaDuplicado(recortarNoVisibles([base], [])[0]!)).toBeNull();
  });

  it("agrupa los campos de la misma ficha", () => {
    const g = agruparDuplicados([base, { ...base, field: "email" }, { ...base, id: "lead-2", display_name: "Otra" }]);
    expect(g).toHaveLength(2);
    expect(g[0]!.campos).toEqual(["phone", "email"]);
  });
});
