"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useEffect } from "react";
import * as Icons from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { MODULES, SIDEBAR_GROUPS, type ModuleEntry } from "@/shared/lib/modules";
import { modulosVisibles } from "@/shared/lib/modulos-visibles";
import { ID_MENU_LATERAL, ponerMenuLateral, useMenuLateral } from "@/shared/lib/menu-lateral";
import { CajonLateral } from "./cajon-lateral";
import { borrarBorradoresParte } from "@/modules/parte/borrador";

interface SidebarProps {
  userRoles: string[];
  isSuperadmin: boolean;
  activeModuleKeys: string[];
  fullName: string | null;
  badges?: Partial<Record<string, number>>;
  /** Overrides de módulos del usuario: granted=true fuerza acceso, false lo niega */
  moduleOverrides?: Record<string, boolean>;
}

const COLLAPSED_KEY = "sidebar.collapsed";
const LG_BREAKPOINT_PX = 1024;

/**
 * Sidebar estilo DashStack — fondo blanco, item activo azul.
 *
 * Comportamiento responsive (la Regla de la Escalera, ver
 * docs/DISENO_NAVEGACION_MOVIL.md):
 *  - Móvil (<md, <768px): sin barra; el menú completo es el cajón lateral,
 *    que abre la hamburguesa de la cabecera.
 *  - Tablet (md-lg, 768-1023px): carril permanente de iconos (w-20) para el
 *    acceso de un toque, y el mismo cajón para ver los módulos con su nombre.
 *  - Desktop (>=lg, 1024+): sidebar permanente, el usuario puede expandir/colapsar
 *    y la preferencia se persiste en localStorage.
 */
