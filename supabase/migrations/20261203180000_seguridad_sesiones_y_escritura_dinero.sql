-- =====================================================================
-- Superauditoría de seguridad 2026-12-03 · I2 e I3
--
-- ORDEN DE DESPLIEGUE: primero el código (commit con los cambios de
-- contracts/actions.ts, proposals/actions.ts, tenant/users/actions.ts,
-- auth/session.ts y /renovar-sesion) y DESPUÉS esta migración. El código
-- nuevo funciona con la base de datos de antes y con la de después; el
-- código viejo con esta migración aplicada no podría crear contratos ni
-- propuestas.
--
-- I2 · Usuarios desactivados y empresas pausadas o de baja
--   El hook del JWT deja de poner company_id, roles y departments cuando el
--   perfil está 'suspended'/'inactive' o la empresa 'suspended'/'cancelled'.
--   Toda la RLS de empresa depende de app.current_company_id() (lee el JWT):
--   sin empresa en el token no se lee ni se escribe nada de la empresa. El
--   hook corre en cada inicio de sesión y en cada renovación del token
--   (jwt_exp = 3600 s), así que el bloqueo llega como mucho en 1 h; además
--   setUserStatus bloquea al usuario en Auth (ban_duration), que impide
--   entrar y renovar. requireSession() ya bloqueaba la aplicación al
--   instante.
--   Un rol revocado: app.can() ya lee user_roles en cada consulta (al
--   instante); app.has_role() lee el JWT y deja de valer al renovarse el
--   token (como mucho 1 h). No se cambia has_role a una lectura de tabla:
--   se usa sin `(select ...)` en 103 políticas y pasaría a ejecutar una
--   subconsulta por fila.
--   Dos políticas de lectura sacaban la empresa de user_profiles en vez del
--   JWT (seguían valiendo para un usuario bloqueado): email_outbox y
--   whatsapp_sends. La de whatsapp_sends sobraba (whatsapp_sends_select ya
--   lee el JWT). ln_admin_update dejaba a un director de cualquier empresa
--   cambiar la fila global de legal_notices; nadie la usa (el estado por
--   empresa va en legal_notice_reviews con el cliente de servicio).
--
-- I3 · Dinero y estados solo por las acciones del servidor
--   Escritores con el JWT del usuario (código + audit_log de producción,
--   operaciones con changed_by, 2026-12-03):
--     contracts          INSERT + UPDATE de maintenance_* al crear desde la
--                        propuesta; UPDATE notes / clauses_snapshot
--                        (admin/director)            → cliente de servicio
--     contract_items     INSERT al crear el contrato; UPDATE parent_item_id,
--                        pack_role, installation_address_id → servicio
--     contract_payments  INSERT del plan de pagos al crear; UPDATE
--                        wallet_entry_id al firmar   → servicio
--     wallet_entries     INSERT 'pending' al firmar  → servicio
--                        INSERT del cobro manual (createWalletEntryAction):
--                        se queda con el JWT, ahora solo en estado
--                        'collected'/'pending_settlement' y a nombre propio
--     proposals          INSERT al crear la propuesta → servicio
--     sepa_mandates, maintenance_contracts: ya solo cliente de servicio.
--   Ninguna función SQL invocable por `authenticated` escribe estas tablas
--   (pg_proc: solo proposals_handle_supersede, trigger SECURITY DEFINER, y
--   traspasar_equipo_a_cliente / registrar_cobro_factura, sin EXECUTE para
--   authenticated).
--   Comprobación previa (2026-12-03): no hay filas que «arreglar»; las reglas
--   nuevas solo afectan a escrituras futuras. Filas: contracts 12, proposals
--   2, contract_items 12, contract_payments 16, wallet_entries 19,
--   sepa_mandates 0, maintenance_contracts 1. Los 7 apuntes de wallet
--   creados con JWT son todos 'pending' de la firma (ahora por servicio).
-- =====================================================================

