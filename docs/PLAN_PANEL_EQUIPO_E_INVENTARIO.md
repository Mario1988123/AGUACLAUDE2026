# Plan — Petición de Infinity Aqua (audio del 2026-11-30)

Infinity pide tres cosas en el audio:

1. Crear un producto y meterle stock en el mismo paso → **HECHO** (62a6c42, 30-11).
2. «La valoración del inventario no suma euros».
3. Un panel para ver qué hace cada comercial y cada instalador en el mes, «en un plano más visual».

---

## 2. Valoración del inventario a 0 €

### Diagnóstico (verificado en producción el 30-11)

- La cuenta es `unidades × products.cost_cents` (`src/modules/warehouses/import-actions.ts:188`).
- Infinity tiene **42 productos y ninguno tiene coste** (`cost_cents` y `supplier_price_cents` a null).
  Los 7 que tienen stock (38 uds: COMPACT, ALKA FLOW, PROTECTA, Infinity Direct basic,
  Grifo Durban, Enfriador, DUBLÍN 2.0) valen 0 €.
- **El código funciona; lo que faltan son los datos.** Aquaroo, que sí tiene coste, suma bien.

### Qué proponemos

| Paso | Qué | Tamaño |
|---|---|---|
| 2.1 | Aviso en la tarjeta de valoración: «7 productos con stock sin coste: no cuentan», con la lista y un enlace a cada uno | pequeño |
| 2.2 | Poner el coste desde esa lista sin abrir cada ficha (campo en línea, solo nivel 1/2) | pequeño |
| 2.3 | La ventana «¿Añadir stock?» del alta pide también **coste unitario** (opcional); si el producto no tiene, se guarda | pequeño |
| 2.4 | Robustez: leer `warehouse_stock` con `fetchAllRows` (hoy, con más de 1000 filas, la suma se quedaría corta sin avisar) | pequeño |
| 2.5 | Opcional: cargar los costes desde la tarifa de Osmofilter (sigue PARADA por su aviso) | depende de Osmofilter |

Además, Infinity tiene que **meter el coste de sus 7 productos**; con 2.1 y 2.2 lo hacen en un minuto.

---

## 3. Panel «Equipo» (comerciales e instaladores)

### Qué vería

- Ruta nueva **/equipo**, con un selector de mes (por defecto el actual).
- Una **tarjeta por persona** (foto o iniciales, nombre, rol), con sus 3 o 4 cifras clave y la
  diferencia con el mes anterior (▲▼). En el móvil, una columna.
- Al **pinchar** una persona: el detalle con todas las cifras, una gráfica de los últimos 6
  meses y la lista de lo que tiene pendiente, con enlaces.

### De dónde sale cada cifra (todo existe ya; no hace falta tabla nueva)

**Comercial**

| Cifra | Fuente |
|---|---|
| Leads asignados en el mes | `leads.assigned_user_id` + `assigned_at` |
| Leads abiertos ahora | `leads` con estado distinto de `converted`, `lost` y `expired` |
| Pruebas gratuitas instaladas en el mes | `free_trials.installed_at`. La prueba no guarda el comercial: se saca del dueño del lead o del cliente (`assigned_user_id`), igual que la RLS |
| Ventas del mes (número e importe) | `sales_records.sales_user_id` + `period_year/period_month` (se crea al firmar el contrato) |
| Retiradas de prueba gratuita | `free_trials.status='removed'` + `removed_at` (y `lost_sales.origin='free_trial_removed'`) |
| Cosas pendientes | Citas de `agenda_events` sin completar (vencidas y próximas), pruebas que caducan esta semana y leads sin contactar |

**Instalador / técnico**

| Cifra | Fuente |
|---|---|
| Instalaciones hechas | `installations.installer_user_id` + `completed_at` |
| Mantenimientos hechos | `maintenance_jobs.technician_user_id` + `completed_at` |
| Averías resueltas | `incidents.assigned_user_id` (o `resolved_by`) + `resolved_at` |
| Citas pendientes | `agenda_events.assigned_user_id`, sin completar |

- **Las personas** salen de `user_roles`: `sales_rep` y `telemarketer` son comerciales; `installer` y los técnicos son instaladores.
- **Quién ve qué**: con `resolveVisibleUserIds`, el admin ve a todos, el director a su equipo y el comercial o técnico solo su propia tarjeta (a confirmar).
- **El mes** se cuenta en hora de Madrid, igual que `sales_records`.
- Se reaprovecha lo que ya existe: `getMonthRanking`, que está sin usar en `src/modules/sales/dashboard-actions.ts:357`, y el patrón de conteo del dashboard.

### Fases

1. **F1 — Datos**: una sola acción de servidor que devuelve las cifras por persona y mes,
   contando con `count: head` (sin bajar filas) y filtrando por `company_id`.
2. **F2 — Tarjetas** en /equipo, vistas a 390 px.
3. **F3 — Detalle** de la persona: gráfica de 6 meses y lista de pendientes.
4. **F4 (opcional)** — Mapa con los trabajos del mes de esa persona, si «plano» quería decir mapa.

---

## Fallo encontrado de paso

`src/modules/dashboard/pending-cards.tsx:28` y `:37` piden `free_trials.assigned_user_id`,
**columna que no existe** en producción. La consulta falla sin avisar, así que la tarjeta
de pruebas pendientes del dashboard sale **siempre vacía**. Se arregla filtrando por el dueño del
lead o del cliente. Es pequeño y conviene hacerlo ya.

---

## Respuestas de Mario (2026-11-30)

1. Tarjetas o mapa: pidió que se le explicara la diferencia; **pendiente de que elija**.
2. El panel lo ven **solo el admin y los directores** (comercial y técnico). Los comerciales y técnicos no entran.
3. Cuentan **solo las retiradas de prueba** (`status='removed'`); las rechazadas no.
4. El coste lo mete **Infinity a mano**. Además, explorar un **lector de PDF de proforma sin API de pago**
   (extraer texto del PDF en el servidor → casar referencia o nombre con producto → pantalla de revisión → guardar coste).
   Funciona si el PDF tiene texto; si es escaneado, haría falta OCR gratuito (tesseract), que es menos fiable.
   **Hace falta una proforma de ejemplo** para escribir el lector.
5. Los teleoperadores **no** cuentan como comerciales.

## Preguntas originales

1. «Plano más visual»: ¿se refiere a **tarjetas y gráficas** o a un **mapa** con los trabajos?
2. ¿El comercial y el técnico ven **solo su propia tarjeta** o también las de los compañeros (en plan ranking)?
3. ¿Retirada = prueba que se retira sin compra, o cuentan también las **rechazadas**?
4. ¿El coste de los productos lo mete **Infinity a mano** o esperamos a la tarifa de Osmofilter?
5. ¿Los teleoperadores entran como comerciales, con los leads que captan (`origin_tmk_user_id`)?
