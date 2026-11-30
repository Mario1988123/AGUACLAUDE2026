# Asistente de venta en tablet y móvil — diseño y superplan

Fecha: 2026-11-30 (segunda versión, con las respuestas de Mario) · Estado: **diseño, nada
implementado** · Ámbito: solo tablet y móvil. El escritorio y los formularios actuales no
cambian.

Encargo: presentar el alta de lead, el alta de cliente y toda la venta (o la prueba
gratuita) con la disposición de la app de la competencia —una pantalla, navegación por
pasos— usando la lógica y las server actions que ya existen. Se copia la disposición, no
las opciones. Sin modo sin conexión.

Lo que este documento afirma del código y del esquema está leído en `src/` y en
`supabase/migrations/` el 2026-11-30. Lo que no se ha podido comprobar va marcado
**sin verificar**. No se ha consultado la base de datos de producción.

Índice: 1 North Star · 2 Decisiones tomadas · 3 Lo que existe · 4 Expediente y máquina de
estados · 5 Pantallas y pasos · 6 Disposición tablet · 7 Disposición móvil · 8 Sistema
visual y reglas · 9 Integración · 10 Regla de oro · 11 Inventario de cambios ·
12 Migraciones · 13 Pruebas · 14 Fases · 15 Riesgos y vuelta atrás · 16 Preguntas abiertas

---

## 1. North Star y rechazo del default

### North Star — «El talonario del comercial»

Un talonario de pedidos se rellena de pie, con una mano, en el portal de una casa: una
casilla grande cada vez, la matriz al lado que dice lo que llevas apuntado, y si el
cliente dice «vuelve el jueves» se cierra el talonario y el jueves se abre por la misma
hoja. Cuando surja una duda la pregunta es **«¿se puede rellenar de pie, al sol, con el
pulgar, y retomarlo otro día desde otra tablet?»**.

### Lo que NO va a ser

- **No es el formulario de escritorio encogido**: hoy `/leads/nuevo`, `/clientes/nuevo` y
  `/propuestas/nueva` son una tarjeta `max-w-3xl` que en 390 px queda en columna larga con
  el botón al final del scroll.
- **No es un modal centrado con fondo oscuro** como `ContractCompleteWizard`.
- **No es un stepper de bolitas numeradas** que no dice qué hay en cada paso ni qué falta.
- **No es un flujo nuevo ni una tabla nueva de «ventas en curso».** El expediente se lee
  de las filas que ya existen.
- **No es una copia de la competencia**: sin «Tarifas», «Plan 20», «Datos familia» ni
  «Pago inicial».

---

## 2. Decisiones tomadas (respuestas de Mario)

| # | Decisión | Consecuencia en el diseño |
|---|---|---|
| 1 | El cliente nace como **lead**, o se crea directamente como cliente. Desde el lead se pasa a un **panel** con dos caminos: venta o prueba gratuita | Aparece la pantalla «Expediente» (sección 5.2). La venta se hace sobre el lead (`proposals.lead_id`) y el cliente nace en la conversión que ya existe al aceptar |
| 2 | El expediente es **reanudable**, también desde otro dispositivo. Si se completa: firma (la existente) y, firmado, instalación con preferencias puestas | Se guarda en servidor **por tramos**, en filas existentes. `localStorage` queda solo para lo tecleado y aún no guardado. Máquina de estados en la sección 4 |
| 3 | «La fiscal es la misma» sí. **Varias direcciones de entrega**, y con varios equipos cada uno a su dirección | Una columna nueva (aditiva) y un cambio vigilado en la creación de instalaciones. Última fase, con interruptor propio (secciones 5.5 y 12) |
| 4 | Sin respuesta: queda lo recomendado | En táctil, «Nuevo lead» y «Nueva venta» abren el asistente, con enlace al formulario clásico |
| 5 | Acaba en la ficha del contrato | El tramo cobros → preferencias → firmas reutiliza `ContractCompleteWizard` tal cual en la primera entrega; el panel lleva hasta allí y recoge la vuelta |

Esto **cambia una regla de la primera versión**: «una hoja, un guardado al final» ya no
vale. Ahora es «guardar por tramos» (sección 8).

---

## 3. Lo que existe hoy y se reutiliza

### Alta y conversión

| Pieza | Dónde | Hecho comprobado |
|---|---|---|
| Alta de lead | `leads/create-form.tsx`, `createLeadAction(FormData)`, `leadCreateSchema` | Devuelve `{ok:false,error}` o **redirige** a `/leads/{id}` (`?address=open` si no hay dirección). Dirección opcional. Teléfono obligatorio solo en el formulario (`validateStep1`), no en zod |
| Origen | `SelectorOrigenLead`, `listarOrigenesPropios`, `leerValorOrigen` | Orígenes del sistema y propios (`propio:<uuid>`) |
| Alta directa de cliente | `customers/create-form.tsx`, `createCustomerSafeAction`, `customerCreateSchema` | Sin dirección. DNI/CIF obligatorio solo en el formulario. **Redirige** a `/clientes/{id}`. Con `source_lead_id` mueve las direcciones del lead y lo marca `converted` |
| Lead → cliente | `convertLeadToCustomerAction(leadId)` / `convertLeadToCustomerSafeAction` → `{ok, customer_id}` | Copia datos, mueve direcciones (RPC `promote_lead_to_customer`), pone `status='converted'` y `converted_to_customer_id`, pasa las propuestas del lead al cliente. **Idempotente** |
| Direcciones | `addresses/address-form.tsx`, `upsertAddressSafeAction`, `addressUpsertSchema` | De un lead **o** de un cliente. `kind`, `is_primary`, calle obligatoria. Al convertir se conserva el `id` de la dirección |
| Mapa | `useDireccion`, `MapPicker`, `DireccionEstadoMapa`, `PlacesAutocomplete` | CartoCiudad → Google → Nominatim; `prepararGuardado()` |

### Venta

| Pieza | Dónde | Hecho comprobado |
|---|---|---|
| Propuesta | `proposals/create-form.tsx` (con `ItemEditor`), `proposalCreateSchema` | Para cliente **o** lead. Plan único; `changePlan` vacía las líneas. Mínimo una línea |
| Crear sin redirigir | `createProposalReturningIdAction(input)` → `{ok, proposal_id}` | **Ya existe.** Fuerza `auto_accept:false`. La propuesta nace `draft`, o `pending_approval` si hay precio bajo mínimo |
| Editar | `updateProposalSafeAction(id, input)`, ruta `/propuestas/[id]/editar` | Permitido mientras no sea terminal. Borra y reinserta líneas |
| Aceptar | `markProposalAcceptedSafeAction(id)` → `{ok, customer_id}` | Si era de lead, **convierte el lead en cliente** y anula las propuestas hermanas. No deja aceptar una `pending_approval` |
| Venta directa | `createProposalSafeAction` con `auto_accept:true` | Acepta, convierte el lead y llama a `createContractFromProposal`. Si hay precio bajo mínimo y quien vende es nivel 3, se queda en `pending_approval` |
| Contrato | `createContractFromProposal(proposalId)` | Exige propuesta `accepted` con cliente. Idempotente. Nace `pending_data` si falta DNI, IBAN validado o dirección; si no, `pending_signature`. Redirige a `/contratos/{id}` |
| Completar contrato | `contracts/complete-wizard.tsx` en `/contratos/[id]` | Cobros → **Preferencia** → Firmas → Resumen. Modal |
| Preferencias de instalación | `saveInstallPreferenceSafeAction(contractId, {slot, notes, days_of_week, dates})`, `contracts/install-preference.tsx` | Columnas `contracts.preferred_install_time_slot / _time_notes / _days_of_week / _dates` |
| Firma | `saveContractSignatureSafeAction`, `markContractSignedSafeAction`, `getContractPreSignReadiness`; remota: `sendContractForRemoteSignAction` | Con IBAN provisional el contrato firmado queda en `pending_data` hasta validarlo |
| Tras la firma | `markContractSigned` (copia en línea) y `runPostSignSideEffects` (firma remota) | Crean **una** instalación `unscheduled` por contrato si no hay ninguna, **sin `address_id`**, con las líneas del contrato. La fecha la pone después nivel 1-2 |

### Prueba gratuita

| Pieza | Dónde | Hecho comprobado |
|---|---|---|
| Crear | `free-trials/create-form.tsx`, `createFreeTrialSafeAction` | Para cliente o lead. **Dirección de instalación obligatoria** (`installation_address_id`), equipos, duración, notas, `disponibilidad`. Nace `scheduled` si lleva fecha, `draft` si no. El comercial no asigna instalador |
| Disponibilidad | `free-trials/disponibilidad.ts` (`disponibilidadSchema`), `disponibilidad-editor.tsx`, `guardarDisponibilidadPruebaSafeAction`; columna `free_trials.disponibilidad` (jsonb) | Días fijos o fechas concretas, con franjas horarias |
| Agendar | `agendarInstalacionPruebaSafeAction` (roles `company_admin`, `technical_director`) | La instalación de la prueba sale en `/instalaciones` |
| Instalar | `signAndInstallFreeTrialSafeAction` | Firma dibujada, pasa a `installed` |
| «Se la queda» | `acceptFreeTrialAction({trial_id, plan_type, …, destino_equipo})` → `{ok, contract_id, customer_id}`; `accept-modal.tsx` | Genera contrato; ahí enlaza con el camino de venta |
| No la quiere | `rejectFreeTrialSafeAction`, `scheduleFreeTrialUninstallAction` | `rejected` → retirada → `removed` |

### Direcciones por línea (comprobado en migraciones)

| Tabla | Columna | Estado |
|---|---|---|
| `proposal_items` | — | **No tiene** columna de dirección |
| `contract_items` | `installation_address_id` (FK `addresses`, `on delete set null`) | **Existe** desde `20260501121300_contracts.sql` y **no la usa ningún fichero de `src/`** |
| `installations` | `address_id` (FK, `on delete restrict`) | Existe. Una por instalación. La firma de contrato no la rellena |
| `installation_items` | — | No tiene; hereda la de su instalación |
| `customer_equipment` | `address_id` | Existe; al completar la instalación se copia de `installations.address_id` |
| `free_trials` | `installation_address_id` | Existe y es obligatoria en el alta |

### Marco y ajustes

- Marco móvil: `(tenant)/layout.tsx`, `Header`, `BottomNav` (`md:hidden`, `z-30`),
  `Sidebar` (`hidden md:block`), variables `--safe-*`, utilidades `marco-px/pt/pb`.
