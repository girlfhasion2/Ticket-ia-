-- =====================================================================
-- Ticket-ia: cada persona edita sus propios productos
--
-- Una persona vinculada a un ticket compartido puede:
--   - sumarse o quitarse unidades enteras,
--   - unirse a un reparto compartido o salir de el,
--   - crear un reparto compartido contigo y con personas SIN cuenta,
--   - editar o eliminar un reparto en el que solo hay personas sin cuenta.
-- No puede tocar nada en lo que no este ella, ni anadir o quitar a otra persona
-- que tenga la app (cada una se une o sale desde su movil), ni cambiar las
-- unidades de un reparto en el que haya alguien con la app.
-- Todo se valida aqui, en el servidor, sobre la version mas reciente del ticket.
--
-- Ademas, cada cambio sube el contador "rev" del ticket. Si la administradora
-- intenta guardar desde una copia anterior, el servidor lo rechaza (REV_STALE)
-- en lugar de borrar silenciosamente lo que hayan hecho los invitados.
--
-- Es repetible (create or replace). Ejecutar completo en Supabase > SQL Editor.
-- =====================================================================

-- ---------- Comprobacion de un cambio sobre un reparto concreto ----------
create or replace function public._check_asg_change(
  my_pid text, prot text[], old_a jsonb, new_a jsonb
) returns void language plpgsql immutable as $$
declare
  o text[]; n text[]; op text[]; np text[]; ou numeric; nu numeric;
begin
  o := coalesce((select array_agg(x order by x)
                 from jsonb_array_elements_text(coalesce(old_a -> 'personIds', '[]'::jsonb)) x), '{}');
  n := coalesce((select array_agg(x order by x)
                 from jsonb_array_elements_text(coalesce(new_a -> 'personIds', '[]'::jsonb)) x), '{}');

  if not (my_pid = any(o) or my_pid = any(n)) then
    raise exception 'Solo puedes cambiar los repartos en los que estás tú.';
  end if;

  op := coalesce((select array_agg(x order by x) from unnest(o) x where x = any(prot)), '{}');
  np := coalesce((select array_agg(x order by x) from unnest(n) x where x = any(prot)), '{}');
  if op is distinct from np then
    raise exception 'No puedes añadir ni quitar a una persona con la app: cada una se une o sale desde su móvil.';
  end if;

  ou := coalesce((old_a ->> 'units')::numeric, 0);
  nu := coalesce((new_a ->> 'units')::numeric, 0);
  if cardinality(op) > 0 and abs(ou - nu) > 0.0001 then
    raise exception 'En este reparto hay personas con la app: solo puedes unirte o salir.';
  end if;
end $$;

