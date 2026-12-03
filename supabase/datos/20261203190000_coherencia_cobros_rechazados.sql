-- =============================================================================
-- Superauditoría 2026-12-03 · I5 · Cobros incoherentes (SIN APLICAR)
-- =============================================================================
-- Recuento previo (SELECT en producción, 03-12-2026): 3 filas, todas de
-- aquaroo (empresa de pruebas).
--
--  Caso 1 · Pago de contrato «cobrado pendiente de validar» con su cobro del
--           wallet RECHAZADO (antes «Rechazar» no tocaba el pago):
--           pago 2dfd6ad6-72ef-423e-bc3b-517be32e70c1 (Fianza · Senda, 79,00 €,
--           contrato b3be5011…) ↔ wallet 5bfcc3e7-a542-4eeb-9e72-042cb1ecfd1f.
--           → El pago vuelve a «pendiente» (la fianza se sigue debiendo), igual
--             que hace ahora «Rechazar cobro». El enlace al wallet se mantiene
--             para que «Marcar cobrado» lo vuelva a mover.
--
--  Casos 2 y 3 · Wallets PENDIENTES de un pago que ya está validado por otro
--           cobro (dobles altas del 19-05):
--           pago 55af70ff-05c8-475a-ad34-491f31fbf921 (Fianza · Senda, 99,00 €,
--           contrato 67dbc613…), validado con el wallet 84f5b497….
--           wallets e2069645-def3-499b-9a02-00a435a5fa0d y
--                   7e676a03-20ad-4cbe-9372-6f70e264f5eb.
--           → Se cancelan (no se va a cobrar dos veces la misma fianza).
--
-- Cada UPDATE lleva la condición del estado incoherente: si alguien lo ha
-- corregido entre medias, no toca nada. Debe afectar a 1 + 2 filas.
-- =============================================================================

begin;

-- Caso 1
update public.contract_payments p
   set status = 'pending',
       collected_at = null,
       collected_by_user_id = null,
       notes = concat_ws(E'\n', nullif(p.notes, ''),
         'Vuelve a pendiente: su cobro del wallet se rechazó (superauditoría 2026-12-03, I5)')
 where p.id = '2dfd6ad6-72ef-423e-bc3b-517be32e70c1'
   and p.status = 'collected_pending_validation'
   and exists (
     select 1 from public.wallet_entries w
      where w.id = p.wallet_entry_id
        and w.id = '5bfcc3e7-a542-4eeb-9e72-042cb1ecfd1f'
        and w.status = 'rejected'
   );

-- Casos 2 y 3
update public.wallet_entries w
   set status = 'cancelled',
       rejected_reason = 'Duplicado: el pago ya está validado con el cobro 84f5b497 (superauditoría 2026-12-03, I5)',
       validated_at = now()
 where w.id in ('e2069645-def3-499b-9a02-00a435a5fa0d', '7e676a03-20ad-4cbe-9372-6f70e264f5eb')
   and w.status = 'pending'
   and w.invoice_id is null
   and exists (
     select 1 from public.contract_payments p
      where p.id = w.contract_payment_id
        and p.id = '55af70ff-05c8-475a-ad34-491f31fbf921'
        and p.status = 'validated'
        and p.wallet_entry_id is distinct from w.id
   );

-- Comprobación: debe devolver 0 filas.
select 'rechazado_con_pago_cobrado' as caso, p.id as pago, w.id as wallet
  from public.contract_payments p
  join public.wallet_entries w on w.id = p.wallet_entry_id
 where p.status = 'collected_pending_validation'
   and w.status in ('rejected', 'cancelled')
union all
select 'wallet_pendiente_de_pago_validado', p.id, w.id
  from public.wallet_entries w
  join public.contract_payments p on p.id = w.contract_payment_id
 where w.status = 'pending'
   and p.status = 'validated'
   and p.wallet_entry_id is distinct from w.id;

commit;
