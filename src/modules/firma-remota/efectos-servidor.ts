import "server-only";

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { lanzaEfectosAlFirmar, type TipoSobre } from "./alta";

/**
 * Efectos post-firma de la firma a distancia (stock, instalación por
 * agendar, cartera, puntos/ventas, aviso): `runPostSignSideEffects` y, si el
 * equipo ya estaba instalado, la activación del contrato.
 *
 * Mario 2026-12-05 (P2): en el ALTA a distancia se lanzan cuando CONFIRMA LA
 * OFICINA, nunca al firmar. En la firma a distancia de un contrato ya hecho
 * (fases 1–3), al firmar, como siempre.
 */
async function lanzar(a: { contractId: string; companyId: string; actorUserId: string | null; estadoContrato: string }) {
  if (a.estadoContrato === "signed") {
    try {
      const { activarContratoSiYaInstalado } = await import("@/modules/contracts/activacion-al-instalar-servidor");
      const { claveDiaMadrid } = await import("@/modules/scheduling/fechas-madrid");
      await activarContratoSiYaInstalado(createAdminClient(), {
        contractId: a.contractId,
        companyId: a.companyId,
        hoyIso: claveDiaMadrid(new Date()),
        actorUserId: a.actorUserId,
      });
    } catch (e) {
      console.error("[firma-remota] activar si ya instalado:", e);
    }
  }
  try {
    const { runPostSignSideEffects } = await import("@/modules/contracts/post-sign");
    await runPostSignSideEffects({
      contractId: a.contractId,
      companyId: a.companyId,
      actorUserId: a.actorUserId,
      sendWelcomeEmail: false,
    });
  } catch (e) {
    console.error("[firma-remota] efectos post-firma:", e);
  }
}

/** Al firmar el cliente. Devuelve si se lanzaron (en un alta, nunca). */
export async function efectosTrasFirmaRemota(a: {
  tipo: TipoSobre;
  contractId: string;
  companyId: string;
  estadoContrato: string;
}): Promise<{ lanzados: boolean }> {
  if (!lanzaEfectosAlFirmar(a.tipo)) return { lanzados: false };
  await lanzar({ ...a, actorUserId: null });
  return { lanzados: true };
}

/** Al confirmar la oficina un alta a distancia. */
export async function efectosAlConfirmarAlta(a: {
  contractId: string;
  companyId: string;
  actorUserId: string;
  estadoContrato: string;
}): Promise<void> {
  await lanzar(a);
}