-- ---------------------------------------------------------------------
-- I2 · Hook del JWT
-- ---------------------------------------------------------------------
create or replace function public.custom_access_token_hook(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, app, auth
as $$
declare
  v_user_id        uuid;
  v_claims         jsonb;
  v_is_super       boolean;
  v_company_id     uuid;
  v_profile_status text;
  v_company_status text;
  v_roles          text[];
  v_depts          text[];
  v_full_name      text;
begin
  v_user_id := (event ->> 'user_id')::uuid;
  v_claims := coalesce(event -> 'claims', '{}'::jsonb);

  -- ¿Superadmin?
  select exists(select 1 from public.superadmins where user_id = v_user_id)
    into v_is_super;

  if v_is_super then
    v_claims := v_claims
      || jsonb_build_object(
        'is_superadmin', true,
        'roles', jsonb_build_array('superadmin'),
        'departments', '[]'::jsonb
      );
    return jsonb_build_object('claims', v_claims);
  end if;

  -- Usuario de empresa
  select p.company_id, p.full_name, p.status::text, c.status::text
    into v_company_id, v_full_name, v_profile_status, v_company_status
    from public.user_profiles p
    left join public.companies c on c.id = p.company_id
   where p.user_id = v_user_id;

  if v_company_id is null then
    -- Usuario sin empresa: devolver claims base sin tenant data.
    -- Útil para flujos de invitación inicial.
    v_claims := v_claims || jsonb_build_object('is_superadmin', false);
    return jsonb_build_object('claims', v_claims);
  end if;

  -- Bloqueado (usuario desactivado o empresa pausada / de baja): sin empresa
  -- ni roles en el token. La aplicación enseña el motivo (requireSession).
  if v_profile_status in ('suspended', 'inactive')
     or v_company_status in ('suspended', 'cancelled') then
    v_claims := (v_claims - 'company_id' - 'roles' - 'departments' - 'full_name')
      || jsonb_build_object('is_superadmin', false);
    return jsonb_build_object('claims', v_claims);
  end if;

  -- Roles activos
  select coalesce(array_agg(role_key), array[]::text[])
    into v_roles
    from public.user_roles
   where user_id = v_user_id
     and company_id = v_company_id
     and revoked_at is null;

  -- Departamentos derivados de roles
  select coalesce(array_agg(distinct rc.default_department::text), array[]::text[])
    into v_depts
    from public.roles_catalog rc
   where rc.key = any(v_roles)
     and rc.default_department is not null;

  v_claims := v_claims
    || jsonb_build_object(
      'is_superadmin', false,
      'company_id', v_company_id,
      'roles', to_jsonb(v_roles),
      'departments', to_jsonb(v_depts),
      'full_name', coalesce(v_full_name, '')
    );

  return jsonb_build_object('claims', v_claims);
end;
$$;

-- Mismos privilegios que tenía (create or replace los conserva; se repiten
-- por si se aplica sobre una base nueva).
revoke execute on function public.custom_access_token_hook(jsonb) from public, anon, authenticated;
grant execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin;

-- ---------------------------------------------------------------------
-- I2 · Políticas que no miraban el JWT
-- ---------------------------------------------------------------------
drop policy if exists email_outbox_company_select on public.email_outbox;
create policy email_outbox_company_select on public.email_outbox
  for select to authenticated
  using (company_id = app.current_company_id());

-- Duplicada de whatsapp_sends_select (que ya usa el JWT).
drop policy if exists wa_company_select on public.whatsapp_sends;

-- Fila global del BOE: solo superadmin (ln_super) y cliente de servicio.
drop policy if exists ln_admin_update on public.legal_notices;

-- ---------------------------------------------------------------------
-- I3 · contract_payments y contract_items: sin escritura por la API
-- ---------------------------------------------------------------------
drop policy if exists contract_payments_admin_manage on public.contract_payments;
revoke insert, update, delete, truncate, trigger, references
  on public.contract_payments from authenticated, anon;

drop policy if exists contract_items_admin_manage on public.contract_items;
revoke insert, update, delete, truncate, trigger, references
  on public.contract_items from authenticated, anon;

-- ---------------------------------------------------------------------
-- I3 · contracts y proposals: estados e importes solo desde el servidor
-- ---------------------------------------------------------------------
drop policy if exists contracts_insert_by_scope on public.contracts;
drop policy if exists contracts_update_by_scope on public.contracts;
revoke insert, update, delete, truncate, trigger, references
  on public.contracts from authenticated, anon;

drop policy if exists proposals_insert_by_scope on public.proposals;
drop policy if exists proposals_update_draft on public.proposals;
revoke insert, update, delete, truncate, trigger, references
  on public.proposals from authenticated, anon;

-- ---------------------------------------------------------------------
-- I3 · wallet_entries: el cobro manual se sigue registrando con el JWT,
-- pero nace cobrado por quien lo registra y sin validar ni liquidar.
-- Validar, liquidar, rechazar o cambiar importes: solo acciones del
-- servidor (wallet/actions.ts, cliente de servicio con su comprobación).
-- ---------------------------------------------------------------------
drop policy if exists we_update on public.wallet_entries;
drop policy if exists we_insert on public.wallet_entries;
create policy we_insert on public.wallet_entries
  for insert to authenticated
  with check (
    company_id = app.current_company_id()
    and (
      app.can('wallet'::text, 'create'::app.permission_action, 'all_company'::app.permission_scope)
      or app.can('wallet'::text, 'create'::app.permission_action, 'own'::app.permission_scope)
    )
    and status in ('collected'::app.wallet_entry_status, 'pending_settlement'::app.wallet_entry_status)
    and collected_by_user_id = auth.uid()
    and contract_payment_id is null
    and invoice_id is null
    and maintenance_job_id is null
    and validated_at is null
    and validated_by_user_id is null
    and settled_at is null
    and settled_to_settlement_id is null
    and rejected_reason is null
  );
revoke update, delete, truncate, trigger, references
  on public.wallet_entries from authenticated, anon;
revoke insert on public.wallet_entries from anon;

-- ---------------------------------------------------------------------
-- I3 · sepa_mandates y maintenance_contracts (IBAN): sin escritura por la
-- API. Lectura: mandatos solo el admin de empresa (nadie los lee con el
-- JWT hoy); contratos de mantenimiento, la empresa como antes pero sin las
-- columnas del IBAN.
-- ---------------------------------------------------------------------
drop policy if exists sm_tenant on public.sepa_mandates;
create policy sm_select_admin on public.sepa_mandates
  for select to authenticated
  using (company_id = app.current_company_id() and app.has_role('company_admin'));
revoke insert, update, delete, truncate, trigger, references
  on public.sepa_mandates from authenticated, anon;

drop policy if exists mc_tenant on public.maintenance_contracts;
create policy mc_select_tenant on public.maintenance_contracts
  for select to authenticated
  using (company_id = app.current_company_id());
revoke insert, update, delete, truncate, trigger, references
  on public.maintenance_contracts from authenticated, anon;

-- Lectura por columnas: todas menos el IBAN y su titular.
do $$
declare
  v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
    into v_cols
    from information_schema.columns
   where table_schema = 'public'
     and table_name = 'maintenance_contracts'
     and column_name not in ('iban_snapshot', 'iban_holder_snapshot');
  execute 'revoke select on public.maintenance_contracts from authenticated, anon';
  execute format('grant select (%s) on public.maintenance_contracts to authenticated', v_cols);
end;
$$;
