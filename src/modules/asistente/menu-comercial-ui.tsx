"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarCheck,
  CalendarDays,
  FilePlus2,
  LayoutGrid,
  MessageSquare,
  Settings,
  Trophy,
  Truck,
  Users,
  UsersRound,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/shared/lib/utils";
import type { ModuleEntry } from "@/shared/lib/modules";
import { agruparPorBloque } from "@/shared/lib/modulos-visibles";
import { CajonLateral } from "@/shared/components/cajon-lateral";
import { SidebarGroup } from "@/shared/components/sidebar";
import { entradaActiva, type EntradaMenuComercial, type IconoMenuComercial } from "./menu-comercial";

/**
 * Lo que necesita una baldosa del menú táctil. El del comercial y el del
 * técnico (src/modules/parte/menu-tecnico.ts) cumplen esta forma.
 */
export interface EntradaMenuTactil {
  clave: string;
  etiqueta: string;
  href: string;
  /** Clave del contador de avisos (mismas claves que los badges del sidebar). */
  aviso?: string;
}

const ICONOS: Record<IconoMenuComercial, LucideIcon> = {
  nuevo: FilePlus2,
  datos: Users,
  referidos: UsersRound,
  calendario: CalendarDays,
  mensajes: MessageSquare,
  caja: Wallet,
  panel: Trophy,
  ajustes: Settings,
  midia: CalendarCheck,
  furgoneta: Truck,
};

/** Campos que abren el teclado (copia de la Regla del Teclado de bottom-nav.tsx). */
const SIN_TECLADO = new Set([
  "checkbox", "radio", "button", "submit", "reset", "range", "file", "color", "image",
]);
function abreTeclado(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !SIN_TECLADO.has(el.type) && !el.readOnly;
  return false;
}

/**
 * Menú del comercial (fase 13, 17.9): el menú táctil con sus 8 entradas, sus
 * iconos y «Nuevo contrato» en color. Mismo HTML que antes de generalizarlo
 * (paridad en menu-comercial-ui.test.ts contra __fixtures__).
 */
export function MenuComercial({
  entradas,
  modulos,
  avisos,
}: {
  entradas: EntradaMenuComercial[];
  modulos?: ModuleEntry[];
  avisos?: Partial<Record<string, number>>;
}) {
  return (
    <MenuTactil
      etiqueta="Menú del comercial"
      entradas={entradas}
      iconos={ICONOS}
      destacada="nuevo"
      modulos={modulos}
      avisos={avisos}
      idMas="menu-mas-comercial"
      marcaMas="__menuMasComercial"
    />
  );
}

/**
 * Menú táctil (fase 13, 17.9; el técnico lo reutiliza en la fase 8 del parte).
 * Solo se monta con «Visión apps = AS» y
 * para el comercial (ver `usaMenuComercial`), y solo se VE en táctil (variante
 * CSS `tactil`, sin JS ni user-agent). Sustituye al BottomNav y al cajón:
 *
 * - Móvil (< 768 px): barra fija abajo, como el BottomNav (misma altura
 *   `--nav-inferior` + indicador de inicio, así que BottomNavSpacer vale tal
 *   cual), con desplazamiento lateral. Se retira con el teclado abierto.
 * - Tablet (≥ 768 px): carril a la izquierda con baldosas de icono grande y
 *   nombre, como el prototipo. Absorbe el margen seguro izquierdo igual que el
 *   carril del sidebar.
 *
 * La última baldosa, «Más», abre el menú completo de siempre (los módulos del
 * sidebar, ya filtrados en el servidor con `modulosVisibles`) en el cajón
 * lateral del marco: foco atrapado, Escape, velo y arrastre los lleva
 * CajonLateral; el botón «atrás» (Android/Capacitor) lo cierra gracias a una
 * entrada propia en el historial.
 */
