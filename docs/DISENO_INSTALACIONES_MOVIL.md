# Instalaciones en tablet y móvil — diseño del recorrido del instalador

Fecha: 2026-12-02 · Estado: **diseño, nada implementado** · Ámbito: tablet y móvil, detrás de «Visión apps = AS». El escritorio y las pantallas actuales no cambian.

Encargo de Mario: «Repasa y optimiza las instalaciones tal y como hemos modificado la visión y la selección de pantallas con el resto de la app», y antes, «mejorar la parte UX de los instaladores».

Cómo leerlo:

- **VERIFICADO** = leído en `src/` o en `supabase/migrations/` el 2026-12-02, con fichero:línea.
- **SUPUESTO** = deducido, sin comprobar.
- No se ha consultado la base de producción ni se ha visto ninguna pantalla en dispositivo. Las pulsaciones están contadas sobre el código.

Índice: 1 North Star · 2 Recorrido actual · 3 Fricciones · 4 Fallos que no son de diseño · 5 Propuesta · 6 Disposición · 7 Sistema visual y reglas · 8 Integración · 9 Fases · 10 Riesgos · 11 Preguntas para Mario · 12 Ficheros críticos

---

## 1. North Star y rechazo del default

### North Star — «El parte en la carpeta de pinza»

El técnico rellena el parte de rodillas bajo un fregadero, con una mano mojada y el móvil apoyado en la encimera. En dos momentos se lo pasa al cliente para que firme. Ante una duda, la pregunta es: **«¿se hace con una mano, sin leer letra pequeña, y se le puede dejar el móvil al cliente sin que vea nada que no deba?»**

Es el mismo talonario del asistente de venta (`docs/DISENO_ASISTENTE_VENTA_MOVIL.md`, sección 1), con otra hoja: aquí no se vende, se deja constancia.

### Lo que NO va a ser

- **No es el parte actual con otros colores.** Hoy es una capa a pantalla completa abierta desde un botón de la ficha, con seis botones numerados sin nombre en móvil.
- **No son modales centrados con fondo oscuro.** Hoy lo son la pausa, la incidencia y la confirmación de mantenimientos.
- **No es un flujo nuevo de negocio.** Mismas acciones de servidor, mismos bloqueos, mismos efectos al cerrar.
- **No es una tabla de «estado del parte».** El paso se calcula de lo que ya hay guardado.
- **No tiene modo sin conexión** (igual que el asistente). Sí tiene que fallar bien sin cobertura.

---

## 2. Recorrido actual, verificado

### 2.1 Marco del técnico puro

| Hecho | Dónde |
|---|---|
| «Solo técnico» = `installer` sin rol de gestión ni comercial | `src/shared/lib/auth/role-scope.ts:278-282` |
| El guard de rutas solo se le aplica a él; excepciones `/contratos/<id>` y `/configuracion/menu-movil`; si no pasa, a `/mi-dia` | `src/app/(tenant)/layout.tsx:83-103` |
| Su barra inferior por defecto: Mi día, Agenda, Clientes, Mantenimientos, Mi furgoneta. **Instalaciones no está** | `src/shared/lib/modules.ts:177-179` |
| El menú del asistente no se le aplica: `usaMenuComercial` excluye al que solo es `installer` | `src/modules/asistente/menu-comercial.ts:62-64` |
| El reloj de fichaje va en la cabecera | `src/shared/components/header.tsx:126` |

Rutas que existen y puede usar: `/mi-dia`, `/agenda`, `/instalaciones`, `/mantenimientos`, `/incidencias`, `/mi-furgoneta`, `/clientes`, `/rutas`, `/comisiones`, `/fichajes`, `/gastos`, `/chat` (`modules.ts:77-139`). **No existe `/fichaje`** en singular.

### 2.2 De «Mi día» al parte

| # | Pantalla | Qué hace | Dónde |
|---|---|---|---|
| 1 | `/mi-dia` | Lista sus instalaciones (`scheduled`, `in_progress`, `paused`), mantenimientos y citas de hoy, más lo atrasado. Mapa, «Ordenar por ruta», «Navegar en Google Maps» | `src/modules/my-day/actions.ts:52-82`; `src/app/(tenant)/mi-dia/page.tsx:264-419` |
| 2 | Tarjeta del trabajo | Hora, estado, cliente, dirección, «Llamar», «WhatsApp», «Ruta» y botón principal de 48 px | `mi-dia/page.tsx:313-413` |
| 3 | `/instalaciones/[id]` | El botón de Mi día no abre el parte: lleva a la ficha. Allí puede saltar un modal de avisos | `mi-dia/page.tsx:381-398`; `instalaciones/[id]/page.tsx:425` |
| 4 | Fila de acciones de la ficha | Agendar, Dividir, enviar confirmación, tarjeta de preparación técnica, **«Abrir parte de instalación»**, PDF, volver | `instalaciones/[id]/page.tsx:463-562` |
| 5 | Parte | Capa `fixed inset-0 z-50` gobernada por un `useState`. No hay ruta ni entrada de historial | `src/modules/installations/installation-wizard.tsx:197, 678-679` |

### 2.3 Pasos del parte de instalación

Definidos en `installation-wizard.tsx:121-128`.

| Paso | Qué pide | Qué se guarda y cuándo | Acción | Bloqueo para avanzar |
|---|---|---|---|---|
| 1 Iniciar | Cliente, dirección, teléfono, cita, manuales. Botón «Iniciar parte (capturar GPS)» | `status='in_progress'`, `started_at`, distancia a la dirección, marca de «lejos». Evento, y aviso a admin si está lejos | `startInstallationAction` (`wizard-actions.ts:40-295`) | Incidencia abierta, sin agendar, o fuera de ±24 h de la cita (`wizard.tsx:904-941`; servidor `wizard-actions.ts:111-156`) |
| 2 Estado inicial | Dos casillas: desperfectos previos, agujerear encimera. Si hay alguna, nombre y firma del cliente | Las dos casillas, y la firma con `context='initial_state'`, al pulsar «Guardar y continuar» | `setInstallationInitialStateAction`, `saveInstallationSignatureAction` (`wizard.tsx:412-452`) | Firma obligatoria si se marca algo (`wizard.tsx:297-298`) |
| 3 Cobros | Una tarjeta por pago del contrato. Con varias instalaciones, «Solo lo de esta / Todo lo pendiente» | Cada cobro al confirmarlo. El alcance elegido **no se guarda**: es estado del navegador | `collectContractPaymentSafeAction` desde `CollectInline` (`quick-collect-inline.tsx:75-103`); alcance en `wizard.tsx:306-312` | Todos los pagos visibles «gestionados» (`wizard.tsx:313`; regla en `cobros-gestionados.ts:11-13`) |
| 4 Equipos y fotos | Nº de serie opcional por equipo. Botones Equipo / Conexión / Otra | Cada foto al hacerla. Las series, todas juntas al pulsar «Guardar y continuar» | `uploadInstallationPhotoAction`, `setInstallationItemSerialAction` (`wizard.tsx:454-485`) | Una foto de equipo y una de conexión (`wizard.tsx:316-319`) |
| 5 Firma + encuesta | Nombre, DNI, firma, cinco caras, comentario | La firma (`context='final'`) al guardarla. **La valoración no se guarda hasta el cierre** | `saveInstallationSignatureAction` (`wizard.tsx:489-521`) | Firma guardada y cara elegida (`wizard.tsx:1305-1310`) |
| 6 Cerrar | Resumen, notas, oferta de plan de mantenimiento, «Completar instalación» | Valoración y, si el contrato incluye mantenimiento, periodicidad y meses. Después todo el cierre | `updateContractMaintenanceScheduleAction`, `finishInstallationAction` → `completeInstallation` (`wizard.tsx:524-579`) | — |

