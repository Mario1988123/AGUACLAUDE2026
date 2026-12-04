# Diseño: rutas de mantenimiento por zonas

Fecha: 2026-12-04 · Estado: **DISEÑO, nada programado ni aplicado**.
Origen: punto D4 de `docs/INVESTIGACION_MEJORAS_2026-12-03.md` (§3.3) y A10 de la misma tabla.

Leyenda: **[verificado]** = leído en el código o en una migración · **[doc]** = cifra tomada de
otro documento del repositorio, no vuelta a medir hoy · **[sin verificar]** = no lo he comprobado ·
`[decide]` = decisión rutinaria que tomo yo.

---

## 1. Problema

La oficina y el director técnico no tienen dónde ver «qué mantenimientos vencen el mes que viene
y dónde están». Hoy los ven en una lista por fecha (`/mantenimientos`) y los asignan uno a uno.
Resultado, con cifras de Infinity **[doc, §3.3 de la investigación del 03-12]**:

| Dato | Cifra |
|---|---|
| Mantenimientos pendientes (programados + preprogramados) | 252, de ellos **246 sin técnico** |
| Clientes con equipo activo / con algún mantenimiento futuro | 1.063 / 231 (22 %) |
| Carga prevista 2027 | junio 26 · julio 49 · agosto 52 · septiembre 54 · octubre 33 |
| Ritmo actual de cierre | unos 10 al mes; mediana de 7 minutos por parte |
| Direcciones sin coordenadas | 44 % (memoria del 09-11: unas 773 en Infinity) |
| Técnicos solo instalador en Infinity | 2 (Sandro y Fernando; Fernando sin furgoneta dada de alta) |

Dos matices que cambian el diseño:

1. **El pico de 2027 no es un problema de capacidad total, sino de orden.** 54 visitas en un mes
   con 2 técnicos caben de sobra (ver §4.3). Lo que falta es agruparlas por zona y día, y que
   alguien las asigne. El reparto de picos empieza a importar de verdad cuando se pueble la
   cartera (A9: 832 clientes con equipo y sin visita futura).
2. **Este planificador solo ordena visitas que ya existen** en `maintenance_jobs`. Crear las que
   faltan es otro trabajo (A9 y `docs/PLAN_IMPORTAR_MANTENIMIENTOS_INFINITY.md`). Aquí solo se
   enseña el recuento de «clientes con equipo sin visita futura» por zona, sin crear nada.

## 2. Lo que ya existe (y se reutiliza)

Hay más hecho de lo que parece. Todo **[verificado]** salvo que se diga otra cosa.