-- ---------- Editar mis repartos de un producto ----------
-- p_upsert: lista de repartos {id, units, personIds} que se crean o se sustituyen.
-- p_remove: lista de ids de repartos que se quitan.
create or replace function public.edit_my_shares(
  p_ticket text, p_line text, p_upsert jsonb default '[]'::jsonb, p_remove jsonb default '[]'::jsonb
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  my_pid text;
  d jsonb; owner_id uuid;
  pay text;
  idx int; line jsonb; cur jsonb;
  pids text[]; prot text[];
  a jsonb; aid text; old_a jsonb; elem jsonb;
  qty numeric; used numeric; overflow numeric; take numeric; res jsonb;
  n_new int;
begin
  if me is null then raise exception 'No autenticado'; end if;
  if jsonb_typeof(coalesce(p_upsert, '[]'::jsonb)) <> 'array' or jsonb_typeof(coalesce(p_remove, '[]'::jsonb)) <> 'array' then
    raise exception 'Datos no válidos.';
  end if;
  if jsonb_array_length(coalesce(p_upsert, '[]'::jsonb)) > 50 or jsonb_array_length(coalesce(p_remove, '[]'::jsonb)) > 50 then
    raise exception 'Demasiados cambios a la vez.';
  end if;

  select m.participant_id into my_pid
  from public.ticket_members m
  where m.ticket_id = p_ticket and m.user_id = me and not m.notify_pending;
  if not found then raise exception 'No tienes acceso a este ticket.'; end if;
  if my_pid is null then raise exception 'Todavía no estás vinculado a ningún nombre de este ticket.'; end if;

  select (t.data::jsonb), t.user_id into d, owner_id
  from public.tickets t where t.id::text = p_ticket for update;
  if not found then raise exception 'No se encontró el ticket.'; end if;
  if owner_id = me then raise exception 'Quien creó el ticket edita desde su propia pantalla.'; end if;

  if d ->> 'status' = 'pagado' then
    raise exception 'Este ticket ya está saldado: no se puede cambiar el reparto.';
  end if;
  if d ->> 'status' = 'repartido' then
    raise exception 'El reparto ya está confirmado. Pide a quien creó el ticket que lo reabra para cambiarlo.';
  end if;
  select coalesce(p.status, 'pending') into pay
  from public.ticket_payments p where p.ticket_id = p_ticket and p.user_id = me;
  if coalesce(pay, 'pending') <> 'pending' then
    raise exception 'Ya has marcado tu pago: deshazlo antes de cambiar tu reparto.';
  end if;

  select array_agg(x ->> 'id') into pids from jsonb_array_elements(coalesce(d -> 'participants', '[]'::jsonb)) x;
  if pids is null or not (my_pid = any(pids)) then
    raise exception 'Tu nombre ya no está en el ticket.';
  end if;

  -- Personas con la app (o la propietaria): no se pueden anadir ni quitar desde aqui.
  select coalesce(array_agg(distinct s.pid), '{}') into prot from (
    select x ->> 'id' as pid
    from jsonb_array_elements(coalesce(d -> 'participants', '[]'::jsonb)) x
    where nullif(x ->> 'userId', '') is not null and (x ->> 'userId') <> me::text
    union
    select m.participant_id
    from public.ticket_members m
    where m.ticket_id = p_ticket and m.user_id <> me and m.participant_id is not null
  ) s where s.pid is not null and s.pid <> my_pid;

  select (e.ord - 1)::int, e.v into idx, line
  from jsonb_array_elements(coalesce(d -> 'lines', '[]'::jsonb)) with ordinality as e(v, ord)
  where e.v ->> 'id' = p_line;
  if idx is null then raise exception 'Ese producto ya no está en el ticket.'; end if;

  qty := coalesce((line ->> 'quantity')::numeric, 0);
  cur := coalesce(line -> 'assignments', '[]'::jsonb);

  -- Quitar repartos
  for aid in select jsonb_array_elements_text(coalesce(p_remove, '[]'::jsonb)) loop
    select e into old_a from jsonb_array_elements(cur) e where e ->> 'id' = aid limit 1;
    if old_a is null then continue; end if;
    perform public._check_asg_change(my_pid, prot, old_a, null);
    select coalesce(jsonb_agg(e), '[]'::jsonb) into cur from jsonb_array_elements(cur) e where e ->> 'id' <> aid;
  end loop;

  -- Crear o sustituir repartos
  for a in select jsonb_array_elements(coalesce(p_upsert, '[]'::jsonb)) loop
    aid := a ->> 'id';
    if aid is null or length(aid) = 0 or length(aid) > 64 then raise exception 'Datos no válidos.'; end if;
    if jsonb_typeof(a -> 'units') is distinct from 'number' or jsonb_typeof(a -> 'personIds') is distinct from 'array' then
      raise exception 'Datos no válidos.';
    end if;
    if (a ->> 'units')::numeric < 0 or (a ->> 'units')::numeric > 10000 then raise exception 'Unidades no válidas.'; end if;
    if jsonb_array_length(a -> 'personIds') > 50 then raise exception 'Datos no válidos.'; end if;
    if exists (select 1 from jsonb_array_elements(a -> 'personIds') x where jsonb_typeof(x) <> 'string') then
      raise exception 'Datos no válidos.';
    end if;
    if exists (select 1 from jsonb_array_elements_text(a -> 'personIds') x where not (x = any(pids))) then
      raise exception 'Alguna de las personas ya no está en el ticket.';
    end if;
    if (select count(*) <> count(distinct x) from jsonb_array_elements_text(a -> 'personIds') x) then
      raise exception 'Datos no válidos.';
    end if;

    select e into old_a from jsonb_array_elements(cur) e where e ->> 'id' = aid limit 1;
    perform public._check_asg_change(my_pid, prot, old_a, a);

    elem := jsonb_build_object('id', aid, 'units', (a ->> 'units')::numeric, 'personIds', a -> 'personIds');
    if old_a is null then
      cur := cur || jsonb_build_array(elem);
    else
      select coalesce(jsonb_agg(case when e ->> 'id' = aid then elem else e end), '[]'::jsonb)
      into cur from jsonb_array_elements(cur) e;
    end if;
  end loop;

  -- Quitar repartos vacios (0 unidades)
  select coalesce(jsonb_agg(e), '[]'::jsonb) into cur
  from jsonb_array_elements(cur) e where coalesce((e ->> 'units')::numeric, 0) > 0.0001;

  -- Las unidades con persona no pueden pasar de la cantidad del producto.
  select coalesce(sum((e ->> 'units')::numeric), 0) into used
  from jsonb_array_elements(cur) e where jsonb_array_length(coalesce(e -> 'personIds', '[]'::jsonb)) > 0;
  if used > qty + 0.0001 then
    raise exception 'No quedan unidades libres de este producto.';
  end if;

  -- Los huecos sin persona (pendientes) ceden sitio a lo que se acaba de asignar.
  select coalesce(sum((e ->> 'units')::numeric), 0) into overflow from jsonb_array_elements(cur) e;
  overflow := overflow - qty;
  if overflow > 0.0001 then
    res := '[]'::jsonb;
    for elem in select e from jsonb_array_elements(cur) e loop
      if overflow > 0.0001 and jsonb_array_length(coalesce(elem -> 'personIds', '[]'::jsonb)) = 0 then
        take := least((elem ->> 'units')::numeric, overflow);
        overflow := overflow - take;
        if (elem ->> 'units')::numeric - take > 0.0001 then
          res := res || jsonb_build_array(jsonb_set(elem, '{units}', to_jsonb(round((elem ->> 'units')::numeric - take, 4))));
        end if;
      else
        res := res || jsonb_build_array(elem);
      end if;
    end loop;
    cur := res;
  end if;

  d := jsonb_set(d, array['lines', idx::text, 'assignments'], cur);
  d := jsonb_set(d, '{rev}', to_jsonb(coalesce(nullif(d ->> 'rev', '')::int, 0) + 1));

  update public.tickets set data = d where id::text = p_ticket;

  return d - 'imageBase64';
end $$;

-- ---------- Proteccion: no guardar encima de cambios mas recientes ----------
create or replace function public._tickets_guard_rev()
returns trigger language plpgsql as $$
declare o int; n int;
begin
  o := nullif((old.data::jsonb) ->> 'rev', '')::int;
  if o is null then return new; end if;
  n := coalesce(nullif((new.data::jsonb) ->> 'rev', '')::int, 0);
  if n < o then
    raise exception 'REV_STALE: el reparto ha cambiado desde otro dispositivo' using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists tickets_guard_rev on public.tickets;
create trigger tickets_guard_rev
  before update on public.tickets
  for each row execute function public._tickets_guard_rev();

-- ---------- Permisos ----------
revoke all on function public._check_asg_change(text, text[], jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.edit_my_shares(text, text, jsonb, jsonb) from public, anon;
grant execute on function public.edit_my_shares(text, text, jsonb, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ---------- Deshacer (solo si hiciera falta) ----------
-- drop trigger if exists tickets_guard_rev on public.tickets;
-- drop function if exists public._tickets_guard_rev();
-- drop function if exists public.edit_my_shares(text, text, jsonb, jsonb);
-- drop function if exists public._check_asg_change(text, text[], jsonb, jsonb);