En cualquier momento: **Pausa** (motivo, notas, hora de retomar) e **Incidencia** (tipo, descripción, «parar y dejar pendiente de reagendar»), en la cabecera (`wizard.tsx:701-719`; `wizard-actions.ts:299-556`). Si el contrato no está firmado, el botón del parte se sustituye por un aviso con enlace al contrato (`wizard.tsx:651-670`).

### 2.4 Qué hace el cierre

`completeInstallation` (`src/modules/installations/actions.ts:1593-2207`), en este orden:

1. Cierra con comparación previa: un doble envío no repite nada (`:1646-1673`).
2. Descuenta stock del almacén de salida de la instalación (`:1887-1900`).
3. Crea un equipo del cliente por unidad, con el nº de serie solo en la primera (`:1964-2035`).
4. En contratos por máquina, copia a cada máquina las condiciones de su línea (`:2040-2051`).
5. Activa el contrato y fija el inicio del servicio, salvo que otra instalación del contrato ya lo hiciera (`:2062-2111`).
6. Programa mantenimientos: por contrato al activarse; por máquina en cada instalación (`:2107-2121`).
7. Evento, avisos, puntos del técnico y puntos de venta (`:2123-2203`).

**El servidor no comprueba fotos, firma ni cobros al cerrar**: esos bloqueos solo están en el navegador.

### 2.5 Retirada

`UninstallWizard` (`src/modules/installations/uninstall-wizard.tsx`), abierto también desde la ficha (`instalaciones/[id]/page.tsx:495-504`). Cinco pasos: Iniciar, Estado al retirar, Fotos, Firma, Destino (`:190-196`).

- Comparte `startInstallationAction`, `uploadInstallationPhotoAction`, `saveInstallationSignatureAction` y `finishInstallationAction`.
- Estado del equipo, desperfecto, firma y destino viven en el navegador hasta el último botón (`:70-78, 154-188`).
- Al abrirlo siempre empieza en el paso 1, aunque ya esté iniciada (`:64`).
- Las ramas `isUninstall` del parte de instalación no se alcanzan desde la ficha: a las retiradas se les pinta el otro asistente (`instalaciones/[id]/page.tsx:513-517`).

### 2.6 Mantenimiento

`/mantenimientos/[id]` (`src/app/(tenant)/mantenimientos/[id]/page.tsx`).

- «Iniciar mantenimiento» está en la tarjeta «Acciones», que en móvil queda debajo de «Datos» y «Recambios» (`:414-559`). Al iniciar recarga la página entera (`src/modules/maintenance/start-button.tsx:25`).
- El cierre es un único formulario: alcance, recambios, notas, decisión cobrar o garantía de la visita extra, cobro, renovación. Todo en el navegador hasta `completeMaintenanceSafeAction` (`src/modules/maintenance/complete-form.tsx:75-125`).
- Sin GPS, sin fotos y sin firma: no hay `geo_` en `src/modules/maintenance/actions.ts`. Las fotos están planificadas y sin hacer en `docs/PLAN_FOTOS_MANTENIMIENTO.md`.

### 2.7 Prueba gratuita

La instalación de una prueba no usa el parte: la ficha de la instalación enlaza a `/pruebas-gratuitas/<id>` (`instalaciones/[id]/page.tsx:477-484`). Allí se firma en un diálogo centrado de `max-w-2xl` (`src/modules/free-trials/sign-install-modal.tsx:142`). `completeInstallation` rechaza cerrar una de tipo prueba (`installations/actions.ts:1628-1632`).

### 2.8 Varias direcciones, cobro, domiciliados, stock, mantenimiento por máquina

| Tema | Hoy | Dónde |
|---|---|---|
| Instalaciones del mismo contrato | La tarjeta «Instalaciones por dirección» solo está en la ficha del contrato. Desde su instalación el técnico no ve que es «la 2 de 3» | Único uso: `src/app/(tenant)/contratos/[id]/page.tsx:871` |
| Dividir instalación | Solo admin y director técnico, desde la ficha | `instalaciones/[id]/page.tsx:279-291, 472-474` |
| «Solo esta / todo» | Se ofrece con contrato por dirección y otra instalación por cerrar. Por defecto «esta» | `instalaciones/[id]/page.tsx:292-306`; `src/modules/installations/alcance-cobro-ui.tsx` |
| Domiciliado | Fila «Domiciliado · lo cobra administración» con «Cobrar en mano». Cuenta como gestionado | `src/modules/contracts/quick-collect-inline.tsx:105-116`; `src/modules/contracts/cobro-inline-logica.ts:12` |
| Stock | Sale de `installations.source_warehouse_id`. El técnico no ve de dónde sale ni cuánto queda | `src/modules/warehouses/stock-decrement.ts:180-200` |
| Nº de serie | Campo libre opcional | `wizard.tsx:1116-1122` |
| Mantenimiento por máquina | El cierre programa por máquina. Antes de cerrar, el parte pide periodicidad y meses **a nivel de contrato** | `installations/actions.ts:2074-2121`; `wizard.tsx:558-561, 1549-1633` |

---

## 3. Fricciones concretas

### 3.1 Llegar al parte

| # | Fricción | Dónde |
|---|---|---|
| A1 | De Mi día a empezar hay tres pulsaciones y un cambio de pantalla: ir a la ficha, «Abrir parte de instalación», «Iniciar parte» | `mi-dia/page.tsx:381-398`; `wizard.tsx:672, 930-939` |
| A2 | El botón de Mi día dice «Iniciar parte» aunque esté en curso o en pausa | `mi-dia/page.tsx:392-396` |
| A3 | En la ficha, el botón del parte comparte fila con Agendar, PDF, volver y una tarjeta entera de preparación técnica | `instalaciones/[id]/page.tsx:463-562` |
| A4 | Al técnico se le pinta «Agendar», que el servidor le rechaza. La página no filtra por rol; el interior del botón no lo he leído entero | `instalaciones/[id]/page.tsx:464-471`; `installations/actions.ts:973-981` |
| A5 | En `/instalaciones` ve el filtro «Instalador» y «Exportar CSV». Las acciones de fila son iconos de 32 px | `instalaciones/page.tsx:215-221, 243-258, 599-635` |
| A6 | Una prueba a un lead sale en Mi día con el título «Cliente» | `my-day/actions.ts:116-118, 217` |
| A7 | Emojis y mayúsculas en títulos de Mi día («RETIRADA», «DESINSTALACIÓN») | `my-day/actions.ts:206, 216` |

