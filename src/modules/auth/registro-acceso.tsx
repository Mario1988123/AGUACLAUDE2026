"use client";

import { useEffect } from "react";
import { registrarAccesoAction } from "./acceso-actions";
import { debeRegistrarAcceso } from "./acceso-logica";

const CLAVE = "hm-ultimo-acceso";

/**
 * Apunta el último acceso al abrir el CRM (E2, 2026-12-04). Como mucho una
 * llamada por hora y pestaña (localStorage); el servidor vuelve a limitarlo.
 */
export function RegistroAcceso() {
  useEffect(() => {
    let ultimo: string | null = null;
    try {
      ultimo = window.localStorage.getItem(CLAVE);
    } catch {
      /* sin almacenamiento: el servidor limita igual */
    }
    if (!debeRegistrarAcceso(ultimo, new Date())) return;
    try {
      window.localStorage.setItem(CLAVE, new Date().toISOString());
    } catch {
      /* no-op */
    }
    registrarAccesoAction().catch(() => {});
  }, []);
  return null;
}
