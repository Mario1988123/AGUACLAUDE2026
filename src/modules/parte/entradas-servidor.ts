import "server-only";

import { requireSession } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { parteTecnicoDeEmpresa } from "@/modules/asistente/ajustes-servidor";
import { pagosDelAlcance } from "@/modules/contracts/instalaciones-por-direccion";
import { puedeInstalarPrueba } from "@/modules/free-trials/permisos";
import { pasoDeParte, type PagoParte } from "./estado";
import { textosEntrada } from "./entradas";

/**
 * Entradas al parte nuevo (fase 7, sección 8.3). Para cada instalación que
 * se puede abrir allí, el enlace y el verbo real del botón (Regla del Verbo).
 *
 * Mapa vacío si falta alguna llave de servidor (Visión apps = AS y
 * `extra.parte_tecnico === true`): entonces las pantallas pintan lo de
 * siempre, con el mismo HTML. La tercera llave (táctil) la pone el CSS de
 * `EntradaDoble`. Instalaciones normales abiertas, retiradas (fase 9) y
 * pruebas gratuitas por instalar que quien mira puede instalar (fase 11);
 * los textos salen de `textosEntrada`. FALLA CERRADO: ante cualquier error,
 * mapa vacío.
 */

export type EntradaParte = { href: string; verbo: string; titulo: string; detalle: string; etiqueta: string };

type Fila = {
  id: string;
  kind: string | null;
  status: string;
  has_previous_damage: boolean | null;
  needs_countertop_drilling: boolean | null;
  contract_id: string | null;
  free_trial_id: string | null;
};

const ABIERTA = ["scheduled", "in_progress", "paused"];
const TIPOS = ["normal", "uninstall", "free_trial"];

export async function entradasParte(ids: string[]): Promise<Map<string, EntradaParte>> {
  const res = new Map<string, EntradaParte>();
  const unicos = Array.from(new Set(ids.filter(Boolean)));
  if (unicos.length === 0) return res;
  try {
    const session = await requireSession();
    const companyId = session.company_id;
    if (!companyId) return res;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    if (!(await parteTecnicoDeEmpresa(admin, companyId))) return res;

    const { data, error } = await admin
      .from("installations")
      .select("id, kind, status, has_previous_damage, needs_countertop_drilling, contract_id, free_trial_id")
      .eq("company_id", companyId)
      .in("id", unicos)
      .is("deleted_at", null);
    if (error) return res;
    const filas = ((data ?? []) as Fila[]).filter((f) => TIPOS.includes(f.kind ?? "normal") && ABIERTA.includes(f.status));

    // Solo las normales en curso necesitan el paso: el resto lleva
    // «Empezar» o «Reanudar».
    const enCurso = filas.filter((f) => (f.kind ?? "normal") === "normal" && f.status === "in_progress");
    const pasos = enCurso.length > 0 ? await pasosEnCurso(admin, companyId, enCurso) : new Map<string, number>();

    // Pruebas gratuitas: estado de la prueba y si quien mira la puede instalar
    // (misma regla que `signAndInstallFreeTrialAction`).
    const idsPrueba = Array.from(
      new Set(filas.filter((f) => f.kind === "free_trial" && f.free_trial_id).map((f) => f.free_trial_id as string)),
    );
    const pruebas = new Map<string, { estado: string; puedeInstalar: boolean }>();
    if (idsPrueba.length > 0) {
      const { data: ft, error: ftErr } = await admin
        .from("free_trials")
        .select("id, status, assigned_installer_user_id")
        .eq("company_id", companyId)
        .in("id", idsPrueba);
      if (!ftErr) {
        for (const t of (ft ?? []) as Array<{ id: string; status: string; assigned_installer_user_id: string | null }>) {
          pruebas.set(t.id, { estado: t.status, puedeInstalar: puedeInstalarPrueba(session, t.assigned_installer_user_id) });
        }
      }
    }

    for (const f of filas) {
      const textos = textosEntrada({
        kind: f.kind,
        status: f.status,
        paso: pasos.get(f.id) ?? null,
        prueba: f.free_trial_id ? (pruebas.get(f.free_trial_id) ?? null) : null,
      });
      if (textos) res.set(f.id, { href: `/asistente/parte/${f.id}`, ...textos });
    }
    return res;
  } catch (e) {
    console.error("[parte] entradas:", e);
    return new Map();
  }
}

/** Paso calculado de cada instalación en curso, con las reglas de `estado.ts`. */
async function pasosEnCurso(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  companyId: string,
  filas: Fila[],
): Promise<Map<string, number>> {
  const ids = filas.map((f) => f.id);
  const contratos = Array.from(new Set(filas.map((f) => f.contract_id).filter((x): x is string => !!x)));
  const [firmas, fotos] = await Promise.all([
    admin
      .from("installation_signatures")
      .select("installation_id, signer_role, context")
      .eq("company_id", companyId)
      .in("installation_id", ids),
    admin.from("installation_photos").select("installation_id, category").eq("company_id", companyId).in("installation_id", ids),
  ]);
  let pagos: Array<PagoParte & { contract_id: string }> = [];
  if (contratos.length > 0) {
    let rp = await admin
      .from("contract_payments")
      .select("id, contract_id, concept, amount_cents, method, moment, status, cobrar_en_oficina")
      .eq("company_id", companyId)
      .in("contract_id", contratos);
    if (rp.error) {
      rp = await admin
        .from("contract_payments")
        .select("id, contract_id, concept, amount_cents, method, moment, status")
        .eq("company_id", companyId)
        .in("contract_id", contratos);
    }
    pagos = (rp.data ?? []) as typeof pagos;
  }

  const { cobroPorInstalacionDe } = await import("@/modules/contracts/instalaciones-por-direccion-servidor");
  const out = new Map<string, number>();
  for (const f of filas) {
    let suyos: PagoParte[] = f.contract_id ? pagos.filter((p) => p.contract_id === f.contract_id) : [];
    if (f.contract_id) {
      const c = await cobroPorInstalacionDe(admin, { companyId, contractId: f.contract_id, installationId: f.id });
      if (c) {
        const conLinea = suyos.map((p) => ({ ...p, contract_item_id: c.lineaDePago[p.id] ?? null }));
        suyos = pagosDelAlcance(conLinea, new Set(c.lineasDeEsta), "esta");
      }
    }
    const { paso } = pasoDeParte({
      status: f.status,
      has_previous_damage: f.has_previous_damage,
      needs_countertop_drilling: f.needs_countertop_drilling,
      firmas: ((firmas.data ?? []) as Array<{ installation_id: string; signer_role: string; context: string | null }>).filter(
        (s) => s.installation_id === f.id,
      ),
      fotos: ((fotos.data ?? []) as Array<{ installation_id: string; category: string }>).filter((p) => p.installation_id === f.id),
      pagos: suyos,
    });
    out.set(f.id, paso);
  }
  return out;
}