### 3.2 Dentro del parte

| # | Fricción | Dónde |
|---|---|---|
| B1 | **No se retoma donde se dejó.** Al reabrir, siempre paso 2 si está iniciado | `wizard.tsx:198, 280` |
| B2 | **El atrás de Android o el gesto de iOS sacan de la ficha.** No hay ninguna llamada al historial en el fichero. Sin probar en dispositivo | `wizard.tsx:197, 678` |
| B3 | En móvil la barra de pasos son seis botones con solo el número | `wizard.tsx:760-761` |
| B4 | El pie tiene Atrás y Siguiente pequeños, y además cada paso trae su propio «Guardar y continuar» al final del scroll: dos sitios para avanzar | `wizard.tsx:1004, 1066, 1178, 1294, 1411-1432` |
| B5 | «Siguiente» se desactiva sin decir por qué; el motivo sale en un aviso que desaparece | `wizard.tsx:339-353, 1425` |
| B6 | Ese aviso no nombra los cobros cuando el bloqueo es por cobros | `wizard.tsx:344-348` |
| B7 | «Estado inicial» figura como hecho antes de contestarlo | `wizard.tsx:297-298` |
| B8 | Las dos preguntas del estado inicial son casillas de 20 px | `wizard.tsx:962-967, 976-981` |
| B9 | Cada cobro son tres pulsaciones (abrir, método, confirmar) en botones pequeños, y no hay total de lo que se cobra hoy | `quick-collect-inline.tsx:118-131, 187-220` |
| B10 | El texto del paso dice «Obligatorio», el comentario del código dice «opcional», y un pago «pendiente para la instalación» ya cuenta como gestionado: se puede pasar sin cobrarlo | `wizard.tsx:288, 1013-1017`; `cobros-gestionados.ts:11-13` |
| B11 | Las fotos se suben sin comprimir, hasta 10 MB cada una, con el límite del servidor también en 10 MB. La compresión existe y solo la usa la preparación técnica | `wizard.tsx:454-468`; `client-actions.ts:61`; `next.config` (`bodySizeLimit: "10mb"`); `tech-prep-card.tsx:10` |
| B12 | Si una foto falla, se pierde: hay que repetirla | `wizard.tsx:459-467` |
| B13 | Las series se guardan todas al salir del paso. Si se cierra antes, se pierden | `wizard.tsx:470-485` |
| B14 | El lienzo de firma mide 176 px de alto en móvil | `wizard.tsx:1719` |
| B15 | Firmar son dos gestos: «Guardar firma» y luego «Guardar firma y continuar» | `wizard.tsx:1240-1249, 1294-1319` |
| B16 | «Re-firmar» añade otra firma sin quitar la anterior | `wizard.tsx:1229-1232`; `client-actions.ts:234` |
| B17 | **La valoración se pierde si se recarga entre el paso 5 y el 6**, y sin ella no deja cerrar: hay que volver a pedirle la cara al cliente | `wizard.tsx:238, 549-552` |
| B18 | Mientras el cliente firma y valora, la pantalla sigue enseñando cronómetro, Pausa, Incidencia y los pasos | `wizard.tsx:682-769` |
| B19 | Pausa, incidencia y mantenimientos son modales centrados con fondo oscuro | `wizard.tsx:1436-1633` |
| B20 | El cronómetro vuelve a cero al reanudar, y el resumen enseña ese tiempo, que no es el que se guarda | `wizard.tsx:613-614, 1329`; `installations/actions.ts:1633-1636` |
| B21 | Al terminar manda a `/instalaciones` con un aviso breve: no dice qué quedó hecho ni cuál es el siguiente trabajo | `wizard.tsx:536-540` |
| B22 | Emojis como iconos de estado y como caras, y rótulos en mayúsculas pequeñas | `wizard.tsx:147-153, 659, 786, 810, 841, 1102` |

### 3.3 Retirada y mantenimiento

| # | Fricción | Dónde |
|---|---|---|
| C1 | La retirada lo guarda todo al final: un corte en el último paso obliga a rehacer estado y firma | `uninstall-wizard.tsx:70-78, 154-188` |
| C2 | La retirada siempre arranca en el paso 1 | `uninstall-wizard.tsx:64` |
| C3 | En mantenimiento, el botón de empezar queda al final de la página en móvil | `mantenimientos/[id]/page.tsx:414-559` |
| C4 | El cierre de mantenimiento es un formulario largo de un solo envío | `complete-form.tsx:75-125` |

---

## 4. Fallos que no son de diseño

Leídos en código; ninguno comprobado en producción ni en dispositivo. Los cuatro primeros cambian lo que el diseño puede prometer.

| # | Qué pasa | Dónde | Consecuencia |
|---|---|---|---|
| D1 | **El técnico puro no puede abrir la ficha de una prueba gratuita.** El módulo `/pruebas-gratuitas` no admite `installer`, y el guard solo exceptúa `/contratos/` y el menú móvil | `modules.ts:95`; `layout.tsx:91-102`; enlace en `instalaciones/[id]/page.tsx:477-484` | Al pulsar «Ir a la prueba para instalar» acabaría en `/mi-dia` |
| D2 | **Las instalaciones nacen sin dirección.** Ni la firma ni «Generar instalación» escriben `address_id`. Solo lo llevan las de contrato por dirección y las de prueba. No hay trigger que lo rellene | `contracts/actions.ts:1233-1246`; `installations/actions.ts:774-789`; `instalaciones-por-direccion-servidor.ts:252-264`; `free-trials/instalacion-prueba.ts:190` | Sin `address_id` no hay dirección, mapa ni «Ruta» en Mi día (`my-day/actions.ts:200, 222-225`), ni dirección en la ficha (`instalaciones/[id]/page.tsx:356`), ni validación de 300 m (`wizard-actions.ts:161-189`) |
| D3 | **Sin almacén de salida no se descuenta stock ni se cumplen reservas, y no queda aviso.** La función sale antes de llegar a las reservas. El almacén solo se pone al generar a mano o al repartir por dirección | `stock-decrement.ts:200`; `create-installation-button.tsx:149`; `instalaciones-por-direccion-servidor.ts:264` | Las instalaciones creadas al firmar no moverían stock |
| D4 | **Las coordenadas del inicio se escriben en columnas borradas** (`started_geo_lat/lng`). El error «columna no existe» se ignora a propósito. Las originales `geo_started_lat/lng` siguen ahí y son las que lee el PDF | `wizard-actions.ts:216-217, 231`; `migrations/20260507100000_audit_cleanup_indexes.sql:23-25`; `pdf-generator.ts:826, 1070` | La distancia y la marca de lejanía sí se guardan; las coordenadas no, y el bloque GPS del PDF saldría vacío. Confirma a medias la nota de memoria: la validación no está rota, lo perdido son las coordenadas |
| D5 | En contratos por máquina, el parte puede seguir pidiendo periodicidad de contrato, que la programación por máquina no usa. No he comprobado si esos contratos llevan `maintenance_included` y por tanto si la ventana llega a abrirse | `wizard.tsx:558-561, 1608-1611`; `maintenance/auto-schedule.ts:346-349` | El texto «el primer mantenimiento será dentro de N meses» podría no ser cierto |
| D6 | Tres acciones del parte comprueban empresa pero no que el trabajo esté asignado a quien llama | `wizard-actions.ts:699-727, 732-764, 832-901` | Es de permisos, no de diseño; se anota para el hilo principal |

