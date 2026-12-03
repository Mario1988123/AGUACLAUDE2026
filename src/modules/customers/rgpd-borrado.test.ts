import { describe, expect, it } from "vitest";
import {
  ANON,
  CORREO_BORRADO,
  ejecutarBorradoRgpd,
  lotesPorBucket,
  planificarFicherosRgpd,
  variantesCorreo,
  variantesTelefono,
} from "./rgpd-borrado";

describe("planificarFicherosRgpd", () => {
  it("borra fotos de instalación, firmas de pruebas, DNI del contrato y documentos del cliente; conserva el resto del contrato", () => {
    const plan = planificarFicherosRgpd({
      fotosInstalacion: [{ id: "f1", storage_path: "E/I1/equipo.jpg" }],
      pruebas: [
        { id: "t1", customer_signature_path: "E/T1/customer.png", representative_signature_path: "E/T1/rep.png" },
        { id: "t2", customer_signature_path: null, representative_signature_path: null },
      ],
      documentos: [
        { id: "d1", subject_type: "contract", kind: "contract.id_card", storage_bucket: "contract-photos", storage_path: "E/K1/dni.jpg" },
        { id: "d2", subject_type: "contract", kind: "contract.other", storage_bucket: "contract-photos", storage_path: "E/K1/papel.jpg" },
        { id: "d3", subject_type: "free_trial", kind: "delivery_note", storage_bucket: "documents", storage_path: "E/T1/albaran.pdf" },
        { id: "d4", subject_type: "customer", kind: "otro", storage_bucket: null, storage_path: "E/C1/x.pdf" },
      ],
    });
    expect(plan.ficheros).toEqual([
      { bucket: "installation-photos", path: "E/I1/equipo.jpg" },
      { bucket: "free-trial-signatures", path: "E/T1/customer.png" },
      { bucket: "free-trial-signatures", path: "E/T1/rep.png" },
      { bucket: "contract-photos", path: "E/K1/dni.jpg" },
      { bucket: "documents", path: "E/T1/albaran.pdf" },
      { bucket: "contract-photos", path: "E/C1/x.pdf" },
    ]);
    expect(plan.documentosBorrados).toEqual(["d1", "d3", "d4"]);
    expect(plan.documentosConservados).toEqual(["d2"]);
    expect(plan.fotosInstalacionBorradas).toEqual(["f1"]);
  });

  it("no repite un fichero que aparece dos veces", () => {
    const plan = planificarFicherosRgpd({
      fotosInstalacion: [],
      pruebas: [],
      documentos: [
        { id: "a", subject_type: "customer", kind: null, storage_bucket: "b", storage_path: "p" },
        { id: "b", subject_type: "customer", kind: null, storage_bucket: "b", storage_path: "p" },
      ],
    });
    expect(plan.ficheros).toHaveLength(1);
  });
});

describe("utilidades", () => {
  it("lotesPorBucket agrupa y parte", () => {
    const lotes = lotesPorBucket(
      [
        { bucket: "a", path: "1" },
        { bucket: "b", path: "2" },
        { bucket: "a", path: "3" },
        { bucket: "a", path: "4" },
      ],
      2,
    );
    expect(lotes).toEqual([
      { bucket: "a", paths: ["1", "3"] },
      { bucket: "a", paths: ["4"] },
      { bucket: "b", paths: ["2"] },
    ]);
  });

  it("variantesTelefono cubre +34, sin prefijo y whatsapp:", () => {
    const v = variantesTelefono("+34600111222");
    expect(v).toEqual(expect.arrayContaining(["+34600111222", "34600111222", "600111222", "whatsapp:+34600111222"]));
    expect(variantesTelefono(null, "", "12")).toEqual([]);
  });

  it("variantesCorreo añade la versión en minúsculas e ignora lo que no es correo", () => {
    expect(variantesCorreo("Ana@Ej.es", null, "no")).toEqual(["Ana@Ej.es", "ana@ej.es"]);
  });
});

// ---------------------------------------------------------------------------
// Ejecutor con un cliente falso que filtra en memoria y registra cada llamada.
// ---------------------------------------------------------------------------
type Fila = Record<string, unknown> & { id: string };

