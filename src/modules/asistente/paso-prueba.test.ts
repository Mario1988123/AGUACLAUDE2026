import { describe, expect, it } from "vitest";
import { disponibilidadSchema, type Disponibilidad } from "@/modules/free-trials/disponibilidad";
import { puedeAgendarPrueba } from "@/modules/free-trials/permisos";
import {
  MAX_UNIDADES_PRUEBA,
  direccionDePrueba,
  duracionValida,
  entradaCrearPrueba,
  erroresPrueba,
  estadoInicialPrueba,
  filtrarProductos,
  ponerUnidades,
  queFaltaPrueba,
  rutaClasicaPrueba,
  type EstadoPrueba,
  type ProductoPrueba,
} from "./paso-prueba";
import { erroresDireccion } from "./paso-datos";

const DIR = "11111111-1111-4111-8111-111111111111";
const P1 = "22222222-2222-4222-8222-222222222222";
const P2 = "33333333-3333-4333-8333-333333333333";
const productos: ProductoPrueba[] = [
  { id: P1, nombre: "Ósmosis Compacta", categoria: "Ósmosis", foto: null },
  { id: P2, nombre: "Fuente Infinity", categoria: "Dispensador", foto: "x.png" },
];
const semanal: Disponibilidad = { modo: "semanal", franjas: [{ dias: [1, 3], desde: "10:00", hasta: "12:00" }] };

const completo = (over: Partial<EstadoPrueba> = {}): EstadoPrueba => ({
  direccionId: DIR,
  nuevaDireccion: false,
  equipos: [{ product_id: P1, quantity: 2 }],
  disponibilidad: semanal,
  duracion: "15",
  notas: "",
  ...over,
});

describe("estadoInicialPrueba", () => {
  it("elige la primera dirección, como el clásico", () => {
    const e = estadoInicialPrueba([{ id: DIR, titulo: "Vivienda", linea: "x", principal: true }], 30);
    expect(e.direccionId).toBe(DIR);
    expect(e.nuevaDireccion).toBe(false);
    expect(e.duracion).toBe("30");
  });
  it("sin direcciones abre el alta de una nueva", () => {
    const e = estadoInicialPrueba([], 21);
    expect(e.direccionId).toBeNull();
    expect(e.nuevaDireccion).toBe(true);
  });
});

describe("ponerUnidades", () => {
  it("añade, cambia y quita sin duplicar el producto", () => {
    let l = ponerUnidades([], P1, 1);
    l = ponerUnidades(l, P1, 3);
    expect(l).toEqual([{ product_id: P1, quantity: 3 }]);
    l = ponerUnidades(l, P2, 1);
    expect(l.map((x) => x.product_id)).toEqual([P1, P2]);
    l = ponerUnidades(l, P1, 0);
    expect(l).toEqual([{ product_id: P2, quantity: 1 }]);
  });
  it("respeta el tope y redondea hacia abajo", () => {
    expect(ponerUnidades([], P1, 999)[0]!.quantity).toBe(MAX_UNIDADES_PRUEBA);
    expect(ponerUnidades([], P1, 2.7)[0]!.quantity).toBe(2);
    expect(ponerUnidades([], P1, -1)).toEqual([]);
  });
});

describe("filtrarProductos", () => {
  it("busca sin tildes ni mayúsculas, por nombre o categoría, todas las palabras", () => {
    expect(filtrarProductos(productos, "osmosis").map((p) => p.id)).toEqual([P1]);
    expect(filtrarProductos(productos, "DISPENSADOR").map((p) => p.id)).toEqual([P2]);
    expect(filtrarProductos(productos, "fuente infi").map((p) => p.id)).toEqual([P2]);
    expect(filtrarProductos(productos, "  ")).toHaveLength(2);
  });
});

describe("duracionValida", () => {
  it("solo enteros desde 1", () => {
    expect(duracionValida("15")).toBe(15);
    expect(duracionValida(" 7 ")).toBe(7);
    expect(duracionValida("0")).toBeNull();
    expect(duracionValida("")).toBeNull();
    expect(duracionValida("1.5")).toBeNull();
    expect(duracionValida("-3")).toBeNull();
  });
});

describe("direccionDePrueba", () => {
  it("usa el nombre si lo hay y si no el tipo; línea con calle, piso y población", () => {
    const d = direccionDePrueba({
      id: DIR,
      kind: "home",
      label: null,
      is_primary: true,
      street_type: "avenida",
      street: "Mayor",
      street_number: "3",
      floor: "2º",
      door: "B",
      postal_code: "07001",
      city: "Palma",
    });
    expect(d.titulo).toBe("Vivienda");
    expect(d.linea).toBe("Avenida Mayor 3, 2º B · 07001 Palma");
    expect(direccionDePrueba({ ...{ id: DIR, kind: "office", label: "Oficina 2", is_primary: false, street_type: null, street: "", street_number: null, floor: null, door: null, postal_code: null, city: null } }).linea).toBe("Sin calle");
  });
});