| Pieza | Dónde | Qué hace | Uso en este diseño |
|---|---|---|---|
| Visitas | tabla `maintenance_jobs`: `status`, `kind`, `scheduled_at`, `original_scheduled_at`, `technician_user_id`, `address_id`, `customer_equipment_id`, `contract_id`, `contract_item_id`, `confirmed_at`, `customer_called_at` | Estados `preprogrammed` («Por confirmar»), `needs_callback`, `scheduled` («Confirmado»), `in_progress`, `completed`… (`src/modules/maintenance/constants.ts`) | Fuente única de lo que hay que planificar |
| Generación | `src/modules/maintenance/auto-schedule.ts`, `src/modules/mant-por-maquina/` | Crea visitas `preprogrammed` con `scheduled_at = original_scheduled_at`; por máquina hay **una visita por equipo** | Hay que juntar varias visitas del mismo cliente y dirección en una parada |
| **Zonas** | tabla `service_zones` (`name`, `postal_prefixes text[]`, `weekdays smallint[]` 0=lunes, `active`), editor en `/configuracion/zonas` (`src/modules/scheduling/zones-manager.tsx`, `zones-actions.ts`) | Zona = lista de prefijos de código postal + días de la semana en que se cubre | **Es la zona de este diseño** (§3) |
| Motor de fechas al cliente | `src/modules/scheduling/availability.ts` (`computeOfferableSlots`) | Zona del CP → días; horario del técnico (`user_work_schedules`); festivos (`holidays`); tope `company_settings.scheduling_jobs_per_slot` (por defecto 2 por franja); radio `scheduling_max_route_radius_km` (15) | Mismas reglas para proponer días; así lo que proponga la oficina y lo que elija el cliente no se contradicen |
| Distancias | `src/modules/routes/haversine.ts` (`haversineKm`, `nearestNeighborRoute`, `totalDistanceKm`, con tests) | Línea recta y vecino más cercano, sin servicios externos | Orden dentro del día |
| Rutas del día | `/rutas`, `/rutas/equipo`, `src/modules/routes/team-actions.ts` | Reordena las citas **ya puestas** de un día. Llama a `optimizeRouteWithGoogle` (de pago; las 2 únicas llamadas fallaron **[doc]**) y, si el técnico no tiene base, parte del «Centro de España» | No se toca. El planificador nuevo **no** llama a Google |
| Cita en agenda | `agenda_events` (`subject_type='maintenance'`, `assigned_user_id`, `starts_at`) y `src/modules/maintenance/sincronizar-cita.ts` | Mantiene iguales visita y evento de agenda | Se llama tras cada cambio en lote |
| Asignar / confirmar | `reassignMaintenanceAction`, `validateMaintenanceJobAction` en `src/modules/maintenance/actions.ts` | Reasignar: `company_admin` y `technical_director`. Confirmar: además `telemarketing_director`. Cada reasignación manda **una notificación por visita** | Mismos permisos; en lote, un solo aviso por técnico |
| Cola «Por confirmar» | `/mantenimientos/por-confirmar` (`to-confirm-actions.ts`) | Lista `preprogrammed` y `needs_callback`; calcula el último técnico de cada contrato | Se reutiliza el «último técnico» |
| Recordatorios al cliente | `src/app/api/cron/maintenance-reminders/route.ts` | A 14 días, correo a las visitas `scheduled` con enlace `/m/[token]` para confirmar o cambiar de fecha; aviso de víspera | Condiciona qué estado deja «Aplicar» (§5.3, pregunta 2) |
| Coordenadas | `addresses.latitude/longitude/geo_source/geo_intentado_at/postal_code/city/province`; cola nocturna `src/modules/addresses/geocode-backlog.ts` (150 por noche, máximo 2 intentos separados 7 días, CartoCiudad → Nominatim, sin Google); pantalla `/clientes/direcciones-sin-localizar` | — | §6 |
| Base del técnico | `user_profiles.home_latitude/home_longitude`; almacenes y furgonetas en `warehouses.latitude/longitude` | — | Punto de salida de la ruta |
| Carga de furgoneta | `src/modules/warehouses/carga-sugerida-*.ts`, `/mi-furgoneta` | Sugiere filtros según los trabajos asignados | Se beneficia sola: en cuanto las visitas tienen técnico y día, la sugerencia deja de salir vacía |
| Resumen diario 8:00 | `src/modules/notifications/resumen-diario-servidor.ts`; avisos «sin técnico» en `src/modules/maintenance/avisos-visitas.ts` | — | Fase 3 |

**No he encontrado**: técnico asociado a una zona (ni en `service_zones` ni en otra tabla),
zonas de comerciales, ni ninguna tabla de propuestas de ruta. **[sin verificar]**: si Infinity
tiene alguna fila en `service_zones` (no he consultado producción) y si pasar una visita a
`scheduled` crea su `agenda_events` cuando no existía (`sincronizar-cita.ts` dice que
actualiza los eventos existentes; la creación la he visto solo en `createMaintenanceAction`).

## 3. Qué es una «zona»

**Recomendado: la zona es una fila de `service_zones`** (nombre + prefijos de código postal +
días de la semana), con un campo nuevo opcional de técnico habitual.

Motivos:

- Ya existe, tiene editor y permisos, y **ya decide qué días se le ofrecen al cliente** cuando
  cambia la fecha desde el correo. Una segunda definición de zona haría que la oficina planifique
  un martes lo que el cliente solo puede elegir en jueves.
- **Funciona sin coordenadas.** El código postal está en la dirección aunque el 44 % no tenga
  latitud y longitud. Es la única opción que hoy cubre casi toda la cartera.
- Se explica en una frase: «Zona Norte = 07300, 07310 y 0732x, lunes y miércoles».

Reglas de asignación `[decide]`:

1. Gana el prefijo **más largo** que case con `addresses.postal_code` (un `07300` exacto manda
   sobre un `073`). Si `availability.ts` casa de otra forma, se copia su criterio y se extrae a
   una función pura común para que ambos usen la misma.
