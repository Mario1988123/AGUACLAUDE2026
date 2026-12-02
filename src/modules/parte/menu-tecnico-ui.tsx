"use client";

import {
  Calendar,
  CalendarCheck,
  Clock,
  MessageSquare,
  ShieldCheck,
  Truck,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { ModuleEntry } from "@/shared/lib/modules";
import { MenuTactil } from "@/modules/asistente/menu-comercial-ui";
import type { EntradaMenuTecnico, IconoMenuTecnico } from "./menu-tecnico";

/** Los mismos iconos que esos módulos tienen en el sidebar. */
const ICONOS: Record<IconoMenuTecnico, LucideIcon> = {
  mi_dia: CalendarCheck,
  agenda: Calendar,
  instalaciones: Wrench,
  mantenimientos: ShieldCheck,
  furgoneta: Truck,
  clientes: Users,
  fichajes: Clock,
  chat: MessageSquare,
};

/**
 * Menú del técnico (fase 8): el menú táctil del comercial con las entradas
 * del técnico. Barra fija abajo en móvil, carril desde 768 px y «Más» con el
 * menú completo de siempre.
 */
export function MenuTecnico({
  entradas,
  modulos,
  avisos,
}: {
  entradas: EntradaMenuTecnico[];
  modulos?: ModuleEntry[];
  avisos?: Partial<Record<string, number>>;
}) {
  return (
    <MenuTactil
      etiqueta="Menú del técnico"
      entradas={entradas}
      iconos={ICONOS}
      modulos={modulos}
      avisos={avisos}
      idMas="menu-mas-tecnico"
      marcaMas="__menuMasTecnico"
    />
  );
}
