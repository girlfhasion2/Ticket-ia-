-- =====================================================================
-- Ticket-ia: nombre de perfil al registrarse con Google
--
-- Hasta ahora el nombre del perfil era la parte del correo antes de la arroba.
-- Con "Continuar con Google" la cuenta trae el nombre real (full_name / name):
-- si existe, se usa; si no, todo sigue igual que antes.
-- No cambia los perfiles que ya existen. Es repetible.
-- =====================================================================

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name, friend_code)
  values (
    new.id,
    left(
      coalesce(
        nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
        nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
        nullif(split_part(new.email, '@', 1), ''),
        'Usuario'
      ),
      40
    ),
    public.generate_friend_code()
  )
  on conflict (id) do nothing;
  return new;
end $$;

-- ---------- Deshacer (solo si hiciera falta) ----------
-- Volver a ejecutar la definicion de handle_new_user de la migracion 001.
