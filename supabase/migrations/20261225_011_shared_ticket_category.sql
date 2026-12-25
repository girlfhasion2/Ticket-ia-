-- =====================================================================
-- Ticket-ia: categoria propia en los tickets compartidos conmigo
--
-- Las categorias son de cada persona. Quien recibe un ticket compartido puede
-- ponerle SU categoria, sin cambiar la de la administradora ni la de nadie mas.
-- Se guarda en la fila de miembro (se borra sola si sale del ticket).
-- Es repetible.
-- =====================================================================

alter table public.ticket_members
  add column if not exists category_id text;

-- ---------- Lectura: ahora devuelven mi categoria ----------
drop function if exists public.list_shared_tickets();
drop function if exists public.get_shared_ticket(text);

create or replace function public.list_shared_tickets()
returns table (
  ticket_id text, owner_id uuid, owner_name text, my_participant_id text,
  my_payment_status text, last_reminder_at timestamptz, archived boolean,
  category_id text, data jsonb
)
language sql stable security definer set search_path = public as $$
  select t.id::text, t.user_id, coalesce(p.display_name, 'Alguien'), m.participant_id,
         coalesce(pay.status, 'pending'), pay.last_reminder_at, m.archived,
         m.category_id,
         ((t.data::jsonb) - 'imageBase64')
  from public.ticket_members m
  join public.tickets t on t.id::text = m.ticket_id
  left join public.profiles p on p.id = t.user_id
  left join public.ticket_payments pay on pay.ticket_id = m.ticket_id and pay.user_id = m.user_id
  where m.user_id = auth.uid() and not m.notify_pending
  order by coalesce((t.data::jsonb) ->> 'date', '') desc;
$$;

create or replace function public.get_shared_ticket(p_ticket text)
returns table (
  ticket_id text, owner_id uuid, owner_name text, my_participant_id text,
  my_payment_status text, last_reminder_at timestamptz, archived boolean,
  category_id text, data jsonb
)
language sql stable security definer set search_path = public as $$
  select t.id::text, t.user_id, coalesce(p.display_name, 'Alguien'), m.participant_id,
         coalesce(pay.status, 'pending'), pay.last_reminder_at, m.archived,
         m.category_id,
         ((t.data::jsonb) - 'imageBase64')
  from public.ticket_members m
  join public.tickets t on t.id::text = m.ticket_id
  left join public.profiles p on p.id = t.user_id
  left join public.ticket_payments pay on pay.ticket_id = m.ticket_id and pay.user_id = m.user_id
  where m.user_id = auth.uid() and m.ticket_id = p_ticket and not m.notify_pending;
$$;

-- ---------- Cambiar mi categoria (null = sin categoria) ----------
create or replace function public.set_shared_ticket_category(p_ticket text, p_category text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  if p_category is not null and length(p_category) > 64 then
    raise exception 'Categoría no válida.';
  end if;
  update public.ticket_members
  set category_id = nullif(btrim(p_category), '')
  where ticket_id = p_ticket and user_id = auth.uid();
  if not found then raise exception 'No tienes acceso a este ticket.'; end if;
end $$;

-- ---------- Permisos ----------
revoke all on function public.list_shared_tickets() from public, anon;
revoke all on function public.get_shared_ticket(text) from public, anon;
revoke all on function public.set_shared_ticket_category(text, text) from public, anon;

grant execute on function public.list_shared_tickets() to authenticated;
grant execute on function public.get_shared_ticket(text) to authenticated;
grant execute on function public.set_shared_ticket_category(text, text) to authenticated;

-- ---------- Deshacer (solo si hiciera falta) ----------
-- drop function if exists public.set_shared_ticket_category(text, text);
-- alter table public.ticket_members drop column if exists category_id;
-- y volver a ejecutar list_shared_tickets (migracion 009) y get_shared_ticket (migracion 006).
