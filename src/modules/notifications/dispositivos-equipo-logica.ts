/**
 * Quién del equipo tiene los avisos push activos (C2, 2026-12-04). Lógica
 * pura: junta perfiles, roles, tokens nativos y suscripciones web.
 */

export type PlataformaAviso = "ios" | "android" | "web";

export interface PerfilEquipo {
  user_id: string;
  full_name: string | null;
  email?: string | null;
  status: string | null;
}

export interface RolEquipo {
  user_id: string;
  role_key: string;
}

export interface TokenNativo {
  user_id: string;
  platform: string;
  app_version: string | null;
  last_seen_at: string | null;
  created_at: string | null;
}

export interface SuscripcionWeb {
  user_id: string;
  user_agent: string | null;
  last_used_at: string | null;
  created_at: string | null;
}

export interface DispositivoEquipo {
  plataforma: PlataformaAviso;
  /** Versión de la app (nativo) o navegador aproximado (web). */
  detalle: string | null;
  ultimo: string | null;
}

export interface FilaEquipoAvisos {
  user_id: string;
  nombre: string;
  roles: string[];
  dispositivos: DispositivoEquipo[];
  plataformas: PlataformaAviso[];
  /** Último registro de cualquiera de sus dispositivos. */
  ultimoRegistro: string | null;
}

function masReciente(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(b) > Date.parse(a) ? b : a;
}

/** Navegador aproximado a partir del User-Agent (solo para enseñarlo). */
export function navegadorDe(ua: string | null): string | null {
  if (!ua) return null;
  const so = /iPhone|iPad|iPod/i.test(ua)
    ? "iPhone/iPad"
    : /Android/i.test(ua)
      ? "Android"
      : /Windows/i.test(ua)
        ? "Windows"
        : /Mac OS X|Macintosh/i.test(ua)
          ? "Mac"
          : /Linux/i.test(ua)
            ? "Linux"
            : null;
  const nav = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\/|CriOS\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : null;
  const partes = [nav, so].filter(Boolean);
  return partes.length ? partes.join(" · ") : null;
}

const ORDEN_PLATAFORMA: Record<PlataformaAviso, number> = { ios: 0, android: 1, web: 2 };

/**
 * Una fila por usuario activo de la empresa. Primero quien tiene algún
 * dispositivo (el más reciente arriba); después el resto por nombre.
 */
export function construirFilasEquipo(input: {
  perfiles: PerfilEquipo[];
  roles: RolEquipo[];
  tokens: TokenNativo[];
  suscripciones: SuscripcionWeb[];
}): FilaEquipoAvisos[] {
  const rolesDe = new Map<string, string[]>();
  for (const r of input.roles) {
    const lista = rolesDe.get(r.user_id) ?? [];
    if (!lista.includes(r.role_key)) lista.push(r.role_key);
    rolesDe.set(r.user_id, lista);
  }

  const dispositivosDe = new Map<string, DispositivoEquipo[]>();
  const anadir = (userId: string, d: DispositivoEquipo) => {
    dispositivosDe.set(userId, [...(dispositivosDe.get(userId) ?? []), d]);
  };
  for (const t of input.tokens) {
    const plataforma: PlataformaAviso | null =
      t.platform === "ios" ? "ios" : t.platform === "android" ? "android" : null;
    if (!plataforma) continue;
    anadir(t.user_id, {
      plataforma,
      detalle: t.app_version ? `App ${t.app_version}` : null,
      ultimo: masReciente(t.created_at, t.last_seen_at),
    });
  }
  for (const s of input.suscripciones) {
    anadir(s.user_id, {
      plataforma: "web",
      detalle: navegadorDe(s.user_agent),
      ultimo: masReciente(s.created_at, s.last_used_at),
    });
  }

  const filas: FilaEquipoAvisos[] = input.perfiles
    .filter((p) => p.status !== "suspended" && p.status !== "inactive")
    .map((p) => {
      const dispositivos = (dispositivosDe.get(p.user_id) ?? []).sort(
        (a, b) => Date.parse(b.ultimo ?? "") - Date.parse(a.ultimo ?? "") || 0,
      );
      const plataformas = Array.from(new Set(dispositivos.map((d) => d.plataforma))).sort(
        (a, b) => ORDEN_PLATAFORMA[a] - ORDEN_PLATAFORMA[b],
      );
      const ultimoRegistro = dispositivos.reduce<string | null>((m, d) => masReciente(m, d.ultimo), null);
      return {
        user_id: p.user_id,
        nombre: p.full_name?.trim() || p.email?.trim() || "Sin nombre",
        roles: rolesDe.get(p.user_id) ?? [],
        dispositivos,
        plataformas,
        ultimoRegistro,
      };
    });

  return filas.sort((a, b) => {
    const ca = a.dispositivos.length > 0 ? 0 : 1;
    const cb = b.dispositivos.length > 0 ? 0 : 1;
    if (ca !== cb) return ca - cb;
    if (ca === 0) {
      const dif = Date.parse(b.ultimoRegistro ?? "") - Date.parse(a.ultimoRegistro ?? "");
      if (dif) return dif;
    }
    return a.nombre.localeCompare(b.nombre, "es");
  });
}
