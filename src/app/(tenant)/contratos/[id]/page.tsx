import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getContract,
  getContractItems,
  getContractPayments,
} from "@/modules/contracts/actions";
import { listContractSignatures } from "@/modules/contracts/signatures-actions";
import { SendByEmailButton } from "@/modules/mailing/send-by-email-button";
import { listTeamMembers } from "@/modules/agenda/actions";
import { listWarehouses } from "@/modules/warehouses/actions";
import { getFiscalSettings } from "@/modules/config/fiscal/actions";
import { createClient } from "@/shared/lib/supabase/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { Badge } from "@/shared/ui/badge";
import { STATUS_LABEL, STATUS_VARIANT, PLAN_TYPE_LABEL } from "@/modules/contracts/schemas";
import { ContractStatusActions } from "@/modules/contracts/status-actions";
import { CreateInstallationButton } from "@/modules/contracts/create-installation-button";
import { InstalacionesPorDireccionCard } from "@/modules/installations/instalaciones-por-direccion-card";
import { QuickCollectButton } from "@/modules/contracts/quick-collect-button";
import { InvoiceFromContractButton } from "@/modules/invoices/invoice-from-contract-button";
import { InvoiceToFinancierButton } from "@/modules/invoices/invoice-to-financier-button";
import { ContractClausesEditor } from "@/modules/contracts/clauses-editor";
import { ContractNotesEditor } from "@/modules/contracts/notes-editor";
import { ReassignContractButton } from "@/modules/contracts/reassign-button";
import { listarVendedores } from "@/modules/contracts/vendedores";
import { ContractAdminActions } from "@/modules/contracts/admin-actions";
import { Timeline } from "@/modules/events/timeline";
import { ContractPhotosCard } from "@/modules/contracts/photo-uploader";
import { TechPrepCard } from "@/modules/installations/tech-prep-card";
import { getTechPrepByContract } from "@/modules/installations/tech-prep-actions";
import { SignaturesCard } from "@/modules/contracts/signature-pad";
import { InstallPreference } from "@/modules/contracts/install-preference";
import { DisponibilidadContratoFicha } from "@/modules/contracts/disponibilidad-contrato-ficha";
import { puedeEditarDisponibilidadContrato } from "@/modules/contracts/disponibilidad-contrato";
import { leerDisponibilidad } from "@/modules/free-trials/disponibilidad";
import { leerFechaInicio, puedeEditarFechaInicioContrato } from "@/modules/contracts/fecha-inicio";
import { FechaInicioContratoFicha } from "@/modules/contracts/fecha-inicio-ui";
import { PrimeraCuotaContratoFicha } from "@/modules/contracts/primera-cuota-ficha";
import {
  estadoCambioPrimeraCuota,
  fechaLargaCuota,
  inicioContractual,
  fechaInicioParaPrimeraCuota,
  mesDeFecha,
  mesSiguienteDe,
  puedeElegirMesPrimeraCuota,
} from "@/modules/invoices/primera-cuota";
import { madridDateKey } from "@/shared/lib/format-date";
import { ViewA4Button } from "@/modules/contracts/view-a4-button";
import { ContractCompleteWizard } from "@/modules/contracts/complete-wizard";
import { ChargeWithGoCardlessButton } from "@/modules/gocardless/charge-button";
import { CleanupDuplicatePaymentsButton } from "@/modules/contracts/cleanup-duplicates-button";
import { ContractAuditLogCard } from "@/modules/contracts/audit-log-card";
import { BackButton } from "@/shared/components/back-button";
import { SubjectNotificationToast } from "@/modules/notifications/subject-toast";
import { requireSession } from "@/shared/lib/auth/session";
import { ContractFinancierAssign } from "@/modules/contracts/financier-assign";
import { listFinanciers } from "@/modules/financiers/actions";
import { FinalizeRentalButton } from "@/modules/contracts/finalize-rental-modal";
import { SepaMandatePanel } from "@/modules/sepa/sepa-mandate-panel";
import { getSepaMandateByContract } from "@/modules/sepa/mandate-actions";
import { BotonFirmaRemota, TarjetaFirmaRemota } from "@/modules/firma-remota/tarjeta-firma-remota";
import { ReintegrarFianzaSlot } from "@/modules/contracts/reintegrar-fianza-slot";
import { HistorialCuotasCard } from "@/modules/contracts/historial-cuotas-card";
import {
  avisarFaltaFormaPago,
  cuotaLaCobraLaFinanciera,
  esFormaPagoCuotas,
  necesitaFormaPago,
  puedeFijarFormaPago,
} from "@/modules/contracts/forma-pago";
import { FormaPagoContrato } from "@/modules/contracts/forma-pago-ui";
import { esOficinaMant, esSoloTecnico } from "@/shared/lib/auth/role-scope";
import { EquipoYaInstalado } from "@/modules/contracts/equipo-ya-instalado";
import type { EstadoYaInstalado } from "@/modules/contracts/equipo-ya-instalado-servidor";

export const dynamic = "force-dynamic";

function formatCents(cents: number | null) {
  if (cents == null) return "—";
  return new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(cents / 100);
}

const PAYMENT_STATUS_LABEL: Record<string, string> = {
  pending: "Pendiente",
  collected_pending_validation: "Cobrado · pdte. validar",
  validated: "Validado",
  rejected: "Rechazado",
  cancelled: "Cancelado",
};

const PAYMENT_METHOD_LABEL: Record<string, string> = {
  cash: "Efectivo",
  card: "Tarjeta",
  bizum: "Bizum",
  transfer: "Transferencia",
  direct_debit: "Domiciliación",
  financing: "Financiera",
};

const PAYMENT_MOMENT_LABEL: Record<string, string> = {
  on_signature: "Firma",
  on_installation: "Instalación",
  intermediate: "Intermedio",
  periodic: "Periódico",
};

