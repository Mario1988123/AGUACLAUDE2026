import { describe, expect, it } from "vitest";
import { componerResumen, perfilesDeRoles } from "./resumen-diario";

describe("resumen diario por rol", () => {
  it("perfiles según los roles", () => {
    expect(perfilesDeRoles(["installer"])).toEqual(["tecnico"]);
    expect(perfilesDeRoles(["sales_rep"])).toEqual(["comercial"]);
    expect(perfilesDeRoles(["company_admin"])).toEqual(["oficina"]);
    expect(perfilesDeRoles(["technical_director"])).toEqual(["direccion_tecnica"]);
    expect(perfilesDeRoles(["company_admin", "technical_director"])).toEqual(["oficina"]);
    expect(perfilesDeRoles(["sales_rep", "installer"]).sort()).toEqual(["comercial", "tecnico"]);
    expect(perfilesDeRoles(["otro"])).toEqual([]);
  });

  it("sin nada que decir no hay resumen", () => {
    expect(componerResumen({})).toBeNull();
    expect(componerResumen({ visitasHoy: 0, leadsSinTocar: 0 })).toBeNull();
  });

  it("una sola línea va en el título", () => {
    const r = componerResumen({ visitasHoy: 1 })!;
    expect(r.title).toBe("Tu día: 1 visita de mantenimiento hoy");
    expect(r.action_url).toBe("/mi-dia");
  });

  it("varias líneas, en plural y en orden", () => {
    const r = componerResumen({ leadsSinTocar: 3, llamadasHoy: 2, clientesRiesgoNuevos: 1 })!;
    expect(r.title).toBe("Tu día: 3 cosas pendientes");
    expect(r.lineas).toEqual([
      "2 llamadas en la agenda de hoy",
      "3 leads sin tocar",
      "1 cliente tuyo ha entrado en riesgo",
    ]);
    expect(r.body).toBe(r.lineas.join(" · "));
    expect(r.action_url).toBe("/agenda");
  });

  it("oficina", () => {
    const r = componerResumen({ visitasVencidas: 5, cobrosEnManoVencidos: 2, propuestasPorAprobar: 1 })!;
    expect(r.lineas).toEqual(["5 visitas vencidas sin cerrar", "2 cobros en mano vencidos", "1 propuesta por aprobar"]);
  });
});
