"use client";

import type { Dispatch, SetStateAction } from "react";
import { CheckCircle2, Clock, CreditCard, Info, Landmark } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { TarjetaAsistente } from "./columna-derecha";
import { BotonTipo, CLASE_CAMPO, Campo, alIntro } from "./campos";
import type { RefsPaso3 } from "./use-paso-pago";
import {
  avisoIban,
  estadoIban,
  ibanAgrupado,
  ibanVisible,
  type CampoPago,
  type CuentaPago,
  type EstadoPago,
} from "./paso-pago";

/**
 * Paso 3 «Datos de pago»: la cuenta del cliente. Si ya tiene una, se enseña
 * (enmascarada) y se elige usarla o cambiarla; cambiarla añade una cuenta
 * nueva como principal, igual que «Añadir IBAN» en la ficha.
 */
export function PasoPago({
  cuenta,
  totalCuentas,
  obligatorio,
  estado,
  setEstado,
  errorDe,
  refs,
}: {
  cuenta: CuentaPago | null;
  totalCuentas: number;
  obligatorio: boolean;
  estado: EstadoPago;
  setEstado: Dispatch<SetStateAction<EstadoPago>>;
  errorDe: (c: CampoPago) => string | null;
  refs: RefsPaso3;
}) {
  const nueva = !cuenta || estado.uso === "nueva";
  const errIban = errorDe("iban");
  const errTitular = errorDe("titular");
  const valido = estadoIban(estado.iban).state === "valid";

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2 rounded-2xl border border-border bg-muted/40 p-4 text-[15px] text-foreground">
        <Info aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
        <p className="min-w-0">
          {obligatorio
            ? "Con cuotas hace falta el IBAN para firmar. Si el cliente no lo tiene a mano, escribe ES00 y queda pendiente."
            : "Venta al contado: el IBAN no es obligatorio. Puedes seguir sin él o dejarlo apuntado."}{" "}
          El mandato SEPA lo firma el cliente en el paso siguiente.
        </p>
      </div>

      {cuenta && (
        <TarjetaAsistente titulo="Cuenta del cliente">
          <div
            className={cn(
              "flex items-start gap-3 rounded-xl border p-4",
              cuenta.pendiente ? "border-amber-500 bg-amber-500/10" : "border-border bg-background",
            )}
          >
            <Landmark aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="break-all font-mono text-[17px] font-medium tabular-nums text-foreground">
                {ibanVisible(cuenta.iban, cuenta.pendiente)}
              </p>
              {cuenta.titular && <p className="mt-1 text-[15px] text-foreground">Titular: {cuenta.titular}</p>}
              {cuenta.banco && <p className="text-[15px] text-muted-foreground">{cuenta.banco}</p>}
              {cuenta.pendiente && (
                <p className="mt-2 flex items-center gap-1.5 text-sm font-medium text-amber-700 dark:text-amber-400">
                  <Clock aria-hidden className="h-4 w-4 shrink-0" />
                  IBAN pendiente: hay que completarlo antes de la firma.
                </p>
              )}
            </div>
          </div>
          {totalCuentas > 1 && (
            <p className="mt-2 text-sm text-muted-foreground">
              Es la principal de {totalCuentas} cuentas. Las demás se ven en la ficha del cliente.
            </p>
          )}
          <div role="radiogroup" aria-label="Cuenta para los cobros" className="mt-3 grid grid-cols-2 gap-2">
            <BotonTipo
              marcado={estado.uso === "existente"}
              onClick={() => setEstado((e) => ({ ...e, uso: "existente" }))}
              icono={<CheckCircle2 aria-hidden className="hidden h-5 w-5 shrink-0 sm:block" />}
            >
              Usar esta cuenta
            </BotonTipo>
            <BotonTipo
              marcado={estado.uso === "nueva"}
              onClick={() => {
                setEstado((e) => ({ ...e, uso: "nueva" }));
                requestAnimationFrame(() => refs.iban.current?.focus());
              }}
              icono={<CreditCard aria-hidden className="hidden h-5 w-5 shrink-0 sm:block" />}
            >
              Cambiar cuenta
            </BotonTipo>
          </div>
        </TarjetaAsistente>
      )}

      {nueva && (
        <TarjetaAsistente titulo={cuenta ? "Cuenta nueva" : "Cuenta bancaria"}>
          <div className="space-y-4">
            <Campo
              id="pp-iban"
              etiqueta="IBAN"
              opcional={!obligatorio && !cuenta}
              error={errIban}
              aviso={errIban ? null : avisoIban(estado.iban)}
            >
              <input
                id="pp-iban"
                ref={refs.iban}
                value={ibanAgrupado(estado.iban)}
                onChange={(e) => setEstado((s) => ({ ...s, iban: e.target.value }))}
                onKeyDown={alIntro(() => refs.titular.current?.focus())}
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                maxLength={42}
                placeholder="ES12 3456 7890 1234 5678 9012"
                aria-invalid={Boolean(errIban) || undefined}
                aria-describedby={errIban ? "pp-iban-error" : undefined}
                className={cn(CLASE_CAMPO, "px-3 tabular-nums sm:px-4")}
              />
              {errIban && avisoIban(estado.iban) && (
                <p className="text-sm text-foreground">{avisoIban(estado.iban)}</p>
              )}
              {valido && !errIban && (
                <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                  <CheckCircle2 aria-hidden className="h-4 w-4 shrink-0 text-success" />
                  IBAN correcto
                </p>
              )}
            </Campo>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Campo id="pp-titular" etiqueta="Titular de la cuenta" error={errTitular}>
                <input
                  id="pp-titular"
                  ref={refs.titular}
                  value={estado.titular}
                  onChange={(e) => setEstado((s) => ({ ...s, titular: e.target.value }))}
                  onKeyDown={alIntro(() => document.getElementById("pp-banco")?.focus())}
                  autoCapitalize="words"
                  autoComplete="off"
                  enterKeyHint="next"
                  aria-invalid={Boolean(errTitular) || undefined}
                  aria-describedby={errTitular ? "pp-titular-error" : "pp-titular-ayuda"}
                  className={CLASE_CAMPO}
                />
                {!errTitular && (
                  <p id="pp-titular-ayuda" className="text-sm text-muted-foreground">
                    Puede ser otra persona o empresa distinta del cliente.
                  </p>
                )}
              </Campo>
              <Campo id="pp-banco" etiqueta="Banco" opcional>
                <input
                  id="pp-banco"
                  value={estado.banco}
                  onChange={(e) => setEstado((s) => ({ ...s, banco: e.target.value }))}
                  autoCapitalize="words"
                  autoComplete="off"
                  enterKeyHint="done"
                  placeholder="Santander, BBVA…"
                  className={CLASE_CAMPO}
                />
              </Campo>
            </div>

            {cuenta && (
              <p className="text-sm text-muted-foreground">
                Al pulsar «Siguiente» la cuenta nueva pasa a ser la principal. La anterior sigue en la ficha.
              </p>
            )}
          </div>
        </TarjetaAsistente>
      )}
    </div>
  );
}
