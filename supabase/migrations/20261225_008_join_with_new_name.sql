-- =====================================================================
-- Ticket-ia: unirse a un ticket escribiendo un nombre nuevo
--
-- Hasta ahora el invitado solo podía elegir un nombre que ya estuviera en el
-- ticket. Con esta migración también puede escribir el suyo: se añade como
-- participante nuevo al ticket y queda vinculado a su cuenta.
--
-- Reglas:
--   * O elige un nombre de la lista (p_participant) o escribe uno (p_new_name),
--     nunca los dos.
--   * El nombre nuevo no puede repetir (sin mayúsculas ni espacios sobrantes)
--     uno que ya esté en el ticket: si existe, debe elegirlo de la lista.
--   * Si ya tienes un nombre elegido en este ticket, no se añade otro.
--   * Máximo 40 caracteres.
--   * El propietario recibe el aviso de "se ha unido" de siempre.
--   * El participante nuevo lleva selfNamed = true: todos ven el nombre que
--     escribio, no el de su perfil o correo.
--
-- Es repetible: se puede volver a ejecutar sin problema.
--
-- Aviso: si el propietario tiene el ticket abierto mientras alguien se une,
-- su próximo guardado puede sobrescribir al participante nuevo (el ticket se
-- guarda entero). Al volver a abrir el ticket aparece. Se resolverá con el
-- control de versiones de la Fase 0 del estudio de edición compartida.
--
-- Requiere las migraciones 001 a 007. Ejecutar completo, una sola vez,
-- en Supabase > SQL Editor.
-- =====================================================================

drop function if exists public.join_ticket_via_invite(text, text);

create or replace function public.join_ticket_via_invite(
  p_token text,
  p_participant text default null,
  p_new_name text default null
)
returns text language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  inv public.ticket_invites;
  tk public.tickets;
  existed boolean;
  prev_participant text;
  new_name text := nullif(btrim(coalesce(p_new_name, '')), '');
  new_id text;
  target text := p_participant;
begin
  if me is null then raise exception 'No autenticado'; end if;

  select * into inv from public.ticket_invites
  where token = p_token and not revoked and expires_at > now();
  if not found then raise exception 'Este enlace no es válido o ha caducado.'; end if;

  -- Bloquea la fila para que dos personas no añadan nombres a la vez.
  select * into tk from public.tickets where id::text = inv.ticket_id for update;
  if not found then raise exception 'Este enlace no es válido o ha caducado.'; end if;

  if tk.user_id = me then return inv.ticket_id; end if;

  if p_participant is not null and new_name is not null then
    raise exception 'Elige un nombre de la lista o escribe uno nuevo, no los dos.';
  end if;

  if p_participant is not null and not public.ticket_has_participant(inv.ticket_id, p_participant) then
    raise exception 'Ese nombre ya no está en el ticket.';
  end if;

  select m.participant_id into prev_participant
  from public.ticket_members m
  where m.ticket_id = inv.ticket_id and m.user_id = me;
  existed := found;

  if new_name is not null then
    if char_length(new_name) > 40 then
      raise exception 'El nombre es demasiado largo (máximo 40 caracteres).';
    end if;
    if prev_participant is not null then
      raise exception 'Ya tienes un nombre elegido en este ticket.';
    end if;
    if exists (
      select 1
      from jsonb_array_elements(coalesce((tk.data::jsonb) -> 'participants', '[]'::jsonb)) p
      where lower(btrim(p ->> 'name')) = lower(new_name)
    ) then
      raise exception 'Ya hay alguien con ese nombre en el ticket. Elígelo en la lista.';
    end if;

    new_id := gen_random_uuid()::text;
    update public.tickets
    set data = jsonb_set(
      tk.data::jsonb,
      '{participants}',
      coalesce((tk.data::jsonb) -> 'participants', '[]'::jsonb)
        || jsonb_build_array(jsonb_build_object('id', new_id, 'name', new_name, 'userId', me::text, 'selfNamed', true))
    )
    where id = tk.id;
    target := new_id;
  end if;

  begin
    insert into public.ticket_members (ticket_id, user_id, participant_id)
    values (inv.ticket_id, me, target)
    on conflict (ticket_id, user_id)
      do update set participant_id = coalesce(excluded.participant_id, public.ticket_members.participant_id);
  exception when unique_violation then
    raise exception 'Ese nombre ya lo ha elegido otra persona.';
  end;

  if not existed then
    perform public._notify(tk.user_id, 'member_joined', me, inv.ticket_id,
      jsonb_build_object('merchant', coalesce((tk.data::jsonb) ->> 'merchant', 'Ticket sin nombre')));
  end if;

  return inv.ticket_id;
end $$;

revoke all on function public.join_ticket_via_invite(text, text, text) from public, anon;
grant execute on function public.join_ticket_via_invite(text, text, text) to authenticated;

-- ---------- Deshacer (solo si hiciera falta) ----------
-- drop function if exists public.join_ticket_via_invite(text, text, text);
-- y volver a ejecutar la definición de join_ticket_via_invite de la migración 005.