function clienteFalso(tablas: Record<string, Fila[]>) {
  const escrituras: Array<{ tabla: string; op: string; cambios?: unknown; ids: string[] }> = [];
  const borradosStorage: Array<{ bucket: string; paths: string[] }> = [];
  const usuariosBorrados: string[] = [];

  function from(tabla: string) {
    let op = "select";
    let cambios: unknown;
    const filtros: Array<(f: Fila) => boolean> = [];
    const resolver = (unica: boolean) => {
      const filas = (tablas[tabla] ?? []).filter((f) => filtros.every((fn) => fn(f)));
      if (op !== "select") {
        escrituras.push({ tabla, op, cambios, ids: filas.map((f) => f.id) });
        if (op === "update") for (const f of filas) Object.assign(f, cambios);
        if (op === "delete") tablas[tabla] = (tablas[tabla] ?? []).filter((f) => !filas.includes(f));
      }
      return { data: unica ? (filas[0] ?? null) : filas.map((f) => ({ ...f })), error: null };
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b: any = {
      select: () => b,
      update: (c: unknown) => ((op = "update"), (cambios = c), b),
      delete: () => ((op = "delete"), b),
      insert: (c: unknown) => ((op = "insert"), (cambios = c), b),
      eq: (c: string, v: unknown) => (filtros.push((f) => f[c] === v), b),
      in: (c: string, v: unknown[]) => (filtros.push((f) => v.includes(f[c])), b),
      is: (c: string, v: unknown) => (filtros.push((f) => (f[c] ?? null) === v), b),
      maybeSingle: () => Promise.resolve(resolver(true)),
      then: (ok: (x: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve(resolver(false)).then(ok, ko),
    };
    return b;
  }

  return {
    from,
    storage: {
      from: (bucket: string) => ({
        remove: async (paths: string[]) => {
          borradosStorage.push({ bucket, paths });
          return { data: paths.map((name) => ({ name })), error: null };
        },
      }),
    },
    auth: {
      admin: {
        deleteUser: async (id: string) => {
          usuariosBorrados.push(id);
          return { error: null };
        },
      },
    },
    tablas,
    escrituras,
    borradosStorage,
    usuariosBorrados,
  };
}

function escenario() {
  const E = "empresa-1";
  const OTRA = "empresa-2";
  return clienteFalso({
    customers: [
      { id: "C1", company_id: E, email: "Ana@Ej.es", phone_primary: "+34600111222", phone_secondary: null, source_lead_id: "L1", first_name: "Ana" },
    ],
    leads: [
      { id: "L1", company_id: E, converted_to_customer_id: "C1", email: "ana@ej.es", phone_primary: "+34600111222", phone_company: null },
      { id: "L2", company_id: E, converted_to_customer_id: null, email: "otro@ej.es", phone_primary: null, phone_company: null },
    ],
    free_trials: [
      { id: "T1", company_id: E, customer_id: null, lead_id: "L1", customer_signature_path: "E/T1/c.png", representative_signature_path: "E/T1/r.png", delivery_note_document_id: null, customer_signer_name: "Ana", customer_signer_tax_id: "12345678Z" },
    ],
    installations: [{ id: "I1", company_id: E, customer_id: "C1" }],
    installation_photos: [{ id: "P1", company_id: E, installation_id: "I1", storage_path: "E/I1/foto.jpg" }],
    contracts: [{ id: "K1", company_id: E, customer_id: "C1" }],
    documents: [
      { id: "D1", company_id: E, subject_type: "contract", subject_id: "K1", kind: "contract.id_card", storage_bucket: "contract-photos", storage_path: "E/K1/dni.jpg", deleted_at: null },
      { id: "D2", company_id: E, subject_type: "contract", subject_id: "K1", kind: "contract.other", storage_bucket: "contract-photos", storage_path: "E/K1/papel.jpg", deleted_at: null },
    ],
    addresses: [
      { id: "A1", company_id: E, customer_id: "C1", lead_id: null, street: "Mayor" },
      { id: "A2", company_id: E, customer_id: null, lead_id: "L1", street: "Mayor" },
    ],
    customer_bank_accounts: [{ id: "B1", company_id: E, customer_id: "C1", iban: "ES9121000418450200051332" }],
    customer_contacts: [{ id: "CC1", company_id: E, customer_id: "C1" }],
    email_outbox: [
      { id: "O1", company_id: E, related_id: "C1", subject_id: null, to_email: "x@y.es" },
      { id: "O2", company_id: E, related_id: null, subject_id: null, to_email: "ana@ej.es" },
      { id: "O3", company_id: OTRA, related_id: null, subject_id: null, to_email: "ana@ej.es" },
      { id: "O4", company_id: E, related_id: null, subject_id: null, to_email: "otro@ej.es" },
    ],
    email_sends: [{ id: "S1", company_id: E, customer_id: null, lead_id: "L1", to_email: "ana@ej.es" }],
    whatsapp_sends: [
      { id: "W1", company_id: E, customer_id: null, lead_id: null, to_phone: "whatsapp:+34600111222" },
      { id: "W2", company_id: E, customer_id: null, lead_id: null, to_phone: "+34699999999" },
    ],
    customer_portal_accounts: [{ id: "PA1", company_id: E, customer_id: "C1", user_id: "U-portal" }],
  });
}

describe("ejecutarBorradoRgpd", () => {
  it("borra los ficheros reales y anonimiza lead, prueba, contactos, correos, WhatsApp y portal", async () => {
    const admin = escenario();
    const r = await ejecutarBorradoRgpd(admin, { companyId: "empresa-1", customerId: "C1", motivo: "petición" });

    expect(r.errores).toEqual([]);
    const ficheros = admin.borradosStorage.flatMap((x) => x.paths.map((p) => `${x.bucket}:${p}`));
    expect(ficheros.sort()).toEqual(
      [
        "contract-photos:E/K1/dni.jpg",
        "free-trial-signatures:E/T1/c.png",
        "free-trial-signatures:E/T1/r.png",
        "installation-photos:E/I1/foto.jpg",
      ].sort(),
    );
    expect(r.ficheros_borrados).toBe(4);
    expect(r.documentos_conservados).toBe(1); // la foto del contrato en papel

    const t = admin.tablas;
    expect(t.customers![0]).toMatchObject({ first_name: "[BORRADO]", email: null, phone_primary: null });
    expect(t.leads!.find((l) => l.id === "L1")).toMatchObject(ANON.lead);
    expect(t.leads!.find((l) => l.id === "L2")!.email).toBe("otro@ej.es");
    expect(t.free_trials![0]).toMatchObject({ customer_signer_name: "[BORRADO]", customer_signer_tax_id: null, customer_signature_path: null });
    expect(t.addresses!.every((a) => a.street === "[BORRADO]")).toBe(true);
    expect(t.customer_bank_accounts![0]!.iban).toBe("ES91****************1332");
    expect(t.customer_contacts).toEqual([]);
    expect(t.installation_photos).toEqual([]);
    expect(t.documents!.find((d) => d.id === "D1")!.deleted_at).not.toBeNull();
    expect(t.documents!.find((d) => d.id === "D2")!.deleted_at).toBeNull();

    // Correos: O1 (por ficha) y O2 (por dirección) en la empresa; nunca O3 (otra empresa) ni O4.
    const outbox = Object.fromEntries(t.email_outbox!.map((o) => [o.id, o.to_email]));
    expect(outbox).toEqual({ O1: CORREO_BORRADO, O2: CORREO_BORRADO, O3: "ana@ej.es", O4: "otro@ej.es" });
    expect(t.email_sends![0]!.to_email).toBe(CORREO_BORRADO);
    expect(r.correos_anonimizados).toBe(3);
    expect(t.whatsapp_sends!.map((w) => w.to_phone)).toEqual(["[BORRADO]", "+34699999999"]);
    expect(r.whatsapp_anonimizados).toBe(1);

    expect(admin.usuariosBorrados).toEqual(["U-portal"]);
    expect(r.accesos_portal_borrados).toBe(1);
    expect(r.leads_anonimizados).toBe(1);
    expect(r.pruebas_anonimizadas).toBe(1);
  });

  it("no toca nada de otra empresa: cliente ajeno → error", async () => {
    const admin = escenario();
    await expect(
      ejecutarBorradoRgpd(admin, { companyId: "empresa-2", customerId: "C1", motivo: "x" }),
    ).rejects.toThrow("Cliente no encontrado");
    expect(admin.escrituras).toEqual([]);
    expect(admin.borradosStorage).toEqual([]);
  });

  it("es repetible y con marcarBaja=false no cambia la fecha de baja", async () => {
    const admin = escenario();
    admin.tablas.customers![0]!.deleted_at = "2026-10-01T00:00:00.000Z";
    await ejecutarBorradoRgpd(admin, { companyId: "empresa-1", customerId: "C1", motivo: "x", marcarBaja: false });
    const r2 = await ejecutarBorradoRgpd(admin, { companyId: "empresa-1", customerId: "C1", motivo: "x", marcarBaja: false });
    expect(admin.tablas.customers![0]!.deleted_at).toBe("2026-10-01T00:00:00.000Z");
    expect(r2.errores).toEqual([]);
    // El IBAN ya enmascarado no se vuelve a enmascarar.
    expect(admin.tablas.customer_bank_accounts![0]!.iban).toBe("ES91****************1332");
  });
});