- Ajustes por empresa sin migración: `company_settings.extra` (jsonb), patrón ya usado por
  `extra.avisos_desactivados` y `extra.email_resend`.
- Pruebas: `vitest` (`npm test`), con ficheros `*.test.ts` junto al código.

---

## 4. El expediente y su máquina de estados

### No hay tabla nueva

Un **expediente** es un lead o un cliente con todo lo que cuelga de él. Su estado no se
guarda: **se calcula** con una función pura `estadoExpediente(datos)` a partir de filas que
ya existen. Justificación:

- Cada punto donde una venta puede quedarse parada ya tiene fila y estado propios: lead
  (`new`, `contacted`, `proposal_created`…), propuesta (`draft`, `pending_approval`,
  `sent`, `accepted`), contrato (`pending_data`, `pending_signature`, `signed`, `active`),
  instalación (`unscheduled`, `scheduled`, `completed`), prueba (`draft`, `scheduled`,
  `installed`…).
- Al estar en servidor se reanuda desde cualquier dispositivo y lo ve también quien use
  el escritorio, sin sincronizar nada.
- Una tabla de «expedientes» duplicaría esos estados y habría que mantenerla coherente en
  cada acción clásica: justo lo que rompería cosas.

Lo único que no llega al servidor es lo tecleado dentro de un tramo sin terminar (por
ejemplo, plan elegido pero ninguna línea: una propuesta exige al menos una). Eso vive en
el borrador local del dispositivo y se dice claramente en pantalla: «Sin guardar todavía».

### Puntos de guardado (todos con acciones existentes)

| Tramo terminado | Qué queda en servidor | Acción |
|---|---|---|
| Alta | Lead (con su dirección si se puso) | `createLeadAction` |
| Direcciones | Filas en `addresses` del lead o del cliente | `upsertAddressSafeAction` |
| Equipo y precio | Propuesta `draft` (o `pending_approval`) | `createProposalReturningIdAction`; después `updateProposalSafeAction` |
| Cerrar venta | Propuesta `accepted`, lead `converted`, cliente, contrato | `markProposalAcceptedSafeAction` → `createContractFromProposal` |
| Cobros, preferencias, firmas | Pagos, `preferred_install_*`, firmas, contrato `signed` | Las de `ContractCompleteWizard` |
| Prueba | `free_trials` con equipos y disponibilidad | `createFreeTrialSafeAction` |

### Máquina de estados

```
                      ┌───────────────────────────┐
  (borrador local) ──▶│ L · LEAD sin nada abierto │──────────────▶ perdido / caducado
                      └───────┬───────────┬───────┘
              camino VENTA    │           │   camino PRUEBA
                              ▼           ▼
        ┌─────────────────────────┐   ┌──────────────────────────┐
        │ V1 Propuesta en borrador│   │ P1 Prueba sin agendar    │
        └──┬───────────────┬──────┘   └────────────┬─────────────┘
           │ precio bajo   │                       ▼
           ▼ mínimo        │          ┌──────────────────────────┐
  ┌────────────────────┐   │          │ P2 Prueba agendada       │
  │ V1b Pte. aprobación│───┤          └────────────┬─────────────┘
  └────────────────────┘   │                       ▼
                           ▼          ┌──────────────────────────┐
        ┌─────────────────────────┐   │ P3 Prueba instalada      │──▶ no la quiere ─▶ retirada
        │ V2 Propuesta lista/     │   └────────────┬─────────────┘
        │    enviada              │                │ «Se la queda»
        └────────────┬────────────┘                │ (genera contrato)
                     │ cerrar venta                │
                     ▼ (lead → cliente)            │
        ┌─────────────────────────┐                │
        │ V3 Aceptada sin contrato│ (solo si falló la conversión)
        └────────────┬────────────┘                │
                     ▼                             │
        ┌─────────────────────────┐                │
        │ C1 Contrato: faltan     │◀───────────────┤
        │    datos (pending_data) │                │
        └────────────┬────────────┘                │
                     ▼                             │
        ┌─────────────────────────┐                │
        │ C2 Contrato listo para  │◀───────────────┘
        │    firmar               │
        └────────────┬────────────┘
                     │ cobros → preferencias → firmas
                     ▼
        ┌─────────────────────────┐   IBAN provisional
        │ C3 Firmado              │──────────────────▶ C1b Firmado, falta validar IBAN
        └────────────┬────────────┘
                     ▼
        ┌─────────────────────────┐      ┌───────────────┐      ┌───────────────┐
        │ I1 Instalación por      │─────▶│ I2 Agendada   │─────▶│ I3 Instalada  │
        │    agendar              │      └───────────────┘      └───────────────┘
        └─────────────────────────┘
```

### Dónde se reanuda en cada estado

| Estado | Se deduce de | Al abrir el expediente | Botón principal |
|---|---|---|---|
| Borrador local | `localStorage` del dispositivo | Asistente de alta, en el paso donde se dejó | «Seguir» |
| L | Lead no convertido, sin propuesta viva ni prueba activa | Panel con los dos caminos | «Hacer la venta» · «Prueba gratuita» |
| V1 | Propuesta `draft` más reciente | Paso «Equipo y precio» con sus líneas cargadas | «Continuar la venta» |
| V1b | Propuesta `pending_approval` | Resumen en lectura | Ninguno: «Esperando aprobación de …» |
| V2 | Propuesta `active` o `sent` | Paso «Resumen» | «Cerrar venta» |
| V3 | Propuesta `accepted` sin contrato | Resumen | «Generar contrato» |
| C1 | Contrato `pending_data` sin `signed_at` | Lista de lo que falta (`pending_fields`: DNI, IBAN, dirección) | «Completar datos» → ficha del contrato |
| C2 | Contrato `pending_signature` | `ContractCompleteWizard` en el primer paso sin hacer | «Cobros, preferencias y firma» |
| C1b | Contrato `pending_data` con `signed_at` | Lectura | Ninguno para el comercial: lo valida admin |
| C3 / I1 | Contrato `signed`/`active`, instalación `unscheduled` | Lectura, con las preferencias guardadas a la vista y editables | «Cambiar preferencias» |
| I2 / I3 | Instalación `scheduled` / `completed` | Lectura: fecha, técnico | — |
| P1 | Prueba `draft` | Disponibilidad editable | «Cambiar disponibilidad» |
| P2 | Prueba `scheduled` | Lectura: fecha | — |
| P3 | Prueba `installed` | Días restantes | «Se la queda» · «No la quiere» |

Reglas de la función:

- Si hay contrato vivo, manda el contrato; si no, la propuesta no terminal más reciente;
  si no, la prueba activa (`pruebaEstaActiva`, ya existe en `leads/prueba-lead.ts`).
- Venta y prueba **pueden coexistir** (hoy se puede tener una propuesta y una prueba): el
  panel enseña las dos tarjetas y el botón principal es el del camino más avanzado.
- Varias propuestas vivas: se enseña la más reciente y un enlace «Otras propuestas (2)».
- **Sin verificar**: qué estados de instalación y de prueba cuentan como «vivos» en todos
  los casos reales de producción. La función se prueba con casos sacados de datos reales
  antes de enseñarla a nadie (fase 2).

---

## 5. Pantallas y pasos

Tres piezas: alta, expediente y asistentes de tramo. Todas usan el mismo armazón
(secciones 6 y 7).

### 5.1 Alta (`/asistente/lead` y `/asistente/cliente`)

**Lead** (lo normal):

| Paso | Variantes | Campos (`leadCreateSchema`) | Se reutiliza |
|---|---|---|---|
| 1 · Quién | Hogar · Empresa · Autónomo | Nombre\* o razón social\*, apellidos, nombre comercial, DNI/NIE/CIF | `TaxIdInput`, regla de nombre de `validateStep1` |
| 2 · Dónde | — (en la columna, «Mi ubicación») | Búsqueda, vía, calle, número, portal, piso, puerta, CP, población, provincia, chincheta. Todo opcional | `useDireccion` modo «todo», `MapPicker`, `validateStep3` |
| 3 · Contacto y origen | Contacto · Origen | Teléfono\*, correo, teléfono de empresa; origen, potencial, notas | `PhoneInput`, `SelectorOrigenLead`, `useDedupe` |
| 4 · Resumen | — | Lectura con «Editar» por bloque | `createLeadAction` → hoy redirige a `/leads/{id}` |

**Cliente directo**: los mismos pasos 1 y 3 con `customerCreateSchema` (DNI/CIF\* y
teléfono\*, teléfono secundario en vez de teléfono de empresa, sin origen ni potencial) y
el paso 2 con calle obligatoria, que se guarda después con `upsertAddressSafeAction`.

Tras guardar, en la primera entrega se llega al expediente pasando por la ficha clásica
(que redirige sola si el asistente está activo y el dispositivo es táctil: ver 9.3). El
aterrizaje directo exige tocar las acciones de alta y se deja para una fase aparte.

### 5.2 Expediente (`/asistente/expediente/lead/[id]` y `/asistente/expediente/cliente/[id]`)

El panel. No tiene pasos: es la matriz del talonario.

- **Cabecera**: nombre, teléfono con botón de llamar, estado en palabras («Propuesta a
  medias · guardada hace 2 días por Lara»).
- **Línea de vida**: Alta → Venta → Contrato → Firma → Instalación, con lo hecho, lo
  actual y lo que falta. En tablet, vertical en la columna derecha; en móvil, plegada
  bajo la cabecera.
- **Dos tarjetas de camino**, grandes: «Venta» y «Prueba gratuita». Cada una enseña su
  estado y su botón. Sin camino empezado, las dos invitan por igual.
- **Un solo botón principal** fijo abajo: el siguiente paso real según la tabla de la
  sección 4.
- **Datos del cliente y direcciones** en lectura con «Editar» (abre el paso
  correspondiente del asistente).

Lee con el cliente normal de Supabase (RLS): un comercial solo abre los expedientes que ya
puede ver hoy.

### 5.3 Asistente de venta (`/asistente/venta?lead_id=…` o `?customer_id=…`)

