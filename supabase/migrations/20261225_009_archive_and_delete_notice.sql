-- =====================================================================
-- Ticket-ia: archivar tickets compartidos y avisar al borrar
--
-- 1) Archivo personal del invitado: cada persona archiva SU copia de un ticket
--    compartido (columna archived en ticket_members). Si el propietario archiva,
--    los demas lo siguen viendo; el archivo del propietario va dentro del propio
--    ticket (campo archived), sin migracion.
-- 2) Al borrar un ticket, cada invitado recibe un aviso "ha eliminado ...".
--    El aviso no lleva ticket_id porque el ticket ya no existe.
--
-- Requiere las migraciones 001 a 008. Ejecutar completo en Supabase > SQL Editor.
-- Es repetible.
-- =====================================================================

alter table public.ticket_members
  add column if not exists archived boolean not null default false;

-- ---------- Lista de tickets compartidos conmigo (ahora con archived) ----------
drop function if exists public.list_shared_tickets();

create or replace function public.list_shared_tickets()
returns table (
  ticket_id text, owner_id uuid, owner_name text, my_participant_id text,
  my_payment_status text, last_reminder_at timestamptz, archived boolean, data jsonb
)
language sql stable security definer set search_path = public as $$
  select t.id::text, t.user_id, coalesce(p.display_name, 'Alguien'), m.participant_id,
         coalesce(pay.status, 'pending'), pay.last_reminder_at, m.archived,
         ((t.data::jsonb) - 'imageBase64')
  from public.ticket_members m
  join public.tickets t on t.id::text = m.ticket_id
  left join public.profiles p on p.id = t.user_id
  left join public.ticket_payments pay on pay.ticket_id = m.ticket_id and pay.user_id = m.user_id
  where m.user_id = auth.uid() and not m.notify_pending
  order by coalesce((t.data::jsonb) ->> 'date', '') desc;
$$;

-- ---------- Archivar / recuperar mi copia ----------
create or replace function public.set_shared_ticket_archived(p_ticket text, p_archived boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  update public.ticket_members
  set archived = coalesce(p_archived, false)
  where ticket_id = p_ticket and user_id = auth.uid();
  if not found then raise exception 'No tienes acceso a este ticket.'; end if;
end $$;

-- ---------- Al borrar un ticket: avisar a los invitados y limpiar ----------
create or replace function public.cleanup_ticket_sharing()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  merchant text := coalesce((old.data::jsonb) ->> 'merchant', 'Ticket sin nombre');
begin
  insert into public.notifications (user_id, type, actor_id, ticket_id, data)
  select m.user_id, 'ticket_deleted', old.user_id, null, jsonb_build_object('merchant', merchant)
  from public.ticket_members m
  where m.ticket_id = old.id::text and not m.notify_pending and m.user_id <> old.user_id;

  delete from public.ticket_members where ticket_id = old.id::text;
  delete from public.ticket_invites where ticket_id = old.id::text;
  delete from public.ticket_payments where ticket_id = old.id::text;
  delete from public.notifications where ticket_id = old.id::text;
  return old;
end $$;

-- ---------- Permisos ----------
revoke all on function public.list_shared_tickets() from public, anon;
revoke all on function public.set_shared_ticket_archived(text, boolean) from public, anon;
revoke all on function public.cleanup_ticket_sharing() from public, anon, authenticated;

grant execute on function public.list_shared_tickets() to authenticated;
grant execute on function public.set_shared_ticket_archived(text, boolean) to authenticated;

-- ---------- Deshacer (solo si hiciera falta) ----------
-- drop function if exists public.set_shared_ticket_archived(text, boolean);
-- alter table public.ticket_members drop column if exists archived;
-- y volver a ejecutar list_shared_tickets (migracion 006) y cleanup_ticket_sharing (migracion 005).