export function MenuTactil<E extends EntradaMenuTactil>({
  etiqueta,
  entradas,
  iconos,
  destacada,
  modulos = [],
  avisos,
  idMas,
  marcaMas,
}: {
  /** Nombre accesible del <nav>. */
  etiqueta: string;
  entradas: E[];
  /** Icono de cada clave de entrada. */
  iconos: Record<E["clave"], LucideIcon>;
  /** Clave de la entrada que va siempre en color (la acción principal). */
  destacada?: E["clave"];
  /** Módulos que el usuario ve en el sidebar clásico (mismo filtro y orden). */
  modulos?: ModuleEntry[];
  avisos?: Partial<Record<string, number>>;
  /** id del panel «Más» (aria-controls). */
  idMas: string;
  /** Marca de la entrada de historial del panel «Más». */
  marcaMas: string;
}) {
  const pathname = usePathname() ?? "";
  const [masAbierto, setMasAbierto] = useState(false);

  const abrirMas = useCallback(() => {
    // Entrada de historial propia: «atrás» cierra el panel en vez de salir.
    try {
      window.history.pushState({ ...(window.history.state ?? {}), [marcaMas]: true }, "");
    } catch {
      /* sin historial: se cierra igual con Escape, el velo o la X */
    }
    setMasAbierto(true);
  }, [marcaMas]);

  /** Cierre por X, Escape o velo: se quita también la entrada del historial. */
  const cerrarMas = useCallback(() => {
    setMasAbierto(false);
    try {
      if (window.history.state?.[marcaMas]) window.history.back();
    } catch {
      /* no-op */
    }
  }, [marcaMas]);

  // «Atrás» con el panel abierto: el navegador ya quitó la entrada; solo se cierra.
  useEffect(() => {
    if (!masAbierto) return;
    function alVolver() {
      setMasAbierto(false);
    }
    window.addEventListener("popstate", alVolver);
    return () => window.removeEventListener("popstate", alVolver);
  }, [masAbierto]);

  // Al cambiar de ruta (enlace del panel, que navega con `replace` sobre la
  // entrada del panel) se cierra sin tocar el historial.
  useEffect(() => {
    setMasAbierto(false);
  }, [pathname]);

  // La Regla del Teclado (como el BottomNav): en táctil, con un campo de texto
  // enfocado, la barra de abajo se retira para no quedar encima del teclado.
  const [tecleando, setTecleando] = useState(false);
  useEffect(() => {
    const tactil = window.matchMedia("(pointer: coarse)");
    function alEnfocar(e: FocusEvent) {
      if (tactil.matches && abreTeclado(e.target)) setTecleando(true);
    }
    function alDesenfocar(e: FocusEvent) {
      if (!abreTeclado(e.relatedTarget)) setTecleando(false);
    }
    document.addEventListener("focusin", alEnfocar);
    document.addEventListener("focusout", alDesenfocar);
    return () => {
      document.removeEventListener("focusin", alEnfocar);
      document.removeEventListener("focusout", alDesenfocar);
    };
  }, []);

  return (
    <>
    <nav
      aria-label={etiqueta}
      className={cn(
        "hidden tactil:flex",
        // Móvil: barra fija abajo.
        "fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card pb-[var(--safe-bottom)] pl-[var(--safe-left)] pr-[var(--safe-right)]",
        // Tablet: carril a la izquierda, dentro de la fila del marco.
        "md:static md:z-auto md:box-content md:h-dvh md:w-28 md:shrink-0 md:flex-col md:border-r md:border-t-0 md:border-sidebar-border md:bg-sidebar md:pb-0 md:pr-0 md:text-sidebar-foreground",
        tecleando && "max-md:invisible",
      )}
    >
      {/* Marca: en móvil ya está en la cabecera. */}
      <div className="hidden border-b border-sidebar-border pt-[var(--safe-top)] md:block">
        <Link
          href="/"
          prefetch={false}
          aria-label="Hidromanager, ir al inicio"
          className="flex h-16 items-center justify-center"
        >
          <img src="/brand/favicon.svg" alt="" className="h-9 w-9" />
        </Link>
      </div>
      <ul
        className="flex h-[var(--nav-inferior)] w-full snap-x snap-mandatory items-stretch gap-1 overflow-x-auto overscroll-x-contain px-2 py-1 md:h-auto md:flex-1 md:snap-none md:flex-col md:overflow-x-visible md:overflow-y-auto md:overscroll-contain md:py-3 md:pb-[calc(0.75rem+var(--safe-bottom))]"
        style={{ scrollbarWidth: "none" }}
      >
        {entradas.map((e) => {
          const Icono: LucideIcon = iconos[e.clave as E["clave"]];
          const activa = entradaActiva(e.href, pathname);
          const aviso = e.aviso ? (avisos?.[e.aviso] ?? 0) : 0;
          return (
            <li key={e.clave} className="flex shrink-0 snap-start md:shrink">
              <Link
                href={e.href as never}
                prefetch={false}
                aria-current={activa ? "page" : undefined}
                aria-label={aviso > 0 ? `${e.etiqueta}, ${aviso} sin leer` : undefined}
                className={cn(
                  "relative flex min-h-11 min-w-[4.5rem] flex-col items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-center transition-colors duration-100 active:bg-muted",
                  "md:min-h-[5.25rem] md:w-full md:min-w-0 md:gap-1.5 md:px-1 md:py-2",
                  activa
                    ? "text-primary md:bg-primary/10"
                    : destacada !== undefined && e.clave === destacada
                      ? "text-primary"
                      : "text-muted-foreground md:text-foreground/80",
                )}
              >
                <Icono className="h-5 w-5 shrink-0 md:h-7 md:w-7" aria-hidden="true" />
                <span className="text-[11px] font-semibold leading-tight md:text-xs">{e.etiqueta}</span>
                {aviso > 0 && (
                  <span
                    aria-hidden="true"
                    className="absolute right-2 top-0.5 flex h-4 min-w-[1.1rem] items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-none text-destructive-foreground md:right-3 md:top-2"
                  >
                    {aviso > 9 ? "9+" : aviso}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
        {modulos.length > 0 && (
          <li className="flex shrink-0 snap-start md:shrink">
            <button
              type="button"
              onClick={abrirMas}
              aria-haspopup="dialog"
              aria-expanded={masAbierto}
              aria-controls={idMas}
              className={cn(
                "relative flex min-h-11 min-w-[4.5rem] flex-col items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-center text-muted-foreground transition-colors duration-100 active:bg-muted",
                "md:min-h-[5.25rem] md:w-full md:min-w-0 md:gap-1.5 md:px-1 md:py-2 md:text-foreground/80",
              )}
            >
              <LayoutGrid className="h-5 w-5 shrink-0 md:h-7 md:w-7" aria-hidden="true" />
              <span className="text-[11px] font-semibold leading-tight md:text-xs">Más</span>
            </button>
          </li>
        )}
      </ul>
    </nav>
      {/* Fuera del <nav> (no anidar navegaciones). Sigue dentro del envoltorio
          `hidden tactil:contents` del layout: fuera de táctil no existe. */}
      {modulos.length > 0 && (
        <MenuCompleto
          id={idMas}
          abierto={masAbierto}
          alCerrar={cerrarMas}
          alElegir={() => setMasAbierto(false)}
          modulos={modulos}
          avisos={avisos}
          pathname={pathname}
        />
      )}
    </>
  );
}

/** El menú completo de siempre, con los grupos y enlaces del sidebar. */
function MenuCompleto({
  id,
  abierto,
  alCerrar,
  alElegir,
  modulos,
  avisos,
  pathname,
}: {
  id: string;
  abierto: boolean;
  alCerrar: () => void;
  alElegir: () => void;
  modulos: ModuleEntry[];
  avisos?: Partial<Record<string, number>>;
  pathname: string;
}) {
  return (
    <CajonLateral
      id={id}
      abierto={abierto}
      alCerrar={alCerrar}
      etiqueta="Menú completo"
      // Vale en cualquier ancho táctil (iPad apaisado incluido): no se cierra solo.
      hastaPx={100000}
      classNamePanel="bg-sidebar text-sidebar-foreground"
    >
      <div className="border-b border-sidebar-border pt-[var(--safe-top)]">
        <div className="flex h-14 items-center justify-between pl-5 pr-2 md:h-16">
          <span className="text-base font-bold">Menú completo</span>
          <button
            type="button"
            onClick={alCerrar}
            className="flex h-11 min-h-11 w-11 items-center justify-center rounded-xl text-muted-foreground transition-colors duration-100 hover:bg-sidebar-accent hover:text-foreground active:bg-sidebar-accent"
            aria-label="Cerrar menú"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>
      <nav
        aria-label="Módulos"
        className="cajon-lista flex-1 space-y-3 px-3 pt-3 pb-[calc(0.75rem+var(--safe-bottom))]"
      >
        {agruparPorBloque(modulos).map((g) => (
          <SidebarGroup
            key={g.key}
            groupKey={g.key}
            label={g.label}
            items={g.items}
            pathname={pathname}
            collapsed={false}
            badges={avisos}
            onItemClick={alElegir}
            reemplazar
          />
        ))}
      </nav>
    </CajonLateral>
  );
}
