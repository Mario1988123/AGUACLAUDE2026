import Link from "next/link";
import { ValoracionesClienteCard } from "@/modules/valoraciones/tarjetas";
import { notFound } from "next/navigation";
import { getCustomer } from "@/modules/customers/actions";
import { listAddresses } from "@/modules/addresses/actions";
import { AddressList } from "@/modules/addresses/address-list";
import { listBankAccounts } from "@/modules/customers/bank-accounts/actions";
import { BankAccountList } from "@/modules/customers/bank-accounts/bank-list";
import { listCustomerMandates, getGoCardlessSettings } from "@/modules/gocardless/actions";
import { CustomerMandatesPanel } from "@/modules/gocardless/customer-mandates-panel";
import { listCustomerEquipment } from "@/modules/customers/equipment-actions";
import { CustomerEquipmentList } from "@/modules/customers/equipment-list";
import { AddEquipmentButton } from "@/modules/customers/add-equipment-button";
import { PuntosClienteButton } from "@/modules/points/puntos-cliente-dialog";
import { esGestorComisiones } from "@/modules/points/visibilidad";
import { UninstallEquipmentButton } from "@/modules/customers/uninstall-button";
import { RetiradaManualButton } from "@/modules/customers/retirada-manual-button";
import { CreateMaintenanceButton } from "@/modules/customers/create-maintenance-button";
import { DeleteCustomerButton } from "@/modules/customers/delete-customer-button";
import { listInstallers } from "@/modules/agenda/actions";
import { CustomerConsentsCard } from "@/modules/customers/consents-card";
import { PortalAccesoCard } from "@/modules/portal-clientes/acceso-card";
import { getCustomerConsents } from "@/modules/customers/consents-actions";
import { listProposalsByCustomer } from "@/modules/proposals/actions";
import { BackButton } from "@/shared/components/back-button";
import { FichaClienteTecnico } from "@/modules/customers/ficha-tecnico";
import { ProposalsCard } from "@/modules/proposals/proposals-card";
import {
  listContractsByCustomer,
  listInstallationsByCustomer,
  getCustomerAlertsDetail,
} from "@/modules/customers/actions";
import { CustomerAlertsModal } from "@/modules/customers/alerts-modal";
import { CustomerContractsCard } from "@/modules/customers/contracts-card";
import { CustomerInstallationsCard } from "@/modules/customers/installations-card";
import { CustomerContactButtons } from "@/modules/customers/contact-buttons";
import { EditCustomerDataButton } from "@/modules/customers/edit-data-button";
import { ConvertToCompanyButton } from "@/modules/customers/convert-to-company-button";
import { FromProposalBanner } from "@/modules/customers/from-proposal-banner";
import { Timeline } from "@/modules/events/timeline";
import { StreetViewCard } from "@/shared/components/street-view-card";
import { Plus } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { requireSession } from "@/shared/lib/auth/session";
import { isModuleActive } from "@/shared/lib/auth/module-guard";
import { CustomerReferralsCard } from "@/modules/referrals/referrals-card";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { Badge } from "@/shared/ui/badge";
import { CustomerKPIHeader, getCustomerKPIs } from "@/modules/customers/kpi-header";
import { CustomerRGPDPanel } from "@/modules/customers/rgpd-panel";
import { getCustomerMaintenanceHistory } from "@/modules/customers/maintenance-history-card";
import { MaintenanceByEquipmentCard } from "@/modules/customers/maintenance-by-equipment-card";
import { CustomerTagsSelector } from "@/modules/customers/tags-selector";
import {
  listCustomerTags,
  listTagsCatalog,
} from "@/modules/customers/tags-actions";
import { AccesoAsistente } from "@/modules/asistente/entradas-ui";
import { hrefAsistenteCliente, hrefAsistentePrueba, textoSeguir } from "@/modules/asistente/entradas";
import { entradasAsistenteActivas, pasoParaSeguir } from "@/modules/asistente/entradas-servidor";

export const dynamic = "force-dynamic";

