# Plan: domiciliación del pago inicial, varias direcciones y anexo de cambio de equipo

Fecha: 2026-12-02 · Estado: plan, sin código · Ámbito: asistente AS (`src/modules/asistente/`) y lo clásico que toca.

Convenciones:

- **VERIFICADO** = leído en el código o en una migración, con `fichero:línea`.
- **SUPUESTO** = no comprobado; hay que confirmarlo antes de programar.
- **Regla de oro**: lo clásico no cambia de comportamiento. Cada excepción va marcada como **TOCA CLÁSICO**, con su motivo y su commit propio.

---

## 0. Resumen

| Bloque | Qué se hace | Migración | Riesgo principal |
|---|---|---|---|
| A · Domiciliación del pago inicial | Marcar el pago con `method = 'direct_debit'` (ya existe), cerrar tres agujeros de doble cobro que ya hay hoy, y preparar la firma del mandato según el circuito de la empresa | Ninguna para marcar; una opcional para la firma a distancia | Doble cobro (en mano + remesa o GoCardless) |
| B · Varias direcciones | Guardar la elección 17.2, crear una instalación por dirección al firmar, repartir los cobros «al instalar» por equipo | 2 columnas en `contracts`, 1 en `contract_payments`, 1 índice único parcial | Segunda instalación que mueve la fecha de servicio y duplica mantenimientos |
| C · Anexo de cambio de equipo | Tabla nueva de anexos, firma del cliente, PDF, y aplicación en dos fases (antes y después de instalar) | 2 tablas nuevas | Cuota descuadrada con las líneas; ventas y comisiones ya registradas |

**Orden recomendado: A0 → A1–A3 → C1–C2 → B → C3–C4.** Motivos en la sección 5.

Hallazgo que cambia el plan de A: **la remesa SEPA no se puede operar hoy desde el CRM**. `markSepaBatchSentAction` y `cancelSepaBatchAction` no tienen ninguna pantalla que las llame, y mientras haya una remesa abierta el botón devuelve siempre el mismo XML (detalle en A.1.3).

---

## A. Pago inicial por domiciliación

### A.1 Lo que hay hoy

#### A.1.1 El pago y su «marca»

- VERIFICADO: `contract_payments.method` es el enum `app.payment_method`, que **ya incluye `direct_debit`** (`supabase/migrations/20260501121300_contracts.sql:30-32`). `moment` admite `on_signature | on_installation | intermediate | periodic` y `status` `pending | collected_pending_validation | validated | rejected | cancelled` (`:37-49`).
- VERIFICADO: `contract_payments.sepa_batch_id` existe (`20260620100000_sepa_batches.sql:31-32`).
- VERIFICADO: las cuotas mensuales ya nacen con `method: "direct_debit"`, `moment: "periodic"` (`src/modules/invoices/create-core.ts:567-577`).
- VERIFICADO: los pagos iniciales nacen con `transfer` (pago contado, fianza, 1ª cuota, todos `on_signature`) o `cash` (instalación, `on_installation`) (`src/modules/contracts/actions.ts:652-699`).
- VERIFICADO: `collectContractPaymentAction` solo admite `cash | card | bizum | transfer` en el tipo, sin validación en ejecución (`actions.ts:2243-2250`).

**Conclusión: no hace falta columna nueva para marcar.** Un pago inicial domiciliado es `method = 'direct_debit'`, `status = 'pending'`, con su `moment` de siempre.

#### A.1.2 Circuito GoCardless

- VERIFICADO: el cobro es **manual**. Lo lanza el botón «Cobrar por domiciliación» de la ficha del contrato, por cada pago `pending`, si el cliente tiene mandatos GoCardless vivos (`src/app/(tenant)/contratos/[id]/page.tsx:687-696`; `src/modules/gocardless/charge-button.tsx:49-57`). Lo único automático es el reintento de fallidos del cron (`src/modules/gocardless/retry.ts:46-70`).
- VERIFICADO: cobrar es de admin o director comercial (`gocardless/actions.ts:47-53`, `:445`).
- VERIFICADO: `_createPayment` exige el pago `pending` y que no haya otro cobro GoCardless vivo para él (`actions.ts:540-564`), usa clave de idempotencia determinista (`:582-594`, `estados.ts:54-77`) y **no toca el `contract_payment`** hasta el webhook: `confirmed` → `collected_pending_validation`, `paid_out` → `validated`, fallo → `pending` (`webhook-proceso.ts:207-224`).
- VERIFICADO: `_createPayment` inserta **siempre** un `wallet_entry` nuevo (`actions.ts:608-626`), aunque el pago ya tenga el que se crea al firmar (`contracts/actions.ts:1085-1119`). Quedan dos apuntes para el mismo pago. SUPUESTO: su efecto en los totales de `/wallet` (no lo he trazado).
- VERIFICADO, firma del mandato:
  - `createMandateRedirectFlowAction` **no restringe por rol**: basta sesión y GoCardless activo (`actions.ts:137-144`). Devuelve `redirect_url` y guarda el flujo en `gocardless_redirect_flows` (`:233-251`).
  - El panel abre esa URL en una pestaña nueva y dice «Envíalo al cliente para que firme» (`customer-mandates-panel.tsx:85-104`).
  - El callback `/api/gocardless/callback` **no exige sesión**: completa con `session_token` y guarda el mandato (`src/app/api/gocardless/callback/route.ts:18-41`; `actions.ts:258-335`). Después redirige a `return_path`, que solo puede ser una ruta interna (`ruta-retorno.ts`) y por defecto es la ficha del cliente, que pide inicio de sesión.
  - `syncCustomerMandatesAction` recupera flujos que no volvieron por el callback y tampoco restringe por rol (`actions.ts:700-705`).
  - El panel solo sale en la ficha del cliente con GoCardless activo y un contrato de alquiler firmado o activo (`src/app/(tenant)/clientes/[id]/page.tsx:664-676`).
- SUPUESTO: que los «redirect flows» de GoCardless caduquen (creo que a los 30 minutos) y que sean una API antigua frente a «Billing Requests». Confirmar en la documentación de GoCardless antes de apoyarse en enlaces que el cliente abre horas después.

#### A.1.3 Circuito remesa SEPA (XML pain.008)

