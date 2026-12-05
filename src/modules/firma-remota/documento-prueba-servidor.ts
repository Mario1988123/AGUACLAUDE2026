import "server-only";

import { leerCondicionesPrueba } from "./alta";

/**
 * Documento PRESENTADO de una prueba gratuita a distancia (Mario 2026-12-05):
 * las condiciones de la prueba con los datos que rellenó el cliente, con el
 * mismo aspecto que el albarán de la prueba (free-trials/pdf-render.ts). El
 * texto de condiciones es el que se congeló al enviar (condiciones_snapshot).
 * Se congela y se sella igual que un contrato (documento-servidor.ts).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export async function generarPdfPruebaRemota(
  admin: Admin,
  a: {
    companyId: string;
    codigo: string | null;
    customerId: string;
    direccionId: string | null;
    condiciones: unknown;
  },
): Promise<Uint8Array> {
  const cond = leerCondicionesPrueba(a.condiciones);
  if (!cond) throw new Error("Este envío no tiene condiciones de prueba");
  const r = await import("@/modules/free-trials/pdf-render");
  const { DEFAULT_FREE_TRIAL_CONDITIONS } = await import("@/modules/config/free-trials/defaults");

  const [{ data: cu }, { data: dir }, { data: comp }, { data: cs }] = await Promise.all([
    admin
      .from("customers")
      .select("party_kind, legal_name, trade_name, first_name, last_name, tax_id, email, phone_primary")
      .eq("id", a.customerId)
      .eq("company_id", a.companyId)
      .maybeSingle(),
    a.direccionId
      ? admin
          .from("addresses")
          .select("street_type, street, street_number, portal, floor, door, postal_code, city, province")
          .eq("id", a.direccionId)
          .eq("company_id", a.companyId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    admin.from("companies").select("name").eq("id", a.companyId).maybeSingle(),
    admin
      .from("company_settings")
      .select("contact_email, contact_phone, fiscal_legal_name, fiscal_tax_id, extra")
      .eq("company_id", a.companyId)
      .maybeSingle(),
  ]);
  const c = (cu ?? {}) as Record<string, string | null>;
  const clientName =
    (c.party_kind === "company"
      ? c.trade_name || c.legal_name
      : `${c.first_name ?? ""} ${c.last_name ?? ""}`.trim()) || "Cliente";
  const d = dir as Record<string, string | null> | null;
  const addressStr = d
    ? [
        `${d.street_type ?? ""} ${d.street ?? ""} ${d.street_number ?? ""}`.trim(),
        d.portal ? `Portal ${d.portal}` : null,
        d.floor ? `${d.floor}o` : null,
        d.door,
        d.postal_code,
        d.city,
        d.province,
      ]
        .filter(Boolean)
        .join(", ")
    : "—";
  const ajustes = (cs ?? {}) as {
    contact_email?: string | null;
    contact_phone?: string | null;
    fiscal_legal_name?: string | null;
    fiscal_tax_id?: string | null;
    extra?: Record<string, unknown> | null;
  };
  const companyName = ajustes.fiscal_legal_name || (comp as { name?: string } | null)?.name || "La empresa";
  const companyContact = [ajustes.contact_phone, ajustes.contact_email].filter(Boolean).join(" · ") || null;
  const ft = (ajustes.extra?.free_trials as { default_renting_quote_months?: number } | undefined) ?? {};

  const equipoStr = cond.lineas.map((l) => `${l.nombre} x${l.cantidad}`).join(", ") || "—";
  const plantilla = cond.condiciones_texto || DEFAULT_FREE_TRIAL_CONDITIONS;
  const PENDIENTE = "la fecha de instalación (por acordar)";
  const textoCondiciones = r.applyPlaceholders(plantilla, {
    cliente: clientName,
    empresa: companyName,
    equipo: equipoStr,
    direccion: addressStr,
    dias_prueba: cond.duracion_dias,
    fecha_entrega: PENDIENTE,
    fecha_devolucion: `${cond.duracion_dias} días después de ${PENDIENTE}`,
    precio_renting_mes: "—",
    duracion_renting: `${ft.default_renting_quote_months ?? 48} meses`,
  });

  const doc = await r.newDoc();
  const ref = a.codigo ?? "Prueba a distancia";
  r.drawHeader(doc, {
    refCode: ref,
    dateLabel: r.fmtDateLong(new Date()),
    statusBadge: { label: "PRUEBA GRATUITA", tone: "warn" },
    companyName,
    companyTaxId: ajustes.fiscal_tax_id ?? null,
    companyContact,
  });
  r.drawCustomerCard(doc, {
    name: clientName,
    taxId: c.tax_id ?? null,
    address: addressStr !== "—" ? addressStr : null,
    phone: c.phone_primary ?? null,
    email: c.email ?? null,
  });
  r.drawCallout(doc, {
    title: "PLAZOS DE LA PRUEBA",
    rows: [
      ["Fecha de entrega", "Por acordar al agendar la instalación"],
      ["Duración", `${cond.duracion_dias} días`],
      ["Coste", "Sin coste"],
    ],
    tone: "warn",
  });
  r.drawSection(doc, `EQUIPOS EN PRUEBA (${cond.lineas.length})`);
  r.drawEquipmentCards(
    doc,
    cond.lineas.map((l) => ({ name: l.nombre, quantity: l.cantidad, serial: null })),
  );
  r.drawSection(doc, "CONDICIONES DE LA PRUEBA");
  r.drawClauses(doc, r.parseClauses(textoCondiciones));
  r.drawSection(doc, "CONFORMIDAD A DISTANCIA");
  r.drawClauses(doc, [
    {
      title: "Cómo se acepta",
      body:
        "El cliente acepta estas condiciones a distancia: verifica su correo con un código de un solo uso, marca que está conforme y firma con el dedo o el ratón. " +
        "Firmar la prueba no le obliga a quedarse el equipo ni a pagar nada. " +
        "La hoja de firma y el certificado de evidencias van al final de este documento. " +
        "Al instalar el equipo, el instalador recogerá la firma del albarán de entrega como siempre.",
    },
  ]);
  r.drawFooters(doc, {
    companyName,
    refCode: ref,
    generatedAt: r.fmtDateShort(new Date()),
    signedAt: null,
  });
  return await doc.pdf.save();
}
