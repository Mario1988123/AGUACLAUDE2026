import { describe, expect, it } from "vitest";
import { RETIRADA_VACIA, type BorradorRetirada } from "./borrador";
import {
  equiposDeNotasRetirada,
  fraseRetirada,
  leerNotasCierreRetirada,
  notasCierreRetirada,
  pasoDeRetirada,
  pasosHechosRetirada,
  queFaltaRetirada,
  type DatosEstadoRetirada,
} from "./retirada";

const FINAL = { signer_role: "customer", context: "final" };
const contestado: BorradorRetirada = { estado: "operative", desperfecto: false, desperfectoTexto: "", destino: null };

function d(p: Partial<DatosEstadoRetirada>): DatosEstadoRetirada {
  return { status: "scheduled", fotos: [], firmas: [], borrador: RETIRADA_VACIA, ...p };
}

describe("retirada: se retoma donde se dejó", () => {
  it("sin empezar → llegada", () => {
    expect(pasoDeRetirada(d({}))).toEqual({ paso: 1, alcanzable: 1 });
  });
  it("empezada sin contestar el estado → estado del equipo", () => {
    expect(pasoDeRetirada(d({ status: "in_progress" })).paso).toBe(2);
    // Solo el estado no basta: también el desperfecto.
    expect(pasoDeRetirada(d({ status: "in_progress", borrador: { ...RETIRADA_VACIA, estado: "damaged" } })).paso).toBe(2);
  });
  it("estado contestado sin fotos → fotos; con foto → firma; firmada → destino", () => {
    expect(pasoDeRetirada(d({ status: "in_progress", borrador: contestado })).paso).toBe(3);
    expect(pasoDeRetirada(d({ status: "in_progress", borrador: contestado, fotos: [{ category: "damage" }] })).paso).toBe(4);
    expect(
      pasoDeRetirada(d({ status: "in_progress", borrador: contestado, fotos: [{ category: "extra" }], firmas: [FINAL] })),
    ).toEqual({ paso: 5, alcanzable: 5 });
  });
  it("borrador perdido (otro dispositivo) con fotos y firma: vuelve a preguntar el estado", () => {
    expect(pasoDeRetirada(d({ status: "in_progress", fotos: [{ category: "equipment" }], firmas: [FINAL] })).paso).toBe(2);
  });
  it("la firma inicial o la del técnico no cuentan", () => {
    const firmas = [
      { signer_role: "customer", context: "initial_state" },
      { signer_role: "technician", context: "final" },
    ];
    expect(pasoDeRetirada(d({ status: "in_progress", borrador: contestado, fotos: [{ category: "extra" }], firmas })).paso).toBe(4);
  });
  it("barra y «Qué falta»", () => {
    const e = d({ status: "in_progress", borrador: { ...contestado, destino: "x" }, fotos: [{ category: "extra" }] });
    expect([...pasosHechosRetirada(e)]).toEqual([1, 2, 3]);
    const q = queFaltaRetirada(e);
    expect(q.filter((i) => !i.hecho).map((i) => i.clave)).toEqual(["firma"]);
  });
});

describe("retirada: notas", () => {
  const NOTAS_ORDEN = [
    "Desinstalación de 3 equipo(s):",
    "  - Fuente Compact (S/N A1) #11111111-1111-4111-8111-111111111111",
    "  - Grifo [PERDIDA] #22222222-2222-4222-8222-222222222222",
    "  - Equipo externo [NO ES NUESTRO] #33333333-3333-4333-8333-333333333333",
    "destination_warehouse_id=44444444-4444-4444-8444-444444444444",
    "default_state=used",
  ].join("\n");

  it("equipos de la orden, sin el #uuid y con la marca en palabras", () => {
    expect(equiposDeNotasRetirada(NOTAS_ORDEN)).toEqual([
      { nombre: "Fuente Compact (S/N A1)", marca: null },
      { nombre: "Grifo", marca: "perdido" },
      { nombre: "Equipo externo", marca: "no es nuestro" },
    ]);
    expect(equiposDeNotasRetirada(null)).toEqual([]);
  });

  it("lo anotado al cerrar se vuelve a leer", () => {
    const cierre = notasCierreRetirada({
      estado: "damaged",
      desperfecto: true,
      desperfectoTexto: "Golpe",
      notas: "",
      destino: "55555555-5555-4555-8555-555555555555",
    });
    expect(leerNotasCierreRetirada(`${NOTAS_ORDEN}\n\n${cierre}`)).toEqual({
      estado: "damaged",
      desperfecto: "Golpe",
      destinoAnotado: "55555555-5555-4555-8555-555555555555",
    });
    expect(leerNotasCierreRetirada(NOTAS_ORDEN)).toEqual({ estado: null, desperfecto: null, destinoAnotado: null });
  });

  it("frase de la firma", () => {
    expect(fraseRetirada(2, "Dañado", "Calle Mayor 4")).toBe(
      "Conforme con la retirada de 2 equipos en Calle Mayor 4, en estado «dañado», sin reclamación posterior.",
    );
    expect(fraseRetirada(1, null, null)).toBe("Conforme con la retirada del equipo, sin reclamación posterior.");
  });
});

