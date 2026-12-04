import { PedirAvisosAlAbrir } from "@/modules/notifications/peticion-avisos";

/**
 * Al abrir el parte del técnico se ofrecen los avisos push (2026-12-04): es
 * cuando más sentido tiene que le avisemos de la próxima cita o incidencia.
 * Solo sale si el dispositivo los admite, aún no están activados y no dijo
 * «Ahora no» hace poco (reglas en peticion-avisos.tsx).
 */
export default function ParteLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <PedirAvisosAlAbrir motivo="Así te enteras de tu próxima cita sin abrir la app." />
    </>
  );
}