export default async function CustomerDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from_proposal?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const fromProposal = sp.from_proposal;

  const session = await requireSession();
  const { resolveVisibleUserIds, hasActiveTaskForCustomer, hasRecentSaleForCustomer } =
    await import("@/shared/lib/auth/role-scope");
  // Regla 2026-06-18: un técnico/instalador puede ver al cliente mientras tenga
  // una tarea asignada y ACTIVA (agenda/instalación/mantenimiento); al terminarla
  // deja de verlo. Lo calculamos una vez y lo reusamos para leer (aunque RLS lo
  // bloquee) y para el scope.
  const hasTask = await hasActiveTaskForCustomer(session, id);

  let customer;
  try {
    customer = await getCustomer(id);
  } catch {
    customer = null;
  }
  // Si RLS bloqueó (típico en instalador con cliente que no creó) pero tiene
  // tarea activa, leemos con admin client FILTRANDO POR SU EMPRESA (sin fuga
  // cross-tenant).
  if (!customer && hasTask && session.company_id) {
    const { createAdminClient } = await import("@/shared/lib/supabase/admin");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data } = await admin
      .from("customers")
      .select("*")
      .eq("id", id)
      .eq("company_id", session.company_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (data) customer = data;
  }
  if (!customer) notFound();

  const displayName =
    customer.party_kind === "company"
      ? customer.trade_name || customer.legal_name || "Sin nombre"
      : `${customer.first_name ?? ""} ${customer.last_name ?? ""}`.trim() || "Sin nombre";

  // Scope check: nivel 2/3 solo acceden a sus clientes; excepciones: si tienen
  // una tarea activa (hasTask) o si el comercial vendió a este cliente dentro
  // de la ventana de retención configurada (hasRecentSale).
  {
    const visibleUserIds = await resolveVisibleUserIds(session);
    if (visibleUserIds !== null) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const cust = customer as any;
      const hasRecentSale = await hasRecentSaleForCustomer(session, id);
      // OJO (fix 2026-08-28): antes esto sólo miraba `created_by`. Un cliente
      // ASIGNADO al comercial pero creado por otro (importación masiva, alta
      // hecha por el admin) le salía en su listado —la RLS de customers va por
      // assigned_user_id— y al abrir la ficha daba 404. Ahora se aceptan las
      // dos vías, igual que hace la policy.
      const inScope =
        (cust.assigned_user_id && visibleUserIds.includes(cust.assigned_user_id)) ||
        (cust.created_by && visibleUserIds.includes(cust.created_by)) ||
        hasTask ||
        hasRecentSale;
      if (!inScope) notFound();
    }
  }
  let addresses = await listAddresses({ customer_id: id }).catch(() => []);
  // Fallback de direcciones. listAddresses lee con el cliente RLS y la policy
  // `addresses_select_inherit` resuelve la visibilidad haciendo un EXISTS
  // sobre `customers`, que a su vez está limitado a assigned_user_id. Por eso
  // devolvía CERO direcciones a quien llega por una excepción de scope:
  //   · técnico con tarea activa (ya contemplado antes), y
  //   · comercial dentro de la ventana de retención tras vender (NO lo estaba
  //     → "no me aparece la dirección del cliente", queja 2026-08-28).
  // Llegados aquí el acceso a la ficha YA está autorizado, así que releer con
  // admin filtrando por company_id no amplía nada (sin fuga cross-tenant).
  if (addresses.length === 0 && session.company_id) {
    const { createAdminClient } = await import("@/shared/lib/supabase/admin");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data } = await admin
      .from("addresses")
      .select("*")
      .eq("customer_id", id)
      .eq("company_id", session.company_id)
      .is("deleted_at", null)
      .order("is_primary", { ascending: false });
    addresses = (data ?? []) as typeof addresses;
  }
  // Solo técnico (2026-11-12): ficha reducida, de solo lectura, con sus
  // trabajos pendientes. Ya ha pasado el scope (cliente pendiente para él).
  {
    const { esSoloTecnico, listarClientesPendientes } = await import(
      "@/shared/lib/auth/role-scope"
    );
    if (esSoloTecnico(session)) {
      // Historial de incidencias (30-11, Mario): lectura con admin SIEMPRE
      // filtrada por empresa y cliente; ya ha pasado el scope de arriba.
      const { createAdminClient } = await import("@/shared/lib/supabase/admin");
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const adminInc = createAdminClient() as any;
      const [pend, equipos, incRes] = await Promise.all([
        listarClientesPendientes(session, id),
        listCustomerEquipment(id).catch(() => []),
        adminInc
          .from("incidents")
          .select("id, reference_code, title, description, status, priority, created_at, resolved_at, closed_at, resolution_notes")
          .eq("company_id", session.company_id)
          .eq("customer_id", id)
          .order("created_at", { ascending: false })
          .limit(30),
      ]);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const cust = customer as any;
      // Parte nuevo (fase 7): vacío con la subllave apagada → sin prop, como siempre.
      const motivos = pend.get(id) ?? [];
      const { entradasParte } = await import("@/modules/parte/entradas-servidor");
      const partes = await entradasParte(motivos.filter((m) => m.tipo === "instalacion").map((m) => m.id));
      return (
        <FichaClienteTecnico
          nombre={displayName}
          telefono={cust.phone_primary ?? null}
          telefono2={cust.party_kind === "company" ? (cust.phone_company ?? null) : null}
          notas={cust.notes ?? null}
          incidencias={incRes?.data ?? []}
          direcciones={(addresses as Array<Record<string, unknown>>).map((d) => ({
            id: String(d.id),
            texto: [d.street_type, d.street, d.street_number, d.floor, d.door, d.postal_code, d.city]
              .filter(Boolean)
              .join(" "),
            lat: (d.latitude as number | null) ?? null,
            lng: (d.longitude as number | null) ?? null,
            principal: !!d.is_primary,
            notas: (d.notes as string | null) ?? null,
          }))}
          equipos={equipos}
          motivos={motivos}
          entradasParte={partes.size > 0 ? Object.fromEntries(partes) : undefined}
        />
      );
    }
  }
  const referralsActive = await isModuleActive("referrals");
  const canSeeBank = session.is_superadmin || session.roles.includes("company_admin");
  const bankAccounts = canSeeBank ? await listBankAccounts(id).catch(() => []) : [];
  const equipment = await listCustomerEquipment(id).catch(() => []);
  // Modelo de equipo (plan 2026-11-13): hoja «Identificar» para la oficina.
  // Null si la migración no está aplicada → la ficha queda como siempre.
  const puedeIdentificarModelo =
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("technical_director");
  const puedeCorregirModelo = session.is_superadmin || session.roles.includes("company_admin");
  let hojaModelo: import("@/modules/equipos-modelo/datos").DatosHojaIdentificar | null = null;
  if (puedeIdentificarModelo && session.company_id) {
    const { modeloEquipoDisponible, cargarDatosHojaIdentificar } = await import(
      "@/modules/equipos-modelo/datos"
    );
    if (await modeloEquipoDisponible()) {
      hojaModelo = await cargarDatosHojaIdentificar(session.company_id, id).catch(() => null);
    }
  }
  // Planes de mantenimiento + equipos con contrato activo para que la
  // lista de equipos pueda mostrar el botón "Ofrecer contrato" solo
  // donde tiene sentido (equipos sin cobertura).
  const { listMaintenancePlans, getEquipmentsWithActiveMaintenanceContract } =
    await import("@/modules/maintenance-plans/actions");
  const [maintenancePlans, equipmentsWithActiveContract] = await Promise.all([
    listMaintenancePlans().catch(() => []),
    getEquipmentsWithActiveMaintenanceContract(id).catch(() => new Set<string>()),
  ]);
  // Almacenes para destino al desinstalar (sugiere el marcado como
  // is_used_equipment_default si existe).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sbWh = (await (await import("@/shared/lib/supabase/server")).createClient()) as any;
  const { data: whRows } = await sbWh
    .from("warehouses")
    .select("id, name, is_used_equipment_default")
    .is("deleted_at", null)
    .order("kind")
    .order("name");
  const warehouseOptions = ((whRows ?? []) as Array<{
    id: string;
    name: string;
    is_used_equipment_default?: boolean;
  }>).map((w) => ({
    id: w.id,
    name: w.name,
    is_used_default: !!w.is_used_equipment_default,
  }));
  const [gcSettings, mandates] = await Promise.all([
    getGoCardlessSettings().catch(() => ({ configured: false, environment: null, enabled: false, hasWebhookSecret: false })),
    listCustomerMandates(id).catch(() => []),
  ]);

  const customerProposals = await listProposalsByCustomer(id).catch(() => []);
  const contracts = await listContractsByCustomer(id).catch(() => []);
  // Avisos abiertos del cliente (mantenimiento vencido, incidencias…).
  // Se muestran como modal emergente al cargar la ficha.
  const customerAlerts = await getCustomerAlertsDetail(id).catch(() => []);
  const installations = await listInstallationsByCustomer(id).catch(() => []);
  const customerConsents = await getCustomerConsents(id).catch(() => []);
  const kpis = await getCustomerKPIs(id).catch(() => null);
  const maintenanceHistory = await getCustomerMaintenanceHistory(id).catch(() => []);
  const [tagsCatalog, tagsAssigned] = await Promise.all([
    listTagsCatalog().catch(() => []),
    listCustomerTags(id).catch(() => []),
  ]);

  // Técnicos (para "programar retirada" en mantenimiento y al borrar cliente).
  const technicians = await listInstallers().catch(() => []);

  // Datos para "Borrar cliente" (solo admin). Sugerimos retirar la máquina si
  // el cliente tiene algún contrato de alquiler/renting (la máquina sigue
  // siendo nuestra); en contado se sugiere "se queda" (la compró).
  const isAdmin =
    session.is_superadmin || session.roles.includes("company_admin");
  const suggestRemove = contracts.some(
    (k) =>
      (k as { plan_type?: string }).plan_type === "rental" ||
      (k as { plan_type?: string }).plan_type === "renting",
  );
  // Equipos en RENTING: no se pueden retirar (Mario 2026-11-09). Si la
  // comprobación falla, no se marca nada aquí: la acción lo vuelve a mirar.
  const equiposRenting = new Set<string>();
  if (session.company_id) {
    try {
      const { equiposEnRenting } = await import("@/modules/customers/retirada-cobro");
      const { createAdminClient } = await import("@/shared/lib/supabase/admin");
      for (const x of await equiposEnRenting(
        createAdminClient(),
        session.company_id,
        equipment.filter((e) => e.is_active).map((e) => e.id),
      )) {
        equiposRenting.add(x);
      }
    } catch {
      /* la acción lo comprueba igualmente */
    }
  }
  const activeEquipmentForDelete = equipment
    .filter((e) => e.is_active)
    .map((e) => ({
      id: e.id,
      display_name: e.product_name ?? e.external_model_name ?? "Equipo",
      serial_number: e.serial_number,
      is_ours: !!e.product_name,
      parent_equipment_id: e.parent_equipment_id,
      pack_role: e.pack_role,
    }));

  // Bandera "cliente en riesgo": incidencia abierta con prioridad
  // critical/high + al menos un contrato activo.
  let isAtRisk = false;
  let atRiskCount = 0;
  try {
    const hasActiveContract = contracts.some(
      (k) => k.status === "active" || k.status === "signed",
    );
    if (hasActiveContract) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sbRisk = (await (await import("@/shared/lib/supabase/server")).createClient()) as any;
      const { count } = await sbRisk
        .from("incidents")
        .select("id", { count: "exact", head: true })
        .eq("customer_id", id)
        .in("priority", ["critical", "high"])
        .in("status", ["open", "assigned", "in_progress"]);
      atRiskCount = count ?? 0;
      isAtRisk = atRiskCount > 0;
    }
  } catch {
    /* fail-soft */
  }

  // Resolver nombre del comercial asignado
  let assignedName: string | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const c = customer as any;
  if (c.assigned_user_id) {
    const { createClient: cc } = await import("@/shared/lib/supabase/server");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = (await cc()) as any;
    const { data: prof } = await sb
      .from("user_profiles")
      .select("full_name")
      .eq("user_id", c.assigned_user_id)
      .maybeSingle();
    assignedName = (prof as { full_name: string | null } | null)?.full_name ?? null;
  }

  // Pendientes para el banner si venimos desde una propuesta aceptada
  // IBAN cuenta como "completo" si hay al menos una cuenta validada (no
  // placeholder ES00). Las cuentas pendientes permiten firmar pero el
  // banner sigue avisando para que el comercial pida el IBAN real.
  const hasValidatedBank = bankAccounts.some((b) => b.is_validated);
  const pendingFromProposal = fromProposal
    ? {
        dni: !customer.tax_id,
        iban: !hasValidatedBank,
        address: addresses.length === 0,
      }
    : null;

  // Aviso informativo persistente de datos del cliente que faltan.
  // No bloquea nada, solo recuerda al comercial qué pedirle al cliente
  // para no encontrarse el problema cuando llegue el contrato/firma.
  const missingFields: string[] = [];
  if (!customer.tax_id) missingFields.push("DNI/CIF");
  if (!customer.email) missingFields.push("email");
  if (!hasValidatedBank) missingFields.push("IBAN validado");
  if (addresses.length === 0) missingFields.push("dirección");

  // Asistente AS (fase 11): «Seguir donde lo dejé». Con «Visión apps» en
  // «Por defecto» no se lee nada más ni se pinta nada nuevo.
  const asistente = await entradasAsistenteActivas();
  const pasoSeguir = asistente ? await pasoParaSeguir(id) : null;
  const textoAsistente = textoSeguir(pasoSeguir);

  return (
    <div className="space-y-6">
      {/* Modal automático con avisos abiertos del cliente. Se muestra al
          cargar la ficha si hay avisos (1 vez por día por sesión). Si no
          hay avisos, no renderiza nada. */}
      <CustomerAlertsModal customerId={id} alerts={customerAlerts} />

      {fromProposal && pendingFromProposal && (
        <FromProposalBanner proposalId={fromProposal} pending={pendingFromProposal} />
      )}
      {missingFields.length > 0 && !fromProposal && (
        <div className="flex items-start gap-3 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-200 text-amber-900">
            ℹ
          </div>
          <div className="flex-1">
            <h3 className="font-bold text-amber-900">Datos del cliente incompletos</h3>
            <p className="mt-0.5 text-sm text-amber-800">
              Faltan: <strong>{missingFields.join(", ")}</strong>. Es informativo —
              no bloquea, pero conviene completarlo antes de generar contrato o
              lanzar remesa.
            </p>
          </div>
        </div>
      )}
      {(() => {
        // Mantenimientos incluidos (plan 2026-11-12): aviso arriba si algún
        // equipo ya paga. Sin migración, e.mant es null y no sale nada.
        const aPagar = equipment.filter((e) => e.is_active && e.mant?.estado === "a_pagar");
        if (aPagar.length === 0) return null;
        return (
          <a
            href={`#mant-${aPagar[0]!.id}`}
            className="flex items-start gap-3 rounded-2xl border-2 border-red-400 bg-red-50 p-4 text-red-900 hover:bg-red-100"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-600 text-lg font-bold text-white">
              €
            </span>
            <span>
              <span className="block font-extrabold uppercase tracking-wide">Empezar a pagar</span>
              <span className="block text-sm">
                Este cliente ya paga los mantenimientos ({aPagar.length} equipo
                {aPagar.length === 1 ? "" : "s"}). Ver equipo →
              </span>
            </span>
          </a>
        );
      })()}
      {kpis && <CustomerKPIHeader kpis={kpis} />}

      {/* Cabecera reorganizada: BackButton arriba, título+badges, después acciones.
          En móvil/tablet las acciones quedan debajo y se apilan limpias. */}
      <div className="space-y-3">
        <BackButton href="/clientes" />
        {asistente && (
          <AccesoAsistente
            href={hrefAsistenteCliente(id, pasoSeguir)}
            titulo={textoAsistente.titulo}
            detalle={textoAsistente.detalle}
            secundarios={[{ href: hrefAsistentePrueba({ tipo: "customer", id }), texto: "🎁 Prueba gratuita" }]}
          />
        )}
        <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
          <div className="min-w-0 space-y-1 xl:flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="min-w-0 break-words text-2xl font-extrabold tracking-tight sm:text-3xl">
                {displayName}
              </h1>
              {customer.is_active ? (
                <Badge variant="success">Activo</Badge>
              ) : (
                <Badge variant="secondary">Inactivo</Badge>
              )}
              {/* Alta a distancia (fase 6): hasta que la oficina la confirma. */}
              {(customer as { alta_remota_estado?: string | null }).alta_remota_estado === "pendiente_confirmacion" && (
                <Badge variant="warning" title="Alta firmada a distancia: falta que la oficina la confirme">
                  Pendiente de confirmación
                </Badge>
              )}
              {(customer as { alta_remota_estado?: string | null }).alta_remota_estado === "sin_firmar" && (
                <Badge variant="secondary" title="Ha rellenado sus datos a distancia pero aún no ha firmado">
                  Alta a distancia sin firmar
                </Badge>
              )}
              {(customer as { alta_remota_estado?: string | null }).alta_remota_estado === "rechazado" && (
                <Badge variant="destructive" title="La oficina rechazó el alta a distancia">
                  Alta a distancia rechazada
                </Badge>
              )}
              {isAtRisk && (
                <Badge variant="destructive" title="Incidencias críticas o altas abiertas con contrato activo">
                  ⚠ En riesgo ({atRiskCount})
                </Badge>
              )}
              {/* Tags compactos al lado de los badges. Ya no ocupan fila propia. */}
              <CustomerTagsSelector
                customerId={id}
                catalog={tagsCatalog}
                assigned={tagsAssigned}
              />
            </div>
            <div className="text-sm text-muted-foreground">
              {customer.party_kind === "company" ? "Empresa" : "Particular"}
              {customer.external_code && ` · Nº ${customer.external_code}`}
              {customer.tax_id && ` · ${customer.tax_id}`}
              {assignedName && (
                <>
                  {" · "}Asignado a <strong className="text-foreground">{assignedName}</strong>
                </>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2 xl:max-w-[60%] xl:justify-end">
            <Link
              href={`/propuestas/nueva?customer_id=${id}` as never}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-bold text-white shadow-sm hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" aria-hidden="true" /> Nueva propuesta
            </Link>
            <Link
              href={`/propuestas/nueva?customer_id=${id}&direct=1` as never}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-amber-500 px-3 text-sm font-bold text-white hover:bg-amber-600"
              title="El cliente acepta de palabra — crea propuesta+contrato en un paso"
            >
              ⚡ Contrato directo
            </Link>
            <Link
              href={`/calculadora-ahorro/nueva?customer_id=${id}` as never}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-semibold hover:bg-muted"
              title="Calcular el ahorro vs su consumo actual"
            >
              📊 Calcular
            </Link>
            <Link
              href={`/pruebas-gratuitas/nueva?customer_id=${id}` as never}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-semibold hover:bg-muted"
              title="Entregar equipo en prueba sin contrato"
            >
              🎁 Prueba
            </Link>
            {isAdmin && (
              <DeleteCustomerButton
                customerId={id}
                equipment={activeEquipmentForDelete}
                warehouses={warehouseOptions}
                technicians={technicians}
                suggestRemove={suggestRemove}
              />
            )}
          </div>
        </div>
      </div>

      <CustomerContactButtons
        customerId={id}
        phone={customer.phone_primary}
        email={customer.email}
        recipientName={displayName}
        commercialName={session.full_name}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Datos</CardTitle>
              <div className="flex flex-wrap items-center gap-2">
              {isAdmin &&
                (customer.party_kind === "individual" || customer.is_autonomo) && (
                  <ConvertToCompanyButton
                    customerId={id}
                    current={{
                      party_kind: customer.party_kind,
                      is_autonomo: Boolean(customer.is_autonomo),
                      first_name: customer.first_name,
                      last_name: customer.last_name,
                      tax_id: customer.tax_id,
                    }}
                  />
                )}
              <EditCustomerDataButton
                customerId={id}
                initial={{
                  party_kind: customer.party_kind,
                  legal_name: customer.legal_name,
                  trade_name: customer.trade_name,
                  first_name: customer.first_name,
                  last_name: customer.last_name,
                  email: customer.email,
                  phone_primary: customer.phone_primary,
                  phone_secondary: customer.phone_secondary,
                  tax_id: customer.tax_id,
                  notes: customer.notes,
                }}
              />
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <Row
              label="Tipo"
              value={
                customer.party_kind === "company"
                  ? customer.is_autonomo
                    ? "Autónomo"
                    : "Empresa"
                  : "Particular"
              }
            />
            {customer.party_kind === "company" ? (
              <>
                <Row label="Razón social" value={customer.legal_name} />
                <Row label="Nombre comercial" value={customer.trade_name} />
                <Row label="CIF" value={customer.tax_id} />
              </>
            ) : (
              <>
                <Row label="Nombre" value={customer.first_name} />
                <Row label="Apellidos" value={customer.last_name} />
                <Row label="DNI/NIE" value={customer.tax_id} />
              </>
            )}
            <Row label="Email" value={customer.email} />
            <Row label="Teléfono" value={customer.phone_primary} />
            <Row label="Tel. secundario" value={customer.phone_secondary} />
            {customer.notes && (
              <div className="border-t pt-3">
                <div className="text-xs uppercase tracking-wide text-muted-foreground">Notas</div>
                <p className="mt-1 whitespace-pre-wrap">{customer.notes}</p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Direcciones ({addresses.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <AddressList
              customerId={id}
              addresses={addresses}
              equipmentByAddress={(() => {
                const acc: Record<string, number> = {};
                for (const e of equipment) {
                  if (e.address_id) {
                    acc[e.address_id] = (acc[e.address_id] ?? 0) + 1;
                  }
                }
                return acc;
              })()}
            />
            {(() => {
              const primary =
                addresses.find((a) => a.is_primary) ?? addresses[0];
              if (
                !primary ||
                primary.latitude == null ||
                primary.longitude == null
              )
                return null;
              return (
                <StreetViewCard
                  lat={Number(primary.latitude)}
                  lng={Number(primary.longitude)}
                  label="dirección principal"
                />
              );
            })()}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Datos bancarios{canSeeBank ? ` (${bankAccounts.length})` : ""}</CardTitle>
          </CardHeader>
          <CardContent>
            {canSeeBank ? (
              <BankAccountList
                customerId={id}
                accounts={bankAccounts}
                defaultHolderName={displayName}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                🔒 Solo el administrador de la empresa puede ver los datos bancarios.
              </p>
            )}
          </CardContent>
        </Card>

        {/* Domiciliación GoCardless: sólo se muestra si la empresa lo
            tiene configurado, habilitado, Y el cliente tiene al menos un
            contrato de ALQUILER activo (única modalidad con cuotas que se
            cobran por SEPA). En renting cobra la financiera, en contado
            es pago único — no aplica domiciliación. Decisión 2026-06-02. */}
        {gcSettings.configured &&
          gcSettings.enabled &&
          contracts.some(
            (k) =>
              (k.status === "active" || k.status === "signed") &&
              (k as { plan_type?: string }).plan_type === "rental",
          ) && (
            <Card>
              <CardHeader>
                <CardTitle>Domiciliación GoCardless ({mandates.length})</CardTitle>
              </CardHeader>
              <CardContent>
                <CustomerMandatesPanel
                  customerId={id}
                  mandates={mandates}
                  configured
                />
              </CardContent>
            </Card>
          )}

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center justify-between gap-2 flex-wrap">
              <span>Equipos instalados ({equipment.length})</span>
              <div className="flex items-center gap-2 flex-wrap">
                {(session.is_superadmin ||
                  session.roles.includes("company_admin") ||
                  session.roles.includes("technical_director")) &&
                  equipment.some((e) => e.is_active) && (
                    <>
                      <CreateMaintenanceButton
                        customerId={id}
                        equipment={equipment
                          .filter((e) => e.is_active)
                          .map((e) => ({
                            id: e.id,
                            display_name:
                              e.product_name ?? e.external_model_name ?? "Equipo",
                            address_id: e.address_id,
                          }))}
                        addresses={addresses.map((a) => {
                          const line = [
                            a.street_type,
                            a.street,
                            a.street_number,
                            a.city,
                          ]
                            .filter(Boolean)
                            .join(" ")
                            .trim();
                          return {
                            id: a.id,
                            label: a.label
                              ? line
                                ? `${a.label} · ${line}`
                                : a.label
                              : line || "Dirección",
                            is_primary: a.is_primary,
                          };
                        })}
                        technicians={technicians}
                      />
                      <UninstallEquipmentButton
                        customerId={id}
                        equipment={equipment
                          .filter((e) => e.is_active)
                          .map((e) => ({
                            id: e.id,
                            display_name:
                              e.product_name ?? e.external_model_name ?? "Equipo",
                            serial_number: e.serial_number,
                            is_ours: !!e.product_name,
                            parent_equipment_id: e.parent_equipment_id,
                            pack_role: e.pack_role,
                          }))}
                        warehouses={warehouseOptions}
                      />
                      <RetiradaManualButton
                        customerId={id}
                        equipment={activeEquipmentForDelete.map((e) => ({
                          ...e,
                          en_renting: equiposRenting.has(e.id),
                        }))}
                        warehouses={warehouseOptions}
                      />
                    </>
                  )}
                {esGestorComisiones(session) && <PuntosClienteButton customerId={id} />}
                <AddEquipmentButton
                  customerId={id}
                  puedeAsignarPuntos={esGestorComisiones(session)}
                  addresses={addresses.map((a) => ({
                    id: a.id,
                    label:
                      [a.street_type, a.street, a.street_number, a.city]
                        .filter(Boolean)
                        .join(" ") ||
                      a.label ||
                      "Dirección",
                    is_primary: a.is_primary,
                  }))}
                />
              </div>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <CustomerEquipmentList
              equipment={equipment}
              customerId={id}
              hojaModelo={hojaModelo}
              puedeIdentificar={puedeIdentificarModelo}
              puedeCorregir={puedeCorregirModelo}
              puedeSustituir={puedeIdentificarModelo}
              puedeVisitaExtra={
                session.is_superadmin ||
                session.roles.includes("company_admin") ||
                session.roles.includes("technical_director") ||
                session.roles.includes("commercial_director")
              }
              addresses={addresses.map((a) => ({
                id: a.id,
                label: [
                  a.label,
                  a.street_type ?? "",
                  a.street ?? "",
                  a.street_number ?? "",
                  a.city ? `· ${a.city}` : "",
                ]
                  .filter(Boolean)
                  .join(" ")
                  .trim() || "Dirección",
              }))}
              canRelocate={
                session.is_superadmin ||
                session.roles.includes("company_admin") ||
                session.roles.includes("technical_director") ||
                session.roles.includes("commercial_director")
              }
              canTransfer={session.is_superadmin || session.roles.includes("company_admin")}
              canEditModality={
                session.is_superadmin ||
                session.roles.includes("company_admin") ||
                session.roles.includes("technical_director") ||
                session.roles.includes("commercial_director")
              }
              canRemove={
                session.is_superadmin ||
                session.roles.includes("company_admin") ||
                session.roles.includes("technical_director") ||
                session.roles.includes("commercial_director")
              }
              maintenancePlans={maintenancePlans}
              equipmentsWithActiveContract={equipmentsWithActiveContract}
            />
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Propuestas ({customerProposals.length})</CardTitle>
              <Button asChild size="sm">
                <Link href={`/propuestas/nueva?customer_id=${id}` as never}>
                  <Plus className="h-4 w-4" /> Nueva propuesta
                </Link>
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <ProposalsCard proposals={customerProposals} scope="customer" />
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Contratos ({contracts.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <CustomerContractsCard contracts={contracts} />
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Instalaciones ({installations.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <CustomerInstallationsCard installations={installations} />
          </CardContent>
        </Card>
      </div>

      {/* Valoraciones del servicio (B3): solo si se le pidió alguna. */}
      <ValoracionesClienteCard customerId={id} />

      {/* Referidos: amigos que este cliente nos ha recomendado. Solo si el
          módulo está activo en la empresa. */}
      {referralsActive && (
        <CustomerReferralsCard customerId={id} customerName={displayName} />
      )}

      {/* Mantenimientos por equipo (2026-06-02). Movido aquí, justo
          después de Instalaciones — antes de los bloques RGPD que son
          más administrativos. Más útil tener cerca lo operativo. */}
      <MaintenanceByEquipmentCard
        customerId={id}
        equipment={equipment}
        history={maintenanceHistory}
      />

      <CustomerConsentsCard customerId={id} consents={customerConsents} />

      {/* RGPD unificado (decisión 2026-05-24): antes había dos tarjetas
          casi idénticas — RgpdCard y RGPDPanel. Unificadas en una sola
          con la copy de derechos del cliente + funcionalidad export +
          anonimizar, ambas para admin de empresa. */}
      {/* Acceso del cliente a su área (portal, 2026-11-11). Solo admin. */}
      {session.roles.includes("company_admin") && (
        <PortalAccesoCard customerId={id} customerName={displayName} />
      )}

      {(session.is_superadmin || session.roles.includes("company_admin")) && (
        <CustomerRGPDPanel customerId={id} customerName={displayName} />
      )}

      <Card>
        <CardHeader>
          <CardTitle>Timeline</CardTitle>
        </CardHeader>
        <CardContent>
          <Timeline subjectType="customer" subjectId={id} enriched />
        </CardContent>
      </Card>
    </div>
  );
}

function Row({ label, value }: { label: string | null; value: string | null }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      <div className="text-muted-foreground">{label}</div>
      <div className="col-span-2 min-w-0 break-words">{value || "—"}</div>
    </div>
  );
}