| Paso | Variantes | Campos | Se guarda al salir del paso con |
|---|---|---|---|
| 1 · Direcciones | Entrega 1 · (+ Entrega) · Fiscal | Las de `addressUpsertSchema`. Casilla «La fiscal es la misma», marcada por defecto | `upsertAddressSafeAction` |
| 2 · Tipo de venta | — | Contado · Alquiler · Renting; permanencia o duración | Nada (va con el siguiente) |
| 3 · Equipo y precio | Una pestaña por equipo + «Añadir» | Los de `ItemEditor`: producto, cantidad, precio o cuota, instalación, mantenimiento, fianza, complemento. Con varias direcciones, «Se instala en» | `createProposalReturningIdAction` la primera vez; después `updateProposalSafeAction` |
| 4 · Resumen | — | Lectura de todo; validez y notas | «Guardar y seguir otro día» (no hace nada más: ya está guardado) o «Cerrar venta» |

- El orden plan → equipo lo impone el código (`changePlan` vacía las líneas).
- Si el lead no tiene DNI/CIF, el resumen lo pide antes de «Cerrar venta» (se guarda con
  `updateLeadSafeAction`): sin él el contrato nace en `pending_data`. Es un aviso con
  atajo, no un bloqueo, porque hoy tampoco lo es.
- **«Cerrar venta»** = `markProposalAcceptedSafeAction` (convierte el lead en cliente) →
  `createContractFromProposal` (redirige a `/contratos/{id}`). Son los mismos dos pasos
  que hoy se hacen con dos botones en dos pantallas.
- Si la propuesta quedó `pending_approval`, el botón es «Enviar a aprobación» y el
  expediente pasa a V1b. La financiera no se elige aquí.

### 5.4 Contrato: cobros, preferencias y firma

**Primera entrega**: el expediente lleva a `/contratos/{id}` y abre el
`ContractCompleteWizard` que ya existe (Cobros → Preferencia → Firmas → Resumen). El orden
ya es el pedido: las preferencias de instalación se ponen **antes** de firmar y al firmar
se crea sola la instalación por agendar. La ficha del contrato gana un enlace «Volver al
expediente». Cero lógica nueva.

**Segunda entrega (opcional, fase 10)**: esos cuatro pasos con el armazón del asistente,
llamando a las mismas acciones (`collectContractPaymentSafeAction`,
`saveInstallPreferenceSafeAction`, `saveContractSignatureSafeAction`,
`markContractSignedSafeAction`) y leyendo los bloqueos de `getContractPreSignReadiness`.

Preferencias de instalación: se reutiliza lo que hay en cada camino y **no se unifican**.
En venta, las del contrato (mañana / tarde / cualquiera / personalizado, días de la
semana, fechas, notas). En prueba, `disponibilidad` con franjas horarias. Ver pregunta 1.

### 5.5 Prueba gratuita (`/asistente/prueba?lead_id=…`)

| Paso | Campos | Se reutiliza |
|---|---|---|
| 1 · Dónde | Dirección de instalación (obligatoria; elegir una del lead o crearla) | `upsertAddressSafeAction` |
| 2 · Equipos | Productos permitidos en prueba y cantidad | `productosParaPrueba`, `productosNoPermitidos` |
| 3 · Cuándo puede | Disponibilidad (días fijos o fechas, con franjas), duración, notas | `disponibilidad-editor.tsx`, `validarDisponibilidad`, `dias-prueba-editor.tsx` |
| 4 · Resumen | Lectura | `createFreeTrialSafeAction` |

Fecha e instalador **no** aparecen para el comercial (regla actual, `puedeAgendarPrueba`).
Agendar, instalar con firma, «Se la queda» y la retirada siguen en sus pantallas actuales
(`agendar-instalacion.tsx`, `sign-install-modal.tsx`, `accept-modal.tsx`,
`uninstall-modal.tsx`); el expediente enlaza a ellas. «Se la queda» devuelve
`contract_id` y el expediente salta a C1/C2.

### 5.6 Varias direcciones de entrega

Lo que ya sirve: un lead o cliente puede tener las direcciones que quiera, y el `id` no
cambia al convertir. Lo que falta: saber qué equipo va a cuál.

Diseño:

1. Paso «Direcciones»: «Añadir otra dirección de entrega». La primera es la principal.
2. Paso «Equipo y precio»: con una sola dirección de entrega no se pregunta nada. Con dos
   o más, cada equipo principal lleva «Se instala en» (por defecto la principal). Extras
   y complementos **heredan la de su principal** (no se puede partir un pack).
3. Datos: `proposal_items.installation_address_id` (columna nueva, nula) →
   `contract_items.installation_address_id` (ya existe, hoy sin usar) → al firmar, **una
   instalación por dirección distinta**, cada una con su `address_id` y sus líneas.
4. Si ninguna línea trae dirección (todo lo clásico y casi todo lo del asistente), el
   camino es el de hoy, sin tocar: una instalación, sin `address_id`.

Implicaciones que hay que resolver antes de programarlo (por eso va al final):

- La creación de la instalación está **duplicada** (`markContractSigned` en línea y
  `runPostSignSideEffects`): hay que cambiar las dos igual, o unificarlas primero.
- El guard actual es «si el contrato no tiene ninguna instalación, crea una». Con varias
  pasa a ser por dirección; un reintento a medias no debe duplicar.
- Cada instalación tendrá su cita, su técnico, su parte y su firma de conformidad.
- **Sin verificar**: qué hacen con dos instalaciones del mismo contrato los cobros «a la
  instalación» (`payment_moment = 'on_installation'`), la reserva de stock, el alta de
  mantenimientos, la activación del contrato y `cancelContractAction` (esta última ya
  recorre una lista de instalaciones). Es la auditoría previa de la fase 9.

---

## 6. Disposición en tablet (≥ 768 px)

El marco de la app se queda (menú lateral plegable y cabecera). El asistente ocupa `main`
entero, sin tarjeta ni `max-w`.

### Horizontal (≥ 1024 px, p. ej. 1180 × 820)

```
┌────┬────────────────────────────────────────────────────────────────────────┐
│    │ ‹ Expediente   Venta · Josefina Morillas            Guardado 12:41  ·  │
│ M  ├──────────┬──────────────────────────────────┬──────────────────────────┤
│ E  │ ┌──────┐ │ Calle *                          │ FALTAN                   │
│ N  │ │ pin  │ │ ┌──────────────────────────────┐ │ · Número                 │
│ Ú  │ │Entr.1│ │ │ General Weyler               │ │ · Equipo                 │
│    │ ├──────┤ │ └──────────────────────────────┘ │                          │
│ d  │ │ pin  │ │ Número          Portal           │ ORIGEN                   │
│ e  │ │Entr.2│ │ ┌────────────┐  ┌──────────────┐ │ Puerta fría              │
│ l  │ ├──────┤ │ └────────────┘  └──────────────┘ │ ┌──────────────────────┐ │
│    │ │ doc  │ │ Piso            Puerta           │ │        mapa          │ │
│ m  │ │Fiscal│ │ ┌────────────┐  ┌──────────────┐ │ │          ●           │ │
│ a  │ └──────┘ │ └────────────┘  └──────────────┘ │ └──────────────────────┘ │
│ r  │ [+ dir.] │ CP              Población        │ ┌──────────────────────┐ │
│ c  │ [ubicac.]│ ┌────────────┐  ┌──────────────┐ │ │      Siguiente  ›    │ │
│ o  │          │ └────────────┘  └──────────────┘ │ └──────────────────────┘ │
│    ├──────────┴──────────────────────────────────┴──────────────────────────┤
│    │ ▌1 Direcciones▐ │ 2 Tipo de venta │ 3 Equipo y precio │ 4 Resumen      │
└────┴────────────────────────────────────────────────────────────────────────┘
      112 px        fluido (mín. 420)                  300–340 px
```

- **Columna de variantes (112 px)**: botones de 88 px con icono `lucide` y texto. La activa
  con fondo `primary/10` y texto `primary`. Abajo, las acciones del paso.
- **Formulario**: campos de 56 px, etiqueta encima, texto de 18 px. Solo se emparejan
  campos cortos que van juntos (Número + Portal, Piso + Puerta, CP + Población).
- **Columna de resumen (fija)**: «Faltan» → origen → mapa → «Siguiente». En los pasos de
  venta, en lugar del mapa: plan, equipos y cuota o total.
- **Barra de pasos abajo**: arriba ya hay dos cabeceras; es donde la tiene la competencia;
  y llega el pulgar de quien sujeta la tablet. Un paso es pulsable si ya se visitó.
- **Teclado en pantalla**: la barra de pasos se oculta con un campo enfocado y
  «Siguiente» sigue visible en la columna derecha. **Sin verificar** en el WebView de
  Capacitor (Android e iOS): es la primera prueba de la fase 1.

### Vertical (768–1023 px, p. ej. 820 × 1180)

```
┌────┬──────────────────────────────────────────────┐
│ M  │ ‹ Expediente   Venta · Josefina   Guard.12:41│
│ E  ├────────┬─────────────────────────────────────┤
│ N  │ Entr.1 │ Calle *                             │
│ Ú  │ Entr.2 │ ┌─────────────────────────────────┐ │
│    │ Fiscal │ └─────────────────────────────────┘ │
│(p  │        │ Número            Portal            │
│ l  │        │ ┌──────────────┐  ┌───────────────┐ │
│ e  │ [+dir.]│ └──────────────┘  └───────────────┘ │
│ g  │ [ubic.]│              (scroll)               │
│ a  ├────────┴─────────────────────────────────────┤
│ d  │ Faltan: Número · Equipo                      │
│ o) │  ▸ Ver mapa               ┌────────────────┐ │
│    │                           │  Siguiente  ›  │ │
│    │                           └────────────────┘ │
│    ├──────────────────────────────────────────────┤
│    │ ▌1 Direcc.▐ │ 2 Tipo │ 3 Equipo │ 4 Resumen  │
└────┴──────────────────────────────────────────────┘
```

No caben tres columnas con el menú: el resumen **baja a una banda** sobre la barra de
pasos y el mapa se abre dentro del paso.

### Expediente en tablet

```
┌────┬────────────────────────────────────────────────────────────────────────┐
│ M  │ ‹ Leads    Josefina Morillas · 639 527 006  [llamar]                   │
│ E  │ Propuesta a medias · guardada hace 2 días por Lara                     │
│ N  ├──────────────────────────────────────────────┬─────────────────────────┤
│ Ú  │ ┌──────────────────┐  ┌──────────────────┐   │ ● Alta                  │
│    │ │ VENTA            │  │ PRUEBA GRATUITA  │   │ ● Venta   ← estás aquí  │
│    │ │ Alquiler 48 m    │  │ Sin empezar      │   │ ○ Contrato              │
│    │ │ 1 equipo · 29,90 │  │                  │   │ ○ Firma                 │
│    │ │ [Continuar]      │  │ [Pedir prueba]   │   │ ○ Instalación           │
│    │ └──────────────────┘  └──────────────────┘   │                         │
│    │ Direcciones                         [Editar] │ ┌─────────────────────┐ │
│    │ General Weyler 145, 1 · 07300 Inca           │ │ Continuar la venta ›│ │
│    │ Datos                               [Editar] │ └─────────────────────┘ │
└────┴──────────────────────────────────────────────┴─────────────────────────┘
```

