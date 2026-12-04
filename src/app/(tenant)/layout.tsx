export const dynamic = "force-dynamic";

import { cookies, headers } from "next/headers";
import { COOKIE_VISTA, claseVista, vistaDesdeCookie } from "@/modules/asistente/vista-dispositivo";
import { requireSession, enforcePasswordChange } from "@/shared/lib/auth/session";
import { entradasAsistenteActivas } from "@/modules/asistente/entradas-servidor";
import { EntradaDoble } from "@/modules/asistente/entradas-ui";
import { entradasMenuComercial, menuCompletoComercial } from "@/modules/asistente/menu-comercial";
import { MenuComercial } from "@/modules/asistente/menu-comercial-ui";
import {
  entradasMenuTecnico,
  menuCompletoTecnico,
  menuTactilDe,
  usaMenuTecnico,
} from "@/modules/parte/menu-tecnico";
import { MenuTecnico } from "@/modules/parte/menu-tecnico-ui";
import { parteTecnicoDeEmpresa } from "@/modules/asistente/ajustes-servidor";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { MODULES, defaultBottomNavKeysForRoles } from "@/shared/lib/modules";
import { modulosVisibles } from "@/shared/lib/modulos-visibles";
import { createClient } from "@/shared/lib/supabase/server";
import { Sidebar } from "@/shared/components/sidebar";
import { Header } from "@/shared/components/header";
import { BottomNav, BottomNavSpacer } from "@/shared/components/bottom-nav";
import { getUnreadCount } from "@/modules/notifications/actions";
import { getChatTotalUnread } from "@/modules/chat/actions";
import { hasSeenOnboarding } from "@/modules/onboarding/actions";
import { getMyModuleOverrides } from "@/modules/tenant/users/permissions-actions";
import { getStepsForRoles } from "@/modules/onboarding/steps";
import { OnboardingTour } from "@/modules/onboarding/onboarding-tour";
import { ShiftReminders } from "@/modules/time-tracking/shift-reminders";
import { RegistroPushNativo } from "@/modules/notifications/registro-push-nativo";
import { PeticionAvisosPush } from "@/modules/notifications/peticion-avisos";
import { RegistroAcceso } from "@/modules/auth/registro-acceso";
import { AvisoPruebasPorAgendar } from "@/modules/free-trials/aviso-agendar";
import { idPruebaDeRuta, puedeAgendarPrueba } from "@/modules/free-trials/permisos";
import { tecnicoTienePrueba } from "@/modules/free-trials/acceso-tecnico";
import { redirect } from "next/navigation";
import { esSoloTecnico } from "@/shared/lib/auth/role-scope";
import { empresasParaCambiar, entradaComoActual, puedeCambiarDeEmpresa } from "@/modules/superadmin/entrar-como";
import { FranjaEntrarComo } from "@/modules/superadmin/entrar-como-ui";

const ROLE_LABEL: Record<string, string> = {
  company_admin: "Admin",
  technical_director: "Director técnico",
  commercial_director: "Director comercial",
  telemarketing_director: "Director TMK",
  installer: "Instalador",
  sales_rep: "Comercial",
  telemarketer: "Teleoperador",
};

async function safe<T>(p: Promise<T>, fallback: T): Promise<T> {
  try {
    return await p;
  } catch {
    return fallback;
  }
}