- VERIFICADO: `generateSepaXmlForPendingDebits` coge **todo** `contract_payment` con `method = 'direct_debit'`, `status = 'pending'`, importe > 0, `sepa_batch_id` nulo y contrato `signed | active | completed`. **No filtra por `moment`** (`src/modules/sepa/sepa-xml.ts:138-150`). Un pago inicial marcado como domiciliado entra solo en la siguiente remesa.
- VERIFICADO: solo lo carga si el deudor tiene mandato `active`, sin cancelar y con `signed_at`; si no, lo omite (`:231-294`). Los omitidos solo se cuentan en el mensaje de error cuando no queda ninguna fila (`:323-329`): con una fila válida, el admin no ve qué se quedó fuera.
- VERIFICADO: solo admin de empresa (`:60-65`); exige `sepa_creditor_id` y `fiscal_iban` (`:86-98`).
- VERIFICADO: si hay una remesa `open`, devuelve su XML y no genera otra (`:100-128`). Bloquea los pagos con `sepa_batch_id` (`:448-455`).
- **VERIFICADO: `markSepaBatchSentAction` y `cancelSepaBatchAction` no se llaman desde ninguna pantalla** (búsqueda en `src` y `movil`: solo aparecen en `sepa-xml.ts`). El único acceso es el enlace «Remesa SEPA» de `/wallet` (`src/app/(tenant)/wallet/page.tsx:131-140`). Consecuencia: tras la primera remesa, queda abierta para siempre, sus pagos siguen `pending` y el botón devuelve el mismo fichero.
- VERIFICADO: toda la remesa sale con `SeqTp = RCUR` (`:393`). SUPUESTO: que el banco lo acepte para un primer cargo (FRST es opcional desde 2016, a confirmar con el banco).
- VERIFICADO, mandato:
  - `createSepaMandateAction` es de admin o director comercial (`src/modules/sepa/mandate-actions.ts:93-97`), exige plan `rental` o `renting` (`:134-139`) y `payment_method_recurring = 'direct_debit'` (`:140-146`).
  - `payment_method_recurring` **solo lo escribe** `updateContractRecurringPaymentMethodAction`, de admin o director (`:358-383`). Ningún alta de contrato lo rellena: nace nulo.
  - `signSepaMandateAction` **no restringe por rol**; guarda la firma dibujada, el lugar y la fecha y pasa el mandato a `active` (`:300-347`). No guarda IP ni dispositivo, aunque existe `signature_ip` (`20260605100000_sepa_mandates.sql`).
  - Un mandato vivo por contrato: índice `sepa_mandates_un_vivo_por_contrato` (`20261110090000_traspaso_equipo_completo.sql:51-52`).
  - **No hay PDF del mandato**: `pdf_document_id` existe pero nada lo escribe. El diálogo de firma enseña solo un resumen del texto legal (`sepa-mandate-panel.tsx:381-387`).
  - El panel solo sale en la ficha del contrato a quien puede asignar financiera y en alquiler (`contratos/[id]/page.tsx:240`).
- **Tadossi no aparece** en código, migraciones ni documentos. SUPUESTO: es el banco o programa al que se sube el XML. Pregunta 1.

#### A.1.4 Cobro en mano y asistente de instalación

- VERIFICADO: `collectContractPaymentAction` no mira `sepa_batch_id` ni cobros GoCardless vivos (`actions.ts:2263-2299`) y sus `update` no llevan condición de estado (`:2316`, `:2414`).
- VERIFICADO: `step3Done` exige que cada pago esté gestionado o sea `on_installation` (`src/modules/installations/installation-wizard.tsx:296-300`). Es una comprobación **solo de pantalla**: `completeInstallation` no mira pagos (`installations/actions.ts:1535-2084`).
- VERIFICADO: la pantalla de instalación carga **todos** los pagos del contrato (`src/app/(tenant)/instalaciones/[id]/page.tsx:190-195`).
- VERIFICADO: `CollectInline` asume uno de los cuatro métodos; con `direct_debit` como método por defecto lo enviaría tal cual (`quick-collect-inline.tsx:24`, `:61-63`, `:73-82`).
- VERIFICADO: el contrato se activa al cerrar la instalación, no al firmar (`installations/actions.ts:1979-1999`). Un mandato pendiente no bloquea la firma ni la activación: coincide con lo que pide Mario.

#### A.1.5 Agujeros de doble cobro que ya existen

1. Cobro en mano de un pago que está en una remesa o con un cargo GoCardless en curso (A.1.4).
2. La remesa no excluye pagos con cargo GoCardless vivo (`sepa-xml.ts:138-150`).
3. GoCardless no excluye pagos ya metidos en una remesa (`gocardless/actions.ts:541-549` solo lee `id, status`).
4. Remesas que no se pueden cerrar ni cancelar (A.1.3).
5. Dos apuntes de wallet por un mismo pago al cobrar por GoCardless (A.1.2).

### A.2 Diseño

#### A.2.1 Qué circuito usa cada empresa

Señales que ya existen (VERIFICADO): `gocardless_settings.enabled` (`gocardless/actions.ts:31-40`) y `company_settings.sepa_creditor_id` + `fiscal_iban`.

Función pura nueva `circuitoDomiciliacion()` en `src/modules/asistente/domiciliacion.ts`:

1. Si existe `company_settings.extra.domiciliacion = 'gocardless' | 'remesa' | 'ninguno'`, manda (mismo `extra` que `vision_apps` y `multi_direccion`, `asistente/ajustes.ts:53-62`; sin migración).
2. Si no: GoCardless activo → `gocardless`; si no, CID e IBAN fiscal → `remesa`; si no → `ninguno`.
3. Con `ninguno`, «Domiciliación» sigue desactivada con el texto «Tu empresa no tiene domiciliación configurada».

Un solo circuito por empresa. El selector va en la misma tarjeta que «Visión apps».

#### A.2.2 Marcar el pago

Acción **nueva** `domiciliarPagoInicialAsistenteAction` en `paso-cobro-actions.ts`, con las mismas comprobaciones que `cobrarPagoInicialAsistenteAction` (`:22-66`):

1. Solo alquiler en la primera versión (pregunta 3).
2. `update contract_payments set method = 'direct_debit'` con condiciones `status = 'pending'` y `sepa_batch_id is null`; si toca 0 filas, error «Este pago ha cambiado, recarga».
3. Mismo método en el `wallet_entry` vivo del pago, si existe.
4. Evento `contract_payment.domiciliado`.
5. Si el contrato tiene `payment_method_recurring` nulo, lo pone a `direct_debit` (solo si es nulo; lo exige el mandato). Es una escritura que hoy solo hace admin o director: decidirlo expresamente.

`moment` no se toca. «Desdomiciliar» es cobrar con otro método, con los guardas de A.2.4.

`paso-cobro.ts`: `DOMICILIACION_INICIAL_ACTIVA` deja de ser constante y pasa a depender del circuito. `entradaCobro` sigue devolviendo `null` para `direct_debit` (`:178`), porque ese camino usa la acción nueva. `porDecidir` deja de contar un pago ya domiciliado.

#### A.2.3 Cómo entra en el cobro