---

## 5. Propuesta

### 5.1 Principio

Misma lógica, otra presentación. El parte nuevo es una **ruta** con el armazón del asistente y llama a las mismas acciones. No decide nada de negocio.

### 5.2 Rutas

| Ruta nueva | Sustituye en táctil + AS a | Clásica a la que vuelve |
|---|---|---|
| `/asistente/parte/[id]` (instalación y retirada, según el tipo) | Los dos asistentes de capa | `/instalaciones/[id]` |
| `/asistente/mantenimiento/[id]` (fase posterior) | Tarjeta «Acciones» | `/mantenimientos/[id]` |

- `/asistente` no es ningún módulo del catálogo, así que el guard del técnico no lo bloquea (VERIFICADO: ningún `href` de `modules.ts:77-160` empieza por `/asistente`).
- Cada página entra por `exigirAsistente(clasica)` (`src/modules/asistente/guardia.ts:13-18`): sin AS, redirige a la clásica.
- El paso va en la URL con `usePasoUrl` (`src/modules/asistente/use-paso-url.ts`): el atrás del sistema retrocede un paso (arregla B2).

### 5.3 El paso se calcula

Función pura `pasoDeParte(datos)`, hermana de `pasoDeRecorrido` (`src/modules/asistente/recorrido.ts`). Arregla B1.

| Señal en servidor | Significa |
|---|---|
| `status = scheduled` | Paso 1 sin hacer |
| `has_previous_damage` nulo | Estado del sitio sin contestar. La columna nace nula (`migrations/20260501121600_installations.sql:73-74`); SUPUESTO que no se haya cambiado después. Arregla B7 |
| Marcó desperfecto o agujero y falta firma `initial_state` | Paso 2 a medias |
| Falta foto `equipment` o `connection` | Fotos |
| Algún pago del alcance sin gestionar | Cobro, con `cobroGestionado` tal cual |
| Falta firma `final` | Firma |
| Todo lo anterior | Cierre |

Las reglas de `wizard.tsx:292-337` se copian a funciones puras con **prueba de paridad**. El parte clásico no se toca.

### 5.4 Pasos

Orden propuesto: se instala, se cobra, se firma (ver pregunta 1). Si Mario prefiere el de hoy, se intercambian 3 y 4 sin más cambios.

| Paso | Pantalla | Se guarda al pulsar «Siguiente» | Acción existente |
|---|---|---|---|
| 1 Llegada | Cliente, dirección con «Cómo llegar», «Llamar», cita, notas y fotos de la oficina, manuales. Botón «Empezar el parte» | Inicio y GPS | `startInstallationAction` |
| 2 Estado del sitio | Dos preguntas en tarjetas Sí / No de 56 px. Si alguna es Sí, firma del cliente en modo cliente (5.7) | Respuestas y firma | `setInstallationInitialStateAction`, `saveInstallationSignatureAction` |
| 3 Equipos y fotos | Una tarjeta por equipo: nombre, cantidad, de dónde sale, nº de serie. Debajo: Equipo, Conexión, Otra | Cada serie al salir de su campo. Cada foto al hacerla, comprimida | `setInstallationItemSerialAction`, `uploadInstallationPhotoAction` |
| 4 Cobro | Total de hoy arriba. Tres grupos: a cobrar hoy, domiciliado, ya cobrado | Cada cobro al confirmarlo | `collectContractPaymentSafeAction` |
| 5 Firma y valoración | Modo cliente | Firma final. La valoración espera al cierre (5.9) | `saveInstallationSignatureAction` |
| 6 Cierre | Qué queda programado, notas, oferta de plan, «Completar instalación» | Todo el cierre | `updateContractMaintenanceScheduleAction` si aplica; `finishInstallationAction` |

**No hace falta partir ninguna acción en núcleo y envoltorio para la instalación.** `startInstallationAction` ya devuelve distancia y lejanía; el acuse relee del servidor tras el cierre. Para mantenimiento no he leído qué devuelve `completeMaintenanceSafeAction` (SUPUESTO).

### 5.5 Paso 3 — equipos, stock y nº de serie

- **De dónde sale**: una línea por equipo, solo lectura. «Sale de Furgoneta Sandro · quedan 2», o «Sin almacén de salida: no se descontará stock». Hoy el técnico no lo sabe (D3). Qué hacer cuando no hay almacén es la pregunta 3.
- **Nº de serie**: campo de 56 px, mayúsculas automáticas, sin autocorrección, guardado al salir (arregla B13). Con cantidad mayor que 1 se avisa de que solo la primera unidad lleva serie, que es lo que hace el cierre (`installations/actions.ts:1975`).
- **Fotos**: se comprimen en el dispositivo con `compressImage` (`src/modules/installations/media-compress.ts`). Si la subida falla, la miniatura se queda con «No se ha subido · Reintentar» sin repetir la foto (arregla B11 y B12).
- Sin lector de códigos en este plan. La API del navegador no está garantizada en la app de iOS (SUPUESTO).

### 5.6 Paso 4 — cobro, alcance y domiciliados

- Con varias instalaciones abiertas, primero «¿Qué se cobra en esta instalación?» con el `SelectorAlcanceCobro` y `pagosDelAlcance` de hoy, sin tocar. La línea «Quedan N cobros para la siguiente instalación» se mantiene.
- **A cobrar hoy**: importe grande, cuatro métodos en 2×2 de 56 px con el del contrato marcado, botón «Cobrado». Dos pulsaciones (una si el método vale). «Dejar pendiente» como secundaria.
- **Domiciliado**: «Lo cobra administración por el banco», con «Cobrar en mano» y el aviso que ya existe (`quick-collect-inline.tsx:141-145`).
- **Ya cobrado**: en lectura. «Editar» solo para quien hoy puede (`instalaciones/[id]/page.tsx:537-541`).
- La regla de qué bloquea no cambia. Lo que cambia es que un pago pendiente para hoy aparece en «Qué falta» y el cierre lo recuerda (pregunta 2).

`CollectInline` no se modifica: el paso nuevo es otra presentación que llama a la misma acción.

### 5.7 Modo cliente (firma y valoración)

Al pulsar «Pasar al cliente» la pantalla enseña solo lo que el cliente necesita:

- Qué firma, en una frase («Conforme con la instalación de 2 equipos en Calle X»).
- Nombre y DNI, ya rellenados.
- Lienzo a todo el ancho y al menos 240 px de alto en móvil, con `ajustarLienzoFirma` (`src/shared/lib/lienzo-firma`).
- Cinco valoraciones con icono `lucide` y texto, sin emojis.
- Un solo botón: «Firmar y devolver» (arregla B15).

