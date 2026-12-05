"use server";

import type { PDFDocument, PDFImage } from "pdf-lib";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { DEFAULT_FREE_TRIAL_CONDITIONS } from "@/modules/config/free-trials/defaults";
import {
  applyPlaceholders,
  drawCallout,
  drawClauses,
  drawCustomerCard,
  drawEquipmentCards,
  drawFooters,
  drawHeader,
  drawSection,
  drawSignatures,
  fmtDateLong,
  fmtDateShort,
  MARGIN,
  MUTED,
  newDoc,
  parseClauses,
} from "./pdf-render";

async function fetchSignature(
  pdf: PDFDocument,
  storagePath: string | null,
): Promise<PDFImage | null> {
  if (!storagePath) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data, error } = await admin.storage.from("free-trial-signatures").download(storagePath);
    if (error || !data) return null;
    const ab = await (data as Blob).arrayBuffer();
    try {
      return await pdf.embedPng(new Uint8Array(ab));
    } catch {
      try {
        return await pdf.embedJpg(new Uint8Array(ab));
      } catch {
        return null;
      }
    }
  } catch (e) {
    console.error("[fetchSignature] failed:", e);
    return null;
  }
}

// ============================================================================
// Generador principal
// ============================================================================
export async function generateFreeTrialDeliveryNotePdf(
  trialId: string,
): Promise<Uint8Array> {
  const session = await requireSession();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  // SELECT defensivo: si PostgREST tiene cache obsoleto y no ve alguna
  // columna de firma, cargamos solo lo core y dejamos los paths/nombres
  // en null. El PDF saldrá sin firmas pero al menos no peta.
  const FULL_COLS =
    "id, reference_code, status, duration_days, conditions_text, installed_at, expires_at, scheduled_at, created_at, installation_address_id, customer_id, lead_id, created_by, assigned_installer_user_id, customer_signature_path, customer_signer_name, customer_signer_tax_id, customer_signed_at, representative_signature_path, representative_user_id, representative_signed_at";
  const CORE_COLS =
    "id, reference_code, status, duration_days, conditions_text, installed_at, expires_at, scheduled_at, created_at, installation_address_id, customer_id, lead_id, created_by, assigned_installer_user_id";
  // Scoping anti fuga cross-tenant: admin client salta RLS, así que filtramos
  // explícitamente por company_id de la sesión. Sin esto la empresa A podría
  // renderizar el PDF (con DNI/datos) de la prueba de la empresa B.
  let trialRes = await admin
    .from("free_trials")
    .select(FULL_COLS)
    .eq("id", trialId)
    .eq("company_id", session.company_id!)
    .maybeSingle();
  if (
    trialRes.error &&
    /(does not exist|schema cache|Could not find)/i.test(
      trialRes.error.message ?? "",
    )
  ) {
    console.warn(
      "[generateFreeTrialPdf] cache obsoleto, cargando sin columnas de firma:",
      trialRes.error.message,
    );
    trialRes = await admin
      .from("free_trials")
      .select(CORE_COLS)
      .eq("id", trialId)
      .eq("company_id", session.company_id!)
      .maybeSingle();
  }
  const trialRow = trialRes.data;
  if (!trialRow) throw new Error("Prueba no encontrada");
  {
    // Scope por rol (lleva DNI): mismo criterio que el listado — creador o
    // instalador asignado, equipo para directores, todo para el admin.
    const { puedeVerRegistroPorDueno } = await import("@/shared/lib/auth/role-scope");
    const t = trialRow as { created_by?: string | null; assigned_installer_user_id?: string | null };
    if (!(await puedeVerRegistroPorDueno(session, [t.created_by, t.assigned_installer_user_id]))) {
      throw new Error("Prueba no encontrada");
    }
  }
  const trial = trialRow as {
    id: string;
    reference_code: string | null;
    status: string;
    duration_days: number;
    conditions_text: string | null;
    installed_at: string | null;
    expires_at: string | null;
    scheduled_at: string | null;
    created_at: string;
    installation_address_id: string | null;
    customer_id: string | null;
    lead_id: string | null;
    // Estas son opcionales (no se cargan si cache obsoleto)
    customer_signature_path?: string | null;
    customer_signer_name?: string | null;
    customer_signer_tax_id?: string | null;
    customer_signed_at?: string | null;
    representative_signature_path?: string | null;
    representative_user_id?: string | null;
    representative_signed_at?: string | null;
  };

  const { data: itemsRows } = await admin
    .from("free_trial_items")
    .select("product_name_snapshot, quantity, serial_number")
    .eq("free_trial_id", trial.id);
  const items = (itemsRows ?? []) as Array<{
    product_name_snapshot: string;
    quantity: number;
    serial_number: string | null;
  }>;

  // Cliente o lead
  let clientName = "Cliente";
  let clientTaxId: string | null = null;
  let clientEmail: string | null = null;
  let clientPhone: string | null = null;
  if (trial.customer_id) {
    const { data: c } = await admin
      .from("customers")
      .select(
        "party_kind, legal_name, trade_name, first_name, last_name, tax_id, email, phone_primary",
      )
      .eq("id", trial.customer_id)
      .maybeSingle();
    if (c) {
      clientName =
        c.party_kind === "company"
          ? c.trade_name || c.legal_name || "Cliente"
          : `${c.first_name ?? ""} ${c.last_name ?? ""}`.trim() || "Cliente";
      clientTaxId = c.tax_id;
      clientEmail = c.email;
      clientPhone = c.phone_primary;
    }
  } else if (trial.lead_id) {
    const { data: l } = await admin
      .from("leads")
      .select(
        "party_kind, legal_name, trade_name, first_name, last_name, tax_id, email, phone_primary",
      )
      .eq("id", trial.lead_id)
      .maybeSingle();
    if (l) {
      clientName =
        l.party_kind === "company"
          ? l.trade_name || l.legal_name || "Cliente"
          : `${l.first_name ?? ""} ${l.last_name ?? ""}`.trim() || "Cliente";
      clientTaxId = l.tax_id;
      clientEmail = l.email;
      clientPhone = l.phone_primary;
    }
  }

  // Dirección
  let addressStr = "—";
  if (trial.installation_address_id) {
    const { data: a } = await admin
      .from("addresses")
      .select(
        "street_type, street, street_number, portal, floor, door, postal_code, city, province",
      )
      .eq("id", trial.installation_address_id)
      .maybeSingle();
    if (a) {
      addressStr =
        [
          `${a.street_type ?? ""} ${a.street ?? ""} ${a.street_number ?? ""}`.trim(),
          a.portal ? `Portal ${a.portal}` : null,
          a.floor ? `${a.floor}o` : null,
          a.door ? a.door : null,
          a.postal_code,
          a.city,
          a.province,
        ]
          .filter(Boolean)
          .join(", ") || "—";
    }
  }

  // Empresa
  const { data: company } = await admin
    .from("companies")
    // legal_name/trade_name/tax_id no existen en companies; lo fiscal sale de
    // company_settings (fiscal_legal_name, fiscal_tax_id), que ya se pide abajo.
    .select("name")
    .eq("id", session.company_id!)
    .maybeSingle();
  const { data: cs } = await admin
    .from("company_settings")
    .select(
      "contact_email, contact_phone, fiscal_address, fiscal_postal_code, fiscal_city, fiscal_legal_name, fiscal_tax_id, extra",
    )
    .eq("company_id", session.company_id!)
    .maybeSingle();
  const co = (company ?? {}) as { name?: string | null };
  const csObj = (cs ?? {}) as {
    contact_email?: string | null;
    contact_phone?: string | null;
    fiscal_address?: string | null;
    fiscal_postal_code?: string | null;
    fiscal_city?: string | null;
    fiscal_legal_name?: string | null;
    fiscal_tax_id?: string | null;
    extra?: Record<string, unknown> | null;
  };
  const companyName = csObj.fiscal_legal_name || co.name || "Mi Empresa";
  const companyTaxId = csObj.fiscal_tax_id ?? null;
  const companyContact =
    [csObj.contact_phone, csObj.contact_email].filter(Boolean).join(" · ") || null;

  const ftConfig =
    ((csObj.extra as Record<string, unknown> | null)?.free_trials as
      | { conditions_text?: string; default_renting_quote_months?: number }
      | undefined) ?? {};
  const rentingMonths = ftConfig.default_renting_quote_months ?? 48;

  const equipoStr =
    items
      .map(
        (i) =>
          `${i.product_name_snapshot} x${i.quantity}` +
          (i.serial_number ? ` (S/N ${i.serial_number})` : ""),
      )
      .join(", ") || "—";
  const fechaEntrega = trial.installed_at ?? trial.scheduled_at ?? trial.created_at;
  const fechaDevolucion =
    trial.expires_at ??
    (() => {
      const dt = new Date(fechaEntrega);
      dt.setDate(dt.getDate() + trial.duration_days);
      return dt.toISOString();
    })();

  const baseTemplate =
    trial.conditions_text || ftConfig.conditions_text || DEFAULT_FREE_TRIAL_CONDITIONS;
  const conditionsText = applyPlaceholders(baseTemplate, {
    cliente: clientName,
    empresa: companyName,
    equipo: equipoStr,
    direccion: addressStr,
    dias_prueba: trial.duration_days,
    fecha_entrega: fmtDateLong(fechaEntrega),
    fecha_devolucion: fmtDateLong(fechaDevolucion),
    precio_renting_mes: "—",
    duracion_renting: `${rentingMonths} meses`,
  });

  const clauses = parseClauses(conditionsText);

  const doc = await newDoc();
  const today = new Date();
  const repSigImage = await fetchSignature(doc.pdf, trial.representative_signature_path ?? null);
  const custSigImage = await fetchSignature(doc.pdf, trial.customer_signature_path ?? null);
  const isSigned = !!trial.customer_signature_path && !!trial.representative_signature_path;

  drawHeader(doc, {
    refCode: trial.reference_code ?? `#${trial.id.slice(0, 8)}`,
    dateLabel: fmtDateLong(fechaEntrega),
    statusBadge: isSigned
      ? { label: "FIRMADO", tone: "success" }
      : { label: "EN PRUEBA", tone: "warn" },
    companyName,
    companyTaxId,
    companyContact,
  });

  drawCustomerCard(doc, {
    name: clientName,
    taxId: clientTaxId,
    address: addressStr !== "—" ? addressStr : null,
    phone: clientPhone,
    email: clientEmail,
  });

  drawCallout(doc, {
    title: "PLAZOS DE LA PRUEBA",
    rows: [
      ["Fecha de entrega", fmtDateLong(fechaEntrega)],
      ["Duración", `${trial.duration_days} días`],
      ["Fecha tope devolución", fmtDateLong(fechaDevolucion)],
    ],
    tone: "warn",
  });

  drawSection(doc, `EQUIPOS ENTREGADOS (${items.length})`);
  if (items.length === 0) {
    doc.cursorY -= 6;
    doc.page.drawText("Sin equipos asociados al albarán.", {
      x: MARGIN,
      y: doc.cursorY,
      size: 10,
      font: doc.italic,
      color: MUTED,
    });
    doc.cursorY -= 16;
  } else {
    drawEquipmentCards(
      doc,
      items.map((it) => ({
        name: it.product_name_snapshot,
        quantity: it.quantity,
        serial: it.serial_number,
      })),
    );
  }

  drawSection(doc, "CONDICIONES DE LA ENTREGA");
  drawClauses(doc, clauses);

  drawSection(doc, "FIRMAS");
  drawSignatures(doc, {
    company: {
      name: companyName,
      signatureImage: repSigImage,
      signedDate: trial.representative_signed_at
        ? fmtDateShort(trial.representative_signed_at)
        : null,
    },
    customer: {
      name: trial.customer_signer_name ?? clientName,
      taxId: trial.customer_signer_tax_id ?? clientTaxId,
      signatureImage: custSigImage,
      signedDate: trial.customer_signed_at ? fmtDateShort(trial.customer_signed_at) : null,
    },
  });

  drawFooters(doc, {
    companyName,
    refCode: trial.reference_code ?? `#${trial.id.slice(0, 8)}`,
    generatedAt: fmtDateShort(today),
    signedAt: trial.customer_signed_at ? fmtDateShort(trial.customer_signed_at) : null,
  });

  return await doc.pdf.save();
}