- **Remesa**: sin cambios para entrar (A.1.3). Lo que falta es poder operar las remesas (A0).
- **GoCardless**: sigue siendo manual, con el botón que ya existe. Se añade al admin una lista «Pagos iniciales domiciliados por cobrar» con ese mismo botón. No se automatiza el cargo en la primera versión (pregunta 2).

#### A.2.4 Evitar el doble cobro (fase A0, **TOCA CLÁSICO**, es corrección)

| # | Dónde | Cambio |
|---|---|---|
| 1 | `collectContractPaymentAction` | Rechazar (ahora o posponer) si el pago tiene `sepa_batch_id` o un cobro GoCardless en `ESTADOS_GC_VIVOS`. Mensajes: «Está en una remesa: cancela la remesa antes» / «Hay un cargo de GoCardless en curso». |
| 2 | misma acción | `update` condicional (`status` leído y `sepa_batch_id is null`), comprobando filas tocadas. |
| 3 | `generateSepaXmlForPendingDebits` | Excluir pagos con cobro GoCardless vivo. |
| 4 | `_createPayment` | Rechazar si el pago tiene `sepa_batch_id`. |
| 5 | Pantalla «Remesas» (nueva, admin) | Lista de `sepa_batches` con «Descargar», «Marcar enviada» y «Cancelar» (las dos acciones ya existen), más la lista de omitidos con motivo. |
| 6 | `_createPayment` | Reutilizar el apunte vivo con `findLiveWalletEntryForPayment` (`wallet/entry-for-payment.ts`) en vez de insertar otro. Commit aparte. |
| 7 | `step3Done` y `CollectInline` | Aceptar `method === 'direct_debit'` como gestionado y enseñar «Domiciliado · lo cobra administración» en vez del cobro. Solo afecta a filas domiciliadas. |

Antes del guarda 1 hay que mirar si producción tiene remesas abiertas, porque sus pagos quedarían bloqueados hasta que exista la pantalla 5:

```sql
select company_id, status, count(*), min(generated_at) from sepa_batches group by 1, 2;
select company_id, environment, enabled from gocardless_settings;
select company_id, count(*) from contract_payments
 where sepa_batch_id is not null and status = 'pending' group by 1;
```

#### A.2.5 Preparar la firma del mandato

Tarjeta «Autorización de domiciliación» en el paso 5, visible si algún concepto queda domiciliado. Nunca bloquea «Terminar venta».

**Con remesa** (firma dibujada, como las del paso 4):

1. `createSepaMandateAction` se parte en núcleo + envoltorio (patrón ya usado en `crearContratoDesdePropuesta`). El envoltorio clásico conserva su control de rol y validaciones. **TOCA CLÁSICO** sin cambio de comportamiento, commit propio.
2. Acción nueva `prepararMandatoSepaAsistenteAction`: comprueba acceso, contrato firmado y del cliente, y llama al núcleo. Devuelve UMR, IBAN, deudor y acreedor.
3. La tarjeta enseña referencia del mandato, IBAN, titular, acreedor (CID) y el **texto legal completo**. El cliente firma con el `SignaturePad` que ya existe (`contracts/signature-pad.tsx`). Lugar de firma: la población de la dirección, editable.
4. «Firmar mandato» → `signSepaMandateAction` (ya lo puede llamar un comercial). Guarda fecha, lugar e imagen, que es lo que necesita el XML (`sepa-xml.ts:352-353`).
5. «Lo firma más tarde»: el mandato queda en borrador. La remesa lo omite (VERIFICADO): **sin firma no se cobra**.
6. PDF del mandato (fase A3): generador nuevo `sepa/mandato-pdf.ts` con `pdf-lib`, guardado en `documents` y enlazado en `pdf_document_id`.
7. Firma a distancia (fase A4, opcional): ruta pública `/firmar-mandato/[token]`, copiando el patrón de `/firmar-contrato/[token]` (`contracts/remote-sign-actions.ts:68-144`, `:326`).

**Con GoCardless** (el cliente firma en la página de GoCardless):

1. Acción nueva `prepararMandatoGoCardlessAsistenteAction`, que llama a `createMandateRedirectFlowAction` con `return_path` a una página pública nueva de «gracias». SUPUESTO: hay que añadirla a las rutas públicas del `middleware` (no lo he comprobado).
2. La tarjeta enseña un **código QR** del enlace, «Enviar por WhatsApp» y «Abrir aquí».
3. «Comprobar firma» → `syncCustomerMandatesAction`. Estados visibles: sin enviar, enlace enviado, firmado.
4. Enlace sin usar: se puede generar otro. Con el supuesto de caducidad, pendientes de más de un rato exigen regenerarlo.
5. El IBAN lo teclea el cliente en GoCardless: el CRM no se lo pasa (`actions.ts:217-231`).

#### A.2.6 Qué ve cada uno

- **Comercial** (paso 5, 390 px): por concepto, «Ahora / Al instalar» y las formas de pago; «Domiciliación» activa solo en alquiler y con circuito. Al elegirla: «Se cobrará por el banco cuando el cliente firme la autorización. No entra en tu caja». Debajo, la tarjeta del mandato con su estado. En «Venta terminada»: «1 pago domiciliado · autorización pendiente».
- **Técnico**: el pago sale como «Domiciliado», sin botón de cobrar, y no le bloquea.
- **Admin**: en la ficha del contrato, método «Domiciliación» y estado del mandato (ya lo pintan). Nuevo: «Remesas» (remesa) o «Domiciliados por cobrar» (GoCardless), y «Domiciliados sin autorización firmada» con enlace al contrato.

### A.3 Fases

| Fase | Qué | Hecho cuando |
|---|---|---|
| A0 | Guardas 1–4 y 6, pantalla «Remesas», consultas previas | No se puede cobrar en mano un pago que está en remesa o con cargo vivo; una remesa se marca enviada y se cancela desde pantalla; pruebas unitarias de los guardas |
| A1 | Circuito por empresa, `domiciliarPagoInicialAsistenteAction`, botón activo, guarda 7 | Un pago domiciliado aparece en la siguiente remesa de prueba (o con el botón de GoCardless) y el técnico cierra la instalación sin cobrarlo |
| A2 | Tarjeta del mandato: firma dibujada (remesa) o QR/enlace (GoCardless), y «pendiente» | Mandato `active` con fecha y lugar, o mandato GoCardless guardado; con «pendiente», la remesa lo omite y el admin lo ve en la lista |
| A3 | PDF del mandato y listas del admin | PDF descargable desde el contrato |
| A4 (opcional) | Firma del mandato a distancia; cargo automático en GoCardless | Según respuesta a la pregunta 2 |

Migración (solo A4):

