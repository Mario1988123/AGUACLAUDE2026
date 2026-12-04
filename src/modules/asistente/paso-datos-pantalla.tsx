"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import { Building2, Briefcase, User } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { DedupeWarning } from "@/shared/components/dedupe-warning";
import { useDedupe } from "@/shared/hooks/use-dedupe";
import { KIND_LABEL } from "@/modules/addresses/schemas";
import { BloqueDireccion, type BloqueDireccionRef } from "./bloque-direccion";
import { NuevaDireccionEntrega } from "./nueva-direccion-entrega";
import { BotonTipo, CLASE_CAMPO, Campo, CampoTelefono, alIntro } from "./campos";
import { TarjetaAsistente } from "./columna-derecha";
import { TIPOS_DIRECCION, type CampoPaso1, type DireccionForm, type FormPaso1 } from "./paso-datos";
import { avisoDocumento, partyDeTipo, textoDocumento, type TipoCliente } from "./que-falta";

export type RefsPaso1 = {
  nombre: RefObject<HTMLInputElement | null>;
  telefono: RefObject<HTMLInputElement | null>;
  telefono2: RefObject<HTMLInputElement | null>;
  email: RefObject<HTMLInputElement | null>;
  documento: RefObject<HTMLInputElement | null>;
  principal: RefObject<BloqueDireccionRef | null>;
  fiscal: RefObject<BloqueDireccionRef | null>;
};

const TIPOS: Array<{ tipo: TipoCliente; texto: string; icono: typeof User }> = [
  { tipo: "particular", texto: "Particular", icono: User },
  { tipo: "autonomo", texto: "Autónomo", icono: Briefcase },
  { tipo: "empresa", texto: "Empresa", icono: Building2 },
];

/**
 * Paso 1 «Datos» (fase 4): tarjetas del prototipo de Mario con los campos
 * que existen en el CRM (customers + addresses). Sin «Isla» ni importes.
 */