2. Código postal que no casa con ninguna zona → grupo **«Sin zona»**, subdividido por
   `addresses.city`. Así la pantalla sirve desde el primer día aunque no haya zonas definidas,
   y enseña qué códigos faltan por meter en una zona.
3. Dirección sin código postal o visita sin dirección → grupo **«Sin localizar»** (§6).

Alternativas descartadas:

| Alternativa | Por qué no |
|---|---|
| Agrupar por coordenadas (cuadrícula, k-medias, radio) | El 44 % no tiene coordenadas; los grupos cambian cada vez que se recalcula y no tienen nombre; nadie puede explicar por qué un cliente «es» de un grupo |
| Provincia | Demasiado grande: un cliente piloto en una sola isla o provincia quedaría en una única zona |
| Solo municipio (`addresses.city`) | Texto libre con variantes («Inca», «INCA», «Inca (Mallorca)»); vale como reserva para «Sin zona», no como criterio principal |
| Polígonos dibujados en un mapa | Exige editor de mapa, coordenadas en todas las direcciones y librería de mapas; coste alto para 2 técnicos |
| Zonas calculadas por tiempo de conducción | Requiere servicio de pago (Google) o montar un motor propio |

## 4. Algoritmo

Todo en funciones puras con tests (`src/modules/rutas-mantenimiento/logica.ts`), sin servicios
externos. Tres pasos que la pantalla enseña por separado.

### 4.1 Candidatas y paradas

- **Candidatas**: `maintenance_jobs` de la empresa con `scheduled_at` dentro del periodo elegido y
  `status = 'preprogrammed'`, más las `scheduled` **sin técnico**. Las atrasadas (fecha anterior
  a hoy y sin cerrar) entran siempre, marcadas. Fuera: `needs_callback` (el cliente pidió que le
  llamen; se enseñan aparte), `in_progress` y las cerradas.
- **No se mueven nunca**: visitas `scheduled` con técnico, ni las que tienen `confirmed_at` o una
  fecha elegida por el cliente. Cuentan como capacidad ocupada.
- **Dirección de la visita**: `maintenance_jobs.address_id`; si es nulo,
  `customer_equipment.address_id`; si también, la dirección principal del cliente con el mismo
  criterio que use hoy la ficha de la visita **[sin verificar cuál es; se copia, no se inventa]**.
- **Parada** = visitas del mismo cliente y la misma dirección cuyo vencimiento cae en una ventana
  de 30 días. Una parada ocupa un hueco de capacidad aunque tenga 3 máquinas (necesario con
  mantenimiento por máquina). Fecha de vencimiento de la parada = la más temprana.

### 4.2 Agrupar por zona

Cada parada recibe su zona con las reglas de §3. Resultado: tabla zona × mes con número de
paradas, cuántas sin técnico, cuántas atrasadas y cuántas sin coordenadas. Esto ya es útil solo
(fase 1) y no requiere ningún cálculo geográfico.

### 4.3 Proponer días y técnico

Parámetros (por empresa, §7): `paradas_dia` por técnico, `adelanto_max_dias`, `retraso_max_dias`.

1. **Técnico de la zona**: el técnico habitual de la zona si está puesto; si no, el último
   técnico que cerró una visita de ese contrato (ya lo calcula `to-confirm-actions.ts`); si no,
   el técnico con menos paradas en el periodo.
2. **Días posibles** de cada zona y técnico: días de `service_zones.weekdays` que además estén en
   el horario del técnico (`user_work_schedules`), no sean festivos no laborables (`holidays`) y
   sean laborables para la empresa (`company_settings.business_hours`). «Sin zona» usa todos los
   días laborables.
3. **Capacidad libre del día** = `paradas_dia` − trabajos que el técnico ya tiene ese día
   (instalaciones, mantenimientos `scheduled` y eventos de agenda).