```sql
alter table public.sepa_mandates
  add column if not exists remote_token text,
  add column if not exists remote_token_expires_at timestamptz,
  add column if not exists signature_user_agent text;
create unique index if not exists uniq_sm_remote_token
  on public.sepa_mandates(remote_token) where remote_token is not null;
notify pgrst, 'reload schema';
```

### A.4 Riesgos de dinero

- **Doble cobro**: los cinco de A.1.5; por eso A0 va primero.
- **Devolución bancaria** de una remesa: no hay flujo. Al marcar enviada, los pagos pasan a `collected_pending_validation` (`sepa-xml.ts:509-515`) y el admin valida o rechaza a mano. Se documenta, no se programa.
- **Cancelar un contrato** con un cargo GoCardless en curso: `cancelContractAction` avisa de pagos en remesa (`actions.ts:1879-1903`) pero no mira GoCardless. Añadir el aviso en A0.
- **Caja del comercial**: el apunte de un pago domiciliado queda `pending` y sin `collected_by_user_id`, así que no entra en su caja. Comprobarlo en la prueba manual de A1.
- **Redondeo**: no se parte ningún importe.

---

## B. Varias direcciones (fase 14)

### B.1 Lo que hay hoy

- VERIFICADO: `proposal_items.installation_address_id` existe (`20261201110000_…sql`) y viaja a `contract_items.installation_address_id` con `copiarDireccionesAlContrato` (`proposals/direccion-lineas.ts:127-158`; llamada en `contracts/actions.ts:566-575`). Extras y complementos heredan la del principal (`direccion-lineas.ts:39-47`).
- VERIFICADO: la elección 17.2 es estado de pantalla y no se guarda (`asistente/paso-firma-pantalla.tsx:414-416`, `:559-567`). Por defecto «una sola / en la primera» (`direcciones-entrega.ts:146`).
- VERIFICADO: la creación de la instalación está duplicada (`contracts/actions.ts:1134-1286` y `contracts/post-sign.ts:145-232`). Las dos crean **una** si el contrato no tiene ninguna, sin `address_id` y con todas las líneas.
- VERIFICADO: la edición clásica borra e inserta las líneas (`proposals/actions.ts:845-883`) y la dirección solo se conserva si la línea la trae (`columnaDireccion`, `:882`). El formulario clásico no la envía, y el asistente quita la clave cuando la línea va a la principal (`direcciones-entrega.ts:99-107`): hoy el servidor **no distingue** «clásico» de «todo a la principal».
- VERIFICADO: el paso 1 solo guarda la dirección principal y la fiscal (`asistente/paso-datos-actions.ts:76-80`).
- VERIFICADO: el PDF del contrato pinta una sola dirección de instalación (`contracts/pdf-generator.ts:1287-1299`).

### B.2 Auditoría con dos instalaciones del mismo contrato

| Tema | Qué pasa hoy | Veredicto |
|---|---|---|
| Activación | `completeInstallation` pone `service_start_date` y `active` al cerrar **cualquier** instalación normal (`installations/actions.ts:1979-1992`) | Se activa con la primera. La segunda **vuelve a escribir** `service_start_date`: hay que corregirlo |
| Mantenimientos | Tras ese `update`, `wasActivatedNow` es cierto también en la segunda (`:1993-1998`) y se vuelve a llamar a `ensureMaintenanceWindow`, que deduplica con ±2 días (`maintenance/auto-schedule.ts:251-271`). Con la fecha movida puede salir una segunda serie | Riesgo real; se evita con la misma corrección |
| Mantenimientos por dirección | Las visitas se generan por contrato y se atan a **un** equipo elegido (`auto-schedule.ts:274-284`) | La segunda dirección no tendría visitas propias. SUPUESTO: no he leído `equipoMantenimientoDeContrato`; auditarlo en B3 |
| Stock al instalar | `decrementStockForInstallation` descuenta por líneas de **esa** instalación (`warehouses/stock-decrement.ts:201-226`) | Correcto si las líneas se reparten bien |
| Reserva de stock | Por contrato y en el almacén principal (`reservation-actions.ts:56-126`) | No depende del número de instalaciones |
| Reservas cumplidas | La primera instalación cerrada marca cumplidas **todas** las del contrato (`stock-decrement.ts:263-270`; `reservation-actions.ts:168-183`) | El material de la segunda deja de estar reservado. Corrección pequeña |
| Cobros al instalar | La pantalla carga todos los pagos del contrato y `step3Done` los exige todos | «En la primera» funciona sin cambios. «Repartido» necesita saber qué pago es de qué dirección |
| Puntos | Venta: idempotente por contrato (`points/sales-bundle.ts:57-80`). Instalador: por instalación (`actions.ts:2043-2064`) | Correcto |
| `cancelContractAction` | Bloquea si alguna está en curso o completada; si no, borra todas y sus citas (`contracts/actions.ts:1746-1803`) | Sirve para N |
| «Generar instalación» manual | Rechaza si ya hay alguna (`installations/actions.ts:699-705`) | Correcto |
| Equipos del cliente | Se crean con el `address_id` de la instalación (`:1909-1914`) | Correcto si la instalación lleva su dirección |
| Lecturas «la instalación del contrato» | Hay `maybeSingle` / `limit(1)` en `contracts/actions.ts:2110-2117`, `agenda/actions.ts:1857, 1995, 2140`, `api/cron/daily/route.ts:444` y otras | SUPUESTO: no he comprobado cuáles filtran por contrato. Revisarlas una a una en B2 |

### B.3 Diseño

#### B.3.1 Guardar la elección

```sql
-- 20261203100000_contratos_reparto_instalacion.sql
alter table public.contracts
  add column if not exists instalacion_modo text
    check (instalacion_modo is null or instalacion_modo in ('una_sola','por_direccion')),
  add column if not exists cobro_instalacion text
    check (cobro_instalacion is null or cobro_instalacion in ('primera','repartido'));
comment on column public.contracts.instalacion_modo is
  'Varias direcciones (17.2). Nulo o una_sola = una instalación, como siempre.';
comment on column public.contracts.cobro_instalacion is
  'Con por_direccion: primera = todo en la primera instalación (como hoy); repartido = cada una cobra lo de sus equipos.';
notify pgrst, 'reload schema';
```

Acción nueva del asistente `guardarRepartoAsistenteAction`, llamada desde `firmarContratoAsistenteAction` antes de `markContractSignedSafeAction`. Solo escribe con el interruptor encendido, contrato sin firmar y líneas en dos o más direcciones. Lo clásico nunca lo escribe.

#### B.3.2 Una instalación por dirección

Fichero nuevo `contracts/instalaciones-por-direccion.ts` con una función pura `gruposDeInstalacion(lineas, direccionPrincipalId)` y `crearInstalacionesPorDireccion(admin, …)`.

