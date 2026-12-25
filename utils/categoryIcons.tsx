import React from 'react';
import {
  Store, Utensils, Coffee, Pizza, Beer, ShoppingCart, ShoppingBag, Shirt, House, Sofa,
  Wrench, Zap, Wifi, Smartphone, Car, Fuel, Bus, Train, Plane, Bed, HeartPulse, Pill,
  Dumbbell, Film, Music, Gamepad2, PartyPopper, Gift, GraduationCap, PawPrint, Baby,
  Briefcase, Scissors, Landmark, Tag,
  type LucideIcon,
} from 'lucide-react';
import type { Category } from '../types';

/** Galeria de iconos para las categorias. Se guarda la clave, no el dibujo. */
export const CATEGORY_ICONS: { key: string; label: string; Icon: LucideIcon }[] = [
  { key: 'store', label: 'Tienda', Icon: Store },
  { key: 'utensils', label: 'Restaurante', Icon: Utensils },
  { key: 'coffee', label: 'Cafetería', Icon: Coffee },
  { key: 'pizza', label: 'Comida rápida', Icon: Pizza },
  { key: 'beer', label: 'Bar', Icon: Beer },
  { key: 'cart', label: 'Supermercado', Icon: ShoppingCart },
  { key: 'bag', label: 'Compras', Icon: ShoppingBag },
  { key: 'shirt', label: 'Ropa', Icon: Shirt },
  { key: 'house', label: 'Casa', Icon: House },
  { key: 'sofa', label: 'Hogar', Icon: Sofa },
  { key: 'wrench', label: 'Reparaciones', Icon: Wrench },
  { key: 'zap', label: 'Luz y suministros', Icon: Zap },
  { key: 'wifi', label: 'Internet', Icon: Wifi },
  { key: 'phone', label: 'Móvil', Icon: Smartphone },
  { key: 'car', label: 'Coche', Icon: Car },
  { key: 'fuel', label: 'Gasolina', Icon: Fuel },
  { key: 'bus', label: 'Autobús', Icon: Bus },
  { key: 'train', label: 'Tren', Icon: Train },
  { key: 'plane', label: 'Viaje', Icon: Plane },
  { key: 'bed', label: 'Alojamiento', Icon: Bed },
  { key: 'health', label: 'Salud', Icon: HeartPulse },
  { key: 'pill', label: 'Farmacia', Icon: Pill },
  { key: 'sport', label: 'Deporte', Icon: Dumbbell },
  { key: 'film', label: 'Cine y ocio', Icon: Film },
  { key: 'music', label: 'Música', Icon: Music },
  { key: 'games', label: 'Juegos', Icon: Gamepad2 },
  { key: 'party', label: 'Evento', Icon: PartyPopper },
  { key: 'gift', label: 'Regalos', Icon: Gift },
  { key: 'school', label: 'Educación', Icon: GraduationCap },
  { key: 'pets', label: 'Mascotas', Icon: PawPrint },
  { key: 'baby', label: 'Niños', Icon: Baby },
  { key: 'work', label: 'Trabajo', Icon: Briefcase },
  { key: 'beauty', label: 'Belleza', Icon: Scissors },
  { key: 'bank', label: 'Banco e impuestos', Icon: Landmark },
  { key: 'tag', label: 'Otros', Icon: Tag },
];

const BY_KEY = new Map(CATEGORY_ICONS.map((i) => [i.key, i]));

const norm = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Palabras del nombre que sugieren un icono, en orden de prioridad. */
const SUGGESTIONS: [string[], string][] = [
  [['pizza', 'burger', 'hamburg', 'kebab', 'comida rapida'], 'pizza'],
  [['restaur', 'comida', 'cena', 'almuerzo', '=menu'], 'utensils'],
  [['cafe', 'desayuno', 'brunch'], 'coffee'],
  [['=bar', '=bares', 'copas', 'cerveza', 'fiesta', '=noche'], 'beer'],
  [['super', 'mercado', 'compra semanal', 'alimentacion'], 'cart'],
  [['compras', 'tienda'], 'bag'],
  [['ropa', 'moda', 'zapat'], 'shirt'],
  [['casa', 'hogar', 'alquiler', 'piso', 'vivienda'], 'house'],
  [['mueble', 'decoracion'], 'sofa'],
  [['reparaci', 'bricolaje', 'ferreteria'], 'wrench'],
  [['gasolina', 'combustible', 'diesel', 'gasolinera'], 'fuel'],
  [['=luz', '=agua', '=gas', 'electric', 'suministro'], 'zap'],
  [['internet', 'wifi', 'fibra'], 'wifi'],
  [['movil', 'telefon'], 'phone'],
  [['coche', 'parking', 'peaje', 'taller'], 'car'],
  [['autobus', '=bus', '=metro'], 'bus'],
  [['=tren', 'renfe'], 'train'],
  [['viaje', 'vuelo', 'avion', 'vacacion'], 'plane'],
  [['hotel', 'alojamiento', 'airbnb'], 'bed'],
  [['salud', 'medic', 'dentist', 'hospital'], 'health'],
  [['farmacia'], 'pill'],
  [['deporte', 'gimnasio', 'gym'], 'sport'],
  [['cine', 'ocio', 'teatro', 'concierto'], 'film'],
  [['musica'], 'music'],
  [['juego', 'videojuego'], 'games'],
  [['evento', 'cumple', 'boda'], 'party'],
  [['regalo'], 'gift'],
  [['educacion', 'curso', 'colegio', 'universidad', 'libro'], 'school'],
  [['mascota', 'perro', 'gato', 'veterin'], 'pets'],
  [['nino', 'bebe', 'guarderia'], 'baby'],
  [['trabajo', 'oficina'], 'work'],
  [['pelu', 'belleza', 'estetica'], 'beauty'],
  [['banco', 'impuesto', 'seguro'], 'bank'],
];

/** Icono sugerido segun el nombre, o null si no hay una pista clara. */
export function suggestIconKey(name: string): string | null {
  const n = norm(name || '');
  if (!n.trim()) return null;
  const words = n.split(/[^a-z0-9]+/).filter(Boolean);
  for (const [keys, icon] of SUGGESTIONS) {
    const hit = keys.some((k) => {
      if (k.startsWith('=')) return words.includes(k.slice(1)); // palabra exacta
      return k.includes(' ') ? n.includes(k) : words.some((w) => w.startsWith(k));
    });
    if (hit) {
      return icon;
    }
  }
  return null;
}

/** Icono que se muestra: el elegido, si no el sugerido por el nombre, si no la tienda. */
export function resolveCategoryIconKey(category?: Pick<Category, 'name' | 'icon'> | null): string {
  if (!category) return 'store';
  if (category.icon && BY_KEY.has(category.icon)) return category.icon;
  return suggestIconKey(category.name) ?? 'store';
}

interface CategoryIconProps {
  category?: Pick<Category, 'name' | 'icon'> | null;
  /** Fuerza una clave concreta (para la galeria). */
  iconKey?: string;
  size?: number;
  className?: string;
}

export const CategoryIcon: React.FC<CategoryIconProps> = ({ category, iconKey, size = 24, className }) => {
  const key = iconKey ?? resolveCategoryIconKey(category);
  const Icon = (BY_KEY.get(key) ?? BY_KEY.get('store')!).Icon;
  return <Icon size={size} className={className} aria-hidden="true" />;
};
