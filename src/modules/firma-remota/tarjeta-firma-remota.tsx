import { firmaRemotaDisponible, listarSobresDeContrato } from "@/modules/contracts/remote-sign-actions";
import { SendRemoteSignButton } from "@/modules/contracts/remote-sign-button";
import { TarjetaFirmaRemotaCliente } from "./tarjeta-firma-remota-cliente";

/** Tarjeta de la ficha del contrato con los envíos a firmar (vacía → no pinta nada). */
export async function TarjetaFirmaRemota({ contractId }: { contractId: string }) {
  const sobres = await listarSobresDeContrato(contractId);
  if (sobres.length === 0) return null;
  return <TarjetaFirmaRemotaCliente sobres={sobres} contractId={contractId} />;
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