Cambio mínimo en lo clásico (**TOCA CLÁSICO**, una llamada en cada sitio, justo **antes** del bloque actual):

- `contracts/actions.ts`, antes de la línea 1139.
- `contracts/post-sign.ts`, antes de la línea 146.

La función solo actúa si `instalacion_modo = 'por_direccion'` y hay dos o más grupos. Si no, no hace nada y el bloque de siempre crea su única instalación. Si actúa, el bloque de siempre ve que ya hay instalaciones y se salta solo, sin tocarlo.

Por cada grupo:

1. Si ya existe instalación `normal` viva con ese `contract_id` y `address_id`, la reutiliza.
2. Si no, la inserta como hoy, **con `address_id`** (la línea sin dirección va a la principal del cliente).
3. Si la instalación no tiene líneas, inserta las del grupo y reengancha el pack con `relinkCopiedItems`. VERIFICADO: tolera subconjuntos, salta lo que no encuentra (`shared/lib/packs/link-items.ts:146-151`).

Red de seguridad:

```sql
-- 20261203100100_instalaciones_una_por_direccion.sql
-- Antes: comprobar que no hay duplicados (debe devolver 0 filas)
--   select contract_id, address_id, count(*) from installations
--    where kind = 'normal' and deleted_at is null
--      and contract_id is not null and address_id is not null
--    group by 1, 2 having count(*) > 1;
create unique index if not exists uniq_inst_normal_contrato_direccion
  on public.installations(contract_id, address_id)
  where kind = 'normal' and deleted_at is null
    and contract_id is not null and address_id is not null;
```

VERIFICADO: las instalaciones automáticas de hoy no llevan `address_id`, así que quedan fuera del índice. SUPUESTO: que no haya ya duplicados por ediciones manuales; por eso la consulta previa.

#### B.3.3 Activación, fecha de servicio, mantenimientos y reservas (**TOCA CLÁSICO**, condicional)

- En `completeInstallation` (`installations/actions.ts:1979`): si el contrato **ya tiene otra instalación normal completada**, no se reescribe `service_start_date` ni se vuelve a programar mantenimientos. Con una sola instalación la condición nunca se cumple.
- En `decrementStockForInstallation` (`stock-decrement.ts:263`): las reservas se marcan cumplidas solo si no queda otra instalación normal del contrato sin cerrar.
- Activación: con la primera instalación cerrada, como hoy (pregunta 4).
- Mantenimientos por dirección: fuera de la primera versión; se avisa en la ficha («Las visitas se programan sobre el equipo principal del contrato»).

#### B.3.4 Cobros «al instalar» con «repartido»

```sql
-- 20261203100200_pagos_direccion_instalacion.sql
alter table public.contract_payments
  add column if not exists installation_address_id uuid
    references public.addresses(id) on delete set null;
comment on column public.contract_payments.installation_address_id is
  'Solo con cobro repartido por dirección. Nulo = pago del contrato entero, como siempre.';
notify pgrst, 'reload schema';
```

- VERIFICADO: fianza, 1ª cuota e instalación nacen **por línea**, con concepto `… · {producto}` e importe `precio × cantidad` (`contracts/actions.ts:662-699`). El «Pago contado» es **uno** por contrato (`:652-659`).
- Función pura `repartoDePagos(lineas, pagos)`: empareja cada pago por línea con su línea por (concepto, importe) y le pone la dirección. Dos pagos idénticos son intercambiables. **No se parte ninguna fila**: la suma no cambia y no hay redondeo.
- Se ejecuta en `crearInstalacionesPorDireccion` solo con `cobro_instalacion = 'repartido'`.
- Pantalla de instalación (**TOCA CLÁSICO**, condicional): con «repartido», cada instalación enseña sus pagos más los que no tienen dirección. El «Pago contado» se cobra en la primera (pregunta 5).
- Con «en la primera»: sin cambios.

#### B.3.5 Añadir dirección desde el paso 1

Botón «Añadir otra dirección de entrega» bajo la principal, solo con el interruptor, con el `bloque-direccion.tsx` actual (nombre, tipo, calle…). Guarda con `upsertAddressSafeAction` y `is_primary: false`. Sin migración (`addresses.label` ya existe, sección 18 del diseño).

#### B.3.6 Enseñar la dirección por línea

Solo cuando alguna línea la trae; si no, las pantallas quedan idénticas.

- Paso 2 «Tarifas» ya aceptada: etiqueta bajo cada línea, agrupando con `gruposPorDireccion` (`direcciones-entrega.ts:119-137`).
- Ficha del contrato: columna «Se instala en» en la tabla de equipos (lectura aparte y defensiva).
- PDF: una línea «Instalación en: …» en cada tarjeta de equipo (`drawEquipmentCards`, `pdf-generator.ts:530`).
- Lista de instalaciones: ya pinta la dirección por `address_id` (`installations/actions.ts:322-351`).

#### B.3.7 Que el formulario clásico no pierda las direcciones (**TOCA CLÁSICO**, condicional)

- El asistente envía una marca nueva y opcional, `direcciones_gestionadas: true` (añadida a `proposalCreateSchema`). Con ella, el servidor hace lo de hoy.
- Sin la marca (formulario clásico) y si la propuesta **tenía** direcciones: `actualizarPropuesta` las lee antes del borrado (`proposals/actions.ts:847`) y las vuelve a poner con una función pura `conservarDirecciones(antes, despues)`, que empareja por producto y orden de aparición; los hijos heredan del principal.
- Si no tenía direcciones, no se hace ninguna lectura extra.
- Pruebas: se conserva al cambiar precio o cantidad, se pierde al quitar la línea, no se inventa en líneas nuevas.

### B.4 Fases

| Fase | Qué | Hecho cuando |
|---|---|---|
| B1 | B.3.7 y B.3.6 | Editar en clásico una propuesta con direcciones no las pierde; ficha, PDF y Tarifas las enseñan; un contrato sin direcciones sale idéntico |
| B2 | Migraciones de B.3.1 y B.3.2, guardar la elección, instalaciones por dirección, correcciones de B.3.3, revisión de las lecturas «la instalación del contrato» | Un contrato con dos direcciones crea dos instalaciones con sus líneas y su pack; refirmar o reintentar no duplica; cerrar la segunda no mueve la fecha de servicio ni duplica visitas; un contrato clásico crea una instalación sin `address_id` |
| B3 | «Repartido» (B.3.4) y auditoría de mantenimientos por dirección | Cada instalación enseña y exige solo sus cobros; la suma de pagos no cambia |
| B4 | Añadir dirección en el paso 1; quitar `AVISO_REPARTO_PENDIENTE`; encender el interruptor en una empresa de prueba | Venta completa con dos direcciones en 390 px |

