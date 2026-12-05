import { createAdminClient } from "@/shared/lib/supabase/admin";
import { sesionValida, sobrePorToken } from "@/modules/firma-remota/sesion-servidor";
import { enmascararCorreo, estadoEfectivo } from "@/modules/firma-remota/nucleo";
import { RemoteSignClient, type VistaFirma } from "./remote-sign-client";

export const dynamic = "force-dynamic";
// La firma congela el PDF, sella el documento final y manda las copias en la
// misma acción: necesita margen.
export const maxDuration = 60;

/**
 * Firma a distancia (pública, sin cuenta). docs/DISENO_FIRMA_REMOTA.md fase 2:
 * el enlace por sí solo NO enseña ningún dato del contrato. Primero «Empezar»
 * (POST: así los escáneres de correo que abren enlaces no cuentan como
 * apertura), luego el código enviado al correo y, con la sesión de firma, el
 * contrato. Ante un enlace raro, mensaje genérico.
 */
const ESTADOS_FIRMABLES = new Set(["draft", "pending_data", "pending_signature"]);

function EnlaceNoDisponible({ titulo, motivo }: { titulo: string; motivo: string }) {
  return (
    <div className="marco-px marco-pt marco-pb [--marco-pad:1rem] flex min-h-dvh items-center justify-center bg-slate-50">
      <div className="w-full max-w-md rounded-2xl border bg-white p-6 text-center shadow-sm">
        <h1 className="text-xl font-bold text-slate-900">{titulo}</h1>
        <p className="mt-2 text-base text-slate-600">{motivo}</p>
      </div>
    </div>
  );
}

const GENERICO = {
  titulo: "Enlace no disponible",
  motivo: "Este enlace no es válido o ya no está disponible. Si crees que es un error, contacta con la empresa que te lo envió.",
};

export default async function FirmarContratoPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const sobre = await sobrePorToken(admin, token);
  if (!sobre) return <EnlaceNoDisponible {...GENERICO} />;

  const estado = estadoEfectivo(sobre, new Date());
  if (estado === "anulado") {
    return (
      <EnlaceNoDisponible
        titulo="Envío anulado"
        motivo="La empresa ha anulado este envío. Si crees que es un error, contacta con ella."
      />
    );
  }
  if (estado === "caducado") {
    return (
      <EnlaceNoDisponible
        titulo="Enlace caducado"
        motivo="Este enlace ha caducado. Pide a la empresa que te envíe uno nuevo."
      />
    );
  }

  const { data: c } = await admin
    .from("contracts")
    .select("status, signed_at, deleted_at, reference_code, plan_type, total_cash_cents, monthly_cents, duration_months")
    .eq("id", sobre.contract_id)
    .eq("company_id", sobre.company_id)
    .maybeSingle();
  const contrato = c as {
    status: string;
    signed_at: string | null;
    deleted_at: string | null;
    reference_code: string | null;
    plan_type: string;
    total_cash_cents: number | null;
    monthly_cents: number | null;
    duration_months: number | null;
  } | null;
  if (!contrato || contrato.deleted_at) return <EnlaceNoDisponible {...GENERICO} />;
  if (estado !== "firmado" && (!ESTADOS_FIRMABLES.has(contrato.status) || contrato.signed_at)) {
    return (
      <EnlaceNoDisponible
        titulo="Contrato no pendiente de firma"
        motivo="Este contrato ya no está pendiente de firma. Si necesitas una copia, pídesela a la empresa."
      />
    );
  }

  // Lo que se enseña ANTES del código: solo la empresa (no es dato personal).
  const [{ data: cs }, { data: comp }] = await Promise.all([
    admin.from("company_settings").select("fiscal_legal_name, fiscal_tax_id, fiscal_logo_url").eq("company_id", sobre.company_id).maybeSingle(),
    admin.from("companies").select("name").eq("id", sobre.company_id).maybeSingle(),
  ]);
  const ajustes = cs as { fiscal_legal_name: string | null; fiscal_tax_id: string | null; fiscal_logo_url: string | null } | null;
  const empresa = {
    nombre: ajustes?.fiscal_legal_name || (comp as { name: string } | null)?.name || "La empresa",
    cif: ajustes?.fiscal_tax_id ?? null,
    logo: ajustes?.fiscal_logo_url ?? null,
  };

  const conSesion = await sesionValida(admin, sobre);
  const vista: VistaFirma = {
    empresa,
    destino: enmascararCorreo(sobre.signer_email),
    firmado: estado === "firmado",
    codigoSobre: sobre.codigo,
    // Datos del contrato y huellas: SOLO con la sesión del código.
    contrato: conSesion
      ? {
          referencia: contrato.reference_code,
          modalidad: contrato.plan_type,
          total_cents: contrato.total_cash_cents,
          cuota_cents: contrato.monthly_cents,
          meses: contrato.duration_months,
          caduca: sobre.expires_at,
        }
      : null,
    huellaFinal: conSesion ? sobre.documento_final_sha256 : null,
    pdfUrl: `/api/pdf/contract/public/${token}`,
  };

  return <RemoteSignClient token={token} vista={vista} />;
}