export function PasoDatos({
  form,
  setForm,
  errorDe,
  refs,
  customerId,
  otrasDirecciones,
  multiDireccion = false,
}: {
  form: FormPaso1;
  setForm: Dispatch<SetStateAction<FormPaso1>>;
  errorDe: (c: CampoPaso1) => string | null;
  refs: RefsPaso1;
  /** null = alta nueva: el tipo de cliente se puede elegir. */
  customerId: string | null;
  otrasDirecciones: number;
  /** Fase 14 (B.3.5): con el interruptor y el cliente creado, se puede añadir otra dirección de entrega. */
  multiDireccion?: boolean;
}) {
  const set = <K extends keyof FormPaso1>(k: K, v: FormPaso1[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setDir = (k: "direccion" | "fiscal") => (p: Partial<DireccionForm>) =>
    setForm((f) => ({ ...f, [k]: { ...f[k], ...p } }));

  const empresa = form.tipo === "empresa";
  const doc = textoDocumento(form.tipo);
  const dedupe = useDedupe({
    tax_id: form.taxId,
    email: form.email,
    phone: form.telefono,
    exclude: customerId ? { entity: "customer", id: customerId } : undefined,
  });

  // Tipos de la dirección de instalación: los de 17.3 y, si la guardada
  // tiene otro (p. ej. «Instalación» de datos antiguos), ese también.
  const tiposDir = TIPOS_DIRECCION.some((t) => t.kind === form.direccion.kind)
    ? TIPOS_DIRECCION
    : [...TIPOS_DIRECCION, { kind: form.direccion.kind, texto: KIND_LABEL[form.direccion.kind] }];

  return (
    <>
      <TarjetaAsistente titulo="Tipo de cliente">
        {customerId ? (
          <p className="mb-4 text-[17px] font-medium text-foreground">
            {TIPOS.find((t) => t.tipo === form.tipo)?.texto}
            <span className="block text-sm font-normal text-muted-foreground">
              Para cambiarlo, desde la ficha del cliente («Convertir»).
            </span>
          </p>
        ) : (
          <div role="radiogroup" aria-label="Tipo de cliente" className="mb-4 grid grid-cols-3 gap-2">
            {TIPOS.map(({ tipo, texto, icono: Icono }) => (
              <BotonTipo
                key={tipo}
                marcado={form.tipo === tipo}
                onClick={() => set("tipo", tipo)}
                icono={<Icono aria-hidden className="hidden h-5 w-5 shrink-0 min-[400px]:block" />}
                className="px-2"
              >
                {texto}
              </BotonTipo>
            ))}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          {empresa ? (
            <>
              <Campo id="pd-razon" etiqueta="Razón social" error={errorDe("nombre")}>
                <input
                  id="pd-razon"
                  ref={refs.nombre}
                  value={form.razonSocial}
                  onChange={(e) => set("razonSocial", e.target.value)}
                  onKeyDown={alIntro(() => refs.documento.current?.focus())}
                  autoComplete="organization"
                  autoCapitalize="words"
                  enterKeyHint="next"
                  aria-invalid={Boolean(errorDe("nombre")) || undefined}
                  aria-describedby={errorDe("nombre") ? "pd-razon-error" : undefined}
                  className={CLASE_CAMPO}
                />
              </Campo>
              <Campo id="pd-comercial" etiqueta="Nombre comercial" opcional>
                <input
                  id="pd-comercial"
                  value={form.nombreComercial}
                  onChange={(e) => set("nombreComercial", e.target.value)}
                  autoCapitalize="words"
                  className={CLASE_CAMPO}
                />
              </Campo>
            </>
          ) : (
            <>
              <Campo id="pd-nombre" etiqueta="Nombre" error={errorDe("nombre")}>
                <input
                  id="pd-nombre"
                  ref={refs.nombre}
                  value={form.nombre}
                  onChange={(e) => set("nombre", e.target.value)}
                  autoComplete="given-name"
                  autoCapitalize="words"
                  enterKeyHint="next"
                  aria-invalid={Boolean(errorDe("nombre")) || undefined}
                  aria-describedby={errorDe("nombre") ? "pd-nombre-error" : undefined}
                  className={CLASE_CAMPO}
                />
              </Campo>
              <Campo id="pd-apellidos" etiqueta="Apellidos" opcional>
                <input
                  id="pd-apellidos"
                  value={form.apellidos}
                  onChange={(e) => set("apellidos", e.target.value)}
                  onKeyDown={alIntro(() => refs.documento.current?.focus())}
                  autoComplete="family-name"
                  autoCapitalize="words"
                  enterKeyHint="next"
                  className={CLASE_CAMPO}
                />
              </Campo>
            </>
          )}
          <Campo id="pd-documento" etiqueta={doc} aviso={avisoDocumento(form.tipo, form.taxId)}>
            <input
              id="pd-documento"
              ref={refs.documento}
              value={form.taxId}
              onChange={(e) => set("taxId", e.target.value.toUpperCase())}
              onKeyDown={alIntro(() => refs.email.current?.focus())}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="next"
              placeholder={empresa ? "B00000000" : "00000000X"}
              aria-describedby={avisoDocumento(form.tipo, form.taxId) ? "pd-documento-aviso" : undefined}
              className={cn(CLASE_CAMPO, "uppercase tabular-nums")}
            />
          </Campo>
          <Campo id="pd-email" etiqueta="Email (para enviar el contrato)" error={errorDe("email")}>
            <input
              id="pd-email"
              ref={refs.email}
              type="email"
              value={form.email}
              onChange={(e) => set("email", e.target.value)}
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="next"
              placeholder="cliente@correo.com"
              aria-invalid={Boolean(errorDe("email")) || undefined}
              aria-describedby={errorDe("email") ? "pd-email-error" : undefined}
              className={CLASE_CAMPO}
            />
          </Campo>
          {empresa && (
            <>
              <Campo id="pd-contacto" etiqueta="Persona de contacto" opcional>
                <input
                  id="pd-contacto"
                  value={form.nombre}
                  onChange={(e) => set("nombre", e.target.value)}
                  autoComplete="given-name"
                  autoCapitalize="words"
                  className={CLASE_CAMPO}
                />
              </Campo>
              <Campo id="pd-contacto-apellidos" etiqueta="Apellidos del contacto" opcional>
                <input
                  id="pd-contacto-apellidos"
                  value={form.apellidos}
                  onChange={(e) => set("apellidos", e.target.value)}
                  autoComplete="family-name"
                  autoCapitalize="words"
                  className={CLASE_CAMPO}
                />
              </Campo>
            </>
          )}
        </div>
      </TarjetaAsistente>

      <TarjetaAsistente titulo="Dirección de instalación">
        <div role="radiogroup" aria-label="Tipo de dirección" className="mb-4 flex flex-wrap gap-2">
          {tiposDir.map((t) => (
            <BotonTipo
              key={t.kind}
              marcado={form.direccion.kind === t.kind}
              onClick={() => setDir("direccion")({ kind: t.kind })}
              className="flex-1 basis-[6.5rem] px-3"
            >
              {t.texto}
            </BotonTipo>
          ))}
        </div>
        <Campo
          id="pd-dir-nombre"
          etiqueta="Nombre de la dirección"
          opcional
          className="mb-4"
        >
          <input
            id="pd-dir-nombre"
            value={form.direccion.label}
            onChange={(e) => setDir("direccion")({ label: e.target.value })}
            autoCapitalize="sentences"
            placeholder="P. ej. Oficina 2"
            className={CLASE_CAMPO}
          />
        </Campo>
        <BloqueDireccion
          ref={refs.principal}
          idBase="pd-dir"
          valor={form.direccion}
          onCambio={setDir("direccion")}
          errores={{ calle: errorDe("calle"), cp: errorDe("cp"), poblacion: errorDe("poblacion") }}
        />
        <label className="mt-4 flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border border-border px-3 text-base font-medium text-foreground">
          <input
            type="checkbox"
            checked={form.fiscalMisma}
            onChange={(e) => set("fiscalMisma", e.target.checked)}
            className="h-6 w-6 shrink-0 rounded accent-[hsl(var(--primary))]"
          />
          La dirección fiscal es la misma
        </label>
        {form.fiscalMisma && form.fiscal.id && (
          <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">
            La dirección fiscal que tenía guardada se quitará al pulsar «Siguiente».
          </p>
        )}
        {otrasDirecciones > 0 && (
          <p className="mt-3 text-sm text-muted-foreground">
            {otrasDirecciones === 1
              ? "Este cliente tiene 1 dirección más: se gestiona en su ficha."
              : `Este cliente tiene ${otrasDirecciones} direcciones más: se gestionan en su ficha.`}
          </p>
        )}
        {multiDireccion && customerId && <NuevaDireccionEntrega customerId={customerId} />}
      </TarjetaAsistente>

      {!form.fiscalMisma && (
        <TarjetaAsistente titulo="Dirección fiscal">
          <BloqueDireccion
            ref={refs.fiscal}
            idBase="pd-fiscal"
            valor={form.fiscal}
            onCambio={setDir("fiscal")}
            errores={{
              calle: errorDe("fiscal_calle"),
              cp: errorDe("fiscal_cp"),
              poblacion: errorDe("fiscal_poblacion"),
            }}
          />
        </TarjetaAsistente>
      )}

      <TarjetaAsistente titulo="Teléfonos">
        <div className="grid gap-4 sm:grid-cols-2">
          <Campo id="pd-telefono" etiqueta="Teléfono 1 (WhatsApp)" error={errorDe("telefono")}>
            <CampoTelefono
              id="pd-telefono"
              ref={refs.telefono}
              valor={form.telefono}
              onCambio={(v) => set("telefono", v)}
              invalido={Boolean(errorDe("telefono"))}
              describedBy={errorDe("telefono") ? "pd-telefono-error" : undefined}
              onIntro={() => refs.telefono2.current?.focus()}
            />
          </Campo>
          <Campo id="pd-telefono2" etiqueta="Teléfono 2" opcional error={errorDe("telefono2")}>
            <CampoTelefono
              id="pd-telefono2"
              ref={refs.telefono2}
              valor={form.telefono2}
              onCambio={(v) => set("telefono2", v)}
              invalido={Boolean(errorDe("telefono2"))}
              describedBy={errorDe("telefono2") ? "pd-telefono2-error" : undefined}
            />
          </Campo>
        </div>
        {dedupe.length > 0 && (
          <div className="mt-4">
            <DedupeWarning
              matches={dedupe}
              partyKind={partyDeTipo(form.tipo).party_kind}
              contacto={{ tax_id: form.taxId, email: form.email, phone: form.telefono }}
            />
          </div>
        )}
      </TarjetaAsistente>
    </>
  );
}