### B.5 Riesgos

- **Fecha de servicio y cuota**: si la segunda instalación moviera `service_start_date`, cambiaría la facturación. Corrección de B.3.3, con prueba. SUPUESTO: no he comprobado el papel de `contracts.billing_starts_at`; revisarlo en B2.
- **Idempotencia**: guarda por dirección, índice único y reparación de líneas.
- **Redondeo**: ninguno, no se parten filas.
- **Cancelar** con una instalación hecha y otra pendiente: queda bloqueado, igual que hoy.
- **Borrar una dirección** con líneas apuntándola: las FK ponen nulo y la línea vuelve a la principal. Aceptable; se avisa en la ficha.

---

## C. Anexo de cambio de equipo

### C.1 Lo que hay hoy

- VERIFICADO: no existe anexo. La única aparición es la etiqueta «Renting (anexo financiera)» (`config/contracts/manager.tsx:24`).
- VERIFICADO: «Sustituir esta parte» (`customers/sustituir-parte-actions.ts`) es lo más parecido en lo físico:
  - solo admin o director técnico (`:50-56`) y **solo partes de un pack con complemento** (`:100-113`);
  - cambia el equipo **en el mismo registro** del cliente, conservando pack e historial de mantenimientos (`:166-179`);
  - deja la unidad vieja como equipo de baja (`:143-164`);
  - descuenta la nueva de la furgoneta de quien lo hace o del almacén principal (`:195-222`) y mete la vieja con su estado (`:229-260`);
  - registra un evento (`:264-286`);
  - **no toca contrato, líneas, cuota ni pagos**.
- VERIFICADO: la cuota que se factura es `contracts.monthly_cents` (`invoices/create-core.ts:467`, `:536`).
- VERIFICADO: la cuota nace como suma de las líneas, y la retirada exige que **cuadre** con ellas o no la toca (`customers/retirada-logica.ts:417-460`). El equipo se enlaza a su línea por producto. Un anexo que cambie la cuota tiene que cambiar las líneas a la vez.
- VERIFICADO: el equipo del cliente se enlaza al contrato por su instalación (`customers/retirada-cobro.ts:163-188`).
- VERIFICADO: la retirada bloquea el renting (`retirada-logica.ts:495`).
- VERIFICADO: firmas del contrato, una por rol y contrato (`contracts/signatures-actions.ts:65-72`). No sirven para un anexo.
- VERIFICADO: el PDF del contrato usa `pdf-lib` y sus funciones de dibujo son privadas (`pdf-generator.ts:82-1114`). Las cláusulas son plantillas por tipo `cash | rental | renting`.
- VERIFICADO: al firmar se insertan `sales_records` por línea y se reserva stock (`contracts/actions.ts:1288-1330`). La reserva no se duplica si ya hay una activa (`reservation-actions.ts:80-90`).
- VERIFICADO: tipos de instalación `normal`, `free_trial`, `relocation`, `uninstall`, con una restricción que los enumera (`20260522140000_installations_check_uninstall.sql:39-40`). No hay «intercambio».
- VERIFICADO: las referencias salen de `next_reference_code` y `TablaConReferencia` es una lista cerrada (`scheduling/referencias.ts:20-28`, `:61-72`). SUPUESTO: cómo trata esa función una tabla nueva.
- De las memorias del proyecto (no verificado aquí): el traspaso arrastra el contrato y «sustituir devuelve la vieja».

### C.2 Diseño mínimo viable

**Qué es**: un documento firmado por el cliente que dice «en el contrato C-…, el equipo X pasa a ser Y, la cuota pasa de A a B desde tal fecha, la fianza cambia en D». El contrato sigue siendo el mismo. Primera versión: **alquiler y contado; renting bloqueado**, con el mismo criterio que la retirada.

#### C.2.1 Modelo de datos

```sql
-- 20261204100000_contract_annexes.sql
create table if not exists public.contract_annexes (
  id                    uuid primary key default gen_random_uuid(),
  company_id            uuid not null references public.companies(id) on delete cascade,
  contract_id           uuid not null references public.contracts(id) on delete cascade,
  kind                  text not null default 'equipment_change'
                          check (kind in ('equipment_change')),
  reference_code        text,
  status                text not null default 'draft'
                          check (status in ('draft','signed','applied','cancelled')),
  reason                text not null,
  effective_date        date,
  monthly_before_cents  integer,
  monthly_after_cents   integer,
  total_before_cents    integer,
  total_after_cents     integer,
  deposit_delta_cents   integer not null default 0,
  one_off_delta_cents   integer not null default 0,
  signer_name           text,
  signer_tax_id         text,
  signature_data_url    text,
  signed_at             timestamptz,
  signed_by_user_id     uuid references auth.users(id) on delete set null,
  signature_ip          inet,
  signature_user_agent  text,
  applied_at            timestamptz,
  applied_by_user_id    uuid references auth.users(id) on delete set null,
  applied_steps         jsonb not null default '{}'::jsonb,
  installation_id       uuid references public.installations(id) on delete set null,
  pdf_document_id       uuid references public.documents(id) on delete set null,
  notes                 text,
  created_at            timestamptz not null default now(),
  created_by            uuid references auth.users(id) on delete set null,
  cancelled_at          timestamptz,
  cancelled_reason      text
);
create index if not exists idx_annex_contract on public.contract_annexes(contract_id);
create index if not exists idx_annex_company_status on public.contract_annexes(company_id, status);
create unique index if not exists uniq_annex_abierto_por_contrato
  on public.contract_annexes(contract_id) where status in ('draft','signed');

create table if not exists public.contract_annex_items (
  id                     uuid primary key default gen_random_uuid(),
  annex_id               uuid not null references public.contract_annexes(id) on delete cascade,
  company_id             uuid not null references public.companies(id) on delete cascade,
  action                 text not null check (action in ('remove','add')),
  contract_item_id       uuid references public.contract_items(id) on delete set null,
  customer_equipment_id  uuid references public.customer_equipment(id) on delete set null,
  product_id             uuid not null references public.products(id) on delete restrict,
  product_name_snapshot  text not null,
  quantity               integer not null default 1 check (quantity > 0),
  unit_price_cents       integer not null,
  serial_number          text,
  installation_address_id uuid references public.addresses(id) on delete set null,
  old_unit_state         text,
  display_order          integer not null default 0
);
create index if not exists idx_annex_items_annex on public.contract_annex_items(annex_id);

alter table public.contract_annexes enable row level security;
alter table public.contract_annex_items enable row level security;
create policy annex_super on public.contract_annexes for all to authenticated
  using (app.is_superadmin()) with check (app.is_superadmin());
create policy annex_tenant on public.contract_annexes for all to authenticated
  using (company_id = app.current_company_id())
  with check (company_id = app.current_company_id());
create policy annex_items_super on public.contract_annex_items for all to authenticated
  using (app.is_superadmin()) with check (app.is_superadmin());
create policy annex_items_tenant on public.contract_annex_items for all to authenticated
  using (company_id = app.current_company_id())
  with check (company_id = app.current_company_id());
create trigger trg_annex_audit after insert or update or delete on public.contract_annexes
  for each row execute function app.audit_trigger();
notify pgrst, 'reload schema';
```

