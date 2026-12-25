-- =====================================================================
-- Ticket-ia: icono personalizado en las categorias
--
-- Guarda la clave del icono elegido (por ejemplo 'utensils'). Si es null, la app
-- sugiere uno segun el nombre o usa la tienda de siempre. Es repetible.
-- =====================================================================

alter table public.categories
  add column if not exists icon text;

alter table public.categories
  drop constraint if exists categories_icon_length;
alter table public.categories
  add constraint categories_icon_length check (icon is null or length(icon) <= 40);

-- Le dice a la API que recargue el esquema para que vea la columna nueva al momento.
notify pgrst, 'reload schema';

-- ---------- Deshacer (solo si hiciera falta) ----------
-- alter table public.categories drop constraint if exists categories_icon_length;
-- alter table public.categories drop column if exists icon;