describe("erroresPrueba (paridad con submit de create-form.tsx y createFreeTrialAction)", () => {
  it("completo no tiene errores", () => {
    expect(erroresPrueba(completo(), false)).toEqual([]);
  });
  it("sin equipos (o con cantidad 0) → «Añade al menos un equipo»", () => {
    expect(erroresPrueba(completo({ equipos: [] }), false).map((e) => e.campo)).toEqual(["equipos"]);
    expect(erroresPrueba(completo({ equipos: [{ product_id: P1, quantity: 0 }] }), true).map((e) => e.campo)).toEqual([
      "equipos",
    ]);
  });
  it("sin dirección elegida, o con una nueva sin guardar → dirección", () => {
    expect(erroresPrueba(completo({ direccionId: null }), false)[0]).toMatchObject({ campo: "direccion", paso: 1 });
    expect(erroresPrueba(completo({ nuevaDireccion: true }), false)[0]).toMatchObject({ campo: "direccion", paso: 1 });
  });
  it("duración <= 0 o no entera → duración", () => {
    expect(erroresPrueba(completo({ duracion: "0" }), false).map((e) => e.campo)).toEqual(["duracion"]);
    expect(erroresPrueba(completo({ duracion: "" }), false).map((e) => e.campo)).toEqual(["duracion"]);
  });
  it("el comercial (no agenda) tiene que proponer días; quien agenda no", () => {
    const comercial = puedeAgendarPrueba({ is_superadmin: false, roles: ["sales_rep"] });
    const admin = puedeAgendarPrueba({ is_superadmin: false, roles: ["company_admin"] });
    expect(comercial).toBe(false);
    expect(admin).toBe(true);
    expect(erroresPrueba(completo({ disponibilidad: null }), comercial).map((e) => e.campo)).toEqual(["disponibilidad"]);
    expect(erroresPrueba(completo({ disponibilidad: null }), admin)).toEqual([]);
  });
  it("disponibilidad mal puesta → el mismo mensaje que validarDisponibilidad", () => {
    const mala: Disponibilidad = { modo: "semanal", franjas: [{ dias: [1], desde: "12:00", hasta: "10:00" }] };
    const e = erroresPrueba(completo({ disponibilidad: mala }), true);
    expect(e).toHaveLength(1);
    expect(e[0]!.texto).toMatch(/anterior a la de fin/);
  });
});

describe("queFaltaPrueba", () => {
  it("sale de los mismos errores: lo que bloquea es lo que falta", () => {
    const f = queFaltaPrueba(completo({ equipos: [] }), false);
    expect(f.filter((i) => !i.hecho).map((i) => i.clave)).toEqual(["equipos"]);
    const ok = queFaltaPrueba(completo({ equipos: [{ product_id: P1, quantity: 3 }] }), false);
    expect(ok.every((i) => i.hecho)).toBe(true);
    expect(ok.find((i) => i.clave === "equipos")!.texto).toBe("3 equipos");
  });
});

describe("entradaCrearPrueba", () => {
  it("arma lo mismo que el clásico: snapshot del nombre, cantidad entera, condiciones, sin fecha ni instalador", () => {
    const e = entradaCrearPrueba(
      completo({ notas: "  llamar antes  ", equipos: [{ product_id: P1, quantity: 2 }, { product_id: P2, quantity: 1 }] }),
      { tipo: "lead", id: "l1", nombre: "Ana" },
      productos,
      "Condiciones",
      false,
    );
    expect(e).toEqual({
      lead_id: "l1",
      installation_address_id: DIR,
      duration_days: 15,
      conditions_text: "Condiciones",
      notes: "llamar antes",
      disponibilidad: semanal,
      items: [
        { product_id: P1, product_name_snapshot: "Ósmosis Compacta", quantity: 2 },
        { product_id: P2, product_name_snapshot: "Fuente Infinity", quantity: 1 },
      ],
    });
    expect(e).not.toHaveProperty("scheduled_at");
    expect(e).not.toHaveProperty("assigned_installer_user_id");
    expect(e).not.toHaveProperty("customer_id");
    // Lo que valida el servidor de la disponibilidad.
    expect(disponibilidadSchema.safeParse(e!.disponibilidad).success).toBe(true);
  });
  it("cliente → customer_id; sin notas no manda notes", () => {
    const e = entradaCrearPrueba(completo(), { tipo: "customer", id: "c1", nombre: "X" }, productos, "", false);
    expect(e).toMatchObject({ customer_id: "c1" });
    expect(e).not.toHaveProperty("lead_id");
    expect(e).not.toHaveProperty("notes");
  });
  it("con errores, o con un producto que ya no está en la lista, no arma nada", () => {
    expect(entradaCrearPrueba(completo({ equipos: [] }), { tipo: "lead", id: "l1", nombre: "" }, productos, "", false)).toBeNull();
    expect(
      entradaCrearPrueba(
        completo({ equipos: [{ product_id: "otro", quantity: 1 }] }),
        { tipo: "lead", id: "l1", nombre: "" },
        productos,
        "",
        false,
      ),
    ).toBeNull();
  });
});

describe("erroresDireccion (compartida con el paso 1)", () => {
  it("calle, CP de 5 cifras y población", () => {
    expect(erroresDireccion({ calle: "", cp: "123", poblacion: "" }).map((e) => e.texto)).toEqual([
      "Calle",
      "Código postal de 5 cifras",
      "Población",
    ]);
    expect(erroresDireccion({ calle: "Mayor", cp: "07001", poblacion: "Palma" })).toEqual([]);
  });
});

describe("rutaClasicaPrueba", () => {
  it("lleva a la pantalla clásica con el mismo dueño", () => {
    expect(rutaClasicaPrueba({ tipo: "lead", id: "a" })).toBe("/pruebas-gratuitas/nueva?lead_id=a");
    expect(rutaClasicaPrueba({ tipo: "customer", id: "b" })).toBe("/pruebas-gratuitas/nueva?customer_id=b");
    expect(rutaClasicaPrueba(null)).toBe("/pruebas-gratuitas");
  });
});