4. **Relleno por semilla** (voraz, repetible): se ordenan las paradas de la zona por vencimiento.
   Se coge la primera sin colocar (semilla) y se le da el **primer día posible con hueco** en su
   ventana `[vencimiento − adelanto, vencimiento + retraso]`, prefiriendo el más cercano al
   vencimiento. Ese día se completa con las paradas sin colocar **más cercanas a la semilla**
   cuya ventana incluya ese día, hasta agotar la capacidad. Se repite.
   - «Más cercana» = menor `haversineKm` si las dos tienen coordenadas; si no, mismo código
     postal antes que mismo municipio antes que el resto de la zona (ver §6 para la aproximación).
5. **Reparto de picos**: sale de la propia ventana. Si una semana no da abasto, las paradas se
   adelantan a semanas anteriores con hueco (primero) o se retrasan (después), nunca más allá de
   la tolerancia. Lo que no quepa queda en **«No cabe»** con el motivo («zona Norte: 14 paradas,
   8 huecos en la ventana»), para que la oficina decida: añadir un día a la zona, subir la
   capacidad o pasarlas a otro técnico. No se fuerza nada en silencio.
6. **Orden dentro del día**: `nearestNeighborRoute` desde la base del técnico
   (`user_profiles.home_latitude/longitude`; si falta, el almacén de la empresa con coordenadas;
   si tampoco, la primera parada). Las paradas sin coordenadas se colocan junto a la de su mismo
   código postal, o al final. **Nunca** el «Centro de España» de `team-actions.ts`.
7. **Franja**: mitad de mañana, mitad de tarde según el orden. La hora exacta no se fija: se usa
   la convención de `fechas-madrid.ts` (`horaEnPuntoMadrid` para la franja; 09:00 = sin fijar).

Orden de magnitud para comprobar que es suficiente: con 4 paradas al día (el tope actual, 2 por
franja), 2 técnicos y 21 días laborables salen 168 huecos al mes frente a 54 visitas en el peor
mes de 2027. Una zona cubierta un solo día a la semana por un técnico da 16–20 huecos al mes: ahí
sí puede haber «No cabe», y es justo lo que la pantalla tiene que enseñar.

Lo que el algoritmo **no** hace: tiempos de conducción reales, tráfico, ventanas horarias por
cliente, ni optimización global. Con 2 técnicos, una propuesta explicable que la oficina retoca
vale más que una óptima que nadie entiende.

## 5. Pantallas

Ruta nueva **`/mantenimientos/rutas`** («Planificar por zonas»), con acceso desde un botón en
`/mantenimientos` y una tarjeta en `/rutas`. Mismo control de módulo que `/mantenimientos`. La
oficina la usa en ordenador; el director técnico, en tablet o móvil. Se diseña a 390 px primero.

### 5.1 Paso 1 · Qué vence y dónde (fase 1)

- Cabecera: periodo (este mes · mes siguiente · 3 meses · personalizado) y filtro de técnico.
- Cuatro cifras: paradas del periodo · sin técnico · atrasadas · sin localizar.
- **Lista de zonas**, una tarjeta por zona: nombre, días que se cubre, técnico habitual, paradas
  del periodo y una barra por semana (para ver el pico de un vistazo). Al final, «Sin zona» (por
  municipio) y «Sin localizar» con enlace a `/clientes/direcciones-sin-localizar`.
- Al tocar una zona se abre el detalle: paradas ordenadas por vencimiento, con cliente,
  municipio y CP, equipos, fecha, técnico actual y marcas (atrasada, sin coordenadas, varias
  máquinas). Casillas de selección y barra inferior fija: **«Asignar técnico a las N
  seleccionadas»**.
- 390 px: tarjetas en una columna, detalle a pantalla completa, barra de acción fija abajo
  respetando el área segura. Tablet: lista de zonas a la izquierda y detalle a la derecha.
  Ordenador: lo mismo, con tabla en el detalle.
- Pie de página: «N clientes con equipo y sin ninguna visita futura en esta zona» (solo lectura).

### 5.2 Paso 2 · Propuesta de rutas (fase 2)

- Botón **«Proponer rutas»** → hoja con los parámetros ya rellenos (periodo, técnicos, paradas
  por día, tolerancia) → se calcula y se guarda como **borrador**.
- Vista de la propuesta: semana a semana, una columna por técnico y día (en 390 px, un día por
  pantalla con deslizamiento lateral y selector de técnico). Cada día enseña sus paradas en
  orden, kilómetros en línea recta («aprox.») y huecos libres.
