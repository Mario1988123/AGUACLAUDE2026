"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Home, Search } from "lucide-react";

/**
 * 404 útil (investigación 2026-12-03, C1). Lo usan el not-found del CRM y el de
 * la raíz. No dice si el registro existe: «no existe o no tienes acceso» es a
 * propósito (no se revela nada a quien no puede verlo).
 */
export function PaginaNoEncontrada({ conBuscador }: { conBuscador: boolean }) {
  const router = useRouter();
  return (
    <div className="mx-auto flex min-h-[60dvh] w-full max-w-md flex-col justify-center gap-5 px-4 py-10">
      <div className="space-y-2">
        <p className="text-sm font-semibold text-muted-foreground">Error 404</p>
        <h1 className="text-2xl font-extrabold tracking-tight">No existe o no tienes acceso</h1>
        <p className="text-sm text-muted-foreground">
          La página que buscas se ha borrado, el enlace está mal o es de algo que tu usuario no
          puede ver. Si crees que deberías verlo, pídeselo a tu administrador.
        </p>
      </div>

      {conBuscador && (
        <form action="/buscar" method="get" role="search" className="flex gap-2">
          <label htmlFor="buscar-404" className="sr-only">
            Buscar en el CRM
          </label>
          <input
            id="buscar-404"
            name="q"
            type="search"
            minLength={2}
            placeholder="Busca un cliente, lead, contrato…"
            className="h-12 min-w-0 flex-1 rounded-xl border border-input bg-background px-3 text-base"
          />
          <button
            type="submit"
            className="inline-flex h-12 shrink-0 items-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
          >
            <Search className="h-4 w-4" aria-hidden />
            Buscar
          </button>
        </form>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => (window.history.length > 1 ? router.back() : router.push("/"))}
          className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-border px-4 text-sm font-semibold hover:bg-muted"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Volver
        </button>
        <Link
          href="/"
          className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-border px-4 text-sm font-semibold hover:bg-muted"
        >
          <Home className="h-4 w-4" aria-hidden />
          Ir al inicio
        </Link>
      </div>
    </div>
  );
}