---

## 7. Disposición en móvil (390 px)

A pantalla completa, tapando cabecera y barra inferior de la app.

```
┌──────────────────────────────────────┐  ← safe-top
│ ‹   Venta · Josefina         1 de 4  │  cabecera 52 px
│ ▬▬▬▬▬▬▬▬ ──────── ──────── ────────  │  progreso por tramos
│ Direcciones            Guardado 12:41│
├──────────────────────────────────────┤
│ Faltan: Número · Equipo            ⌄ │  resumen, 1 línea, pulsable
├──────────────────────────────────────┤
│ ┌──────────┬───────────┬───────────┐ │
│ │▌Entrega 1▐│ + Entrega │  Fiscal   │ │  control segmentado, 48 px
│ └──────────┴───────────┴───────────┘ │
│ ┌──────────────────────────────────┐ │
│ │ ⌕ Buscar dirección               │ │
│ └──────────────────────────────────┘ │
│ ┌──────────────────────────────────┐ │
│ │ ▸ Mapa · chincheta colocada      │ │  plegado, con su estado
│ └──────────────────────────────────┘ │
│ Calle *                              │
│ ┌──────────────────────────────────┐ │
│ │ General Weyler                   │ │  56 px, texto 17 px
│ └──────────────────────────────────┘ │
│ Número         Portal                │
│ ┌────────────┐ ┌───────────────────┐ │
│ └────────────┘ └───────────────────┘ │
│              (scroll)                │
├──────────────────────────────────────┤
│ ┌────────┐ ┌───────────────────────┐ │
│ │ Atrás  │ │      Siguiente   ›    │ │  56 px, fijo
│ └────────┘ └───────────────────────┘ │
└──────────────────────────────────────┘  ← safe-bottom
```

Expediente en móvil:

```
┌──────────────────────────────────────┐
│ ‹   Josefina Morillas       [llamar] │
│ Propuesta a medias · hace 2 días     │
│ ●──●──○──○──○  Venta               ⌄ │  línea de vida plegada
├──────────────────────────────────────┤
│ ┌──────────────────────────────────┐ │
│ │ Venta                            │ │
│ │ Alquiler 48 m · 1 equipo · 29,90 │ │
│ │ Falta: cerrar la venta           │ │
│ └──────────────────────────────────┘ │
│ ┌──────────────────────────────────┐ │
│ │ Prueba gratuita                  │ │
│ │ Sin empezar            Pedir  ›  │ │
│ └──────────────────────────────────┘ │
│ Direcciones                  Editar  │
│ General Weyler 145, 1 · Inca         │
├──────────────────────────────────────┤
│ ┌──────────────────────────────────┐ │
│ │      Continuar la venta   ›      │ │
│ └──────────────────────────────────┘ │
└──────────────────────────────────────┘
```

- **Progreso arriba**, por tramos, con el nombre del paso debajo. Tocar «1 de 4» abre la
  lista de pasos.
- **Un bloque cada vez**; las variantes, como control segmentado.
- **«Faltan: …» arriba**, una línea; se despliega en hoja. Sin nada pendiente: «Todo
  listo» en `success`.
- **Mapa plegado** con estado («sin chincheta» / «aproximada, muévela» / «colocada»). Si
  `prepararGuardado()` pide chincheta, se abre solo.
- **«Siguiente» fijo abajo** con `calc(0.75rem + var(--safe-bottom))`. En el último paso
  cambia a `variant="success"` con el verbo real.
- **Equipo y precio**: cada línea, una tarjeta plegada (nombre + cuota); se edita una a
  la vez.

---

## 8. Sistema visual y reglas

Es la app interna que ya existe: **no hay marca nueva**. Tokens de `globals.css`
(`--primary`, `--success`, `--destructive`, `--border`, `--muted`, `--card`), Inter, y
`src/shared/ui`. De `estilo-web.md` se aplica lo que vale para una herramienta; grano,
fotos en `multiply` y tipografía de marca son de web pública y no entran.

- **Radios**: `rounded-xl` en controles, `rounded-2xl` en tarjetas internas. **Regla de
  la Pared**: lo que toca el borde de la pantalla va a 0.
- **Cifras** con `tabular-nums`.
- **Contraste al sol**: etiquetas en `foreground`; texto de campo ≥ 17 px y peso 500;
  ningún estado solo por color. AA de `primary` sobre `primary/10` **sin verificar**.
- **Sin emojis, sin versalitas.** Iconos `lucide`. Los rótulos del boceto van en caja normal.
- **Presupuesto de movimiento: dos gestos.** Cambio de paso (opacidad + 12 px laterales,
  180 ms, `transition`) y pulsación (`scale(.97)`, 110 ms). El relleno del progreso, 200 ms.
  Nada más. Con `prefers-reduced-motion`, cambio seco. `:hover` solo con
  `(hover: hover) and (pointer: fine)`.

### Reglas con nombre

- **Regla del Pulgar.** Lo que avanza está en el tercio inferior (móvil) o abajo a la
  derecha (tablet). Objetivos ≥ 48 px, 56 px en campos y «Siguiente», 8 px entre ellos.
- **Regla de la Matriz.** «Faltan: …» siempre a la vista, con las palabras del campo.
  Sale de los mismos validadores que bloquean el guardado.
- **Guardar por tramos.** Al terminar un tramo, lo escrito queda en el servidor en su
  fila de siempre. La cabecera dice «Guardado 12:41» o «Sin guardar todavía». Nunca hay
  que pulsar un botón «Guardar borrador».
- **Se retoma donde se dejó.** Abrir un expediente lleva al primer paso sin terminar, en
  cualquier dispositivo. El estado lo dicta el servidor, no el aparato.
- **Nada se pierde.** Lo tecleado dentro de un tramo sin terminar se guarda en el
  dispositivo y se ofrece al volver. Caduca a las 24 h y al cerrar sesión.
- **El servidor manda.** Si el borrador local y el servidor discrepan (alguien siguió
  desde otra tablet), se enseña lo del servidor y se ofrece recuperar lo local.
- **Siguiente no regaña.** Nunca desactivado: si falta algo obligatorio lleva el foco al
  campo. Solo esperan los botones que comprometen («Cerrar venta», «Crear lead»).
- **La misma regla, dos presentaciones.** El asistente no decide nada de negocio:
  importa del módulo. Si hay que copiar una regla, es con prueba de paridad (sección 13).
- **Regla del Teclado.** `inputMode`, `autoComplete` y `enterKeyHint` correctos; fuente
  ≥ 16 px en todo campo.
- **Volver es volver.** El botón atrás retrocede un paso; desde el primero, al expediente.
- **El duplicado se ve en cuanto existe** (`DedupeWarning` en el resumen vivo).
- **Un compromiso, una confirmación.** «Cerrar venta» convierte el lead y crea contrato:
  pide confirmación con lo que va a pasar escrito.

### Don't

- No encoger el formulario de escritorio ni montar los dos a la vez.
- No modal centrado con fondo oscuro en móvil para lo nuevo.
- No crear tabla ni columna de «estado del expediente».
- No duplicar reglas sin prueba de paridad.
- No tocar `markContractSigned`, `runPostSignSideEffects` ni `createContractFromProposal`
  antes de la fase 9, y entonces solo detrás de su interruptor.
- No añadir campos que el esquema no tiene (ni «Bloque», ni «Escalera», ni «URB.»).
- No dejar DNI y teléfonos en `localStorage` más de 24 h ni tras cerrar sesión.
- No enseñar al comercial fecha ni instalador de la prueba.
- No partir un pack entre dos direcciones.
- No usar `100vh` (usar `100dvh`); no olvidar `--safe-bottom`.
- No esconder un error de guardado en un toast: se queda escrito con «Reintentar».
- No animar el mapa, el segmentado ni nada que se repita cien veces al día.
- No redirigir a nadie con el interruptor apagado.
- No dar nada por bueno sin verlo a 390 px, en tablet vertical y horizontal, y en el APK.

---

## 9. Integración

### 9.1 Rutas, no modal

Dentro de `(tenant)`: `/asistente/lead`, `/asistente/cliente`,
`/asistente/expediente/lead/[id]`, `/asistente/expediente/cliente/[id]`,
`/asistente/venta`, `/asistente/prueba`. El paso va en la URL (`?paso=2`) para que el
botón atrás de Android, el gesto de iOS y Capacitor retrocedan un paso. Cada página es un
server component que carga lo mismo que su equivalente clásica.

En móvil el contenedor es `fixed inset-0 z-40` (sobre `BottomNav`, bajo los diálogos).
Desde `md`, dentro de `main`. **Sin verificar**: que `main` deje ocupar todo el alto sin
doble scroll; puede hacer falta un layout propio para `/asistente`.

### 9.2 Quién lo ve: dos llaves

1. **Interruptor** (servidor): `company_settings.extra.asistente`, sección 10.
2. **Dispositivo táctil** (CSS): «puntero principal de dedo, o ancho menor de 1024 px».
   El ancho solo no vale: un iPad en horizontal mide 1024–1366 px.

```css
@custom-variant tactil (@media (pointer: coarse), (max-width: 1023px));
```

(**Sin verificar** que la versión instalada de Tailwind, `^4.0.0-beta.7`, acepte
`@custom-variant`; si no, la media query se escribe a mano.)

Con el interruptor encendido cada punto de entrada pinta dos enlaces y CSS enseña uno. Con
el interruptor apagado se pinta **solo el clásico, igual que hoy**. Sin detección por
JavaScript ni `user-agent`.

### 9.3 Puntos de entrada