- Cada parada dice **por qué está ahí**: «vence el 14-09 · adelantada 6 días · a 2,1 km de la
  anterior». Las que cambian de fecha respecto al vencimiento llevan marca visible.
- Retoques: mover una parada a otro día o técnico (menú «Mover a…»; arrastrar solo en ordenador,
  como mejora), **fijar** una parada para que un recálculo no la mueva, quitarla de la propuesta.
- Bandeja **«No cabe»** con motivo y accesos directos: «Añadir día a la zona», «Subir capacidad».
- «Recalcular» respeta lo fijado y lo movido a mano.

### 5.3 Paso 3 · Revisar y aplicar (fase 2)

- Resumen antes de confirmar: N visitas cambian de fecha, N reciben técnico, N quedan igual,
  N no caben; lista de las que se mueven más de 15 días.
- **«Aplicar»** en un clic: para cada visita, `scheduled_at` y `technician_user_id` nuevos
  (**`original_scheduled_at` no se toca nunca**: es el ancla de la serie), llamada a
  `sincronizarCitaMantenimiento`, un evento `maintenance.reassigned` por visita y **un solo aviso
  por técnico** («Tienes 23 mantenimientos nuevos entre el 1 y el 30 de septiembre»).
- Estado en que quedan las visitas: depende de la pregunta 2. Recomendación: pasan a
  `scheduled` **sin** marcar `customer_called_at` ni `confirmed_at`, para que entren en la agenda
  y en Mi día y para que el correo de los 14 días le pida la confirmación al cliente.
- Antes de escribir se comprueba que cada visita sigue como estaba al calcular (mismo
  `scheduled_at`, técnico y estado); las que hayan cambiado se saltan y se listan.
- **«Deshacer»** durante 7 días: devuelve fecha, técnico y estado anteriores solo a las visitas
  que nadie haya tocado después.

## 6. Direcciones sin coordenadas

1. **La zona no depende de coordenadas**, solo del código postal. Una dirección sin latitud entra
   igual en su zona y en su día.
2. **Coordenada aproximada en memoria**: para ordenar, a una dirección sin coordenadas se le
   asigna el punto medio de las direcciones **de la misma empresa** con ese código postal que sí
   las tienen. No se guarda en `addresses` (no se inventan datos) y se enseña como «aprox.».
3. Sin código postal o sin dirección → **«Sin localizar»**: no se propone día; la pantalla lleva
   a `/clientes/direcciones-sin-localizar` para arreglarlas.
4. Fase 2 `[decide]`: la cola nocturna (`geocode-backlog.ts`) procesa primero las direcciones con
   una visita pendiente en los próximos 90 días, en vez de por orden de antigüedad.
5. Los kilómetros de un día con alguna parada aproximada se marcan como orientativos.

## 7. Modelo de datos (todo aditivo)

**Fase 1: ninguna migración.** Solo lee tablas existentes y escribe `technician_user_id`.

**Fase 2**, una migración `supabase/migrations/<fecha>_rutas_mantenimiento.sql`:

```sql
alter table public.service_zones
  add column if not exists technician_user_id uuid references auth.users(id) on delete set null;

alter table public.company_settings
  add column if not exists rutas_mant_paradas_dia int,            -- null = 2 × scheduling_jobs_per_slot
  add column if not exists rutas_mant_adelanto_dias int not null default 30,
  add column if not exists rutas_mant_retraso_dias  int not null default 15;

create table if not exists public.rutas_mant_propuestas (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id) on delete cascade,
  periodo_desde date not null,
  periodo_hasta date not null,
  estado        text not null default 'borrador'
                check (estado in ('borrador','aplicada','deshecha','descartada')),
  parametros    jsonb not null default '{}',
  creada_por    uuid references auth.users(id) on delete set null,
  aplicada_por  uuid references auth.users(id) on delete set null,
  aplicada_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.rutas_mant_paradas (
  id                   uuid primary key default gen_random_uuid(),
  company_id           uuid not null references public.companies(id) on delete cascade,
  propuesta_id         uuid not null references public.rutas_mant_propuestas(id) on delete cascade,
  maintenance_job_id   uuid not null references public.maintenance_jobs(id) on delete cascade,
  service_zone_id      uuid references public.service_zones(id) on delete set null,
  technician_user_id   uuid references auth.users(id) on delete set null,
  fecha                date,              -- null = «No cabe»
  franja               text check (franja in ('manana','tarde')),
  orden                int,
  fijada               boolean not null default false,
  motivo               text,
  -- foto de cómo estaba la visita al calcular: control de cambios y «Deshacer»
  scheduled_at_previo  timestamptz,
  technician_previo    uuid,
  status_previo        text,
  unique (propuesta_id, maintenance_job_id)
);
create index if not exists idx_rutas_mant_paradas_propuesta
  on public.rutas_mant_paradas(propuesta_id, fecha, technician_user_id);
```