Las políticas siguen el patrón de `sepa_mandates`. SUPUESTO: que baste «por empresa» y no haga falta el alcance por comercial que tienen los contratos; revisar las políticas de `contracts` antes de aplicar. El índice único deja **un solo anexo abierto por contrato**, que evita aplicar dos a la vez sobre la misma cuota.

#### C.2.2 Acciones de servidor (todas nuevas, en `src/modules/contracts/anexos/`)

| Acción | Quién | Qué hace |
|---|---|---|
| `crearAnexoCambioEquipoAction` | Quien ve el contrato | Valida contrato `signed` o `active`, alquiler o contado, sin otro anexo abierto. Comprueba los suelos de precio con `evaluatePriceFloors` (como `proposals/actions.ts:802-811`). Calcula antes/después con una función pura y guarda en `draft`. |
| `firmarAnexoAction` | Igual | Guarda la firma dibujada, nombre y DNI; `draft → signed` con `update` condicional. Genera el PDF. |
| `aplicarAnexoAction` | Antes de instalar: automático tras firmar. Después de instalar: admin o director técnico | Ver C.2.3. |
| `cancelarAnexoAction` | Admin | Solo `draft` o `signed`. |

Lógica pura `anexo-logica.ts` con pruebas: `calcularAnexo(lineasContrato, cambios)` devuelve líneas nuevas, cuota o total antes y después y diferencia. Invariante: `monthly_after = Σ líneas nuevas`, para que `calcularReduccionCuota` siga cuadrando.

#### C.2.3 Aplicar el anexo

Primer paso siempre: `update … set status = 'applied' … where status = 'signed'`; si toca 0 filas, salir sin hacer nada. Cada paso deja su resultado en `applied_steps`, para poder reanudar sin repetir.

**Caso 1 · contrato firmado y sin instalar** (el de la respuesta 6 de Mario: «se continúa»):

1. Líneas del contrato: sustituir producto, nombre y precio de la línea afectada.
2. `contracts.monthly_cents` (alquiler) o `total_cash_cents` (contado), con `update` condicional al valor anterior.
3. Pagos: **no se editan los ya cobrados**. Pendientes del mismo concepto: se actualiza el importe. Diferencia de fianza o de contado: pago nuevo «Anexo A-… · diferencia» (pendiente), o aviso al admin si es a devolver.
4. Líneas de la instalación pendiente: sustituir, solo si está `unscheduled` o `scheduled`.
5. Reservas: cancelar y volver a reservar (`cancelReservationsForContractAction` + `reserveStockForContractAction`).
6. `sales_records` y puntos: SUPUESTO, no he leído cómo se calculan (`contracts/actions.ts:1318-1486`). Auditarlo en C2. Propuesta: actualizar los `sales_records` de la línea y no tocar puntos ya dados.
7. Evento `contract.annex_applied`.

**Caso 2 · contrato activo y equipo instalado** (fase C3):

1. Pasos 1–3 del caso 1, con la cuota nueva efectiva en la **siguiente** factura mensual (pregunta 6).
2. Equipo y stock: núcleo nuevo `sustituirEquipoNucleo`, extraído de `sustituirParteDelPackAction` sin cambiar su comportamiento (**TOCA CLÁSICO**, núcleo + envoltorio; la restricción «solo packs» se queda en el envoltorio). Hace lo de hoy: mismo registro, histórico de la vieja, sale la nueva, entra la vieja con su estado.
3. Mantenimientos: se conservan, porque siguen atados al mismo registro. Si el modelo nuevo tiene otra periodicidad, se avisa y no se reprograma.
4. Quién y cuándo: primera versión, «ya está hecho», lo aplica admin o director técnico cuando el técnico ha hecho el cambio. Fase C4: orden de trabajo `kind = 'swap'`, que exige ampliar el enum y la restricción.

#### C.2.4 PDF del anexo

Fichero nuevo `contracts/anexos/anexo-pdf.ts` con `pdf-lib`. Para reutilizar cabecera, pie y firmas se **exportan** las funciones privadas de `pdf-generator.ts` (cambio aditivo). Contenido: referencia del anexo y del contrato, cliente, tabla «Sale / Entra», cuota o total antes y después, fianza, fecha de efecto, texto fijo («el resto del contrato sigue igual») y firmas. El texto vive en código, con opción de `company_settings.extra.anexo_texto`; no se toca el gestor de cláusulas.

#### C.2.5 Pantallas (390 px primero)

- **Entrada**: botón «Cambiar equipo (anexo)» en la ficha del contrato y en «Venta terminada», para contratos firmados o activos de alquiler o contado.
- **Ruta nueva** `/contratos/[id]/anexo`, con el armazón del asistente (pasos arriba, pie fijo):
  1. **Qué sale**: lista de equipos del contrato, uno o varios.
  2. **Qué entra**: el mismo selector del paso 2 (tipo con foto → modelo con precio del CRM), precio editable con sus suelos, motivo obligatorio.
  3. **Resumen y firma**: tabla antes/después, fecha de efecto, firma del cliente con `SignaturePad`, «Firmar anexo».
- **Después**: «Anexo firmado · aplicado» (caso 1) o «pendiente de que el técnico cambie el equipo» (caso 2), con «Ver PDF».
- **Ficha del contrato**: tarjeta «Anexos» con referencia, fecha, estado y PDF.
- **Admin**: lista «Anexos firmados sin aplicar» con «Aplicar» (caso 2).

#### C.2.6 Historial

Eventos `contract.annex_created | signed | applied | cancelled`, la tarjeta «Anexos», el equipo viejo como histórico y la auditoría de la tabla.

### C.3 Fases

| Fase | Qué | Hecho cuando |
|---|---|---|
| C1 | Migración, lógica pura con pruebas, crear y firmar, PDF, tarjeta «Anexos». **Sin efectos** | Se firma un anexo en 390 px, sale su PDF y el contrato no cambia |
| C2 | Aplicar antes de instalar (caso 1) y auditoría de `sales_records` y puntos | Contrato sin instalar: tras el anexo, líneas, cuota, pagos pendientes, instalación y reservas reflejan el equipo nuevo; aplicarlo dos veces no cambia nada |
| C3 | Aplicar con el equipo instalado (caso 2), núcleo de sustitución | Stock: sale el nuevo y entra el viejo; el equipo conserva sus mantenimientos; la siguiente cuota sale con el importe nuevo; la retirada posterior sigue cuadrando |
| C4 (opcional) | Orden de intercambio para el técnico, firma a distancia, renting | Según uso |

