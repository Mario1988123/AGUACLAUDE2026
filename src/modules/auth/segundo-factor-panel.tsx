"use client";

/**
 * Alta y baja del segundo factor (código de una app de autenticación, TOTP).
 * Auditoría 2026-12-03, I6. Va en Mi perfil y en /segundo-factor (alta
 * obligatoria del superadmin, si se activa).
 *
 * Todo pasa por Supabase Auth desde el navegador: el secreto nunca toca
 * nuestro servidor ni la base de datos de la app.
 */

import { useCallback, useEffect, useState } from "react";
import { ShieldCheck, ShieldOff } from "lucide-react";
import { createClient } from "@/shared/lib/supabase/client";
import { notify } from "@/shared/hooks/use-toast";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

type Factor = { id: string; status: string; friendly_name?: string | null; created_at?: string };
type Alta = { factorId: string; qr: string; secreto: string };

function qrComoImagen(qr: string): string {
  return qr.startsWith("data:") ? qr : `data:image/svg+xml;utf8,${encodeURIComponent(qr)}`;
}

export function SegundoFactorPanel({ alActivar }: { alActivar?: () => void }) {
  const [cargando, setCargando] = useState(true);
  const [factores, setFactores] = useState<Factor[]>([]);
  const [alta, setAlta] = useState<Alta | null>(null);
  const [codigo, setCodigo] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(async () => {
    setCargando(true);
    const supabase = createClient();
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (error) notify.error("No se pudo leer la verificación en dos pasos", error.message);
    setFactores(((data?.totp ?? []) as Factor[]).filter((f) => f.status === "verified"));
    setCargando(false);
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function empezarAlta() {
    setOcupado(true);
    const supabase = createClient();
    // Un alta a medias (se cerró la ventana sin poner el código) bloquea la
    // siguiente: se quita antes de empezar.
    const { data: todos } = await supabase.auth.mfa.listFactors();
    for (const f of (todos?.all ?? []) as Factor[]) {
      if (f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
    }
    const { data, error } = await supabase.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: `App de autenticación ${new Date().toLocaleDateString("es-ES")}`,
    });
    setOcupado(false);
    if (error || !data) {
      notify.error("No se pudo empezar el alta", error?.message);
      return;
    }
    setAlta({ factorId: data.id, qr: qrComoImagen(data.totp.qr_code), secreto: data.totp.secret });
    setCodigo("");
  }

  async function confirmarAlta() {
    if (!alta) return;
    const limpio = codigo.replace(/\s/g, "");
    if (!/^\d{6}$/.test(limpio)) {
      notify.warning("Escribe los 6 números que muestra la app");
      return;
    }
    setOcupado(true);
    const supabase = createClient();
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: alta.factorId, code: limpio });
    setOcupado(false);
    if (error) {
      notify.error("El código no es correcto", "Comprueba la hora del móvil y escribe el código que salga ahora.");
      return;
    }
    notify.success("Verificación en dos pasos activada");
    setAlta(null);
    await cargar();
    alActivar?.();
  }

  async function cancelarAlta() {
    if (!alta) return;
    const supabase = createClient();
    await supabase.auth.mfa.unenroll({ factorId: alta.factorId });
    setAlta(null);
  }

  async function desactivar(factorId: string) {
    if (!window.confirm("¿Quitar la verificación en dos pasos? Volverás a entrar solo con la contraseña.")) return;
    setOcupado(true);
    const supabase = createClient();
    const { error } = await supabase.auth.mfa.unenroll({ factorId });
    setOcupado(false);
    if (error) {
      notify.error("No se pudo quitar", error.message);
      return;
    }
    notify.success("Verificación en dos pasos desactivada");
    await cargar();
  }

  if (cargando) return <p className="text-sm text-muted-foreground">Cargando…</p>;

  if (alta) {
    return (
      <div className="space-y-3 text-sm">
        <p>
          1. Abre tu app de autenticación (Google Authenticator, Microsoft Authenticator, 1Password…) y escanea este
          código.
        </p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={alta.qr} alt="Código QR para la app de autenticación" className="h-44 w-44 rounded border bg-white p-2" />
        <p className="text-xs text-muted-foreground">
          Si no puedes escanearlo, escribe esta clave en la app:{" "}
          <code className="break-all rounded bg-muted px-1">{alta.secreto}</code>
        </p>
        <p>2. Escribe el código de 6 números que te da la app.</p>
        <Input
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          value={codigo}
          onChange={(e) => setCodigo(e.target.value)}
          placeholder="123456"
          className="max-w-40 text-center text-lg tracking-widest"
        />
        <div className="flex flex-wrap gap-2">
          <Button onClick={confirmarAlta} disabled={ocupado}>
            {ocupado ? "Comprobando…" : "Activar"}
          </Button>
          <Button variant="outline" onClick={cancelarAlta} disabled={ocupado}>
            Cancelar
          </Button>
        </div>
      </div>
    );
  }

  if (factores.length > 0) {
    return (
      <div className="space-y-3 text-sm">
        <p className="flex items-center gap-2 font-medium text-emerald-700">
          <ShieldCheck className="h-4 w-4" /> Activada: al entrar se te pedirá el código de la app.
        </p>
        {factores.map((f) => (
          <div key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2">
            <span>{f.friendly_name || "App de autenticación"}</span>
            <Button variant="outline" size="sm" onClick={() => desactivar(f.id)} disabled={ocupado}>
              <ShieldOff className="h-4 w-4" /> Quitar
            </Button>
          </div>
        ))}
        <p className="text-xs text-muted-foreground">
          Si cambias de móvil, quítala aquí antes y vuelve a activarla en el nuevo. Sin el móvil no podrás entrar.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted-foreground">
        Además de la contraseña, al entrar se te pedirá un código de 6 números de una app del móvil. Así, aunque
        alguien conozca tu contraseña, no puede entrar.
      </p>
      <Button onClick={empezarAlta} disabled={ocupado}>
        <ShieldCheck className="h-4 w-4" /> Activar verificación en dos pasos
      </Button>
    </div>
  );
}
