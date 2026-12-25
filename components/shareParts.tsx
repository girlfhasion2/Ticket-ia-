import React from 'react';
import { Check } from 'lucide-react';
import { initialOf } from '../utils/shareDisplay';

export const UnitsStepper: React.FC<{
  value: number;
  canIncrease: boolean;
  onChange: (value: number) => void;
}> = ({ value, canIncrease, onChange }) => (
  <div className="flex items-center gap-2">
    <button
      type="button"
      aria-label="Quitar una unidad"
      disabled={value <= 1}
      onClick={() => onChange(value - 1)}
      className="w-9 h-9 rounded-xl border-[1.5px] border-indigo-200 bg-indigo-50 text-indigo-600 text-lg font-black active-scale disabled:opacity-30"
    >
      −
    </button>
    <input
      type="number"
      inputMode="numeric"
      value={value}
      onChange={(e) => onChange(parseInt(e.target.value) || 0)}
      className="w-12 bg-gray-50 border border-gray-200 rounded-lg py-1.5 text-center font-black text-indigo-600 focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
    />
    <button
      type="button"
      aria-label="Añadir una unidad"
      disabled={!canIncrease}
      onClick={() => onChange(value + 1)}
      className="w-9 h-9 rounded-xl border-[1.5px] border-indigo-200 bg-indigo-50 text-indigo-600 text-lg font-black active-scale disabled:opacity-30"
    >
      +
    </button>
  </div>
);


/** Círculos con las iniciales de las personas del reparto: máximo dos y un tercero con el resto (+N). */
export const GroupAvatars: React.FC<{ names: string[] }> = ({ names }) => {
  const shown = names.slice(0, 2);
  const rest = names.length - shown.length;
  const base =
    'w-7 h-7 rounded-full border-2 border-violet-50 text-[11px] font-black flex items-center justify-center shrink-0';
  return (
    <div className="flex pl-2 shrink-0" aria-hidden="true">
      {shown.map((n, i) => (
        <span key={i} className={`${base} bg-violet-200 text-violet-900 ${i > 0 ? '-ml-2' : ''}`}>
          {initialOf(n)}
        </span>
      ))}
      {rest > 0 && (
        <span className={`${base} bg-violet-600 text-white -ml-2 tabular-nums`}>+{rest}</span>
      )}
    </div>
  );
};

/** Fila con casilla para elegir personas en las hojas de compartir. */
export const PersonCheckRow: React.FC<{
  name: string;
  checked: boolean;
  locked?: boolean;
  hint?: string;
  onToggle: () => void;
}> = ({ name, checked, locked = false, hint, onToggle }) => (
  <button
    type="button"
    role="checkbox"
    aria-checked={checked}
    disabled={locked}
    onClick={onToggle}
    className={`w-full min-h-[52px] px-3.5 py-1.5 rounded-2xl border flex items-center gap-3 text-left transition-colors ${
      checked ? 'bg-violet-50 border-violet-300' : 'bg-white border-gray-200'
    } ${locked ? 'cursor-default' : 'active-scale'}`}
  >
    <span
      className={`w-[22px] h-[22px] rounded-md border-2 flex items-center justify-center shrink-0 ${
        checked ? 'bg-violet-600 border-violet-600 text-white' : 'bg-white border-gray-500'
      }`}
    >
      {checked && <Check size={14} strokeWidth={3} />}
    </span>
    <span className="flex-1 min-w-0">
      <span className="block text-sm font-bold text-gray-900 truncate">{name}</span>
      {hint && <span className="block text-xs text-gray-600">{hint}</span>}
    </span>
  </button>
);

