import { firmaRemotaDisponible, listarSobresDeContrato } from "@/modules/contracts/remote-sign-actions";
import { SendRemoteSignButton } from "@/modules/contracts/remote-sign-button";
import { requireSession } from "@/shared/lib/auth/session";
import { TarjetaFirmaRemotaCliente } from "./tarjeta-firma-remota-cliente";
import { finPlazoDesistimiento, puedeConfirmarInstalacionAnticipada } from "./instalacion-anticipada";

/** Tarjeta de la ficha del contrato con los envíos a firmar (vacía → no pinta nada). */
export async function TarjetaFirmaRemota({ contractId }: { contractId: string }) {
  const sobres = await listarSobresDeContrato(contractId);
  if (sobres.length === 0) return null;
  const session = await requireSession();
  // Fin del plazo de desistimiento del último sobre firmado (para el aviso de instalar antes).
  const firmado = sobres.find((s) => s.estado === "firmado" && s.signed_at);
  const finPlazo = firmado?.signed_at ? finPlazoDesistimiento(firmado.signed_at) : null;
  return (
    <TarjetaFirmaRemotaCliente
      sobres={sobres}
      contractId={contractId}
      finPlazo={finPlazo}
      puedeConfirmarAnticipada={puedeConfirmarInstalacionAnticipada(session)}
    />
  );
}

/** Botón «Enviar para firmar»: solo alquileres y pruebas gratuitas (Mario 2026-12-05). */
export async function BotonFirmaRemota(props: {
  contractId: string;
  defaultEmail: string | null;
  defaultName: string | null;
}) {
  const disponible = await firmaRemotaDisponible(props.contractId);
  if (!disponible.ok) return null;
  return <SendRemoteSignButton {...props} />;
}