describe("borrador de retirada y prueba (Nada se pierde)", () => {
  it("se guarda y se vuelve a leer; lo raro se descarta", async () => {
    const { BORRADOR_VACIO, escribirBorrador, leerBorrador } = await import("./borrador");
    const ahora = 1_800_000_000_000;
    const b = {
      ...BORRADOR_VACIO,
      notas: "Sin grifo",
      retirada: { estado: "needs_review" as const, desperfecto: true, desperfectoTexto: "Golpe", destino: "w1" },
      prueba: { provisional: false, firmante: "Ana", dni: "1X", firmaCliente: "data:image/png;base64,x" },
    };
    // El DNI y la firma del cliente no se guardan en el dispositivo (M2).
    const escrito = escribirBorrador(b, ahora);
    expect(escrito).not.toContain("1X");
    expect(escrito).not.toContain("data:image");
    expect(leerBorrador(escrito, ahora + 1000)).toEqual({ ...b, prueba: { ...b.prueba, dni: "", firmaCliente: null } });
    const raro = leerBorrador(
      JSON.stringify({ guardadoEn: ahora, retirada: { estado: "roto", desperfecto: "si" }, prueba: { firmaCliente: "javascript:x" } }),
      ahora,
    );
    expect(raro.retirada).toEqual(RETIRADA_VACIA);
    expect(raro.prueba?.firmaCliente).toBeNull();
    expect(leerBorrador(JSON.stringify({ guardadoEn: ahora }), ahora).retirada).toBeUndefined();
  });
});

describe("limpieza de borradores del parte (M2)", () => {
  function almacen(inicial: Record<string, string>) {
    const m = new Map(Object.entries(inicial));
    return {
      m,
      get length() {
        return m.size;
      },
      key: (i: number) => [...m.keys()][i] ?? null,
      getItem: (k: string) => m.get(k) ?? null,
      removeItem: (k: string) => void m.delete(k),
    };
  }

  it("al montar barre solo los caducados o rotos del parte", async () => {
    const { barrerBorradoresParte, CADUCIDAD_BORRADOR_MS } = await import("./borrador");
    const ahora = 1_800_000_000_000;
    const a = almacen({
      "parte-borrador:c:u:vivo": JSON.stringify({ guardadoEn: ahora - 1000 }),
      "parte-borrador:c:u:viejo": JSON.stringify({ guardadoEn: ahora - CADUCIDAD_BORRADOR_MS - 1 }),
      "parte-borrador:c:u:roto": "{",
      "otra-cosa": "x",
    });
    barrerBorradoresParte(ahora, { almacen: a });
    expect([...a.m.keys()].sort()).toEqual(["otra-cosa", "parte-borrador:c:u:vivo"]);
  });

  it("al cerrar sesión borra todos los del parte", async () => {
    const { barrerBorradoresParte } = await import("./borrador");
    const ahora = 1_800_000_000_000;
    const a = almacen({
      "parte-borrador:c:u:vivo": JSON.stringify({ guardadoEn: ahora }),
      "otra-cosa": "x",
    });
    barrerBorradoresParte(ahora, { almacen: a, todos: true });
    expect([...a.m.keys()]).toEqual(["otra-cosa"]);
  });
});
