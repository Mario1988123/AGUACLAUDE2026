"use client";

/** Cambio de contraseña pidiendo la actual (auditoría 2026-12-03, I6). */

import { useState, useTransition } from "react";
import { notify } from "@/shared/hooks/use-toast";
import { PasswordInput } from "@/shared/components/password-input";
import { Button } from "@/shared/ui/button";
import { MIN_PASSWORD_LENGTH } from "@/shared/lib/auth/auth-error-es";
import { cambiarContrasenaAction } from "./password-actions";

export function CambiarContrasenaForm() {
  const [actual, setActual] = useState("");
  const [nueva, setNueva] = useState("");
  const [repetida, setRepetida] = useState("");
  const [pendiente, startTransition] = useTransition();

  function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (nueva.length < MIN_PASSWORD_LENGTH) {
      notify.warning(`La contraseña nueva debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres`);
      return;
    }
    if (nueva !== repetida) {
      notify.warning("Las contraseñas nuevas no coinciden");
      return;
    }
    startTransition(async () => {
      const r = await cambiarContrasenaAction({ actual, nueva });
      if (!r.ok) {
        notify.error("No se pudo cambiar la contraseña", r.error);
        return;
      }
      notify.success("Contraseña cambiada", "Se han cerrado tus sesiones en otros dispositivos.");
      setActual("");
      setNueva("");
      setRepetida("");
    });
  }

  return (
    <form onSubmit={guardar} className="space-y-3">
      <PasswordInput
        required
        value={actual}
        onChange={(e) => setActual(e.target.value)}
        placeholder="Contraseña actual"
        autoComplete="current-password"
      />
      <PasswordInput
        required
        value={nueva}
        onChange={(e) => setNueva(e.target.value)}
        placeholder="Contraseña nueva"
        autoComplete="new-password"
      />
      <PasswordInput
        required
        value={repetida}
        onChange={(e) => setRepetida(e.target.value)}
        placeholder="Repite la contraseña nueva"
        autoComplete="new-password"
      />
      <Button type="submit" disabled={pendiente}>
        {pendiente ? "Guardando…" : "Cambiar contraseña"}
      </Button>
    </form>
  );
}