La parada agrupa visitas por (`propuesta_id`, cliente, dirección, `fecha`): se guarda una fila
por visita para poder aplicar y deshacer visita a visita.

## 8. Permisos y multiempresa

- **Ver** la pantalla: `company_admin`, `technical_director`, `telemarketing_director`,
  `commercial_director` y superadministrador (los que ya ven la cola de mantenimientos).
- **Asignar, proponer, aplicar y deshacer**: `company_admin`, `technical_director` y
  superadministrador, igual que `reassignMaintenanceAction`. El técnico (`installer`) no entra:
  el guard de rutas del layout ya le cierra lo que no es suyo; aun así cada acción comprueba el
  rol en servidor.
- Tablas nuevas con RLS activada y política solo de superadministrador, como `service_zones`;
  la aplicación lee y escribe con el cliente admin **filtrando siempre por
  `company_id = session.company_id`**, también en los `update ... in (ids)` (defensa en
  profundidad: un id ajeno no debe poder colarse en un lote).
- Los ids que llegan del navegador se vuelven a leer en servidor con su `company_id`; nunca se
  confía en la zona, la fecha previa ni el técnico previo que mande el cliente.
- Lecturas largas con `fetchAllRows` (el tope de 1.000 filas de PostgREST ignora `.limit`).
- Empresas pausadas: sin efecto, no hay cron nuevo en las fases 1 y 2.
- Cada «Aplicar» y «Deshacer» deja rastro en `events` y, si procede, en el registro de acciones
  sensibles (`src/modules/registro-sensible`).

## 9. Fases

### Fase 1 · Ver por zonas y asignar en lote (pequeña, sin migración)

- `src/modules/rutas-mantenimiento/logica.ts` (+ tests): zona por prefijo más largo, agrupación
  en paradas, recuento por zona y semana.
- `src/modules/rutas-mantenimiento/datos.ts`: lectura con admin + `company_id`.
- `src/modules/rutas-mantenimiento/acciones.ts`: `asignarTecnicoEnLoteAction(ids, tecnico)`.
- `src/app/(tenant)/mantenimientos/rutas/page.tsx` y enlaces desde `/mantenimientos` y `/rutas`.

Criterios de hecho:

1. Con Infinity, la suma de paradas de todas las zonas + «Sin zona» + «Sin localizar» coincide
   con las visitas candidatas del periodo (ninguna se pierde ni se duplica).
2. Sin ninguna zona definida la pantalla funciona y agrupa por municipio.
3. Asignar 50 visitas a un técnico: una sola acción, un solo aviso, eventos de agenda
   sincronizados, y ninguna visita de otra empresa afectada (test con id ajeno).
4. Un técnico y un comercial no pueden abrir la pantalla ni llamar a la acción.
5. Vista comprobada a 390 px, en tablet y en ordenador. `npx tsc --noEmit`, lint y tests en verde.

Solo esto ya resuelve A10 (246 visitas sin técnico) y hace que la carga sugerida de furgoneta
tenga datos.

### Fase 2 · Propuesta por días, revisar, aplicar y deshacer

Migración de §7, algoritmo de §4.3, pantallas 5.2 y 5.3, técnico habitual y parámetros en
`/configuracion/zonas`, prioridad en la cola de geocodificación. Hecho cuando: la misma entrada
da siempre la misma propuesta; ninguna parada supera la tolerancia ni la capacidad; lo fijado
sobrevive a «Recalcular»; aplicar y deshacer dejan las visitas exactamente como estaban; una
visita cambiada entre el cálculo y el clic se salta y se avisa.

### Fase 3 · Seguimiento