export default async function TenantLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  // Si el admin de empresa entró con la contraseña temporal del super,
  // forzamos cambio antes de cualquier otra cosa.
  enforcePasswordChange(session);

  // Superadmin tiene su propio layout (redirect lanza NEXT_REDIRECT, NO capturar)
  if (session.is_superadmin) {
    redirect("/superadmin");
  }

  if (!session.company_id) {
    // Cliente del portal (usuario sin empresa con cuenta de portal): a su área.
    // Sin esto, /login → / → /dashboard → /login entraba en bucle.
    const { esUsuarioPortal } = await import("@/modules/portal-clientes/sesion");
    if (await esUsuarioPortal(session.user_id)) redirect("/portal");
    redirect("/login?error=no_company");
  }

  const soloTecnico = esSoloTecnico(session);
  // Guard de scope por rol: si el usuario intenta acceder por URL directa
  // a un módulo que no tiene asignado en su rol (sales_rep entrando en
  // /instalaciones, telemarketer entrando en /clientes, etc.), lo
  // redirigimos al dashboard. Niveles 1 (company_admin) siempre pasan.
  //
  // 2026-11-12: el middleware ya fija `x-pathname`, así que el guard funciona
  // de verdad. Para no cambiar de golpe lo que ven los demás roles, de momento
  // SOLO se aplica al técnico (installer sin otro rol), que va a /mi-dia.
  // Excepciones: /contratos/<id>, porque el asistente de instalación le manda
  // ahí para que el cliente firme; y /configuracion/menu-movil (botón
  // «Editar» de la barra inferior).
  if (soloTecnico) {
    try {
      const h = await headers();
      const pathname =
        h.get("x-pathname") ||
        h.get("x-invoke-path") ||
        h.get("next-url") ||
        "";
      let permitida =
        pathname.startsWith("/contratos/") || pathname === "/configuracion/menu-movil";
      // D1 (2026-12-02): la ficha de una prueba gratuita que tenga asignada
      // (la instalación de prueba le manda ahí para firmar). Las ajenas no.
      const idPrueba = permitida ? null : idPruebaDeRuta(pathname);
      if (idPrueba && session.company_id) {
        permitida = await tecnicoTienePrueba(session.company_id, session.user_id, idPrueba);
      }
      if (pathname && !permitida) {
        const matched = MODULES.find(
          (m) => m.href !== "/" && (pathname === m.href || pathname.startsWith(`${m.href}/`)),
        );
        if (matched?.rolesAllowed && matched.rolesAllowed.length > 0) {
          const ok = session.roles.some((r) => matched.rolesAllowed!.includes(r));
          if (!ok) {
            redirect("/mi-dia");
          }
        }
      }
    } catch (e) {
      // headers() puede fallar en edge cases, no bloquear el render por esto
      const msg = e instanceof Error ? e.message : "";
      if (msg.startsWith("NEXT_REDIRECT")) throw e;
    }
  }

  // Resto de queries: tolerantes a fallos. Si una migración no está aplicada
  // o un servicio externo cae, el layout se renderiza igualmente con valores
  // neutros y el error queda solo en el área correspondiente.
  let activeModuleKeys: string[] = [];
  try {
    const supabase = await createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: companyModules } = await (supabase as any)
      .from("company_modules")
      .select("module_key, is_active")
      .eq("is_active", true);
    activeModuleKeys = ((companyModules ?? []) as Array<{ module_key: string }>).map(
      (m) => m.module_key,
    );
  } catch {
    /* fail-soft: sidebar no podrá filtrar por módulos activos */
  }

  const [unread, chatUnread, seenOnboarding, moduleOverrides, entradaComo, asistente] = await Promise.all([
    safe(getUnreadCount(), 0),
    safe(getChatTotalUnread(), 0),
    safe(hasSeenOnboarding(), true),
    safe(getMyModuleOverrides(), {} as Record<string, boolean>),
    // ¿Es el superadmin dentro de esta cuenta («Entrar como»)? Lo decide la base.
    safe(entradaComoActual(session.user_id), null),
    // «Visión apps = AS» (fase 11). Falla cerrado: ante error, clásico.
    safe(entradasAsistenteActivas(), false),
  ]);

  // Empresas del «Cambiar a:» de la franja: solo si quien está detrás es un
  // superadmin de verdad (lo comprueba la base, no la cookie).
  const empresasCambio =
    entradaComo && (await safe(puedeCambiarDeEmpresa(session, entradaComo), false))
      ? await safe(empresasParaCambiar(), [])
      : [];

  let onboardingSteps: ReturnType<typeof getStepsForRoles> = [];
  try {
    onboardingSteps = getStepsForRoles(session.roles, session.is_superadmin);
  } catch {
    /* fail-soft */
  }

  const primaryRole = session.is_superadmin
    ? "Superadmin"
    : (session.roles.find((r) => ROLE_LABEL[r]) ?? null);
  const roleLabel = primaryRole ? (ROLE_LABEL[primaryRole] ?? primaryRole) : null;

  // Módulos accesibles para este usuario (misma lógica que el sidebar):
  // se usan en el BottomNav como pool de opciones que el usuario puede pinear
  // desde /configuracion/menu-movil.
  // Filtro compartido (paridad con el de antes demostrada en modulos-visibles.test.ts).
  const contextoModulos = {
    roles: session.roles,
    modulosActivos: activeModuleKeys,
    overrides: moduleOverrides,
  };
  const availableBottomNavItems = modulosVisibles(MODULES, contextoModulos).map((m) => ({
    key: m.key,
    label: m.label,
    icon: m.icon,
    href: m.href,
  }));

  // Menú táctil (nunca los dos): el del comercial (fase 13, 17.9) con «Visión
  // apps = AS» para todos menos el técnico puro, y el del técnico (fase 8 del
  // parte) con AS Y `extra.parte_tecnico` para el técnico puro. En táctil
  // sustituye al sidebar/cajón y al BottomNav (CSS). Con las llaves apagadas
  // es null y el marco se pinta exactamente como siempre. `parte_tecnico`
  // solo se lee si hace falta; falla cerrado (error = apagado).
  const parteTecnico =
    asistente && usaMenuTecnico(session.roles)
      ? await safe(parteTecnicoDeEmpresa(createAdminClient(), session.company_id), false)
      : false;
  const menuTactil = menuTactilDe({ asistente, parteTecnico, roles: session.roles });
  // Admin o comercial que además instala: «Mi día» y «Mi furgoneta» en su
  // menú táctil (Superauditoría 2026-12-03, M3).
  const instala =
    menuTactil === "comercial" && session.company_id
      ? await safe(
          import("@/modules/asistente/quien-instala-servidor").then((m) =>
            m.usuarioInstala(createAdminClient(), session.company_id!, session.user_id),
          ),
          false,
        )
      : false;

  // Vista elegida en este dispositivo (Automática / AS / Por defecto).
  const vista = vistaDesdeCookie((await cookies()).get(COOKIE_VISTA)?.value);
  const clase = claseVista(vista, menuTactil !== null);

  return (
    <div className={`flex h-dvh overflow-hidden ${clase}`.trim()}>
      <EntradaDoble
        activo={menuTactil !== null}
        asistente={
          menuTactil === "comercial" ? (
            <MenuComercial
              entradas={entradasMenuComercial(contextoModulos, { instala })}
              modulos={menuCompletoComercial(contextoModulos)}
              avisos={{ chat: chatUnread, notifications: unread }}
            />
          ) : menuTactil === "tecnico" ? (
            <MenuTecnico
              entradas={entradasMenuTecnico(contextoModulos)}
              modulos={menuCompletoTecnico(contextoModulos)}
              avisos={{ chat: chatUnread, notifications: unread }}
            />
          ) : null
        }
      >
      <Sidebar
        userRoles={session.roles}
        isSuperadmin={session.is_superadmin}
        activeModuleKeys={activeModuleKeys}
        fullName={session.full_name}
        badges={{ chat: chatUnread, notifications: unread }}
        moduleOverrides={moduleOverrides}
      />
      </EntradaDoble>
      {/* Desde md el carril lateral ya absorbe el margen seguro izquierdo
          (iPhone apaisado): aquí dentro se pone a cero para no sumarlo dos veces. */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden md:[--safe-left:0px]">
        {entradaComo ? (
          <FranjaEntrarComo
            nombre={entradaComo.destinoNombre}
            empresa={entradaComo.empresaNombre}
            empresas={empresasCambio}
            companyId={entradaComo.companyId}
          />
        ) : null}
        <Header
          unreadCount={unread}
          fullName={session.full_name}
          email={session.email}
          roleLabel={roleLabel}
          showTimeClock={activeModuleKeys.includes("time_tracking")}
          showNewLead={!soloTecnico}
          asistente={asistente}
          menuTactil={menuTactil !== null}
          vista={vista}
        />
        <main className="marco-px flex-1 overflow-y-auto overscroll-contain bg-background py-3 [--marco-pad:0.75rem] sm:py-4 sm:[--marco-pad:1rem] lg:py-8 lg:[--marco-pad:2rem]">
          {children}
          <BottomNavSpacer />
        </main>
      </div>
      {/* Con un menú táctil, en táctil el BottomNav se oculta (CSS). */}
      <EntradaDoble activo={menuTactil !== null} asistente={null}>
      <BottomNav
        unreadCount={unread}
        availableItems={availableBottomNavItems}
        defaultKeys={defaultBottomNavKeysForRoles(session.roles)}
      />
      </EntradaDoble>
      <OnboardingTour steps={onboardingSteps} enabled={!seenOnboarding} />
      <ShiftReminders enabled={activeModuleKeys.includes("time_tracking")} />
      {/* Push nativo: solo actua dentro de la app con la marca HMPush/1 */}
      <RegistroPushNativo userId={session.user_id} />
      {/* Permiso de avisos «en buen momento» (nativo y web), nunca al entrar */}
      <PeticionAvisosPush />
      <RegistroAcceso />
      {/* Pruebas gratuitas sin agendar: ventana que hay que cerrar (2026-11-26) */}
      {activeModuleKeys.includes("free_trials") && puedeAgendarPrueba(session) && (
        <AvisoPruebasPorAgendar />
      )}
    </div>
  );
}