### C.4 Riesgos de dinero

- **Cuota descuadrada**: si `monthly_cents` y las líneas no cambian juntas, la retirada deja de poder bajar la cuota. Invariante con prueba y `update` condicional.
- **Idempotencia**: paso de estado condicional, `applied_steps` y un anexo abierto por contrato.
- **Pagos ya cobrados**: nunca se editan; las diferencias son filas nuevas.
- **Pago domiciliado o en remesa**: no se modifica un pago con `sepa_batch_id` o con cargo vivo (mismos guardas que A0). Por eso A0 va antes que C2.
- **Facturas emitidas**: no se tocan. Sin prorrateo en la primera versión.
- **Ventas y comisiones**: riesgo abierto hasta la auditoría de C2.
- **Fianza a devolver**: no se automatiza; aviso al admin y uso del flujo existente (`contracts/fianza-logica.ts`).

---

## 4. Lista de «TOCA CLÁSICO»

| # | Fichero | Cambio | Por qué no altera lo de hoy |
|---|---|---|---|
| 1 | `contracts/actions.ts` (`collectContractPaymentAction`) | Rechazar pagos en remesa o con cargo vivo; `update` condicional | Es la corrección pedida: solo cambia el caso que hoy produce doble cobro |
| 2 | `sepa/sepa-xml.ts`, `gocardless/actions.ts` | Excluirse mutuamente; reutilizar el apunte de wallet | Igual |
| 3 | `installations/installation-wizard.tsx`, `contracts/quick-collect-inline.tsx` | Un pago domiciliado cuenta como gestionado y no ofrece cobro | Solo afecta a pagos iniciales domiciliados, que hoy no existen |
| 4 | `sepa/mandate-actions.ts` | Núcleo + envoltorio | El envoltorio conserva rol y validaciones |
| 5 | `contracts/actions.ts` y `contracts/post-sign.ts` | Una llamada antes del bloque de instalación | Sin `por_direccion` no hace nada |
| 6 | `installations/actions.ts`, `warehouses/stock-decrement.ts` | No reescribir fecha de servicio ni cumplir reservas si hay otra instalación normal del contrato | Con una instalación la condición no se cumple |
| 7 | `instalaciones/[id]/page.tsx` | Filtrar pagos por dirección con «repartido» | Solo con `cobro_instalacion = 'repartido'` |
| 8 | `proposals/actions.ts`, `proposals/schemas.ts` | Conservar direcciones al editar en clásico | Solo si la propuesta tenía direcciones |
| 9 | `contracts/pdf-generator.ts`, ficha del contrato | Dirección por línea; exportar funciones de dibujo | Solo si alguna línea trae dirección |
| 10 | `customers/sustituir-parte-actions.ts` | Núcleo + envoltorio | El envoltorio conserva la regla «solo packs» y el rol |

Cada fila va en su propio commit, con prueba manual del flujo clásico correspondiente.

---

## 5. Orden de ejecución

1. **A0**: corrige un riesgo de dinero que existe hoy y es requisito de todo lo demás.
2. **A1 → A2 → A3**: es lo que Mario ha pedido primero y no necesita migración.
3. **C1 → C2**: desbloquea un caso real que hoy obliga a anular y rehacer; C1 se puede desplegar sin riesgo porque no tiene efectos.
4. **B1 → B4**: está detrás de un interruptor apagado, toca la firma y la instalación y necesita la auditoría más larga.
5. **C3 → C4** y **A4**, según uso.

---

## 6. Preguntas para Mario

1. **¿Qué es Tadossi y qué circuito usa Infinity hoy: GoCardless, remesa al banco, o los dos?** Recomiendo un solo circuito por empresa, elegido en configuración. Si Tadossi es el destino del XML, basta la remesa actual más la pantalla «Remesas».
2. **Con GoCardless, ¿el cargo del pago inicial lo lanza el admin con su botón, como hoy, o sale solo cuando el cliente firma?** Recomiendo a mano en la primera versión: mover dinero sin que nadie lo mire es el mayor riesgo.
3. **¿Domiciliar el pago inicial solo en alquiler, o también en contado? Y en la instalación, ¿puede el técnico cobrar en mano un pago domiciliado?** Recomiendo solo alquiler al principio, y que el técnico lo vea como «Domiciliado» sin cobrarlo; si el cliente prefiere pagar en mano, lo cambia administración.
4. **Con dos instalaciones, ¿cuándo se activa el contrato y empieza la cuota: con la primera o cuando están todas?** Recomiendo con la primera (es lo que hace hoy el CRM y no toca la facturación), con la cuota completa.
5. **«Repartido»: ¿se reparte solo lo que va por equipo (instalación, fianza, 1ª cuota) o también el pago al contado?** Recomiendo solo lo que va por equipo; el contado es un único pago y se cobra en la primera instalación. Partirlo exige crear varios pagos al generar el contrato.
6. **Anexo con el equipo ya instalado: ¿la cuota nueva empieza en la siguiente cuota mensual, sin prorratear el mes en curso?** Recomiendo que sí.
7. **¿Quién puede hacer el anexo, y qué pasa si el precio nuevo baja del mínimo autorizado?** Recomiendo: lo crea y lo firma el comercial con el cliente; por debajo del mínimo necesita aprobación, como una propuesta; el renting queda bloqueado en la primera versión.
8. **Fianza al cambiar de equipo: ¿se cobra la diferencia si sube y se devuelve si baja?** Recomiendo cobrar la diferencia como pago nuevo y, si baja, avisar a administración para que la devuelva a mano.

---

## 7. Comprobaciones pendientes antes de programar

- Consultas de A.2.4 en producción (remesas abiertas, GoCardless activo, pagos bloqueados).
- Caducidad y vigencia de los «redirect flows» de GoCardless.
- Rutas públicas del `middleware` para la página de «gracias».
- Efecto de los dos apuntes de wallet por pago en los totales de `/wallet`.
- `equipoMantenimientoDeContrato` y `contracts.billing_starts_at` (B).
- Las lecturas `maybeSingle` / `limit(1)` sobre `installations` (B.2).
- Cálculo de `sales_records` y puntos al firmar (C2).
- Cómo trata `next_reference_code` una tabla nueva (C1).
- Políticas RLS de `contracts`, para decidir las de `contract_annexes`.

---