export default async function ContractDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  let contract;
  try {
    contract = await getContract(id);
  } catch {
    notFound();
  }
  const [items, payments, team, warehouses, session, signatures, fiscal, vendedoresLeidos] = await Promise.all([
    getContractItems(id),
    getContractPayments(id),
    listTeamMembers(),
    listWarehouses().catch(() => []),
    requireSession(),
    listContractSignatures(id),
    getFiscalSettings().catch(() => null),
    // null = la lectura falló: se avisa en vez de ofrecer solo «Oficina».
    listarVendedores().catch((e) => {
      console.error("[contrato] vendedores:", e instanceof Error ? e.message : e);
      return null;
    }),
  ]);
  // Varias direcciones (B.3.6): «Se instala en» por línea; null = como siempre.
  const { direccionesDeLineasContrato } = await import(
    "@/modules/contracts/instalaciones-por-direccion-servidor"
  );
  const dirPorLinea = await direccionesDeLineasContrato(await createClient(), id);
  // Mantenimiento por máquina (2026-12-02): condiciones de cada línea; null =
  // contrato de siempre (se ve como hasta ahora).
  const { condicionesDeLineasContrato } = await import("@/modules/mant-por-maquina/datos");
  const { textoCondiciones } = await import("@/modules/mant-por-maquina/logica");
  const mantPorLinea = await condicionesDeLineasContrato(await createClient(), id);
  // Scope check: nivel 2/3 solo puede ver contratos de su scope. Si
  // alguien escribe el ID en la URL y el contrato no pertenece a sus
  // visibleUserIds (created_by ó assigned_user_id), 404.
  {
    const { resolveVisibleUserIds } = await import("@/shared/lib/auth/role-scope");
    const visibleUserIds = await resolveVisibleUserIds(session);
    if (visibleUserIds !== null) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const c = contract as any;
      const createdBy = c.created_by ?? null;
      const assignedTo = c.assigned_user_id ?? null;
      const inScope =
        (createdBy && visibleUserIds.includes(createdBy)) ||
        (assignedTo && visibleUserIds.includes(assignedTo));
      if (!inScope) notFound();
    }
  }
  // Cargar nombre de la financiera (si aplica) para el botón "Facturar a financiera".
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const contractAny = contract as any;
  let financierLabel: string | null = null;
  if (contractAny.financier_id) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sbAdmin = (await createClient()) as any;
      const { data: f } = await sbAdmin
        .from("financiers")
        .select("name, short_name")
        .eq("id", contractAny.financier_id)
        .maybeSingle();
      financierLabel =
        (f as { short_name?: string; name?: string } | null)?.short_name ||
        (f as { name?: string } | null)?.name ||
        "Financiera";
    } catch {
      /* sin nombre */
    }
  }
  const installers = team;
  // select("*"): sin la migración la columna no viene y no se pinta nada.
  const disponibilidadContrato = leerDisponibilidad((contract as { disponibilidad?: unknown }).disponibilidad);
  // Igual: sin la migración (o sin fecha guardada) no se pinta nada nuevo en la ficha.
  const fechaInicioContrato = leerFechaInicio((contract as { fecha_inicio_acordada?: unknown }).fecha_inicio_acordada);
  // Tras la migración la columna viene en el select("*") (aunque sea null).
  const hayColumnaFechaInicio = "fecha_inicio_acordada" in (contract as object);
  // 1ª cuota «este mes / el siguiente» (Mario 2026-12-04): solo contratos con
  // cuota mensual y con la migración 20261204170000 aplicada.
  const hayColumnaPrimeraCuota = "primera_cuota_mes_siguiente" in (contract as object);
  const conCuotaMensual =
    ["rental", "renting"].includes(contract.plan_type) && ((contract as { monthly_cents?: number | null }).monthly_cents ?? 0) > 0;
  const primeraCuotaMesSiguiente =
    (contract as { primera_cuota_mes_siguiente?: unknown }).primera_cuota_mes_siguiente === true;
  // Forma de pago de las cuotas (Mario 2026-12-04): obligatoria con cuota mensual.
  const contratoFormaPago = contract as unknown as {
    plan_type: string;
    monthly_cents?: number | null;
    financier_id?: string | null;
    payment_method_recurring?: string | null;
    status: string;
  };
  const formaPagoActual = esFormaPagoCuotas(contratoFormaPago.payment_method_recurring)
    ? contratoFormaPago.payment_method_recurring
    : null;
  const formaPagoNecesaria = necesitaFormaPago(contratoFormaPago);
  const avisoFormaPago = avisarFaltaFormaPago(contratoFormaPago);
  // Ya firmado (Mario 2026-12-04): se ve de qué mes es la 1ª cuota y la
  // administración puede cambiarla mientras el mes de inicio y el siguiente
  // no tengan cuota generada (estadoCambioPrimeraCuota).
  const fechaPrimeraCuota = fechaInicioParaPrimeraCuota(
    contract as { service_start_date?: string | null; fecha_inicio_acordada?: string | null },
  );
  const mostrarPrimeraCuotaFirmado =
    hayColumnaPrimeraCuota &&
    conCuotaMensual &&
    !["draft", "pending_signature"].includes(contract.status) &&
    puedeElegirMesPrimeraCuota(fechaPrimeraCuota);
  // Con «mes siguiente», el contrato (duración, permanencia, fin) empieza el
  // día 1 del mes siguiente; la instalación sigue siendo la que fue.
  const inicioContratoCalc =
    hayColumnaPrimeraCuota && conCuotaMensual ? inicioContractual(fechaPrimeraCuota, primeraCuotaMesSiguiente) : null;
  const inicioContratoDistinto =
    inicioContratoCalc && inicioContratoCalc !== fechaPrimeraCuota?.slice(0, 10) ? inicioContratoCalc : null;
  let cambioPrimeraCuota: { puede: boolean; motivoBloqueo?: string } = { puede: false };
  if (mostrarPrimeraCuotaFirmado && session.company_id) {
    try {
      const { createAdminClient } = await import("@/shared/lib/supabase/admin");
      const { mesesConCuotaGenerada } = await import("@/modules/contracts/primera-cuota-servidor");
      const mesIni = mesDeFecha(fechaPrimeraCuota)!;
      const estado = estadoCambioPrimeraCuota({
        fechaInicio: fechaPrimeraCuota,
        status: contract.status,
        planType: contract.plan_type,
        monthlyCents: (contract as { monthly_cents?: number | null }).monthly_cents ?? null,
        esAdmin: session.is_superadmin || session.roles.includes("company_admin"),
        mesesConCuota: await mesesConCuotaGenerada(createAdminClient(), session.company_id, contract.id, [
          mesIni,
          mesSiguienteDe(mesIni),
        ]),
      });
      cambioPrimeraCuota = estado.puede
        ? { puede: true }
        : { puede: false, motivoBloqueo: estado.bloqueadaPorCuota ? estado.motivo : undefined };
    } catch (e) {
      console.error("[contrato] primera cuota:", e instanceof Error ? e.message : e);
    }
  }
  const puedeFechaInicio = puedeEditarFechaInicioContrato({
    status: contract.status,
    roles: session.roles,
    is_superadmin: session.is_superadmin,
  });
  const canEditClauses =
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("commercial_director");
  // Editar pagos ya cobrados/validados solo lo puede hacer admin o director comercial
  const canEditCollectedPayments =
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("commercial_director");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const c = contract as any;
  const clauses = (c.clauses_snapshot ?? []) as Array<{
    title: string;
    body: string;
    display_order: number;
  }>;
  const customerSnap = (c.customer_snapshot ?? {}) as {
    legal_name?: string | null;
    trade_name?: string | null;
    first_name?: string | null;
    last_name?: string | null;
    tax_id?: string | null;
  };
  const customerName =
    customerSnap.trade_name ||
    customerSnap.legal_name ||
    `${customerSnap.first_name ?? ""} ${customerSnap.last_name ?? ""}`.trim() ||
    "Cliente";

  // ¿hay instalación ya creada para este contrato?
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabaseCheck = (await createClient()) as any;
  const { count: instCount } = await supabaseCheck
    .from("installations")
    .select("id", { count: "exact", head: true })
    .eq("contract_id", id)
    .is("deleted_at", null);
  // Varias direcciones: instalaciones agrupadas por dirección (solo contratos
  // 'por_direccion'; null = la ficha de siempre). Con líneas aún sin
  // instalación, «Generar instalación» sigue disponible para ellas.
  const { instalacionesPorDireccionDeContrato } = await import(
    "@/modules/installations/dividir-servidor"
  );
  const porDireccion = await instalacionesPorDireccionDeContrato(supabaseCheck, id);
  const hasInstallation =
    (instCount ?? 0) > 0 && !(porDireccion && porDireccion.lineasSinInstalacion > 0);
  const isSignedOrActive = ["signed", "active"].includes(contract.status);

  // «¿El equipo ya está instalado?» (2026-12-18): solo antes de firmar y para
  // administración o dirección. Fail-soft: si no se puede leer, no se ofrece.
  let estadoYaInstalado: EstadoYaInstalado = { tipo: "no_aplica" };
  if (
    session.company_id &&
    esOficinaMant(session) &&
    ["draft", "pending_signature"].includes(contract.status)
  ) {
    try {
      const { createAdminClient } = await import("@/shared/lib/supabase/admin");
      const { leerEstadoYaInstalado } = await import("@/modules/contracts/equipo-ya-instalado-servidor");
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      estadoYaInstalado = await leerEstadoYaInstalado(createAdminClient() as any, session.company_id, id);
    } catch (e) {
      console.error("[contrato] ya instalado:", e instanceof Error ? e.message : e);
    }
  }
  // Respuesta 4 (2026-12-02): «Generar instalación» pide dirección. Solo se
  // carga para quien puede generarla y si aún hace falta.
  const puedeGenerarInstalacion =
    isSignedOrActive &&
    !hasInstallation &&
    !porDireccion && // por dirección: cada instalación ya lleva la suya
    (session.is_superadmin ||
      session.roles.includes("company_admin") ||
      session.roles.includes("technical_director"));
  let direccionesInstalacion: Array<{ id: string; texto: string; principal: boolean }> = [];
  let direccionInstalacionPorDefecto: string | null = null;
  if (puedeGenerarInstalacion && session.company_id) {
    const { createAdminClient } = await import("@/shared/lib/supabase/admin");
    const { direccionesDelCliente, direccionPorDefectoDeContrato } = await import(
      "@/modules/installations/direccion-instalacion-servidor"
    );
    const { textoDireccionCorta } = await import("@/modules/installations/direccion-instalacion");
    const adm = createAdminClient();
    const customerIdContrato = (contract as { customer_id?: string | null }).customer_id ?? null;
    const [dirs, porDefecto] = await Promise.all([
      direccionesDelCliente(adm, session.company_id, customerIdContrato),
      direccionPorDefectoDeContrato(adm, {
        companyId: session.company_id,
        contractId: id,
        customerId: customerIdContrato,
      }),
    ]);
    direccionesInstalacion = dirs.map((d) => ({
      id: d.id,
      texto: textoDireccionCorta(d),
      principal: !!d.is_primary,
    }));
    direccionInstalacionPorDefecto = porDefecto;
  }
  // Instrucciones del comercial para el técnico (notas + fotos/vídeos).
  const techPrep = (instCount ?? 0) > 0
    ? await getTechPrepByContract(id).catch(() => null)
    : null;

  // ¿hay algún pago por transferencia? Si sí, mostramos el IBAN de la
  // empresa para que el cliente pueda hacer el ingreso.
  const hasTransferPayment = payments.some((p) => p.method === "transfer");

  // GoCardless: mandatos activos del cliente para cobro inmediato
  const { listActiveMandatesForCustomer } = await import(
    "@/modules/gocardless/actions"
  );
  const gcMandates = c.customer_id
    ? await listActiveMandatesForCustomer(c.customer_id).catch(() => [])
    : [];

  // Datos para el panel admin: IBAN del cliente, plan, validación
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabaseAdminPanel = (await createClient()) as any;
  let hasIban = false;
  let ibanIsPending = false;
  if (c.customer_id) {
    const { data: bk } = await supabaseAdminPanel
      .from("customer_bank_accounts")
      .select("iban, is_validated, is_primary")
      .eq("customer_id", c.customer_id)
      .order("is_primary", { ascending: false })
      .limit(1)
      .maybeSingle();
    const b = bk as { iban: string | null; is_validated: boolean | null } | null;
    if (b?.iban) {
      hasIban = true;
      ibanIsPending = !b.is_validated || /^ES00/i.test(b.iban);
    }
  }
  const canCancel = session.is_superadmin || session.roles.includes("company_admin");

  // Panel de asignación de financiera — solo admin/director, y solo si el
  // contrato es renting/financing. Cargamos las financieras activas y los
  // datos de party_kind del cliente para filtrar las compatibles.
  const canAssignFinancier =
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("commercial_director") ||
    session.roles.includes("technical_director");
  // Financiera: SOLO renting (alquiler usa SEPA directo al cliente).
  const showFinancierAssign =
    canAssignFinancier && contract.plan_type === "renting";
  // SEPA: SOLO rental. En renting cobra la financiera al cliente, no la empresa,
  // así que el mandato SEPA no aplica (decisión de negocio 2026-06-02).
  const showSepaPanel = canAssignFinancier && contract.plan_type === "rental";
  // Pago de instalación inicial en renting: si hay cargo aparte (downpayment /
  // cuota inicial), se cobra al contado, transferencia, bizum o tarjeta.
  const showInstallPaymentPanel =
    canAssignFinancier &&
    contract.plan_type === "renting" &&
    (contract.total_cash_cents ?? 0) > 0;
  let financiersForAssign: Awaited<ReturnType<typeof listFinanciers>> = [];
  let customerPartyKind: "individual" | "company" | null = null;
  let customerIsAutonomo = false;
  if (showFinancierAssign) {
    financiersForAssign = await listFinanciers({ only_active: true }).catch(
      () => [],
    );
    if (c.customer_id) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sb = (await createClient()) as any;
      const { data: cust } = await sb
        .from("customers")
        .select("party_kind, is_autonomo")
        .eq("id", c.customer_id)
        .maybeSingle();
      const cu = cust as {
        party_kind: "individual" | "company" | null;
        is_autonomo: boolean | null;
      } | null;
      customerPartyKind = cu?.party_kind ?? null;
      customerIsAutonomo = cu?.is_autonomo ?? false;
    }
  }

  const isFullySigned =
    (contract.status === "signed" ||
      contract.status === "active" ||
      contract.status === "completed") &&
    !contract.has_provisional_data;

  return (
    <div className="space-y-6">
      <SubjectNotificationToast subjectType="contract" subjectId={id} />

      {/* Banner de estado FIRMADO (solo si está completo, no si hay
          datos provisionales). Decisión 2026-05-19: una vez firmado y
          completo, la información del wizard ya está congelada en el PDF
          — no hace falta verlo desplegado aquí. */}
      {isFullySigned && (
        <div className="rounded-2xl border-2 border-emerald-300 bg-gradient-to-r from-emerald-50 to-emerald-100/50 p-5">
          <div className="flex items-start gap-4 flex-wrap">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-2xl text-white">
              ✓
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-xl font-extrabold text-emerald-900">
                Contrato firmado
              </h2>
              <p className="mt-1 text-sm text-emerald-800">
                {contract.signed_at && (
                  <>
                    Firmado el{" "}
                    <strong>
                      {new Date(contract.signed_at).toLocaleDateString("es-ES", {
                        weekday: "long",
                        day: "numeric",
                        month: "long",
                        year: "numeric",
                      })}
                    </strong>
                    .{" "}
                  </>
                )}
                Toda la información (cláusulas, firmas, plan de pagos) queda
                congelada en el PDF. Aquí abajo solo se muestran las
                acciones operativas.
              </p>
            </div>
            <a
              href={`/api/pdf/contract/${contract.id}`}
              target="_blank"
              rel="noopener"
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-bold text-white hover:bg-emerald-700"
            >
              ⬇ Descargar PDF
            </a>
          </div>
        </div>
      )}

      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-2xl font-bold">
              Contrato {contract.reference_code ?? "(sin código)"}
            </h1>
            <Badge variant={STATUS_VARIANT[contract.status]}>
              {STATUS_LABEL[contract.status]}
            </Badge>
            {contract.has_provisional_data && (
              <Badge variant="warning">Datos provisionales</Badge>
            )}
            {/* Alta a distancia: hasta que la oficina la confirma (sin la migración no viene). */}
            {(contract as { confirmacion_estado?: string | null }).confirmacion_estado === "pendiente" && (
              <Badge variant="warning">Pendiente de confirmación</Badge>
            )}
            {(contract as { confirmacion_estado?: string | null }).confirmacion_estado === "rechazado" && (
              <Badge variant="destructive">Alta rechazada</Badge>
            )}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Plan: {PLAN_TYPE_LABEL[contract.plan_type]}
            {contract.duration_months ? ` · ${contract.duration_months} meses` : ""}
            {contract.signed_at && ` · firmado ${new Date(contract.signed_at).toLocaleDateString("es-ES")}`}
            {contract.service_start_date &&
              ` · servicio desde ${new Date(contract.service_start_date).toLocaleDateString("es-ES")}`}
            {inicioContratoDistinto && ` · contrato desde ${fechaLargaCuota(inicioContratoDistinto)}`}
          </p>
          {(fechaInicioContrato || (hayColumnaFechaInicio && puedeFechaInicio)) && (
            <div className="mt-2">
              <FechaInicioContratoFicha
                contractId={contract.id}
                inicial={fechaInicioContrato}
                porDefecto={
                  contract.signed_at ? madridDateKey(new Date(contract.signed_at)) : madridDateKey(new Date())
                }
                editable={puedeFechaInicio}
                primeraCuotaMesSiguiente={
                  hayColumnaPrimeraCuota && conCuotaMensual && !mostrarPrimeraCuotaFirmado
                    ? primeraCuotaMesSiguiente
                    : undefined
                }
              />
            </div>
          )}
          {avisoFormaPago && (
            <div className="mt-2 max-w-xl">
              <FormaPagoContrato
                contractId={contract.id}
                actual={null}
                plan={contract.plan_type}
                editable={puedeFijarFormaPago({
                  actual: null,
                  esAdminODirector: canEditClauses,
                  puedeEditarContrato: !esSoloTecnico(session),
                })}
              />
            </div>
          )}
          {mostrarPrimeraCuotaFirmado && fechaPrimeraCuota && (
            <PrimeraCuotaContratoFicha
              contractId={contract.id}
              fechaInicio={fechaPrimeraCuota}
              mesSiguiente={primeraCuotaMesSiguiente}
              cambio={cambioPrimeraCuota}
            />
          )}
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          {!["signed", "active", "completed", "cancelled"].includes(contract.status) && (
          <ContractCompleteWizard
            contractId={contract.id}
            payments={payments.map((p) => ({
              id: p.id,
              concept: p.concept,
              amount_cents: p.amount_cents,
              method: p.method,
              moment: p.moment,
              status: p.status,
            }))}
            signatures={signatures}
            initialPreference={{
              slot: c.preferred_install_time_slot ?? null,
              notes: c.preferred_install_time_notes ?? null,
              days_of_week: c.preferred_install_days_of_week ?? null,
              dates: c.preferred_install_dates ?? null,
            }}
            defaultRepresentativeName={session.full_name ?? session.email ?? "Representante"}
            defaultCustomerName={customerName}
            defaultCustomerTaxId={customerSnap.tax_id ?? null}
            canEdit={canEditClauses || ["draft", "pending_data", "pending_signature"].includes(contract.status)}
            canEditCollectedPayments={canEditCollectedPayments}
            formaPago={
              formaPagoNecesaria
                ? {
                    actual: formaPagoActual,
                    plan: contract.plan_type,
                    editable: puedeFijarFormaPago({
                      actual: formaPagoActual,
                      esAdminODirector: canEditClauses,
                      puedeEditarContrato: !esSoloTecnico(session),
                    }),
                  }
                : undefined
            }
            fechaInicio={
              hayColumnaFechaInicio
                ? {
                    inicial: fechaInicioContrato,
                    porDefecto: madridDateKey(new Date()),
                    editable: puedeFechaInicio,
                    primeraCuotaMesSiguiente:
                      hayColumnaPrimeraCuota && conCuotaMensual ? primeraCuotaMesSiguiente : undefined,
                  }
                : undefined
            }
            preview={{
              contractRef: contract.reference_code ?? "(sin código)",
              customerName,
              customerTaxId: customerSnap.tax_id ?? null,
              planLabel: PLAN_TYPE_LABEL[contract.plan_type] ?? contract.plan_type,
              durationMonths: contract.duration_months,
              totalCash: contract.total_cash_cents,
              monthly: contract.monthly_cents,
              items: items.map((it) => ({
                product_name_snapshot: it.product_name_snapshot,
                quantity: it.quantity,
                unit_price_cents: it.unit_price_cents,
              })),
              payments: payments.map((p) => ({
                id: p.id,
                concept: p.concept,
                amount_cents: p.amount_cents,
                method: p.method,
                moment: p.moment,
                status: p.status,
              })),
              clauses,
              signatures,
              companyIban: fiscal?.fiscal_iban ?? null,
              companyName: fiscal?.fiscal_legal_name ?? null,
              preferredSlotLabel: null,
            }}
          />
          )}
          <ViewA4Button contractId={contract.id} />
          {/* Enviar a firmar a distancia. Solo si NO está firmado todavía
              (draft / pending_data / pending_signature) y es alquiler o sale
              de una prueba gratuita (Mario 2026-12-05). */}
          {["draft", "pending_data", "pending_signature"].includes(contract.status) && (
            <BotonFirmaRemota
              contractId={contract.id}
              defaultEmail={
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                (customerSnap as any)?.email ?? null
              }
              defaultName={customerName ?? null}
            />
          )}
          {(contract.status === "signed" || contract.status === "active" || contract.status === "completed") && (
            <InvoiceFromContractButton contractId={contract.id} />
          )}
          {/* Factura a financiera — solo si contrato renting/financiación
              con financier_id asignado y capital empresa configurado. */}
          {financierLabel &&
            contractAny.financier_payment_cents &&
            (contract.status === "signed" ||
              contract.status === "active" ||
              contract.status === "completed") && (
              <InvoiceToFinancierButton
                contractId={contract.id}
                financierName={financierLabel}
              />
            )}
          {(contract.status === "signed" || contract.status === "active" || contract.status === "completed") && (
            <SendByEmailButton documentId={contract.id} kind="contract" short />
          )}
          <ReintegrarFianzaSlot contractId={contract.id} />
          <BackButton href="/contratos" />
        </div>
      </div>

      <TarjetaFirmaRemota contractId={contract.id} />

      <EquipoYaInstalado
        contractId={contract.id}
        customerId={(contract as { customer_id?: string | null }).customer_id ?? null}
        estado={estadoYaInstalado}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Equipos / Productos</CardTitle>
          </CardHeader>
          <CardContent>
            {items.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sin productos.</p>
            ) : (
              <div className="overflow-x-auto">
              <table className="w-full min-w-[300px] text-sm">
                <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="py-2 text-left">Producto</th>
                    <th className="py-2 text-right">Cant.</th>
                    <th className="py-2 text-right">Precio</th>
                    <th className="py-2 text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {items.map((it) => (
                    <tr key={it.id}>
                      <td className="py-2">
                        {it.product_name_snapshot}
                        {dirPorLinea?.get(it.id) && (
                          <span className="block text-xs text-muted-foreground">
                            Se instala en: {dirPorLinea.get(it.id)}
                          </span>
                        )}
                        {mantPorLinea?.get(it.id) && (
                          <span className="block text-xs text-muted-foreground">
                            {textoCondiciones(mantPorLinea.get(it.id) ?? null)}
                          </span>
                        )}
                      </td>
                      <td className="py-2 text-right tabular-nums">{it.quantity}</td>
                      <td className="py-2 text-right tabular-nums">
                        {formatCents(it.unit_price_cents)}
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        {formatCents(it.unit_price_cents * it.quantity)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t font-semibold">
                    <td colSpan={3} className="py-3 text-right">
                      Total contado
                    </td>
                    <td className="py-3 text-right tabular-nums">
                      {formatCents(contract.total_cash_cents)}
                    </td>
                  </tr>
                </tfoot>
              </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Estado</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <ContractStatusActions
              contractId={contract.id}
              status={contract.status}
              hasProvisional={contract.has_provisional_data}
            />
            {/* Finalizar alquiler: solo rental + signed/active. Devuelve
                fianza íntegra/parcial o la retiene como penalización. */}
            {contract.plan_type === "rental" &&
              ["signed", "active"].includes(contract.status) && (
                <div className="border-t pt-4">
                  <FinalizeRentalButton
                    contractId={contract.id}
                    depositTotalCents={payments
                      .filter(
                        (p) =>
                          /^Fianza/i.test(p.concept) &&
                          (p.status === "validated" ||
                            p.status === "collected_pending_validation"),
                      )
                      .reduce((s, p) => s + p.amount_cents, 0)}
                  />
                </div>
              )}
            {/* Validar / Cancelar / Editar IBAN */}
            <div className="border-t pt-4">
              <ContractAdminActions
                contractId={contract.id}
                customerId={c.customer_id ?? null}
                status={contract.status}
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                cancelledAt={(c as any).cancelled_at ?? null}
                hasIban={hasIban}
                ibanIsPending={ibanIsPending}
                canCancel={canCancel}
              />
            </div>
            {/* Vendedor (Mario 2026-11-30): comercial, admin u Oficina. Lo ven
                nivel 1 y 2; solo el admin lo cambia (la acción lo exige). */}
            {(session.is_superadmin ||
              session.roles.includes("company_admin") ||
              session.roles.includes("commercial_director") ||
              session.roles.includes("technical_director") ||
              session.roles.includes("telemarketing_director")) &&
              (() => {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const cv = contract as any;
                const vendedores = vendedoresLeidos ?? [];
                const vendedorId: string | null = cv.assigned_user_id ?? null;
                const esOficina = cv.venta_oficina === true && !vendedorId;
                const nombreVendedor = vendedorId
                  ? vendedores.find((v) => v.user_id === vendedorId)?.nombre ??
                    team.find((t) => t.user_id === vendedorId)?.full_name ??
                    "Usuario de la empresa"
                  : null;
                const puedeCambiar =
                  session.is_superadmin || session.roles.includes("company_admin");
                return (
                  <div className="space-y-2 border-t pt-4">
                    <p className="text-sm">
                      <span className="text-muted-foreground">Vendido por: </span>
                      {nombreVendedor ? (
                        <span className="font-semibold">{nombreVendedor}</span>
                      ) : esOficina ? (
                        <span className="font-semibold">Oficina</span>
                      ) : (
                        <span className="font-semibold text-destructive">
                          Sin vendedor: asígnalo
                        </span>
                      )}
                    </p>
                    {puedeCambiar && vendedoresLeidos === null && (
                      <p className="text-xs text-destructive">
                        No se pudo cargar la lista de vendedores. Recarga la página.
                      </p>
                    )}
                    {puedeCambiar && (
                      <ReassignContractButton
                        contractId={contract.id}
                        currentUserId={vendedorId}
                        ventaOficina={esOficina}
                        vendedores={vendedores}
                      />
                    )}
                  </div>
                );
              })()}
            {/* "Generar instalación" solo lo ven niveles 1-2 con scope
                técnico/admin. Comerciales NO — la instalación se crea
                automáticamente al firmar y la programación es del director
                técnico/admin. */}
            {isSignedOrActive &&
              (session.is_superadmin ||
                session.roles.includes("company_admin") ||
                session.roles.includes("technical_director")) && (
                <div className="border-t pt-4">
                  <CreateInstallationButton
                    contractId={contract.id}
                    installers={installers}
                    warehouses={warehouses.map((w) => ({
                      id: w.id,
                      name: w.name,
                      kind: w.kind,
                      assigned_user_id: w.assigned_user_id,
                    }))}
                    hasInstallation={hasInstallation}
                    direcciones={direccionesInstalacion}
                    pedirDireccion={puedeGenerarInstalacion}
                    direccionPorDefectoId={direccionInstalacionPorDefecto}
                    preferredSlot={c.preferred_install_time_slot ?? null}
                    preferredNotes={c.preferred_install_time_notes ?? null}
                    preferredDaysOfWeek={c.preferred_install_days_of_week ?? null}
                    preferredDates={c.preferred_install_dates ?? null}
                  />
                </div>
              )}
            {/* Comercial: solo ve mensaje informativo */}
            {isSignedOrActive &&
              !session.is_superadmin &&
              !session.roles.includes("company_admin") &&
              !session.roles.includes("technical_director") && (
                <div className="border-t pt-4">
                  <p className="rounded-xl border-2 border-blue-200 bg-blue-50 p-3 text-xs text-blue-900">
                    ✓ Contrato firmado. La instalación se ha generado
                    automáticamente y el director técnico la programará.
                    Recibirás una notificación cuando se complete.
                  </p>
                </div>
              )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between gap-2 flex-wrap">
            <span>Pagos</span>
            {(session.is_superadmin ||
              session.roles.includes("company_admin") ||
              session.roles.includes("commercial_director")) &&
              payments.length > 1 && (
                <CleanupDuplicatePaymentsButton contractId={contract.id} />
              )}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {payments.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sin pagos definidos.</p>
          ) : (
            <>
            <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-separate border-spacing-x-3 border-spacing-y-1 text-sm">
              <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-2 py-2 text-left">Concepto</th>
                  <th className="px-2 py-2 text-right">Importe</th>
                  <th className="px-2 py-2 text-left">Método</th>
                  <th className="px-2 py-2 text-left">Momento</th>
                  <th className="px-2 py-2 text-left">Estado</th>
                  <th className="px-2 py-2 text-right">Acción</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id} className="border-b border-border">
                    <td className="px-2 py-2">{p.concept}</td>
                    <td className="px-2 py-2 text-right tabular-nums">
                      {formatCents(p.amount_cents)}
                    </td>
                    <td className="px-2 py-2 text-xs">
                      {PAYMENT_METHOD_LABEL[p.method] ?? p.method}
                    </td>
                    <td className="px-2 py-2 text-xs">
                      {PAYMENT_MOMENT_LABEL[p.moment] ?? p.moment}
                    </td>
                    <td className="px-2 py-2">
                      <Badge
                        variant={
                          p.status === "validated"
                            ? "success"
                            : p.status === "collected_pending_validation"
                              ? "warning"
                              : p.status === "rejected" ||
                                  p.status === "cancelled"
                                ? "destructive"
                                : "secondary"
                        }
                      >
                        {PAYMENT_STATUS_LABEL[p.status] ?? p.status}
                      </Badge>
                    </td>
                    <td className="px-2 py-2 text-right">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <QuickCollectButton
                          paymentId={p.id}
                          status={p.status}
                          defaultMethod={p.method}
                          amountLabel={formatCents(p.amount_cents) ?? undefined}
                          canEditAfterCollect={canEditCollectedPayments}
                        />
                        {p.status === "pending" && gcMandates.length > 0 && (
                          <ChargeWithGoCardlessButton
                            mandates={gcMandates}
                            defaultAmountCents={p.amount_cents}
                            description={`${p.concept} · ${contract.reference_code ?? "Contrato"}`}
                            contractId={contract.id}
                            contractPaymentId={p.id}
                            size="sm"
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              💡 Cada línea (equipo, instalación, fianza, cuota…) se cobra de forma
              independiente: puedes elegir momento (ahora / instalación) y método de
              pago distinto para cada una.
            </p>
            </>
          )}
          {hasTransferPayment && fiscal?.fiscal_iban && (
            <div className="rounded-xl border-2 border-blue-200 bg-blue-50 p-3 text-sm">
              <div className="flex items-start gap-2">
                <span className="font-bold text-blue-900">💳 Pagos por transferencia:</span>
                <div className="flex-1">
                  <code className="rounded bg-white px-2 py-1 font-mono text-xs">
                    {fiscal.fiscal_iban}
                  </code>
                  {fiscal.fiscal_legal_name && (
                    <span className="ml-2 text-xs text-blue-800">
                      Titular: {fiscal.fiscal_legal_name}
                    </span>
                  )}
                </div>
              </div>
              <p className="mt-1 text-xs text-blue-800">
                Este IBAN aparecerá en el PDF del contrato para que el cliente haga el ingreso.
              </p>
            </div>
          )}
          {hasTransferPayment && !fiscal?.fiscal_iban && (
            <div className="rounded-xl border-2 border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              ⚠️ Hay pagos por transferencia pero la empresa no tiene IBAN configurado.{" "}
              <Link href="/configuracion/fiscal" className="font-bold underline">
                Configúralo aquí
              </Link>{" "}
              para que aparezca en el contrato.
            </div>
          )}
        </CardContent>
      </Card>

      {(conCuotaMensual || cuotaLaCobraLaFinanciera(contratoFormaPago)) && (
        <HistorialCuotasCard session={session} contractId={contract.id} />
      )}

      <Card>
        <CardHeader>
          <CardTitle>Cláusulas del contrato ({clauses.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <ContractClausesEditor
            contractId={id}
            initial={clauses}
            canEdit={canEditClauses}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Firmas</CardTitle>
        </CardHeader>
        <CardContent>
          <SignaturesCard
            contractId={id}
            signatures={signatures}
            defaultRepresentativeName={
              session.full_name ?? session.email ?? "Representante"
            }
            defaultCustomerName={customerName}
            defaultCustomerTaxId={customerSnap.tax_id ?? null}
          />
        </CardContent>
      </Card>

      {/* Histórico de cambios — solo nivel 1/2 */}
      {(session.is_superadmin ||
        session.roles.includes("company_admin") ||
        session.roles.includes("commercial_director")) && (
        <ContractAuditLogCard contractId={id} />
      )}

      <Card>
        <CardHeader>
          <CardTitle>Preferencia horaria de instalación</CardTitle>
        </CardHeader>
        <CardContent>
          <InstallPreference
            contractId={id}
            initialSlot={c.preferred_install_time_slot ?? null}
            initialNotes={c.preferred_install_time_notes ?? null}
            initialDaysOfWeek={c.preferred_install_days_of_week ?? null}
            initialDates={c.preferred_install_dates ?? null}
            canEdit={canEditClauses || ["draft", "pending_data", "pending_signature"].includes(contract.status)}
          />
          {/* Fase 12 (17.1): solo si el contrato tiene disponibilidad; si no, nada. */}
          {disponibilidadContrato && (
            <div className="mt-4 border-t pt-4">
              <DisponibilidadContratoFicha
                contractId={id}
                inicial={disponibilidadContrato}
                editable={puedeEditarDisponibilidadContrato({
                  status: contract.status,
                  roles: session.roles,
                  is_superadmin: session.is_superadmin,
                })}
              />
            </div>
          )}
        </CardContent>
      </Card>

      {porDireccion && (
        <InstalacionesPorDireccionCard
          grupos={porDireccion.grupos}
          lineasSinInstalacion={porDireccion.lineasSinInstalacion}
          unidadesSinInstalacion={porDireccion.unidadesSinInstalacion}
        />
      )}

      <ContractPhotosCard contractId={id} />

      {techPrep?.installationId && (
        <TechPrepCard
          contractId={id}
          initialNotes={techPrep.notes}
          initialMedia={techPrep.media}
          canEdit={techPrep.canEdit}
        />
      )}

      {showSepaPanel && (
        <Card>
          <CardHeader>
            <CardTitle>Forma de pago de cuotas + Mandato SEPA</CardTitle>
          </CardHeader>
          <CardContent>
            <SepaMandatePanel
              contractId={contract.id}
              contractStatus={contract.status}
              paymentMethodRecurring={
                ((contract as unknown as { payment_method_recurring?: string | null })
                  .payment_method_recurring as "direct_debit" | "transfer" | null) ?? null
              }
              mandate={await getSepaMandateByContract(contract.id).catch(() => null)}
              companyIban={fiscal?.fiscal_iban ?? null}
              canEdit={canAssignFinancier}
            />
          </CardContent>
        </Card>
      )}

      {showInstallPaymentPanel && (
        <Card>
          <CardHeader>
            <CardTitle>Pago de la instalación inicial</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="text-muted-foreground">
              En el renting, las cuotas mensuales las cobra la financiera
              directamente al cliente (no la empresa). Pero los gastos de
              instalación se cobran aparte, al contado, con uno de estos
              métodos:
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
              <div className="rounded-lg border bg-card p-3 text-center">
                <div className="text-2xl">💶</div>
                <div className="mt-1 text-xs font-bold">Contado</div>
                <div className="text-[10px] text-muted-foreground">
                  Efectivo en mano
                </div>
              </div>
              <div className="rounded-lg border bg-card p-3 text-center">
                <div className="text-2xl">🏦</div>
                <div className="mt-1 text-xs font-bold">Transferencia</div>
                <div className="text-[10px] text-muted-foreground">
                  Al IBAN de la empresa
                </div>
              </div>
              <div className="rounded-lg border bg-card p-3 text-center">
                <div className="text-2xl">📱</div>
                <div className="mt-1 text-xs font-bold">Bizum</div>
                <div className="text-[10px] text-muted-foreground">
                  Pago instantáneo
                </div>
              </div>
              <div className="rounded-lg border bg-card p-3 text-center">
                <div className="text-2xl">💳</div>
                <div className="mt-1 text-xs font-bold">Tarjeta</div>
                <div className="text-[10px] text-muted-foreground">
                  TPV / Stripe
                </div>
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              <strong>Importe:</strong>{" "}
              {((contract.total_cash_cents ?? 0) / 100).toLocaleString("es-ES", {
                style: "currency",
                currency: "EUR",
              })}
              . El comercial lo gestiona al firmar o el admin lo registra en{" "}
              <Link
                href={`/wallet?contract_id=${contract.id}` as never}
                className="font-bold text-primary hover:underline"
              >
                Wallet
              </Link>
              .
            </p>
          </CardContent>
        </Card>
      )}

      {showFinancierAssign && (
        <Card>
          <CardHeader>
            <CardTitle>Financiera del renting</CardTitle>
          </CardHeader>
          <CardContent>
            <ContractFinancierAssign
              contractId={contract.id}
              planType={contract.plan_type}
              durationMonths={contract.duration_months}
              monthlyCents={contract.monthly_cents}
              partyKind={customerPartyKind}
              isAutonomo={customerIsAutonomo}
              currentFinancierId={contractAny.financier_id ?? null}
              currentFinancierPaymentCents={
                contractAny.financier_payment_cents ?? null
              }
              currentFinancierTermMonths={
                contractAny.financier_term_months ?? null
              }
              firmado={!!contract.signed_at}
              paymentState={contractAny.payment_state ?? "pending"}
              financiers={financiersForAssign.map((f) => ({
                id: f.id,
                name: f.name,
                short_name: f.short_name,
                kind: f.kind,
                residual_pct: f.residual_pct,
                reserve_pct: f.reserve_pct,
                accepts_individual: f.accepts_individual,
                accepts_autonomo: f.accepts_autonomo,
                accepts_company: f.accepts_company,
                coefficients: f.coefficients.map((c) => ({
                  term_months: c.term_months,
                  coefficient: c.coefficient,
                })),
              }))}
            />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Notas internas</CardTitle>
        </CardHeader>
        <CardContent>
          <ContractNotesEditor
            contractId={id}
            initial={contract.notes}
            canEdit={canEditClauses}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Timeline</CardTitle>
        </CardHeader>
        <CardContent>
          <Timeline subjectType="contract" subjectId={id} />
        </CardContent>
      </Card>
    </div>
  );
}