Sin cronómetro, sin Pausa, sin Incidencia, sin pasos (arregla B18). Rehacer la firma sigue añadiendo fila (B16): no se toca en este plan.

### 5.8 Paso 6 — qué queda programado y el acuse

**Antes de cerrar**, bloque «Mantenimiento»:

- Contrato por máquina: lista en lectura, una línea por máquina («Fuente Compact · revisión cada 6 meses · incluido 24 meses»). Sale de `leerLineasMantContrato` y `condicionesDeLinea` (`src/modules/mant-por-maquina/datos.ts:27-39`, `logica.ts`). No se pregunta nada (evita D5).
- Contrato de siempre con mantenimiento: los dos campos de hoy, dentro del paso y no en ventana.
- Sin mantenimiento: la oferta de plan, con las condiciones de hoy (`wizard.tsx:1363-1394`).

**Después de cerrar**, el acuse sustituye al formulario (arregla B21), leído del servidor:

- Equipos dados de alta.
- Stock descontado, o «no se ha descontado stock».
- Próximas visitas con fecha.
- Cobrado hoy y lo que queda pendiente.
- Si quedan instalaciones del mismo contrato, cuáles.
- Botón principal: «Siguiente trabajo: 12:30 · Cliente» o «Volver a Mi día».

### 5.9 Lo que no llega al servidor

Solo dos cosas quedan en el dispositivo, con la regla «Nada se pierde» del asistente (borrador local de 24 h):

- La valoración y su comentario, hasta el cierre (arregla B17 sin acción nueva).
- Las notas finales.

Si Mario quiere la valoración guardada en el momento, hace falta una acción aditiva pequeña. Se deja como fase opcional.

### 5.10 Pausa, incidencia y bloqueos

- **Pausa** e **Incidencia** van en la segunda fila de la cabecera, a 48 px. Se abren como hoja inferior en móvil y lateral en tablet (`src/shared/ui/sheet.tsx` existe; no he comprobado cómo se comporta con el teclado, SUPUESTO). Mismas acciones.
- En pausa, el pie cambia a un único «Reanudar».
- Los bloqueos del paso 1 y el contrato sin firmar dejan de ser cajas de colores apiladas: son líneas de «Qué falta» con su acción («Abrir contrato para firmar»). El botón de empezar dice por qué espera.

### 5.11 Varias direcciones e instalaciones divididas

Tarjeta «Este contrato» en la columna derecha (en móvil, plegada bajo la cabecera):

- «Instalación 2 de 3 · Calle Mayor 4».
- Las hermanas con su estado y fecha, con `instalacionesPorDireccionDeContrato` (`src/modules/installations/dividir-servidor.ts:115`) y la presentación de `instalaciones-por-direccion-card.tsx`.
- Solo lectura. Dividir sigue siendo de admin y director técnico, en la ficha clásica.

### 5.12 Retirada, mantenimiento y prueba

| Flujo | Pasos | Diferencia con hoy |
|---|---|---|
| Retirada (`/asistente/parte/[id]`, tipo retirada) | Llegada · Estado del equipo · Fotos · Firma · Destino y cierre | Mismas acciones y mismas notas de cierre (`uninstall-wizard.tsx:166-173`). Lo que no llega al servidor, a borrador local (arregla C1 y C2) |
| Mantenimiento (`/asistente/mantenimiento/[id]`) | Llegada · Trabajo · Cobro · Cierre | Solo presentación: un único `completeMaintenanceSafeAction` al final. Las fotos entran cuando se haga su plan |
| Prueba gratuita | — | Primero arreglar D1. Después, firma e instalación con el armazón, llamando a `signAndInstallFreeTrialSafeAction` |

### 5.13 Mi día y el menú del técnico

**Mi día** (misma ruta, misma consulta). Con AS y en táctil, cada tarjeta gana:

- Botón principal con el verbo real: «Empezar», «Seguir · paso 4 Cobro», «Reanudar».
- Enlace directo al parte nuevo con `EntradaDoble` (arregla A1 y A2). Sin AS, el enlace de hoy.
- Dirección aunque la instalación no la tenga propia (depende de la pregunta 4).

**Menú del técnico**: funciones puras `menu-tecnico.ts` como `menu-comercial.ts`, mismo filtro por módulo, y la misma barra o carril. Hay que generalizar el mapa de iconos del componente, que hoy está tipado a los del comercial (`menu-comercial-ui.tsx:26-35`).

| Entrada | Ruta | Módulo |
|---|---|---|
| Mi día | `/mi-dia` | `my_day` |
| Agenda | `/agenda` | `agenda` |
| Instalaciones | `/instalaciones` | `installations` |
| Mantenimientos | `/mantenimientos` | `maintenance` |
| Furgoneta | `/mi-furgoneta` | `my_van` |
| Clientes | `/clientes` | `customers` |
| Fichajes | `/fichajes` | `time_tracking` |
| Chat | `/chat` | `chat` |
| Más | menú completo de siempre | — |

Rutas, Incidencias, Comisiones y Mis gastos quedan en «Más». Sustituir la barra inferior hace perder en táctil la personalización de `/configuracion/menu-movil`: es la pregunta 5.

---

## 6. Disposición

Se reutiliza `Armazon` (`src/modules/asistente/armazon.tsx`), `BarraPasos`, `PieAccion`, `TarjetaAsistente`, `QueFalta` y `ColumnaDerecha`.

`Armazon` necesita dos propiedades opcionales nuevas, aditivas:

- Texto del enlace clásico: hoy está fijo en «Abrir formulario clásico» (`armazon.tsx:72`); aquí debe decir «Abrir parte clásico».
- Un hueco de acciones en la segunda fila, donde hoy va el selector Contrato / Prueba (`armazon.tsx:101`).

### Móvil, 390 px

```
┌──────────────────────────────────────┐
│ Mi día › Instalación INS-0412      ✕ │
│ Josefina Morillas                    │
│ En curso · 00:42 · Abrir parte       │
│ clásico                              │
│ Faltan 2 cosas     [Pausa][Incidenc.]│
├──────────────────────────────────────┤
│ 1 ✓  2 ✓  3 ✓ ▌4 Cobro▐  5  6        │
├──────────────────────────────────────┤
│ A cobrar hoy                129,00 € │
│ ┌──────────────────────────────────┐ │
│ │ Fianza                   79,00 € │ │
│ │ [Efectivo] [Tarjeta]             │ │
│ │ [Bizum]    [Transferencia]       │ │
│ │ [        Cobrado        ]        │ │
│ │ Dejar pendiente                  │ │
│ └──────────────────────────────────┘ │
│ Domiciliado                          │
│ Cuota 1 · 29,90 €  Lo cobra admin.   │
│                    Cobrar en mano    │
├──────────────────────────────────────┤
│ ‹ Atrás            [  Siguiente  › ] │
└──────────────────────────────────────┘
```

- Pantalla completa sobre la barra inferior, como el asistente (`armazon.tsx:55`).
- La columna derecha baja detrás del paso; «Faltan N» en la cabecera abre la lista.
- En modo cliente desaparecen la segunda fila, la barra de pasos y «Atrás».

