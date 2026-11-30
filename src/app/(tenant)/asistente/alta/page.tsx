import { Suspense } from "react";
import { exigirAsistente } from "@/modules/asistente/guardia";
import { AltaAsistente } from "@/modules/asistente/alta-asistente";

export const dynamic = "force-dynamic";

/** Asistente AS: alta de contrato o prueba. Sin «Visión apps = AS» → /clientes/nuevo. */
export default async function AsistenteAltaPage() {
  await exigirAsistente("/clientes/nuevo");
  return (
    <Suspense fallback={null}>
      <AltaAsistente salirHref="/clientes" />
    </Suspense>
  );
}
