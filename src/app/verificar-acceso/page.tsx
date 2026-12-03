"use client";

/**
 * Segundo paso del acceso: código de la app de autenticación (TOTP).
 * requireSession() manda aquí a quien tiene el segundo factor activado y ha
 * entrado solo con la contraseña (sesión aal1). Auditoría 2026-12-03, I6.
 *
 * Fuera de (tenant) a propósito: no llama a requireSession (sería un bucle).
 */

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { createClient } from "@/shared/lib/supabase/client";
import { notify } from "@/shared/hooks/use-toast";
import { siguienteSeguro } from "@/shared/lib/auth/segundo-factor";

export default function VerificarAccesoPage() {
  return (
    <Suspense fallback={null}>
      <VerificarAccesoInner />
    </Suspense>
  );
}

function VerificarAccesoInner() {
  const router = useRouter();
  const search = useSearchParams();
  const next = siguienteSeguro(search.get("next"));
  const [factorId, setFactorId] = useState<string | null>(null);
  const [codigo, setCodigo] = useState("");
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    void (async () => {
      const supabase = createClient();
      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal?.currentLevel === "aal2" || aal?.nextLevel !== "aal2") {
        // Ya verificado o sin segundo factor: nada que hacer aquí.
        router.replace(next as never);
        return;
      }
      const { data } = await supabase.auth.mfa.listFactors();
      const f = (data?.totp ?? []).find((x) => x.status === "verified");
      setFactorId(f?.id ?? null);
    })();
  }, [router, next]);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    const limpio = codigo.replace(/\s/g, "");
    if (!factorId || !/^\d{6}$/.test(limpio)) {
      notify.warning("Escribe los 6 números que muestra la app");
      return;
    }
    setEnviando(true);
    const supabase = createClient();
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: limpio });
    setEnviando(false);
    if (error) {
      notify.error("El código no es correcto", "Escribe el código que salga ahora en la app.");
      return;
    }
    router.replace(next as never);
    router.refresh();
  }

  async function salir() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.replace("/login");
  }

  return (
    <div className="marco-px marco-pt marco-pb [--marco-pad:1rem] flex min-h-dvh items-center justify-center bg-muted/30">
      <form onSubmit={enviar} className="w-full max-w-md space-y-5 rounded-lg border bg-card p-8 shadow-sm">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold">Código de verificación</h1>
          <p className="text-sm text-muted-foreground">
            Abre tu app de autenticación y escribe el código de 6 números.
          </p>
        </div>
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          maxLength={7}
          value={codigo}
          onChange={(e) => setCodigo(e.target.value)}
          placeholder="123456"
          className="h-12 w-full rounded-md border bg-background px-3 text-center text-xl tracking-widest"
        />
        <button
          type="submit"
          disabled={enviando || !factorId}
          className="inline-flex h-12 w-full items-center justify-center rounded-md bg-primary text-base font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          {enviando ? "Comprobando…" : "Entrar"}
        </button>
        <button type="button" onClick={salir} className="w-full text-center text-sm text-muted-foreground underline">
          Salir y entrar con otra cuenta
        </button>
        <p className="text-center text-xs text-muted-foreground">
          ¿Has perdido el móvil? Pide a soporte de HidroManager que te quite la verificación en dos pasos.
        </p>
      </form>
    </div>
  );
}
