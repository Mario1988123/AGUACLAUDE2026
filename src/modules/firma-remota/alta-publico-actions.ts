"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { estadoEfectivo, estaPendiente } from "./nucleo";
import { datosPeticion, sesionValida, sobrePorToken } from "./sesion-servidor";
import { leerDatosAlta, puedeGuardarDatos, tipoDeSobre, validarDatosAlta, estadoAlta, type ErrorAlta } from "./alta";

/**
 * Acciones PÚBLICAS del alta a distancia (fase 5): «Tus datos» y la foto del
 * documento. Mismas reglas que publico-actions.ts: la credencial es el token
 * + la sesión abierta con el código del correo; el company_id sale SIEMPRE
 * del sobre y nunca se devuelve un dato de otra ficha.
 */

const ENLACE_NO_VALIDO = "Este enlace no es válido o ya no está disponible.";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

async function sobreAltaConSesion(admin: Admin, token: string) {
  const sobre = await sobrePorToken(admin, token);
  if (!sobre || tipoDeSobre(sobre.tipo) !== "alta") return { error: ENLACE_NO_VALIDO } as const;
  if (!estaPendiente(estadoEfectivo(sobre, new Date()))) return { error: ENLACE_NO_VALIDO } as const;
  if (!(await sesionValida(admin, sobre))) {
    return { error: "Tu sesión ha caducado. Vuelve a pedir el código." } as const;
  }
  const srv = await import("./alta-servidor");
  if (!(await srv.altaRemotaActiva(admin, sobre.company_id))) return { error: ENLACE_NO_VALIDO } as const;
  const alta = await srv.leerSobreAlta(admin, sobre.company_id, sobre.id);
  if (!alta) return { error: ENLACE_NO_VALIDO } as const;
  return { alta, srv } as const;
}

export async function guardarDatosAltaAction(
  token: string,
  entrada: unknown,
): Promise<{ ok: true } | { ok: false; error: string; errores?: ErrorAlta[] }> {
  try {
    const admin = createAdminClient() as Admin;
    const r = await sobreAltaConSesion(admin, token);
    if ("error" in r) return { ok: false, error: r.error! };
    const { alta, srv } = r;
    if (!puedeGuardarDatos(estadoAlta(alta, new Date()))) {
      return { ok: false, error: "Ya no se pueden cambiar los datos de este envío." };
    }
    // Prueba gratuita a distancia: sin cuotas ni cuenta bancaria.
    const prueba = srv.esAltaDePrueba(alta);
    const cond = prueba ? null : srv.leerCondiciones(alta.condiciones_snapshot);
    if (!prueba && !cond) return { ok: false, error: "Este envío no tiene condiciones. Avisa a la empresa." };
    const v = validarDatosAlta(leerDatosAlta(entrada), { formaPago: cond ? cond.forma_pago : null });
    if (!v.ok) return { ok: false, error: "Revisa los datos marcados.", errores: v.errores };
    const pet = await datosPeticion();
    const g = await srv.guardarDatosAltaNucleo(admin, alta, v.datos, pet);
    if (!g.ok) return { ok: false, error: g.error };
    revalidatePath(`/firmar-contrato/${token}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function subirDniAltaAction(
  token: string,
  cara: "anverso" | "reverso",
  dataUrl: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    if (cara !== "anverso" && cara !== "reverso") return { ok: false, error: "Cara no válida." };
    if (typeof dataUrl !== "string" || dataUrl.length > 9_000_000) return { ok: false, error: "La foto pesa demasiado." };
    const admin = createAdminClient() as Admin;
    const r = await sobreAltaConSesion(admin, token);
    if ("error" in r) return { ok: false, error: r.error! };
    if (r.alta.signed_at) return { ok: false, error: "El contrato ya está firmado." };
    const pet = await datosPeticion();
    return await r.srv.guardarDniAltaNucleo(admin, r.alta, cara, dataUrl, pet);
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