| Dónde | Hoy | Con interruptor y en táctil |
|---|---|---|
| `Header`, botón «+ Lead» (`hidden sm:inline-flex`) | `/leads/nuevo` | `/asistente/lead`, visible también en móvil |
| `/leads` (`leads/page.tsx:154`) | `/leads/nuevo` | `/asistente/lead` |
| `/clientes` (`clientes/page.tsx:97`) | `/clientes/nuevo` | `/asistente/cliente` |
| Ficha de lead (`leads/[id]/page.tsx`: propuesta, prueba gratuita, convertir) | Tres botones | Un botón principal «Abrir expediente»; los tres se quedan debajo |
| Ficha de cliente (`clientes/[id]/page.tsx:470, 476, 808`) | `/propuestas/nueva?customer_id=…` | «Abrir expediente» |
| `/propuestas` (`propuestas/page.tsx:76`) | `/propuestas/nueva` | `/asistente/venta` (pide elegir lead o cliente) |
| `/contratos/[id]` | — | Enlace «Volver al expediente» |

Tras crear un lead en el asistente, `createLeadAction` redirige a `/leads/{id}`. Para que
el comercial caiga en el panel sin tocar esa acción, el asistente guarda una marca en
`sessionStorage` y la ficha del lead, al verla, navega al expediente. Es un parche
declarado; la solución limpia es la fase 8.

### 9.4 Validación por paso

No se crean esquemas por paso. `erroresPorPaso(schema, valores, mapaCampoPaso)` hace
`safeParse` del objeto entero y reparte cada incidencia por `issue.path[0]`. A eso se
suman las reglas que hoy solo están en los formularios (`validateStep1`, `validateStep3`,
las comprobaciones de `submit` de propuesta y de prueba), como funciones puras con prueba
de paridad. El servidor sigue validando igual y su mensaje se muestra tal cual.

**Sin verificar**: con zod 3 un `refine` de objeto no corre si un campo base falla de
forma fatal; se cubre con test.

### 9.5 Carga y error

- **Entrada**: `loading.tsx` con el esqueleto de la disposición.
- **Guardando un tramo**: «Siguiente» con `Spinner`; el paso no cambia hasta que el
  servidor responde.
- **Error de servidor** (`{ok:false,error}`): banda fija en el resumen con el texto del
  servidor, enlace al campo si se puede, y «Reintentar».
- **Sin red**: «No hay conexión. Lo que has escrito está guardado en este dispositivo.»
- **Sesión caducada**: el borrador local sobrevive al paso por `/login`.
- **Estado cambiado por otro** (la propuesta ya no es `draft`): se recarga el expediente
  y se explica («Lara cerró esta venta a las 12:10»).
- **«Cerrar venta» a medias** (aceptada pero el contrato falló): el expediente queda en
  V3 con «Generar contrato»; `createContractFromProposal` es idempotente.

### 9.6 Borrador local

`localStorage`, clave `asistente:<tramo>:<company_id>:<user_id>:<lead|cliente id o "nuevo">`,
con `version` y `guardado_en`. Escritura con 400 ms de retardo. Se descarta por versión,
por 24 h o si el servidor tiene algo más nuevo. Se borra al guardar el tramo y al cerrar
sesión. Todo acceso en `try/catch`.

---

## 10. Regla de oro: lo clásico no cambia de comportamiento

Cómo se garantiza, por capas:

1. **Interruptor por empresa, apagado por defecto.** `company_settings.extra.asistente`:

   ```json
   { "activo": false, "usuarios": null, "multi_direccion": false }
   ```

   - `activo`: enciende el asistente para la empresa. Solo **Infinity** al principio.
   - `usuarios`: lista opcional de `user_id` para pilotar con uno o dos comerciales antes
     de abrirlo a todos (`null` = todos).
   - `multi_direccion`: llave separada para la fase 9.
   - Se lee en servidor con una función que **falla cerrado**: ante error, columna
     ausente o JSON raro, el asistente está apagado y se ve lo clásico.
   - Sin migración: `extra` ya es jsonb y ya guarda `avisos_desactivados` y `email_resend`.
   - Se cambia desde una pantalla de `/configuracion` (o, al principio, con un SQL).

2. **Con el interruptor apagado no se renderiza nada nuevo**: mismos enlaces, mismo HTML
   en los puntos de entrada. Las rutas `/asistente/*` redirigen a su equivalente clásica.

3. **Código nuevo en módulo propio**: `src/modules/asistente/` y `src/app/(tenant)/asistente/`.
   Importa de los módulos existentes; ningún módulo existente importa del asistente
   (salvo los enlaces de entrada, protegidos por el interruptor).

4. **Los formularios clásicos no se tocan en las fases 1 a 9.** Las reglas que hoy viven
   dentro de ellos se **copian** a funciones puras nuevas, con pruebas de paridad
   escritas antes (sección 13). Solo cuando el asistente lleve semanas en producción se
   decide si los clásicos pasan a usar esas funciones (fase 11, opcional, un formulario
   por commit).

5. **En el servidor, solo cambios aditivos** hasta la fase 8: acciones nuevas, lecturas
   nuevas, un parámetro opcional. Las dos excepciones están aisladas y declaradas:
   fase 8 (refactor sin cambio de comportamiento de dos acciones de alta) y fase 9
   (instalación por dirección, detrás de `multi_direccion` y que solo se activa si una
   línea trae dirección, cosa que lo clásico nunca envía).

6. **Cada fase es un commit pequeño y reversible**, con `npx tsc --noEmit`, `next lint` y
   `npm test` antes, porque en este repositorio commit = despliegue.

---

## 11. Inventario de lo que se toca

### Server actions

| Acción | Fichero | Fase | Tipo de cambio |
|---|---|---|---|
| `createLeadAction` | `leads/actions.ts` | 3 | **Ninguno** (se llama tal cual) |
| `createLeadAction` → `crearLead` + `createLeadReturningIdAction` | `leads/actions.ts` | 8 | **Refactor sin cambio de comportamiento** + acción nueva |
| `createCustomerSafeAction` | `customers/actions.ts` | 3 | Ninguno |
| `createCustomerAction` → `crearCliente` + `createCustomerReturningIdAction` | `customers/actions.ts` | 8 | Refactor sin cambio de comportamiento + acción nueva |
| `updateLeadSafeAction` | `leads/actions.ts` | 5 | Ninguno |
| `convertLeadToCustomerSafeAction` | `leads/actions.ts` | — | Ninguno (la llama `markProposalAccepted` por dentro) |
| `upsertAddressSafeAction` | `addresses/actions.ts` | 4 | Ninguno |
| Acciones de geocodificación | `shared/lib/geocoding/actions.ts` | 3 | Ninguno |
| `createProposalReturningIdAction` | `proposals/actions.ts` | 5 | Ninguno |
| `updateProposalSafeAction` | `proposals/actions.ts` | 5 | Ninguno |
| `markProposalAcceptedSafeAction` | `proposals/actions.ts` | 5 | Ninguno |
| `createContractFromProposal` | `contracts/actions.ts` | 5 | Ninguno |
| `createContractFromProposal` | `contracts/actions.ts` | 9 | **Modifica**: copia `installation_address_id` de la línea de propuesta a la de contrato. Sin dirección en la propuesta, resultado idéntico al actual |
| `crearPropuesta` / `updateProposalAction` | `proposals/actions.ts` | 9 | **Aditivo**: escriben `installation_address_id` si viene; valida que la dirección sea del mismo lead o cliente |
| `markContractSigned` y `runPostSignSideEffects` | `contracts/actions.ts`, `contracts/post-sign.ts` | 9 | **Modifica comportamiento solo si** `multi_direccion` está activo y hay ≥ 2 direcciones distintas en las líneas. En cualquier otro caso, camino actual |
| `saveInstallPreferenceSafeAction`, `saveContractSignatureSafeAction`, `markContractSignedSafeAction`, `collectContractPaymentSafeAction`, `getContractPreSignReadiness` | `contracts/*` | 6 (vía wizard existente), 10 | Ninguno |
| `createFreeTrialSafeAction`, `guardarDisponibilidadPruebaSafeAction` | `free-trials/actions.ts` | 7 | Ninguno |
| `acceptFreeTrialAction`, `rejectFreeTrialSafeAction`, `agendarInstalacionPruebaSafeAction`, `signAndInstallFreeTrialSafeAction` | `free-trials/*` | 7 | Ninguno (se enlaza a sus pantallas) |
| **Nueva** `leerExpediente(tipo, id)` | `asistente/expediente-datos.ts` | 2 | Aditivo, solo lectura, con RLS |
| **Nueva** `leerAjustesAsistente()` / `guardarAjustesAsistente()` | `asistente/ajustes.ts` | 0 | Aditivo |

### Tablas y columnas

| Tabla · columna | Uso | Fase | Tipo |
|---|---|---|---|
| `company_settings.extra` (jsonb), clave nueva `asistente` | Interruptor | 0 | Aditivo, sin migración. Hay que conservar las demás claves al escribir |
| `leads` (`status`, `converted_to_customer_id`, datos) | Lectura; escritura por acciones existentes | 2–5 | Sin cambio |
| `customers` (`source_lead_id`, datos) | Lectura; escritura por acciones existentes | 2–5 | Sin cambio |
| `addresses` (`lead_id`, `customer_id`, `kind`, `is_primary`, …) | Varias direcciones de entrega | 4 | Sin cambio de esquema |
| `proposals` (`status`, `lead_id`, `customer_id`, plan) y `proposal_items` | Borrador reanudable | 5 | Sin cambio |
| **`proposal_items.installation_address_id`** | Dirección por equipo | 9 | **Columna nueva**, nula (sección 12) |
| `contract_items.installation_address_id` | Dirección por equipo | 9 | **Existe**; pasa de no usarse a usarse |
| `contracts` (`status`, `signed_at`, `pending_fields`, `preferred_install_*`) | Lectura; escritura por acciones existentes | 2, 6 | Sin cambio |
| `installations` (`status`, `scheduled_at`, `contract_id`, `address_id`) | Lectura; en fase 9, una por dirección con `address_id` | 2, 9 | Sin cambio de esquema; cambia cuántas se crean |
| `installation_items` | Reparto de líneas por instalación | 9 | Sin cambio de esquema |
| `free_trials` (`status`, `disponibilidad`, `installation_address_id`, `generated_contract_id`) | Lectura; escritura por acciones existentes | 2, 7 | Sin cambio |

### Ficheros existentes que se editan

