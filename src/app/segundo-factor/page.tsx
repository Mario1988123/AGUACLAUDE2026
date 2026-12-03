"use client";

/**
 * Alta de la verificación en dos pasos fuera del marco de la app. Se usa
 * cuando es obligatoria (superadmin con MFA_OBLIGATORIO_SUPERADMIN=true):
 * requireSession() manda aquí y aquí no se llama a requireSession (bucle).
 * Auditoría 2026-12-03, I6.
 */

import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { SegundoFactorPanel } from "@/modules/auth/segundo-factor-panel";

export default function SegundoFactorPage() {
  return (
    <Suspense fallback={null}>
      <SegundoFactorInner />
    </Suspense>
  );
}

function SegundoFactorInner() {
  const router = useRouter();
  const obligatorio = useSearchParams().get("obligatorio") === "1";
  return (
    <div className="marco-px marco-pt marco-pb [--marco-pad:1rem] flex min-h-dvh items-center justify-center bg-muted/30">
      <div className="w-full max-w-md space-y-5 rounded-lg border bg-card p-8 shadow-sm">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold">Verificación en dos pasos</h1>
          {obligatorio && (
            <p className="text-sm text-muted-foreground">
              Tu cuenta tiene acceso a todas las empresas: necesita un código del móvil además de la contraseña.
            </p>
          )}
        </div>
        <SegundoFactorPanel
          alActivar={() => {
            router.replace("/");
            router.refresh();
          }}
        />
      </div>
    </div>
  );
}