export function Sidebar({
  userRoles,
  isSuperadmin,
  activeModuleKeys,
  fullName,
  badges,
  moduleOverrides,
}: SidebarProps) {
  const pathname = usePathname();
  // El estado del cajón vive en un almacén compartido con la cabecera, que es
  // donde está la hamburguesa.
  const mobileOpen = useMenuLateral();
  const [collapsed, setCollapsed] = useState(false);

  // Cargar preferencia inicial de localStorage + forzar collapsed en tablet.
  // En tablet (md-lg) el sidebar siempre está en modo icono, regardless del estado guardado.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const apply = () => {
      const isDesktop = window.innerWidth >= LG_BREAKPOINT_PX;
      if (!isDesktop) {
        setCollapsed(true);
        return;
      }
      const v = window.localStorage.getItem(COLLAPSED_KEY);
      setCollapsed(v === "1");
    };
    apply();
    window.addEventListener("resize", apply);
    return () => window.removeEventListener("resize", apply);
  }, []);

  function toggleCollapsed() {
    // No permitir toggle en tablet: el sidebar tablet es siempre modo icono.
    if (typeof window !== "undefined" && window.innerWidth < LG_BREAKPOINT_PX) return;
    setCollapsed((c) => {
      const next = !c;
      try {
        window.localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        /* no-op */
      }
      // Notifica al body para que un layout externo pueda ajustar margen si lo necesitase
      document.body.dataset.sidebarCollapsed = next ? "1" : "0";
      return next;
    });
  }

  // Módulos siempre visibles para cualquier rol (sin depender de
  // company_modules activos): Inicio (dashboard, mi día, agenda),
  // Personal (fichaje, chat, puntos) y Sistema (mailing, mail, rrss, config).
  // El control fino de "módulo off" lo aplican los guards de página
  // (assertModuleActive), que ocultan/redirigen solo si la empresa lo ha
  // desactivado EXPLÍCITAMENTE. Así no desaparecen módulos de empresas que
  // simplemente no tienen fila en company_modules.
  // Filtro compartido con el layout y el menú del comercial; paridad con el
  // que había aquí demostrada en modulos-visibles.test.ts.
  const visibleModules = modulosVisibles(MODULES, {
    roles: userRoles,
    esSuperadmin: isSuperadmin,
    modulosActivos: activeModuleKeys,
    overrides: moduleOverrides,
  });

  // Agrupar por group respetando el orden de SIDEBAR_GROUPS
  const groupedModules = SIDEBAR_GROUPS.map((g) => ({
    key: g.key,
    label: g.label,
    items: visibleModules.filter((m) => m.group === g.key),
  })).filter((g) => g.items.length > 0);

  function renderSidebar(opts: { collapsed: boolean }) {
    const isCollapsed = opts.collapsed;
    return (
      <aside
        className={cn(
          // box-content: el ancho es el del contenido y el margen seguro
          // izquierdo (iPhone apaisado) se suma por fuera, con el fondo debajo.
          "sidebar-scrollbar box-content flex h-dvh flex-col bg-sidebar pl-[var(--safe-left)] text-sidebar-foreground border-r border-sidebar-border transition-[width] duration-200 ease-out",
          isCollapsed ? "w-20" : "w-64",
        )}
      >
        <div className="border-b border-sidebar-border pt-[var(--safe-top)]">
          <div
            className={cn(
              "relative flex h-16 items-center lg:h-20",
              isCollapsed ? "justify-center px-2" : "justify-between px-6",
            )}
          >
            <Link
              href="/"
              className="flex items-center"
              prefetch={false}
              aria-label="Hidromanager"
            >
              {isCollapsed ? (
                <img src="/brand/favicon.svg" alt="Hidromanager" className="h-9 w-9" />
              ) : (
                <img src="/brand/logo.svg" alt="Hidromanager" className="h-9 w-auto" />
              )}
            </Link>
            {/* Plegar/expandir: solo en escritorio */}
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label={isCollapsed ? "Expandir sidebar" : "Colapsar sidebar"}
              className="absolute -right-3 top-7 hidden h-6 min-h-6 w-6 items-center justify-center rounded-full border border-sidebar-border bg-card text-muted-foreground shadow-sm hover:text-primary hover:border-primary lg:flex"
            >
              {isCollapsed ? (
                <Icons.ChevronRight className="h-3.5 w-3.5" />
              ) : (
                <Icons.ChevronLeft className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        <nav
          aria-label="Módulos"
          className="flex-1 space-y-3 overflow-y-auto overscroll-contain px-3 pt-4 pb-[calc(1rem+var(--safe-bottom))]"
        >
          {groupedModules.map((g) => (
            <SidebarGroup
              key={g.key}
              groupKey={g.key}
              label={g.label}
              items={g.items}
              pathname={pathname}
              collapsed={isCollapsed}
              badges={badges}
            />
          ))}
        </nav>
      </aside>
    );
  }

  // Si la ruta cambia, cerramos el cajón automáticamente. Cubre el
  // caso de Link prefetch + navegación en background donde el onClick
  // del item podría llegar después.
  useEffect(() => {
    ponerMenuLateral(false);
  }, [pathname]);

  // Al desmontar (cambio de layout) el almacén no debe quedarse en «abierto».
  useEffect(() => () => ponerMenuLateral(false), []);

  const cerrarCajon = () => ponerMenuLateral(false);

  return (
    <>
      <div className="hidden md:block">{renderSidebar({ collapsed })}</div>

      {/* Cajón: menú completo en móvil y tablet. La hamburguesa está en la
          cabecera (header.tsx). El foco, Escape, el bloqueo del fondo y el
          arrastre los lleva CajonLateral. */}
      <CajonLateral
        id={ID_MENU_LATERAL}
        abierto={mobileOpen}
        alCerrar={cerrarCajon}
        etiqueta="Menú de navegación"
        hastaPx={LG_BREAKPOINT_PX}
        className="lg:hidden"
        classNamePanel="bg-sidebar text-sidebar-foreground"
      >
        <div className="border-b border-sidebar-border pt-[var(--safe-top)]">
          <div className="flex h-14 items-center justify-between pl-5 pr-2 md:h-16">
            <Link
              href="/"
              className="flex min-h-11 items-center"
              prefetch={false}
              aria-label="Hidromanager, ir al inicio"
              onClick={cerrarCajon}
            >
              <img src="/brand/logo.svg" alt="" className="h-8 w-auto" />
            </Link>
            <button
              type="button"
              onClick={cerrarCajon}
              className="flex h-11 min-h-11 w-11 items-center justify-center rounded-xl text-muted-foreground transition-colors duration-100 hover:bg-sidebar-accent hover:text-foreground active:bg-sidebar-accent"
              aria-label="Cerrar menú"
            >
              <Icons.X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <nav aria-label="Módulos" className="cajon-lista flex-1 space-y-3 px-3 py-3">
          {groupedModules.map((g) => (
            <SidebarGroup
              key={g.key}
              groupKey={g.key}
              label={g.label}
              items={g.items}
              pathname={pathname}
              collapsed={false}
              badges={badges}
              onItemClick={cerrarCajon}
            />
          ))}
        </nav>

        {/* Pie del cajón: quién soy y salir. En móvil la cabecera no enseña
            ni el nombre ni el botón de cerrar sesión. */}
        <div className="flex items-center gap-2 border-t border-sidebar-border px-3 pt-2 pb-[calc(0.5rem+var(--safe-bottom))]">
          <div className="min-w-0 flex-1 truncate px-2 text-sm font-semibold">
            {fullName ?? "Mi cuenta"}
          </div>
          <form action="/logout" method="post" onSubmit={borrarBorradoresParte}>
            <button
              type="submit"
              className="flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-semibold text-muted-foreground transition-colors duration-100 hover:bg-destructive/10 hover:text-destructive active:bg-destructive/10 active:text-destructive"
            >
              <Icons.LogOut className="h-4 w-4" aria-hidden="true" />
              Salir
            </button>
          </form>
        </div>
      </CajonLateral>
    </>
  );
}

/** Exportado para el «Más» del menú del comercial (fase 13); aquí no cambia nada. */
export function SidebarGroup({
  groupKey,
  label,
  items,
  pathname,
  collapsed,
  badges,
  onItemClick,
  reemplazar,
}: {
  groupKey: string;
  label: string;
  items: ModuleEntry[];
  pathname: string;
  collapsed: boolean;
  badges?: Partial<Record<string, number>>;
  /** Si está definido (modo overlay móvil), se invoca al pulsar un
   *  item para cerrar el sidebar y volver a la página. */
  onItemClick?: () => void;
  /** Navegar con `replace` (lo usa el «Más» del menú del comercial, que deja
   *  una entrada en el historial para cerrarse con «atrás»). Sin él, como siempre. */
  reemplazar?: boolean;
}) {
  // Plegado por bloque (solo en modo expandido). Se recuerda en localStorage.
  // En modo icono (collapsed) los items se ven siempre, no hay título que plegar.
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      if (window.localStorage.getItem(`sidebar.group.${groupKey}`) === "0") {
        setOpen(false);
      }
    } catch {
      /* no-op */
    }
  }, [groupKey]);

  function toggleOpen() {
    setOpen((o) => {
      const next = !o;
      try {
        window.localStorage.setItem(`sidebar.group.${groupKey}`, next ? "1" : "0");
      } catch {
        /* no-op */
      }
      return next;
    });
  }

  if (items.length === 0) return null;
  // Suma de avisos del bloque: si está plegado, lo mostramos en la cabecera
  // para que ningún badge rojo quede escondido.
  const groupBadge = items.reduce((s, m) => s + (badges?.[m.key] ?? 0), 0);
  return (
    <div className="space-y-0.5">
      {!collapsed ? (
        <button
          type="button"
          onClick={toggleOpen}
          aria-expanded={open}
          data-compact
          className="group/hdr flex w-full items-center gap-1 rounded-md px-3 pb-1.5 pt-2 text-[10px] font-bold uppercase tracking-[0.08em] text-muted-foreground/50 transition-colors hover:text-muted-foreground"
        >
          <Icons.ChevronDown
            className={cn(
              "h-3 w-3 shrink-0 transition-transform duration-150",
              open ? "" : "-rotate-90",
            )}
          />
          <span className="flex-1 text-left">{label}</span>
          {!open && groupBadge > 0 && (
            <span className="shrink-0 rounded-full bg-red-500 px-1.5 py-0.5 text-[9px] font-bold leading-none text-white">
              {groupBadge > 99 ? "99+" : groupBadge}
            </span>
          )}
        </button>
      ) : (
        <div className="my-1 mx-2 h-px bg-sidebar-border/50" />
      )}
      {(collapsed || open) &&
        items.map((m) => {
        const Icon =
          (Icons as unknown as Record<string, React.ComponentType<{ className?: string }>>)[
            m.icon
          ] ?? Icons.Square;
        const active = pathname === m.href || pathname.startsWith(`${m.href}/`);
        return (
          <Link
            key={m.key}
            href={m.href as never}
            title={collapsed ? m.label : undefined}
            aria-label={collapsed ? m.label : undefined}
            aria-current={active ? "page" : undefined}
            onClick={onItemClick}
            replace={reemplazar}
            className={cn(
              "relative flex min-h-11 items-center rounded-lg text-sm font-semibold transition-colors duration-100",
              collapsed ? "justify-center px-2 py-2.5" : "gap-3 px-3 py-2.5",
              active
                ? "bg-primary text-primary-foreground shadow-md shadow-primary/20"
                : "text-foreground/80 hover:bg-sidebar-accent hover:text-foreground active:bg-sidebar-accent active:text-foreground",
            )}
            prefetch={false}
          >
            <Icon className="h-5 w-5 shrink-0" />
            {!collapsed && <span className="truncate flex-1">{m.label}</span>}
            {(() => {
              const count = badges?.[m.key] ?? 0;
              if (!count) return null;
              return (
                <span
                  className={cn(
                    "shrink-0 rounded-full bg-red-500 text-[10px] font-bold text-white",
                    collapsed
                      ? "absolute right-0 top-0 h-4 min-w-4 px-1 leading-4 text-center"
                      : "px-2 py-0.5",
                  )}
                >
                  {count > 99 ? "99+" : count}
                </span>
              );
            })()}
          </Link>
        );
      })}
    </div>
  );
}