| Fichero | Fase | Qué |
|---|---|---|
| `src/app/globals.css` | 1 | Variante `tactil` y dos transiciones. Aditivo |
| `src/app/(tenant)/layout.tsx` | 6 | Leer el interruptor y pasarlo a `Header` |
| `src/shared/components/header.tsx` | 6 | Segundo enlace, solo con interruptor |
| `leads/page.tsx`, `clientes/page.tsx`, `propuestas/page.tsx`, `leads/[id]/page.tsx`, `clientes/[id]/page.tsx`, `contratos/[id]/page.tsx` | 6 | Enlaces de entrada, solo con interruptor |
| `leads/actions.ts`, `customers/actions.ts` | 8 | Refactor de alta |
| `proposals/schemas.ts`, `proposals/actions.ts`, `contracts/actions.ts`, `contracts/post-sign.ts` | 9 | Dirección por línea |
| Formularios clásicos (`leads/create-form.tsx`, `customers/create-form.tsx`, `proposals/create-form.tsx`, `free-trials/create-form.tsx`, `addresses/address-form.tsx`) | 11 (opcional) | Usar las funciones compartidas. **No antes** |

Para reutilizar `ItemEditor` (no exportado, dentro de `proposals/create-form.tsx`) sin
tocar ese fichero, la fase 5 necesita **una** edición mínima: añadir `export` a la
función. Es aditivo y no cambia el formulario; se declara aquí como la única excepción a
«no tocar los clásicos». Lo mismo si hiciera falta para piezas internas de
`free-trials/create-form.tsx` (**sin verificar** cuáles).

---

## 12. Migraciones

Una sola, y solo para la fase 9.

```
supabase/migrations/<fecha>_proposal_items_direccion_instalacion.sql
```

- `alter table public.proposal_items add column if not exists installation_address_id uuid
  references public.addresses(id) on delete set null;`
- Índice parcial `where installation_address_id is not null`.
- `comment on column` explicando que nulo = dirección principal, como hasta ahora.
- `notify pgrst, 'reload schema';` (como hacen las migraciones recientes del repositorio).
- No toca datos, ni políticas (hereda las de `proposal_items`), ni triggers.
  **Sin verificar**: que ninguna política o vista enumere columnas de `proposal_items`.

Tolerancia a despliegue no atómico (commit = deploy, la migración se aplica aparte):

1. **Primero la migración, después el código.** Con la columna puesta y el código viejo,
   nada cambia: nadie la escribe ni la lee.
2. El código nuevo **solo incluye la clave en el `insert` cuando hay valor**. Si por error
   se desplegara antes que la migración, lo clásico seguiría funcionando porque nunca
   envía esa clave; fallaría solo el asistente con varias direcciones, que además exige
   `multi_direccion`.
3. `multi_direccion` se enciende a mano **después** de comprobar la columna en producción
   con la Management API (método de `consultar-supabase-produccion`).
4. No se regeneran los tipos de Supabase (siguen en `any`, según la nota del proyecto).
5. Vuelta atrás: apagar `multi_direccion`. La columna se queda; es inofensiva.

Las fases 0 a 8, 10 y 11 **no necesitan migración**.

---

## 13. Pruebas

### Unitarias (vitest, nuevas)

| Fichero | Qué cubre |
|---|---|
| `asistente/estado-expediente.test.ts` | Cada estado de la sección 4, las combinaciones (venta + prueba, varias propuestas, contrato firmado con IBAN provisional), y que nunca devuelve un estado sin paso de reanudación |
| `asistente/errores-por-paso.test.ts` | Reparto de incidencias de zod por paso; el caso del `refine` que no corre |
| `asistente/borrador.test.ts` | Versión, caducidad, clave por usuario/empresa/expediente, «el servidor manda» |
| `asistente/ajustes.test.ts` | Falla cerrado: `null`, `{}`, JSON raro, lista de usuarios |
| `asistente/reparto-direcciones.test.ts` (fase 9) | Agrupar líneas por dirección; extras con su principal; todo nulo → un solo grupo sin dirección |

### De paridad (antes de usar cada función copiada)

La lógica clásica vive dentro de componentes y no se puede llamar desde un test. La
paridad se hace así, **sin tocar los formularios**:

1. Se escribe la función pura copiando la regla línea a línea (`validarAltaLead`,
   `montarFormDataLead`, `validarAltaCliente`, `montarFormDataCliente`,
   `montarPayloadPropuesta`, `validarLineasPropuesta`, `montarPayloadPrueba`).
2. Se escribe una **tabla de casos** con la entrada y la salida que produce hoy el
   formulario, sacada de leer su código: particular, empresa, autónomo (que guarda
   `legal_name = nombre + apellidos` y `trade_name = ""`), origen propio
   (`propio:<uuid>` → `origin:"other"` + `origen_id`), dirección sin calle, CP incompleto,
   producto sin mantenimiento (`sinMantenimiento`), complemento, renting con duración.
3. **Paridad con el servidor**: cada salida de `montar…` se pasa por el esquema zod real
   (`leadCreateSchema`, `customerCreateSchema`, `proposalCreateSchema`, el de pruebas) y
   debe validar.
4. **Paridad por captura** (una vez por formulario, manual): rellenar el clásico en local
   con los casos de la tabla, copiar el cuerpo de la petición desde las herramientas del
   navegador y pegarlo como valor esperado del test. Así el test no depende de haber
   leído bien el código.
5. Si en la fase 11 un clásico pasa a usar la función, esos mismos tests son su red.

### Manuales (a 390 px, tablet vertical 820 × 1180, tablet horizontal 1180 × 820, y APK)

Con el interruptor **apagado** (regresión, en cada fase):

- [ ] Escritorio: crear lead, cliente, propuesta, contrato directo y prueba; todo igual.
- [ ] Móvil y tablet: los mismos cinco, por los formularios de siempre.
- [ ] `/asistente/…` escrito a mano redirige a lo clásico.

Con el interruptor **encendido**:

- [ ] Lead particular, empresa y autónomo con una mano, sin zoom ni scroll horizontal.
- [ ] Calle que no está en el mapa: pide chincheta y deja guardar al moverla.
- [ ] Duplicado por teléfono y por DNI: avisa antes del resumen.
- [ ] Cerrar la app a mitad de un paso y volver: recupera lo tecleado.
- [ ] Empezar la venta en el móvil, dejarla con un equipo puesto, abrir el expediente en
      la tablet: retoma en «Equipo y precio» con la línea.
- [ ] Mientras tanto, abrir la misma propuesta en escritorio (`/propuestas/[id]/editar`),
      cambiar el precio; al volver al asistente se ve el precio nuevo.
- [ ] Cerrar venta desde lead: lead `converted`, cliente creado, direcciones movidas,
      contrato creado; el expediente pasa a C1 o C2 según falten datos.
- [ ] Precio bajo mínimo como nivel 3: queda «Esperando aprobación» y no hay contrato.
- [ ] Cobros → preferencias → firma: instalación «por agendar» con las preferencias a la vista.
- [ ] Firma con IBAN provisional: «Firmado, falta validar IBAN».
- [ ] Prueba gratuita desde lead: sin fecha ni instalador para el comercial; aparece en
      «por agendar» para el admin.
- [ ] «Se la queda»: el expediente salta al contrato.
- [ ] Venta y prueba a la vez: dos tarjetas, botón principal correcto.
- [ ] Teclado en pantalla: «Siguiente» visible en las tres disposiciones, en Android e iOS.
- [ ] Botón atrás de Android y gesto de iOS: un paso atrás, nunca fuera de golpe.
- [ ] Sin cobertura al guardar: mensaje, nada perdido, «Reintentar» funciona.
- [ ] `prefers-reduced-motion`: sin animaciones.
- [ ] Portátil con pantalla táctil y tablet con ratón: se puede llegar a lo clásico.

Fase 9, además:

- [ ] Contrato con una sola dirección o sin dirección en líneas: una instalación,
      idéntica a las de antes.
- [ ] Dos direcciones, dos equipos: dos instalaciones, cada una con su `address_id` y su equipo.
- [ ] Pack con extra: el extra va con su principal.
- [ ] Firma presencial y firma remota dan el mismo resultado.
- [ ] Repetir la firma o reintentar tras un fallo no duplica instalaciones.
- [ ] Cancelar el contrato cancela las dos instalaciones.

---

## 14. Fases

Cada fase se despliega sola, no cambia nada para quien tenga el interruptor apagado y se
deshace con `git revert` de su commit. Hasta la fase 6 el asistente solo se alcanza
escribiendo la URL.

| Fase | Qué | Ficheros | Hecho cuando |
|---|---|---|---|
| **0 · Interruptor** | Leer y guardar `extra.asistente`; fallo cerrado | Crear `asistente/ajustes.ts` (+ test). Opcional: fila en `/configuracion` | Tests verdes; con todo apagado en producción no se ve ningún cambio |
| **1 · Armazón** | Las tres disposiciones, barra de pasos, variantes, resumen vivo, pie; sin datos | Crear `asistente/armazon.tsx`, `barra-pasos.tsx`, `columna-variantes.tsx`, `resumen-vivo.tsx`, `pie-accion.tsx`, `tipos.ts`, `use-paso-url.ts`. Tocar `globals.css` | Visto en 390, 820 × 1180 y 1180 × 820 y en el APK; teclado y botón atrás comprobados |
| **2 · Expediente en lectura** | `estadoExpediente` + panel que solo enlaza a las pantallas clásicas | Crear `asistente/estado-expediente.ts` (+ test), `expediente-datos.ts`, `panel-expediente.tsx`, rutas `asistente/expediente/…` | Diez expedientes reales de Infinity en estados distintos dan el estado y el botón correctos |
| **3 · Alta** | Asistente de lead y de cliente directo | Crear `asistente/alta/validacion.ts`, `montar-form-data.ts` (+ tests de paridad), `use-alta.ts`, `asistente-lead.tsx`, `asistente-cliente.tsx`, `errores-por-paso.ts`, `use-borrador.ts` (+ tests), rutas | Paridad verde; los tres tipos de lead y un cliente creados desde el asistente son indistinguibles en BD de los creados por el clásico |
| **4 · Direcciones** | Paso de direcciones: varias de entrega, «la fiscal es la misma» | Crear `asistente/paso-direccion.tsx`, `use-direccion-form.ts` | Direcciones creadas y editadas desde el asistente se ven bien en la ficha clásica |
| **5 · Venta** | Tipo de venta, equipo y precio, resumen, borrador en servidor, cerrar venta | Crear `asistente/venta/use-propuesta.ts`, `montar-payload.ts` (+ paridad), `asistente-venta.tsx`, ruta. `export` de `ItemEditor` | Paridad verde; venta dejada a medias se retoma en otro dispositivo; cerrar venta acaba en contrato |
| **6 · Entradas y contrato** | Enlaces de entrada con interruptor; «Volver al expediente» en el contrato; el expediente abre `ContractCompleteWizard` | Tocar los ficheros de entrada de la sección 11 | Con interruptor apagado, HTML de entrada idéntico; encendido para un usuario piloto de Infinity, recorre lead → firma → instalación por agendar sin salir a buscar nada |
| **7 · Prueba gratuita** | Asistente de prueba y sus estados en el panel | Crear `asistente/prueba/montar-payload.ts` (+ paridad), `asistente-prueba.tsx`, ruta | Prueba pedida desde el asistente aparece igual que una clásica en «por agendar»; «Se la queda» lleva al contrato |
| — | **Piloto**: un comercial con tablet y otro con móvil, una semana | — | Lista de fallos cerrada; decidir si se abre a toda Infinity |
| **8 · Aterrizaje directo** | Alta que devuelve el id; quitar el parche de `sessionStorage` | Tocar `leads/actions.ts`, `customers/actions.ts` | Alta clásica idéntica (normal, desde lead, duplicado, sin dirección); el asistente cae en el panel |
| **9 · Equipo por dirección** | Auditoría previa, migración, copia a contrato, instalación por dirección; llave `multi_direccion` | Migración; tocar `proposals/schemas.ts`, `proposals/actions.ts`, `contracts/actions.ts`, `contracts/post-sign.ts`; crear `reparto-direcciones.ts` (+ test) | Auditoría escrita; pruebas manuales de la fase 9 pasadas con la llave encendida, y repetidas con la llave apagada sin diferencias |
| **10 · Contrato con el armazón** (opcional) | Cobros, preferencias y firmas con la disposición del asistente | Crear `asistente/contrato/…` | Mismo resultado en BD que con `ContractCompleteWizard` |
| **11 · Unificar** (opcional) | Los clásicos usan las funciones compartidas, uno por commit | Formularios clásicos | Tests de paridad verdes y prueba manual del clásico tras cada commit |