Línea en el resumen diario de las 8:00 («12 mantenimientos del mes que viene sin ruta»), vista de
carga por mes a 12 meses, ruta del día del técnico en Mi día con el orden propuesto, y enlace con
A9 (crear en lote la «siguiente visita» de los clientes sin ninguna, por zona).

## 10. Riesgos

| Riesgo | Mitigación |
|---|---|
| Infinity no tiene zonas definidas y todo cae en «Sin zona» | La reserva por municipio lo hace usable; la pantalla enseña los CP sin zona con su recuento para crearlas en dos minutos |
| Códigos postales vacíos o mal escritos en direcciones importadas | Grupo «Sin localizar» visible con cifra; no se oculta |
| Mover fechas rompe la serie o el cobro | Solo se cambia `scheduled_at`; `original_scheduled_at`, `pago_estado` y el ancla del contrato no se tocan. A revisar en la fase 2: que ningún cálculo de «incluido / empieza a pagar» dependa de `scheduled_at` **[sin verificar]** |
| Avalancha de avisos y correos al aplicar 200 visitas | Un aviso por técnico; el correo al cliente lo sigue mandando el cron a 14 días, escalonado por fecha |
| El cliente cambia de fecha desde el correo y deshace la ruta | Ya lo limita `computeOfferableSlots` (misma zona, mismo radio, misma capacidad) |
| Dos personas aplican propuestas que se pisan | Comprobación de estado previo visita a visita; una sola propuesta en borrador por periodo y empresa |
| Pasar a `scheduled` sin evento de agenda | Verificar en la fase 2 y crear el evento si no existe, con el mismo formato que `createMaintenanceAction` |
| Distancia en línea recta engañosa (montaña, costa) | Se enseña como «aprox.»; la zona por CP ya evita los peores casos; la oficina retoca |
| Lote grande agota el tiempo de la acción | Escritura por tandas de 100 con resultado parcial visible |

## 11. Don't

- No llamar a Google ni a ningún servicio de pago para agrupar u ordenar.
- No crear una segunda definición de zona: solo `service_zones`.
- No aplicar nada sin el paso de revisión, ni mover visitas ya confirmadas o con fecha elegida
  por el cliente.
- No tocar `original_scheduled_at`.
- No guardar coordenadas aproximadas en `addresses`.
- No mandar un aviso por visita en acciones en lote.
- No usar el cliente admin sin `company_id` en cada consulta y cada escritura.
- No esconder lo que no cabe o no se puede localizar: siempre con cifra y motivo.
- No reutilizar el punto de partida «Centro de España» de `team-actions.ts`.
- No crear visitas nuevas desde esta pantalla (eso es A9).
- No dar la pantalla por buena sin verla a 390 px.
- No meter mapa en las fases 1 y 2: lista y cifras bastan y no dependen de coordenadas.

## 12. Preguntas para Mario

1. **¿Tiene Infinity las zonas metidas en `/configuracion/zonas`?** Si no, ¿las define Lara o el
   director técnico (CP y días), o se arranca agrupando por municipio?
   *Recomendación*: arrancar la fase 1 por municipio y que la propia pantalla les enseñe qué CP
   agrupar; definir zonas antes de la fase 2.
2. **Al aplicar una propuesta, ¿las visitas quedan «Confirmado» o siguen «Por confirmar» hasta
   que la oficina llame?**
   *Recomendación*: «Confirmado» sin marcar la llamada; entran en agenda y el correo de los 14
   días pide la confirmación. Si prefieres llamar siempre, se quedan «Por confirmar» con día y
   técnico ya puestos y la cola de llamadas se ordena por ruta.
3. **¿Cuántos mantenimientos hace un técnico en un día de ruta?** Hoy el tope es 2 por franja
   (4 al día) y lo comparten instalaciones.
   *Recomendación*: parámetro propio, 6 al día de inicio, ajustable por empresa.
4. **¿Cuánto se puede adelantar o retrasar un mantenimiento respecto a su fecha?**
   *Recomendación*: adelantar hasta 30 días y retrasar hasta 15.
5. **¿Cada zona tiene su técnico fijo (Sandro o Fernando) o se reparte por carga?**
   *Recomendación*: técnico habitual por zona, opcional; sin él, el último que atendió al
   cliente y, si no, el menos cargado.
