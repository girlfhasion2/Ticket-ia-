-- =====================================================================
-- 014: foto del ticket para los invitados (solo lectura).
-- La foto se pide aparte para no cargarla en cada actualizacion.
-- Requiere las migraciones 001 a 013. Ejecutar una vez en Supabase > SQL Editor.
-- =====================================================================
create or replace function public.get_shared_ticket_image(p_ticket text)
returns text
language plpgsql stable security definer set search_path = public as $$
declare v text;
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  if not (public.is_ticket_owner(p_ticket) or public.is_ticket_member(p_ticket)) then
    raise exception 'No tienes acceso a este ticket.';
  end if;
  select (t.data::jsonb) ->> 'imageBase64' into v from public.tickets t where t.id::text = p_ticket;
  return v;
end $$;

revoke all on function public.get_shared_ticket_image(text) from public, anon;
grant execute on function public.get_shared_ticket_image(text) to authenticated;
notify pgrst, 'reload schema';
-- Deshacer: drop function if exists public.get_shared_ticket_image(text);