Orden recomendado de valor: 0 → 1 → 2 → 3 → 4 → 5 → 6 (ya se puede vender de punta a
punta) → 7 → piloto → 8 → 9.

---

## 15. Riesgos y vuelta atrás

| Riesgo | Por qué | Mitigación | Vuelta atrás |
|---|---|---|---|
| Regresión en lo clásico | commit = despliegue | Clásicos sin tocar hasta la fase 11; cambios de servidor aditivos; regresión manual con interruptor apagado en cada fase | `git revert` de la fase |
| La copia de reglas diverge del clásico con el tiempo | Dos sitios con la misma regla | Tests de paridad por captura; comentario cruzado en ambos ficheros; fase 11 la elimina | — |
| `estadoExpediente` se equivoca con datos reales raros | Propuestas duplicadas, contratos legados, pruebas anteriores al 26-11 | Fase 2 solo lectura con expedientes reales; ante un caso no reconocido, el panel enseña los enlaces clásicos en vez de inventar un paso | Interruptor |
| Dos personas editan la misma propuesta | Es reanudable desde cualquier sitio | `updateProposalAction` borra y reinserta líneas: gana el último. Se recarga al entrar al paso y se avisa si `updated_at` cambió | — |
| «Cerrar venta» a medias | Aceptada y convertida, contrato fallido | Estado V3 con «Generar contrato»; la acción es idempotente | — |
| Leads convertidos por error | «Cerrar venta» convierte el lead, y eso no se deshace desde la app | Confirmación con texto claro; es el mismo efecto que el botón actual «Aceptar» | Manual, como hoy |
| Fase 9: instalaciones duplicadas, cobros o stock mal repartidos | Lógica de post-firma duplicada en dos sitios, efectos no auditados | Auditoría antes de programar; llave propia; solo se activa con ≥ 2 direcciones; tests del reparto; primer contrato real acompañado | Apagar `multi_direccion`; las instalaciones ya creadas se corrigen a mano |
| Migración y código desincronizados | Se aplican por separado | Migración primero; clave solo cuando hay valor; llave después de comprobar la columna | Llave apagada |
| Teclado tapa «Siguiente» | WebView de Capacitor | Primera prueba de la fase 1, en dispositivo | — |
| `ItemEditor` no cabe en 390 px | Pensado para tarjeta ancha | Una línea abierta cada vez; si no basta, envoltorio propio de presentación que reutilice sus funciones | — |
| Datos personales en el dispositivo | DNI y teléfono en `localStorage` | 24 h, borrado al guardar el tramo y al salir, clave por usuario | — |
| Detección táctil equivocada | Tablets con ratón, portátiles táctiles | Lo clásico siempre accesible por enlace y URL | — |
| Carga pesada con mala cobertura | `/propuestas/nueva` carga todo el catálogo y todos los clientes | El asistente no carga `listCustomers()` (ya sabe para quién es) | — |
| Escribir `extra.asistente` pisa otras claves | `extra` es un jsonb compartido | Leer–fusionar–escribir como hace `config/notificaciones/actions.ts`; test | — |

**Plan de vuelta atrás, de menor a mayor:**

1. **Un comercial tiene un problema**: usa «Abrir formulario clásico»; o se le quita de
   `usuarios`. Sin despliegue.
2. **El asistente falla en general**: `activo: false`. Sin despliegue; efecto en la
   siguiente carga de página. Nada de lo guardado se pierde: son leads, propuestas y
   contratos normales que se siguen desde las pantallas de siempre.
3. **Una fase rompe algo con el interruptor apagado** (no debería poder): `git revert`
   del commit de esa fase.
4. **Fase 9**: `multi_direccion: false`. La columna se queda.

Lo que hace posible todo esto es que **no hay datos propios del asistente**: apagarlo no
deja nada huérfano.

---

## 16. Preguntas abiertas

1. **Preferencias de instalación en la venta**: ¿basta lo que ya guarda el contrato
   (mañana / tarde / cualquiera / personalizado + días de la semana + fechas + notas) o
   quieres franjas horarias como en las pruebas gratuitas? Lo segundo exige columna nueva
   en `contracts` y tocar a quien agenda.
2. **Varios equipos en varias direcciones**: ¿confirmas **una instalación por dirección**
   (cita, técnico, parte y firma de conformidad separados)? ¿Y el cobro «a la
   instalación», se cobra en la primera, se reparte, o lo decide quien cobra?
3. **Qué tipo llevan las direcciones de entrega**: propongo `home` en particular y
   `office` en empresa, la primera como principal, y `fiscal` solo si se desmarca «la
   fiscal es la misma» (si se deja marcada, se guarda una sola dirección, sin copia).
4. **Piloto**: ¿el interruptor por empresa basta (toda Infinity a la vez) o empezamos por
   uno o dos comerciales con la lista de usuarios?
5. **Alta directa de cliente** (sin pasar por lead): ¿la mantenemos visible para todos en
   el asistente o solo para admin y oficina, dejando al comercial siempre por lead?

---

## 17. Decisiones de Mario (2026-11-30) — MANDAN sobre lo anterior

0. **Interruptor = «Visión apps»** en la configuración del admin, con dos opciones: **AS** (el asistente nuevo) o **Por defecto** (lo clásico). Sustituye a `company_settings.extra.asistente.activo`; se guarda en el mismo sitio (`extra.vision_apps = 'as' | 'default'`, falla cerrado a `default`). Sin lista de usuarios: se activa para toda la empresa.
1. **Preferencias de instalación en venta = igual que en pruebas gratuitas** (franjas por día). El admin puede modificarlas después y **no le obligan**: son preferencias, no restricciones al agendar. Implica guardar la disponibilidad en el contrato con el mismo formato que `free_trials.disponibilidad` (columna nueva aditiva en `contracts`; verificar formato antes).
2. **Varias direcciones: configurable en cada caso.** Al cerrar una venta con equipos en varias direcciones se elige si es **una instalación por dirección** o **una sola**, y cómo se cobra lo que se cobra al instalar (primera instalación / repartido). Sigue siendo la fase 9.
3. **Tipos de dirección:** Particular, Oficina, Fiscal, y poder crear **más con nombre** (p. ej. «Oficina 2» por otra sede, «Segunda residencia»). Verificar si `addresses.kind` admite eso o hace falta una etiqueta libre (`label`) además del kind.
4. **Piloto: todos los comerciales de Infinity a la vez**, gobernado por el interruptor «Visión apps».
5. **Alta directa de cliente: cualquiera.** Verificado el 30-11: `createCustomerAction` no comprueba rol, ya se puede hoy desde /clientes/nuevo.
6. **Referencia visual (30-11, tarde):** prototipo «Alta de contrato — 5 pasos» de Mario, en https://claude.ai/artifact/AYFXHNJxUUsz6zGUyUzgjL (copia del fuente en `docs/referencia-asistente-alta-contrato.dc.html`). De él se toma **la disposición y el recorrido**, no sus importes ni sus reglas.
7. **Disposición (lo decide Claude, «como tu consideres»):** la del prototipo. En tablet: cabecera (migas, título, «Borrador · se guarda solo», selector Contrato/Prueba, estado «faltan N datos»), **barra de pasos arriba** y pulsable, formulario en tarjetas, columna derecha «Qué falta» → «Origen y comercial» → «Notas para el instalador», y **pie fijo con Atrás / Siguiente** (en móvil, pegado abajo, al alcance del pulgar). La columna de variantes de la sección 6 desaparece: las direcciones son una tarjeta más dentro del paso 1 y solo crecen cuando hay varias (fase 9). Equipo elegido como en el prototipo: **tipo de equipo con foto → modelos con precio → unidades**.
8. **Recorrido:** el **lead es una pantalla corta** con lo básico. Cuando el lead pasa a cliente (o se da de alta un cliente directo), se usa el **recorrido único del prototipo**: Datos → Tarifas → Datos de pago → Resumen y firma → Pago inicial, con el selector Contrato/Prueba arriba. **Nada de lo escrito se pierde**: lo del lead llega rellenado y cada paso se guarda en el servidor (cliente, propuesta en borrador, contrato) con las acciones de hoy, de modo que se puede dejar a medias y retomar. Sustituye a la secuencia alta → expediente → venta → contrato como recorrido principal; el expediente queda para retomar.
9. **Menú del comercial:** con «Visión apps» en AS, en tablet y móvil se cambia el marco por el menú del prototipo (Nuevo contrato, Mis datos, Mis referidos, Mi calendario, Mis mensajes, Mi caja, Mi panel, Base de datos, Ajustes), pero **cada entrada solo sale si el usuario tiene ese módulo habilitado** (mismos permisos que el menú actual). Va en una fase propia.
10. **Reglas del prototipo SIN verificar contra el CRM** (no se programan hasta que Mario las confirme o se vea que ya están en la configuración): fianza 79 € por equipo (50 € con rebaja del comercial), alquiler HORECA sin fianza y 300 € de instalación, Menorca +500 € de instalación, financiación de 3 a 60 meses con cuota mínima de 30 €/mes, puntos 1 por compra y 0,25 por alquiler, y la lista de orígenes. El asistente toma precios, catálogo, orígenes y puntos de lo que ya hay en el CRM.

