import React, { useEffect, useMemo, useState } from 'react';
import { Plus, UserRound, X } from 'lucide-react';
import { Person } from '../types';
import { friendsService, Friend, friendLabel } from '../friendsService';
import BottomSheet from './BottomSheet';

interface ChangePersonSheetProps {
  /** Persona del ticket que se quiere sustituir. Conserva todos sus productos. */
  person: Person;
  participants: Person[];
  currentLabel: string;
  onClose: () => void;
  onPickFree: (name: string) => void;
  onPickFriend: (friend: Friend) => void;
}

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();

/**
 * Cambia quién es una persona del ticket sin tocar su reparto:
 * otro nombre libre o un amigo de la app. Los productos asignados se mantienen.
 */
const ChangePersonSheet: React.FC<ChangePersonSheetProps> = ({
  person,
  participants,
  currentLabel,
  onClose,
  onPickFree,
  onPickFriend,
}) => {
  const [text, setText] = useState('');
  const [friends, setFriends] = useState<Friend[]>([]);

  useEffect(() => {
    let active = true;
    friendsService
      .listFriends()
      .then((f) => active && setFriends(f))
      .catch(() => {
        /* sin amigos disponibles: solo nombre libre */
      });
    return () => {
      active = false;
    };
  }, []);

  // Un amigo que ya está en el ticket (en otra fila) no se puede elegir dos veces.
  const taken = useMemo(
    () => new Set(participants.filter((p) => p.id !== person.id).map((p) => p.userId).filter(Boolean) as string[]),
    [participants, person.id]
  );
  const q = norm(text);
  const matches = friends
    .filter((f) => !taken.has(f.friendId))
    .filter((f) => !q || norm(f.alias || '').includes(q) || norm(f.displayName).includes(q));
  const hasText = text.trim().length > 0;

  return (
    <BottomSheet
      onClose={onClose}
      ariaLabel={`Cambiar a ${currentLabel}`}
      header={
        <>
          <div className="px-5 pt-3 pb-2 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-base font-black text-gray-900 truncate">Cambiar a {currentLabel}</h3>
              <p className="text-xs font-semibold text-gray-500 mt-0.5">
                Sus productos se quedan asignados a la persona nueva.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar"
              className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl text-gray-400 hover:text-gray-600 flex items-center justify-center active-scale shrink-0"
            >
              <X size={20} />
            </button>
          </div>
          <div className="px-5 pb-3">
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && hasText) onPickFree(text.trim());
              }}
              placeholder="Escribe un nombre o busca un amigo"
              className="w-full min-h-[44px] bg-gray-50 rounded-2xl px-4 py-2.5 text-sm font-bold outline-none border border-gray-200 focus:border-indigo-400"
            />
          </div>
        </>
      }
    >
      <div className="px-5 pb-4 space-y-1">
        {hasText && (
          <button
            type="button"
            onClick={() => onPickFree(text.trim())}
            className="w-full min-h-[52px] flex items-center gap-3 px-3 rounded-2xl text-left active:bg-gray-50 border border-gray-100"
          >
            <span className="w-8 h-8 rounded-full bg-gray-100 text-gray-500 flex items-center justify-center shrink-0">
              <Plus size={16} />
            </span>
            <span className="min-w-0 text-sm font-bold text-gray-800 truncate">
              Usar «{text.trim()}»
              <span className="block text-[10px] font-black text-gray-400 uppercase tracking-widest">
                Nombre libre, sin vincular
              </span>
            </span>
          </button>
        )}
        {!hasText && matches.length > 0 && (
          <p className="pt-1 pb-1 text-[10px] font-black text-gray-400 uppercase tracking-widest">Tus amigos</p>
        )}
        {matches.map((f) => {
          const showReal = f.alias && f.alias !== f.displayName;
          return (
            <button
              key={f.friendId}
              type="button"
              onClick={() => onPickFriend(f)}
              className="w-full min-h-[52px] flex items-center gap-3 px-3 rounded-2xl text-left active:bg-indigo-50"
            >
              <span className="w-8 h-8 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                <UserRound size={16} />
              </span>
              <span className="min-w-0 flex-1 text-sm font-black text-gray-900 truncate">{friendLabel(f)}</span>
              {showReal && <span className="text-[11px] font-bold text-gray-400 truncate max-w-[40%]">{f.displayName}</span>}
            </button>
          );
        })}
        {hasText && matches.length === 0 && friends.length > 0 && (
          <p className="py-2 text-[11px] font-semibold text-gray-400">Ningún amigo coincide con lo que escribes.</p>
        )}
        {!hasText && friends.length === 0 && (
          <p className="py-2 text-[11px] font-semibold text-gray-400">Escribe un nombre para cambiarlo.</p>
        )}
      </div>
    </BottomSheet>
  );
};

export default ChangePersonSheet;
