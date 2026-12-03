import { describe, expect, it, vi } from "vitest";

vi.mock("@/shared/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/shared/lib/supabase/fetch-all", () => ({ fetchAllRows: async () => [] }));

import { puedeDomiciliarEnAsistente } from "./role-scope";
import type { SessionClaims } from "./session";

const sesion = (roles: string[], is_superadmin = false): SessionClaims => ({
  user_id: "u",
  email: null,
  is_superadmin,
  company_id: "c",
  roles,
  departments: [],
  full_name: null,
  must_change_password: false,
});

describe("puedeDomiciliarEnAsistente", () => {
  it("comercial, admin, direcciones y superadmin: sí", () => {
    for (const r of ["sales_rep", "company_admin", "technical_director", "commercial_director", "telemarketing_director"]) {
      expect(puedeDomiciliarEnAsistente(sesion([r]))).toBe(true);
    }
    expect(puedeDomiciliarEnAsistente(sesion([], true))).toBe(true);
  });
  it("técnico o teleoperador solos: no", () => {
    expect(puedeDomiciliarEnAsistente(sesion(["installer"]))).toBe(false);
    expect(puedeDomiciliarEnAsistente(sesion(["telemarketer"]))).toBe(false);
  });
});