---

## 18. Plan revisado tras 17.6–17.10 (Fable, 2026-11-30) — sustituye a la sección 14 desde la fase 1

Obsoleto por 17.7–17.9: diagrama y tabla de reanudación de la sección 4 (se conserva «no hay tabla nueva»); 5.1–5.4 (5.5 pasa a ser el selector Prueba, 5.6 sigue); columna de variantes y resumen vivo de la 6; de la 7 solo queda «pie pegado abajo»; de la 9, las rutas de expediente/venta/prueba, `extra.asistente` y el parche de `sessionStorage` (siguen 9.4–9.6).

### Lo verificado en el código

- `convertLeadToCustomerSafeAction(leadId)` devuelve `{ok, customer_id}`. `createMinimalLeadAction` (free-trials/quick-create-actions.ts) devuelve `{ok,id,name}` sin redirigir.
- `createCustomerAction` y `createContractFromProposal` **redirigen** y no devuelven el id → hacen falta variantes que lo devuelvan.
- `createProposalReturningIdAction` devuelve el id; `updateProposalSafeAction` no edita propuestas `accepted` → **el paso 4 es un punto sin retorno** (Tarifas pasa a solo lectura).
- `ContractCompleteWizard`: Cobros → Preferencia → Firmas → Resumen. El prototipo invierte el orden (firma → pago inicial). Cobro inicial: `cash, card, bizum, transfer`; `when`: `now` | `on_installation`. No existe «domiciliación» como pago inicial.
- IBAN: `createBankAccountSafeAction` cuelga del cliente (sirve en el paso 3). Mandato SEPA: `createSepaMandateAction`, restringido por rol.
- `addresses.label` ya existe → 17.3 sin migración. `contracts` no tiene `disponibilidad` (solo `free_trials`).
- Productos con `category_id`, `category_name` y `main_image_url` → foto → modelo → precio viable.
- Filtro del menú por módulos duplicado en `(tenant)/layout.tsx` y `shared/components/sidebar.tsx`.

### Recorrido único (el paso se calcula, no se guarda)

| Paso | Se guarda al pulsar «Siguiente» | Acción | Se retoma aquí si… |
|---|---|---|---|
| Lead | Lead | `createMinimalLeadAction` o `createLeadAction` | Lead sin convertir |
| 1 Datos | Cliente y dirección | `convertLeadToCustomerSafeAction` o alta directa; `updateCustomerSafeAction`; `upsertAddressSafeAction` | Cliente sin propuesta viva ni contrato, con datos por rellenar |
| 2 Tarifas | Propuesta `draft` | `createProposalReturningIdAction`; `updateProposalSafeAction` | Cliente completo sin propuesta, o propuesta sin líneas |
| 3 Datos de pago | Cuenta bancaria del cliente | `createBankAccountSafeAction` | Propuesta `draft` con líneas |
| 4 Resumen y firma | Propuesta `accepted`, contrato, preferencias, firmas | `markProposalAcceptedSafeAction`; generar contrato; `saveInstallPreferenceSafeAction`; `saveContractSignatureSafeAction`; `markContractSignedSafeAction` | Propuesta `accepted` sin contrato, o contrato sin firmar |
| 5 Pago inicial | Cobros | `collectContractPaymentSafeAction` | Contrato firmado con pagos iniciales pendientes |

Propuesta `pending_approval`: paso 2 en lectura, «Esperando aprobación». En Prueba, el paso 1 se guarda en servidor; equipos y disponibilidad en borrador local hasta `createFreeTrialSafeAction`.

### Fases

| Fase | Qué | Hecho cuando |
|---|---|---|
| 0 · Interruptor | HECHA (68ecb45) | — |
| 1 · Armazón | Cabecera, barra de pasos arriba, tarjetas, columna derecha, pie Atrás/Siguiente, `?paso=`; `guardia.ts` redirige con `default`; ruta `asistente/alta` | Visto en 390, 820×1180, 1180×820 y APK; teclado y atrás correctos |
| 2 · Estado del recorrido | `recorrido.ts` (`pasoDeRecorrido`, + test) y `recorrido-datos.ts` | Diez clientes reales de Infinity dan el paso correcto |
| 3 · Lead corto | Nombre, teléfono, origen, nota; «Pasar a cliente» | Lead igual que uno clásico; llega rellenado al paso 1 |
| 4 · Paso 1 Datos | Cliente + dirección con `label`; «Qué falta» (`que-falta.ts` + test) | Se ve bien en la ficha clásica |
| 5 · Alta directa | Cliente directo devolviendo el id | Indistinguible del clásico; sigue en el paso 2 |
| 6 · Paso 2 Tarifas | Modalidad → tipo con foto → modelo con precio → unidades; precios del CRM | Propuesta en borrador igual que una clásica; se retoma en otro dispositivo |
| 7 · Paso 3 Datos de pago | IBAN y titular | IBAN en la ficha del cliente |
| 8 · Paso 4 Resumen y firma | Aceptar propuesta, generar contrato devolviendo el id, firmas | Contrato firmado e instalación por agendar idénticos al clásico |
| 9 · Paso 5 Pago inicial | `collectContractPaymentSafeAction` ahora / al instalar | Cobro y wallet iguales que desde el contrato |
| 10 · Selector Prueba | Paso 1 + equipos + disponibilidad → `createFreeTrialSafeAction` | Aparece en «por agendar» igual que una clásica |
| 11 · Entradas y retomar | Enlaces al asistente con AS y táctil; «Seguir donde lo dejé» | Con `default`, HTML idéntico |
| 12 · Disponibilidad en contrato (17.1) | Migración `contracts.disponibilidad` (formato `disponibilidadSchema`) | Migración antes que el código; lo clásico sigue igual |
| 13 · Menú del comercial (17.9) | Sustituye a BottomNav y cajón con AS y táctil; filtro puro compartido | Con `default`, marco idéntico; cada entrada desaparece con su módulo apagado |
| — · Piloto | Todos los comerciales de Infinity | Lista de fallos cerrada |
| 14 · Varias direcciones | La antigua fase 9 con la elección de 17.2 | Como estaba |

Menú (fase 13): Nuevo contrato → `/asistente/alta`; Mis datos → `/clientes`; Mis referidos → `/referidos`; Mi calendario → `/agenda`; Mis mensajes → `/chat` (sin verificar); Mi caja → `/wallet` (no hay «caja del comercial»); Mi panel → `/puntos`; Base de datos → **no existe**; Ajustes → `/perfil`.

### Preguntas para Mario (cambian el resultado)

1. ¿Firma → pago inicial (prototipo) o cobro antes de firmar (hoy)?
2. «Financiada»: ¿es renting, contado con financiera o algo nuevo?
3. Pago inicial por domiciliación: ¿se añade o significa «no se cobra hoy»?
4. ¿El comercial crea y firma el mandato SEPA en el paso 4?
5. ¿Qué espera ver en Mi caja, Base de datos, Mis mensajes y Mi panel?
6. Generado el contrato, ¿cambiar equipo o precio exige anular y rehacer, como hoy?
7. Para devolver el id: ¿se parten `createCustomerAction` y `createContractFromProposal` en núcleo + envoltorio (toca dos acciones clásicas sin cambiar su comportamiento) o se leen sus redirecciones (sin tocarlas, pero frágil)?

### Respuestas de Mario a la sección 18 (2026-11-30) — MANDAN

1. **Orden: firma y después pago inicial.** El contrato lo hace el comercial; el pago inicial puede quedar **pendiente para la instalación** o ir por otro método (giro/remesa…). El paso 5 no obliga a cobrar en el acto.
2. **Financiada = con financiera, para particular; renting = empresa.** Verificado: `chosen_plan_type` ya admite `financing` y `financiers.kind` distingue `renting_strict` / `financing`. Sin verificar: que `proposalCreateSchema` acepte `financing` como plan elegido (el informe solo vio `cash`, `rental`, `renting`); revisar en la fase 6.
3. **Domiciliación se añade como forma de pago** del pago inicial y se cobra cuando se pase el giro. Ojo: la **cuota** puede ir domiciliada y a la vez la **fianza** u otro pago inicial ir al contado, con tarjeta, etc. → la forma de pago se elige **por concepto**, no una para todo el contrato. Hoy `direct_debit` existe como método de los cobros periódicos (`complete-wizard.tsx`, `payment-history-dialog.tsx`), no en `collectContractPaymentSafeAction`; revisar en la fase 9 qué hace falta para admitirlo en el pago inicial (posible cambio de servidor).
4. **Mandato SEPA: lo firma el cliente**, no el comercial. Se puede dejar pendiente y «Finalizar» igualmente: queda pendiente y **el contrato no se activa si no está firmado e instalado** (confirmar en la fase 8 que la activación actual ya exige ambas cosas).
5. **Mi caja = wallet**: lo que el comercial ha cobrado en tarjeta o efectivo, que el admin valida y deja a 0 (flujo actual del wallet). Siguen sin respuesta Base de datos, Mis mensajes y Mi panel → hasta que diga otra cosa: Mis mensajes → `/chat`, Mi panel → `/puntos`, y **Base de datos no se pone**.
6. **Cambio de equipo tras el contrato = anexo de cambio de equipo** y se continúa; contrato nuevo solo si lo quiere el cliente. Verificado: **no existe** hoy un anexo de cambio de equipo en el CRM (solo la etiqueta «Renting (anexo financiera)» en config de contratos). Queda fuera del asistente: es una funcionalidad aparte que hay que diseñar.
7. **Devolver el id: lo que recomiende Claude** → se parten `createCustomerAction` y `createContractFromProposal` en núcleo + envoltorio (como ya se hizo con `crearPropuesta`). Las acciones clásicas siguen haciendo exactamente lo mismo (llaman al núcleo y redirigen); el asistente llama al núcleo. Es la única excepción a «solo aditivo» y va con su propio commit y prueba manual del alta y del contrato clásicos.