### Tablet vertical, 820 × 1180

Una columna con el carril del menú. La columna derecha queda debajo del paso, porque el armazón solo la separa desde 1024 px (`armazon.tsx:111`). El lienzo de firma aprovecha el ancho.

### Tablet horizontal, 1180 × 820, y iPad 13"

```
┌────┬─────────────────────────────────────────┬──────────────────┐
│ M  │ Mi día › INS-0412   Josefina Morillas ✕ │                  │
│ E  │ En curso · 00:42   [Pausa] [Incidencia] │                  │
│ N  ├─────────────────────────────────────────┤ Qué falta        │
│ Ú  │ 1 ✓ 2 ✓ ▌3 Equipos y fotos▐ 4 5 6       │ · Foto conexión  │
│    ├─────────────────────────────────────────┤ · Cobrar 79,00 € │
│    │ Fuente Compact · 1 ud.                  │                  │
│    │ Sale de Furgoneta Sandro · quedan 2     │ Cliente          │
│    │ Nº de serie [__________________]        │ C/ Weyler 145    │
│    │                                         │ [Llamar][Llegar] │
│    │ [Equipo] [Conexión] [Otra]              │                  │
│    │ ▢ ▢ ▢                                   │ Notas de oficina │
│    │                                         │ Este contrato    │
│    │                                         │ 2 de 3 · C/ Mayor│
│    ├─────────────────────────────────────────┴──────────────────┤
│    │ ‹ Atrás                               [   Siguiente   › ]  │
└────┴────────────────────────────────────────────────────────────┘
```

Columna derecha de 320 px: Qué falta → Cliente → Notas de oficina (preparación técnica y manuales) → Este contrato.

SUPUESTO sin comprobar: en iPad 13" vertical (1024 px de ancho) ya entran las dos columnas junto al carril, y el paso puede quedar estrecho. Hay que verlo, y si no cabe, subir el corte de dos columnas solo en esta pantalla.

---

## 7. Sistema visual y reglas

No hay marca nueva. Tokens de `globals.css`, Inter, `src/shared/ui`. Vale la sección 8 del asistente entera; esto es lo que se añade para el técnico.

- **Radios**: `rounded-xl` en controles, `rounded-2xl` en tarjetas. Regla de la Pared: lo que toca el borde de la pantalla va a 0.
- **Cifras** (importes, cronómetro, distancia) con `tabular-nums`.
- **Sin emojis, sin mayúsculas en rótulos.** Iconos `lucide`. Ningún estado solo por color: siempre icono y palabra.
- **Colores de estado** con los tokens `success`, `destructive`, `primary` y el ámbar que ya usa el armazón, no las familias sueltas `emerald/amber/rose/blue` de hoy.
- **Presupuesto de movimiento: dos gestos**, los del asistente. Cambio de paso (180 ms) y pulsación (`scale .97`, 110 ms). El cronómetro no se anima; la hoja de pausa entra por debajo de 300 ms. Con `prefers-reduced-motion`, cambio seco.

### Reglas con nombre

Heredadas sin cambios: **Regla del Pulgar**, **Regla de la Matriz**, **Guardar por tramos**, **Se retoma donde se dejó**, **Nada se pierde**, **El servidor manda**, **Siguiente no regaña**, **La misma regla, dos presentaciones**, **Regla del Teclado**, **Volver es volver**, **Un compromiso, una confirmación**.

Nuevas:

- **Regla de la Mano Mojada.** Todo lo que se pulsa en casa del cliente mide 56 px y está separado 8 px. Ninguna casilla, ningún icono suelto como único objetivo.
- **Regla del Móvil Prestado.** Cuando el dispositivo pasa al cliente, la pantalla enseña solo lo que el cliente firma o contesta. Vuelve al técnico con un botón, no sola.
- **Regla del Verbo.** Los botones dicen lo que pasa: «Empezar el parte», «Cobrado», «Firmar y devolver», «Completar instalación».
- **Regla del Total.** Antes de la lista de cobros va la suma de lo que se cobra hoy.
- **Regla de la Foto que no se Repite.** Una foto hecha no se pierde por un fallo de subida: se queda con «Reintentar».
- **Regla del Acuse.** Cerrar no es un aviso que desaparece: es una pantalla que dice qué quedó hecho y cuál es el siguiente trabajo.
- **Regla de lo que Sale.** Junto a cada equipo se ve de qué almacén o furgoneta sale; si no se va a descontar, también.
- **Un sitio para avanzar.** Se avanza desde el pie. Ningún paso lleva su propio «Guardar y continuar».

### Don't

Los del asistente siguen valiendo (sección 8 de su documento). Además, con los errores ya cometidos:

- No abrir el parte como capa desde un botón de la ficha: es una ruta.
- No guardar el paso en un `useState`: va en la URL y se calcula del servidor.
- No barra de pasos con solo números.
- No modales centrados con fondo oscuro para pausa, incidencia ni mantenimientos.
- No dar un paso por hecho si nadie lo ha contestado.
- No escribir «Obligatorio» si se puede pasar sin hacerlo.
- No subir fotos sin comprimir.
- No perder la valoración del cliente por una recarga.
- No enseñar al cliente el cronómetro ni la incidencia.
- No pintar al técnico botones que el servidor le va a rechazar.
- No mandar al técnico a una pantalla que su guard le cierra (D1).
- No tragarse un «columna no existe» al guardar un dato que luego se lee (D4).
- No prometer «se descuenta stock» ni «se valida la posición» si no se sabe (D2, D3).
- No copiar reglas del parte clásico sin prueba de paridad.
- No enlazar nada hasta que el recorrido entero funcione por URL: Infinity ya está en AS.
- No dar nada por bueno sin verlo a 390 px, 820 × 1180, 1180 × 820, iPad 13" y en la app, con un usuario técnico de verdad.

---

## 8. Integración

### 8.1 Las dos llaves

Las del asistente (sección 9.2 de su documento):

1. **Servidor**: `company_settings.extra.vision_apps = 'as'`, que falla cerrado (`src/modules/asistente/ajustes.ts:31-37`).
2. **Dispositivo**: variante CSS `tactil` (`src/app/globals.css:8-12`), con `EntradaDoble` (`src/modules/asistente/entradas-ui.tsx:18-36`).

Con «Por defecto» no se pinta nada nuevo y las rutas nuevas redirigen a la clásica.

**Recomendación: una subllave propia**, `extra.parte_tecnico`, apagada, con el patrón de `multi_direccion` (`ajustes.ts:59-62`): solo cuenta con el booleano `true` y además con AS. Motivo: Infinity ya tiene AS con los comerciales en piloto. Sin subllave, el único modo de retirar el parte nuevo sería apagar AS para toda la empresa, comerciales incluidos.

### 8.2 «Abrir parte clásico»

Siempre visible en la cabecera, hacia `/instalaciones/[id]` o `/mantenimientos/[id]`. El parte clásico sigue funcionando igual: las dos presentaciones escriben en las mismas filas y se puede saltar de una a otra a mitad de trabajo.

