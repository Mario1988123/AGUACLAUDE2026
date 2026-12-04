import type { Metadata } from "next";
import { PaginaNoEncontrada } from "@/shared/components/pagina-no-encontrada";

export const metadata: Metadata = { title: "Página no encontrada" };

/**
 * 404 de la raíz (C1, 2026-12-04): rutas que no existen fuera del CRM. Sin
 * buscador: aquí puede llegar alguien sin sesión (el buscador le mandaría al login).
 */
export default function NoEncontrado() {
  return (
    <main className="min-h-dvh bg-background">
      <PaginaNoEncontrada conBuscador={false} />
    </main>
  );
}
