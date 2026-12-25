import React, { useEffect, useState } from 'react';
import { RefreshCw, AlertCircle, UserCheck, Lock } from 'lucide-react';
import { sharingService, InvitePreview } from '../sharingService';

interface JoinInviteProps {
  token: string;
  /** Se unió (o ya estaba dentro): abrir el ticket compartido. */
  onJoined: (ticketId: string) => void;
  /** El enlace es de un ticket propio: abrirlo como propietario. */
  onOpenOwn: (ticketId: string) => void;
  onCancel: () => void;
}

const NONE = '__none__';
const MAX_NAME = 40;

const JoinInvite: React.FC<JoinInviteProps> = ({ token, onJoined, onOpenOwn, onCancel }) => {
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);

  const typedName = newName.trim();
  const canJoin = choice !== null || typedName.length > 0;

  useEffect(() => {
    let active = true;
    sharingService
      .previewInvite(token)
      .then((p) => {
        if (!active) return;
        setPreview(p);
        if (p.isOwner) onOpenOwn(p.ticketId);
        else if (p.alreadyMember) onJoined(p.ticketId);
      })
      .catch((e: any) => {
        if (active) setError(e?.message || 'No se pudo abrir la invitación.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const join = async () => {
    if (!preview || !canJoin) return;
    setBusy(true);
    setError(null);
    try {
      const id =
        typedName.length > 0
          ? await sharingService.joinViaInvite(token, null, typedName)
          : await sharingService.joinViaInvite(token, choice === NONE ? null : choice);
      onJoined(id);
    } catch (e: any) {
      setError(e?.message || 'No se pudo unir al ticket.');
      // Refresca la lista por si alguien acaba de elegir ese nombre.
      try {
        setPreview(await sharingService.previewInvite(token));
        setChoice(null);
      } catch {
        /* ignorar */
      }
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col h-app pt-safe max-w-2xl mx-auto bg-gray-50 shadow-xl overflow-y-auto">
      <div className="p-5 pt-10 space-y-5">
        <div className="text-center">
          <div className="w-14 h-14 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center mx-auto mb-3">
            <UserCheck size={26} />
          </div>
          <h1 className="text-xl font-black text-gray-900">Te han invitado a un ticket</h1>
        </div>

        {loading && (
          <div className="flex justify-center py-10">
            <RefreshCw size={24} className="animate-spin text-indigo-600" />
          </div>
        )}

        {error && (
          <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-2xl p-4 text-xs font-bold flex gap-2">
            <AlertCircle size={16} className="shrink-0 mt-0.5" />
            {error}
          </div>
        )}

        {!loading && preview && !preview.isOwner && !preview.alreadyMember && (
          <>
            <div className="bg-white border border-gray-100 rounded-2xl p-4 text-center">
              <div className="text-base font-black text-gray-900">{preview.merchant}</div>
              <div className="text-xs font-bold text-gray-500 mt-1">
                {preview.date ? `${preview.date} · ` : ''}de {preview.ownerName}
              </div>
            </div>

            <div>
              <h2 className="text-base font-black text-gray-900">¿Quién eres en este ticket?</h2>
              <p className="text-xs font-semibold text-gray-500 mt-1">
                Elige tu nombre para repartir lo tuyo. Los nombres que alguien ya ha reclamado no se pueden elegir.
              </p>

              <div className="space-y-2 mt-3">
                {preview.participants.map((p) => {
                  const selected = choice === p.id && typedName.length === 0;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={p.taken}
                      aria-pressed={selected}
                      onClick={() => {
                        setChoice(p.id);
                        setNewName('');
                      }}
                      className={`w-full flex items-center gap-3 min-h-[52px] rounded-2xl border-2 px-4 py-2 text-left ${
                        p.taken
                          ? 'border-gray-100 bg-gray-50'
                          : selected
                          ? 'border-indigo-600 bg-indigo-50'
                          : 'border-gray-200 bg-white'
                      }`}
                    >
                      {p.taken ? (
                        <Lock size={18} className="text-gray-500 shrink-0" aria-hidden="true" />
                      ) : (
                        <span
                          className={`w-[22px] h-[22px] rounded-full border-2 shrink-0 flex items-center justify-center ${
                            selected ? 'border-indigo-600' : 'border-gray-400'
                          }`}
                          aria-hidden="true"
                        >
                          {selected && <span className="w-2.5 h-2.5 rounded-full bg-indigo-600" />}
                        </span>
                      )}
                      <span className="flex flex-col">
                        <span className={`text-sm font-black ${p.taken ? 'text-gray-600' : 'text-gray-900'}`}>
                          {p.name}
                        </span>
                        <span className="text-xs font-semibold text-gray-600">
                          {p.taken ? 'Ya elegido por otra persona' : 'Disponible'}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-3 my-4 text-xs font-semibold text-gray-500">
                <span className="flex-1 h-px bg-gray-200" />
                ¿No estás en la lista?
                <span className="flex-1 h-px bg-gray-200" />
              </div>

              <label htmlFor="join-new-name" className="block text-xs font-black text-gray-700 mb-1">
                Escribe tu nombre
              </label>
              <input
                id="join-new-name"
                type="text"
                value={newName}
                maxLength={MAX_NAME}
                onChange={(e) => {
                  setNewName(e.target.value);
                  if (e.target.value.trim().length > 0) setChoice(null);
                }}
                placeholder="Tu nombre"
                autoComplete="off"
                className={`w-full h-12 rounded-2xl border-2 px-4 text-base font-bold text-gray-900 bg-white outline-none ${
                  typedName.length > 0 ? 'border-indigo-600' : 'border-gray-200'
                }`}
              />
              <p className="text-xs font-semibold text-gray-500 mt-1.5">
                Se te añadirá como persona nueva y {preview.ownerName} recibirá un aviso.
              </p>

              <button
                type="button"
                onClick={() => {
                  setChoice(NONE);
                  setNewName('');
                }}
                className={`mt-3 text-xs font-bold underline underline-offset-2 ${
                  choice === NONE ? 'text-indigo-700' : 'text-gray-500'
                }`}
              >
                {choice === NONE ? 'Entrarás sin nombre, solo para ver' : 'Prefiero entrar sin elegir nombre (solo ver)'}
              </button>
            </div>

            <button
              type="button"
              onClick={join}
              disabled={busy || !canJoin}
              className="w-full bg-indigo-600 text-white text-[11px] font-black uppercase tracking-widest rounded-2xl py-3.5 disabled:opacity-40"
            >
              {typedName.length > 0 ? `Continuar como ${typedName}` : 'Unirme al ticket'}
            </button>
          </>
        )}

        <button
          type="button"
          onClick={onCancel}
          className="w-full text-[11px] font-black uppercase tracking-widest text-gray-500 py-2"
        >
          {error && !preview ? 'Volver a la app' : 'Ahora no'}
        </button>
      </div>
    </div>
  );
};

export default JoinInvite;