### 8.3 Puntos de entrada

| Dónde | Hoy | Con las llaves y en táctil |
|---|---|---|
| Tarjeta de Mi día (`mi-dia/page.tsx:381-398`) | `/instalaciones/[id]` | `/asistente/parte/[id]` |
| Ficha de la instalación (`instalaciones/[id]/page.tsx:513-552`) | Botón que abre la capa | Enlace principal al parte nuevo; el clásico queda debajo |
| Lista `/instalaciones` (`page.tsx:437-441`) | Ficha | Sin cambio en la primera tanda |
| Ficha reducida del cliente, «Trabajos contigo» (`src/modules/customers/ficha-tecnico.tsx:119-141`) | Ficha del trabajo | Parte nuevo |

### 8.4 Carga y error

Como el asistente (9.5), con dos precisiones:

- **Sin cobertura al guardar un paso**: banda fija con el texto del servidor y «Reintentar»; el paso no avanza. Las fotos pendientes se quedan en pantalla. Si se recarga la página se pierden: no hay cola sin conexión en este plan.
- **GPS**: lo que devuelve `startInstallationAction` se enseña escrito en el paso 1 y se queda («A 40 m de la dirección», «Sin dirección para comparar», «Sin GPS del dispositivo»). Hoy es un aviso que desaparece (`wizard.tsx:386-407`).

### 8.5 Carga de datos

La ficha clásica carga los datos del parte en línea (`instalaciones/[id]/page.tsx:46-419`). La ruta nueva necesita lo mismo.

Recomendación: un cargador nuevo en el módulo del parte que llame a las funciones ya exportadas (`getInstallation`, `getInstallationItems`, `listInstallationPhotosFull`, `listInstallationSignaturesFull`, `cobroPorInstalacionDe`, `getTechPrepByContract`) y repita las consultas pequeñas de pagos, contrato, cliente y dirección. La ficha clásica no se toca. Extraer un cargador común es una fase opcional al final.

---

## 9. Fases

Cada fase se despliega sola y se deshace con `git revert`. Antes de cada commit: `npx tsc --noEmit`, lint y `npm test`, porque aquí commit es despliegue. Hasta la fase 7 el parte nuevo solo se alcanza escribiendo la URL. Código nuevo en `src/modules/parte/` y `src/app/(tenant)/asistente/parte/`.

| Fase | Qué | Toca clásico | Hecho cuando |
|---|---|---|---|
| **0a · Coordenadas** | `startInstallationAction` escribe en `geo_started_lat/lng` | Sí: dos líneas de `wizard-actions.ts`, commit propio | Tras comprobar en producción qué columnas existen, un parte iniciado guarda coordenadas y el PDF las enseña |
| **0b · Prueba para el técnico** | Reproducir D1 con un usuario técnico; si se confirma, excepción en el guard para la ficha de su prueba asignada | Sí: `layout.tsx:91-92` | Un técnico abre la prueba que tiene asignada y la instala; las ajenas siguen cerradas |
| **1 · Estado del parte** | `pasoDeParte`, `queFaltaParte`, cargador de datos, subllave `parte_tecnico` | No | Paridad verde con las reglas de `wizard.tsx:292-337`; diez instalaciones reales de Infinity en estados distintos dan el paso correcto |
| **2 · Armazón, Llegada y Estado del sitio** | Ruta, cabecera con cronómetro, Pausa e Incidencia en hoja, pasos 1 y 2 | Aditivo: dos propiedades opcionales en `armazon.tsx` | Visto en los cuatro tamaños y en la app; el atrás retrocede un paso; un parte iniciado aquí se continúa en el clásico y al revés |
| **3 · Equipos y fotos** | Tarjeta por equipo, serie guardada al salir, compresión, reintento | No | Una foto de 8 MB sube comprimida; con la red cortada queda «Reintentar» y funciona al volver |
| **4 · Cobro** | Total, tres grupos, alcance, domiciliado | No | Mismo resultado en pagos y wallet que desde el parte clásico, probado con efectivo, pospuesto, domiciliado cobrado en mano y contrato de dos direcciones |
| **5 · Firma y valoración** | Modo cliente, borrador local de la valoración | No | Recargar entre firma y cierre no pierde la valoración; al girar el dispositivo la firma no se descoloca |
| **6 · Cierre y acuse** | Bloque de mantenimiento según contrato, confirmación de cobros sin hacer, acuse | No | Una instalación cerrada aquí deja equipos, stock, contrato y visitas idénticos a una cerrada en el clásico, en contrato de siempre y por máquina |
| **7 · Entradas** | Mi día y ficha con `EntradaDoble`; botón con el verbo real | Sí, aditivo: `mi-dia/page.tsx`, `instalaciones/[id]/page.tsx` | Con la subllave apagada, HTML idéntico al de hoy |
| — | **Piloto**: Sandro y Fernando, una semana | — | Lista de fallos cerrada |
| **8 · Menú del técnico** | `menu-tecnico.ts` con prueba; generalizar iconos del menú | Aditivo: `layout.tsx`, `menu-comercial-ui.tsx` | Con «Por defecto», marco idéntico; cada entrada desaparece con su módulo apagado |
| **9 · Retirada** | Mismo armazón para el tipo retirada | No | Equipo dado de baja y stock devuelto igual que con el clásico; las notas conservan el destino |
| **10 · Mantenimiento** | `/asistente/mantenimiento/[id]` en cuatro pasos con un solo guardado | Aditivo: entrada en `mantenimientos/[id]/page.tsx` | Mismo resultado que el formulario clásico, incluida la visita extra con cobro o garantía |
| **11 · Prueba gratuita** | Instalar con firma en el armazón | Aditivo | Igual que desde el diálogo clásico |
| **12 · Opcionales** | Valoración guardada al momento; cargador común con la ficha clásica | Sí, sin cambio de comportamiento | Paridad verde |

Orden de valor: 0a, 0b → 1 a 6 → 7 → piloto → 8 → 9 → 10 → 11.

Pruebas de regresión en cada fase, con la subllave apagada: abrir, pausar, reanudar, notificar incidencia y cerrar una instalación por el parte clásico en móvil y en escritorio.

---

## 10. Riesgos

