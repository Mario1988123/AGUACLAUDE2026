/**
 * BD falsa mínima para probar guardas que hablan con supabase-js: cada
 * `from(tabla)` devuelve un constructor encadenable que apunta las llamadas
 * y, al resolverse (await, maybeSingle o single), pide la respuesta a
 * `responder(op)`. Solo para tests.
 */

export type Op = {
  tabla: string;
  tipo: "select" | "update" | "insert";
  datos?: unknown;
  filtros: Array<[string, string, unknown]>;
  opciones?: unknown;
};

export type Respuesta = { data?: unknown; error?: { message: string } | null; count?: number | null };

export function bdFalsa(responder: (op: Op) => Respuesta) {
  const ops: Op[] = [];
  function from(tabla: string) {
    const op: Op = { tabla, tipo: "select", filtros: [] };
    let registrada = false;
    const resolver = () => {
      if (!registrada) {
        ops.push(op);
        registrada = true;
      }
      const r = responder(op);
      return { data: r.data ?? null, error: r.error ?? null, count: r.count ?? null };
    };
    const qb: Record<string, unknown> = {
      select: (_c?: string, opciones?: unknown) => {
        if (opciones) op.opciones = opciones;
        return qb;
      },
      update: (datos: unknown) => ((op.tipo = "update"), (op.datos = datos), qb),
      insert: (datos: unknown) => ((op.tipo = "insert"), (op.datos = datos), qb),
      eq: (c: string, v: unknown) => (op.filtros.push(["eq", c, v]), qb),
      neq: (c: string, v: unknown) => (op.filtros.push(["neq", c, v]), qb),
      in: (c: string, v: unknown) => (op.filtros.push(["in", c, v]), qb),
      is: (c: string, v: unknown) => (op.filtros.push(["is", c, v]), qb),
      not: (c: string, o: string, v: unknown) => (op.filtros.push([`not.${o}`, c, v]), qb),
      order: () => qb,
      limit: () => qb,
      range: () => qb,
      maybeSingle: () => Promise.resolve(resolver()),
      single: () => Promise.resolve(resolver()),
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(resolver()).then(ok, ko),
    };
    return qb;
  }
  return { db: { from }, ops };
}

export const filtro = (op: Op, tipo: string, col: string) => op.filtros.find((f) => f[0] === tipo && f[1] === col)?.[2];