| Riesgo | Por qué | Mitigación |
|---|---|---|
| Infinity ya está en AS: una entrada desplegada la ven todos sus técnicos | Lo dice la memoria del proyecto; sin comprobar hoy en producción | Subllave `parte_tecnico`; entradas en la última fase; piloto con dos técnicos |
| La copia de reglas se separa del parte clásico | Dos sitios con la misma regla | Paridad; comentario cruzado; «Abrir parte clásico» siempre |
| Un parte empezado en una presentación y seguido en la otra | Las dos escriben en las mismas filas | El paso se calcula del servidor; prueba cruzada en la fase 2 |
| La valoración en borrador local se pierde al cambiar de dispositivo | No llega al servidor hasta el cierre | Se vuelve a pedir; fase 12 si molesta |
| Cambiar el orden de pasos sorprende a quien ya usa el parte | Hoy se cobra antes de instalar | Pregunta 1; el clásico no cambia |
| El menú fijo quita la barra personalizada | Hoy cada usuario elige sus iconos | Pregunta 5; «Más» lo tiene todo |
| El teclado tapa el pie o la hoja de pausa en la app | Sin verificar en Capacitor, igual que en el asistente | Primera prueba de la fase 2 en dispositivo |
| La compresión de fotos falla con HEIC o en la app de iOS | `compressImage` solo se usa hoy en la preparación técnica; no he leído su interior | Si falla, se sube el original como hoy |
| D2 y D3 hacen que el parte nuevo enseñe «sin dirección» y «sin stock» a menudo | Las instalaciones normales nacen sin dirección ni almacén | Preguntas 3 y 4 antes de la fase 3 |
| Las pruebas en local no enseñan pantallas de empresa | El autologin es de superadmin (memoria `ver-pantallas-en-local`) | Página temporal fuera de `(tenant)` con datos de mentira, y prueba real con un técnico de Infinity |

Vuelta atrás, de menor a mayor: «Abrir parte clásico» → apagar `parte_tecnico` → `git revert` de la fase. No hay datos propios del parte nuevo: apagarlo no deja nada huérfano.

---

## 11. Preguntas para Mario

1. **Orden de los pasos.** Hoy se cobra antes de instalar. ¿Lo dejamos así o pasamos a instalar → cobrar → firmar?
   *Recomiendo instalar → cobrar → firmar: sigue el orden que elegiste en la venta (firma y luego pago) y el cliente paga viendo el equipo puesto.*

2. **Cobros pendientes para la instalación.** Hoy el parte deja cerrar sin cobrarlos y sin avisar. ¿Aviso con confirmación o bloqueo?
   *Recomiendo aviso con confirmación («Te vas sin cobrar 79,00 €»): es la regla de hoy, pero visible. Bloquear cambiaría el comportamiento y dejaría al técnico atascado si el cliente no tiene efectivo.*

3. **Stock sin almacén de salida.** Las instalaciones que nacen al firmar no tienen almacén y, según el código, no descuentan nada. ¿Al empezar el parte se toma por defecto la furgoneta del técnico?
   *Recomiendo que sí, a la vista («Sale de tu furgoneta») y con posibilidad de cambiarlo. Es un cambio de servidor pequeño y va detrás de la llave. Antes conviene mirar en producción cuántas instalaciones cerradas no movieron stock.*

4. **Dirección cuando la instalación no tiene la suya.** ¿Usamos la principal del cliente para enseñarla, para «Cómo llegar» y para validar los 300 m?
   *Recomiendo usarla ya para enseñar y navegar (solo lectura). Para validar la distancia, después: empezarían a llegar avisos de «iniciada lejos» que hoy no llegan.*

5. **Menú del técnico.** ¿Sustituye a la barra inferior en táctil, como en el comercial, con Mi día, Agenda, Instalaciones, Mantenimientos y Furgoneta delante, y el resto en «Más»?
   *Recomiendo que sí. Se pierde en táctil la barra personalizable, y gana «Instalaciones», que hoy no está en la barra del técnico.*

6. **Alcance de la primera tanda y llave propia.** ¿Hacemos primero solo instalación, Mi día y menú con piloto de Sandro y Fernando, y después retirada, mantenimiento y prueba? ¿Y te parece bien una llave propia para poder apagar el parte nuevo sin apagar el asistente de venta?
   *Recomiendo las dos cosas.*

---

## 12. Ficheros críticos para implementarlo

- `D:\AGUA_CLAUDE2026\src\modules\installations\installation-wizard.tsx` — el parte actual: reglas de paso que hay que copiar con paridad (líneas 292-337) y cada llamada a acción.
- `D:\AGUA_CLAUDE2026\src\modules\installations\wizard-actions.ts` — las acciones que se reutilizan tal cual, y el arreglo de coordenadas (líneas 216-217).
- `D:\AGUA_CLAUDE2026\src\app\(tenant)\instalaciones\[id]\page.tsx` — la carga de datos que el cargador nuevo debe reproducir (líneas 46-419) y el punto de entrada.
- `D:\AGUA_CLAUDE2026\src\modules\asistente\armazon.tsx` — el armazón que se reutiliza, con las dos propiedades opcionales nuevas; junto a `barra-pasos.tsx`, `pie-accion.tsx`, `use-paso-url.ts`, `guardia.ts` y `ajustes.ts`.
- `D:\AGUA_CLAUDE2026\src\app\(tenant)\layout.tsx` — guard del técnico (líneas 83-103) y montaje del menú (líneas 175-236).

Otros que se tocan o se leen: `D:\AGUA_CLAUDE2026\src\app\(tenant)\mi-dia\page.tsx`, `D:\AGUA_CLAUDE2026\src\modules\my-day\actions.ts`, `D:\AGUA_CLAUDE2026\src\modules\asistente\menu-comercial.ts`, `D:\AGUA_CLAUDE2026\src\modules\asistente\menu-comercial-ui.tsx`, `D:\AGUA_CLAUDE2026\src\modules\installations\actions.ts`, `D:\AGUA_CLAUDE2026\src\modules\warehouses\stock-decrement.ts`, `D:\AGUA_CLAUDE2026\src\modules\installations\uninstall-wizard.tsx`, `D:\AGUA_CLAUDE2026\src\modules\maintenance\complete-form.tsx`.

---

## 13. Respuestas de Mario (2026-12-02) — MANDAN sobre lo anterior

1. **Cobro**: se puede cobrar antes o dejarlo para después, pero **al cerrar la instalación tiene que pedir cobrar**. Si es domiciliado puede que ya esté todo firmado con el comercial (no hay nada que cobrar en mano). **Al cerrar la instalación empieza todo lo programado**, y la fecha la manda el comercial: si puso que la primera cuota es el 1 de enero y se instala el 10, el contrato cuenta como activo desde el 1 (la fecha de inicio acordada manda sobre el día de instalación).
2. **Cobros pendientes al cerrar**: aviso que el técnico tiene que **aceptar**; si se va sin cobrar, tiene que decir **dónde se cobrarán**: botón **«Pago en oficina»**, y a administración (Lara en Infinity) le sale un aviso de que lo tiene que cobrar.
3. **Stock**: NO se elige almacén al instalar. El día de antes al acabar y/o la mañana siguiente antes de empezar, la app le dice al técnico qué tiene que **cargar en la furgoneta** para sus instalaciones. **Al instalar, el equipo sale siempre de su furgoneta.** Para no bloquear: si el técnico no hizo la carga en la app pero cogió el equipo físicamente del almacén, al instalar le sale **«¿De dónde lo has cogido?»** para que lo diga y se descuente de ese almacén. Las furgonetas pueden llevar material de reserva.
4. **Dirección**: sí, y además **toda instalación tiene que tener dirección al crearla**: un toque para decir «es en la misma dirección» (la del cliente/contrato) u otra.
5. **Menú del técnico**: de acuerdo con la propuesta.
6. **Por dónde empezar**: lo decide Claude.
