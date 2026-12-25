import React, { useCallback, useEffect, useState } from 'react';
import PullToRefresh from '../components/PullToRefresh';
import { db } from '../db';
import { Assignment, Category } from '../types';
import MyShareEditor from '../components/MyShareEditor';
import { ChevronLeft, ChevronDown, Lock, RefreshCw, AlertCircle, LogOut } from 'lucide-react';
import { sharingService, SharedTicket } from '../sharingService';
import { friendsService } from '../friendsService';
import { formatMoney } from '../utils/format';
import { computeTicketTotals } from '../utils/ticketTotals';
import { useParticipantLabels } from '../hooks/useParticipantLabels';
import { useAutoRefresh } from '../hooks/useAutoRefresh';

interface SharedTicketViewProps {
  ticketId: string;
  onBack: () => void;
}

const SharedTicketView: React.FC<SharedTicketViewProps> = ({ ticketId, onBack }) => {
  const [shared, setShared] = useState<SharedTicket | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [paying, setPaying] = useState(false);
  const labelOf = useParticipantLabels(ticketId, shared?.ticket.participants ?? []);
  const [categories, setCategories] = useState<Category[]>([]);

  useEffect(() => {
    let active = true;
    db.categories
      .toArray()
      .then((cats) => {
        if (active) setCategories(cats);
      })
      .catch(() => {
        /* sin categorias: el selector queda solo con "Sin categoría" */
      });
    return () => {
      active = false;
    };
  }, []);

  const changeCategory = async (categoryId: string | null) => {
    const previous = shared?.categoryId ?? null;
    setShared((cur) => (cur ? { ...cur, categoryId } : cur));
    try {
      await sharingService.setSharedCategory(ticketId, categoryId);
    } catch (e: any) {
      setShared((cur) => (cur ? { ...cur, categoryId: previous } : cur));
      setError(e?.message || 'No se pudo cambiar la categoría.');
    }
  };

  const editMine = async (lineId: string, upsert: Assignment[], remove: string[]) => {
    const updated = await sharingService.editMyShares(ticketId, lineId, upsert, remove);
    setShared((cur) =>
      cur ? { ...cur, ticket: { ...updated, imageBase64: cur.ticket.imageBase64 } } : cur
    );
    setError(null);
  };

  const load = useCallback(async () => {
    try {
      const s = await sharingService.getSharedTicket(ticketId);
      setShared(s);
      setError(s ? null : 'Ya no tienes acceso a este ticket.');
    } catch (e: any) {
      setError(e?.message || 'No se pudo cargar el ticket.');
    } finally {
      setLoading(false);
    }
  }, [ticketId]);

  useEffect(() => {
    load();
  }, [load]);

  // Se actualiza solo (sin mostrar errores de red) mientras la pantalla esta a la vista.
  useAutoRefresh(async () => {
    const s = await sharingService.getSharedTicket(ticketId);
    if (s) setShared(s);
  }, 12000, !loading && !leaving);

  const leave = async () => {
    if (!window.confirm('¿Salir de este ticket? Dejarás de verlo.')) return;
    setLeaving(true);
    try {
      const profile = await friendsService.getMyProfile();
      if (!profile) throw new Error('No se pudo identificar tu cuenta.');
      await sharingService.removeMember(ticketId, profile.id);
      onBack();
    } catch (e: any) {
      setError(e?.message || 'No se pudo salir del ticket.');
      setLeaving(false);
    }
  };

  const changePayment = async (action: () => Promise<void>) => {
    setPaying(true);
    try {
      await action();
      await load();
    } catch (e: any) {
      setError(e?.message || 'No se pudo cambiar el estado del pago.');
    } finally {
      setPaying(false);
    }
  };

  const header = (
    <div className="bg-white border-b border-gray-100 px-4 py-3.5">
      <div className="flex items-center gap-3 min-h-[44px]">
        <button onClick={onBack} aria-label="Volver">
          <ChevronLeft size={24} className="text-gray-900" />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="text-base font-black text-gray-900 truncate">
            {shared?.ticket.merchant || 'Ticket compartido'}
          </h1>
          {shared && (
            <div className="text-[11px] font-bold text-gray-500 truncate">
              De {shared.ownerName} · {shared.ticket.date}
            </div>
          )}
        </div>
        <button
          onClick={() => {
            setLoading(true);
            load();
          }}
          aria-label="Actualizar"
          className="w-9 h-9 rounded-full bg-gray-100 text-indigo-700 flex items-center justify-center"
        >
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>
    </div>
  );

  if (!shared) {
    return (
      <div className="bg-gray-50 min-h-full">
        {header}
        <div className="p-4">
          {loading && !error ? (
            <div className="flex justify-center py-16">
              <RefreshCw size={24} className="animate-spin text-indigo-600" />
            </div>
          ) : (
            <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-2xl p-4 text-xs font-bold flex gap-2">
              <AlertCircle size={16} className="shrink-0 mt-0.5" />
              {error}
            </div>
          )}
        </div>
      </div>
    );
  }

  const { ticket, myParticipantId } = shared;
  const { totals, items, pending } = computeTicketTotals(ticket);
  const nameById = new Map(ticket.participants.map((p) => [p.id, labelOf(p)]));
  const myName = myParticipantId ? nameById.get(myParticipantId) : undefined;
  const myTotal = myParticipantId ? totals[myParticipantId] : undefined;

  return (
    <PullToRefresh
      onRefresh={async () => {
        const s = await sharingService.getSharedTicket(ticketId);
        if (s) setShared(s);
      }}
    >
    <div className="bg-gray-50 min-h-full">
      {header}
      <div className="p-4 space-y-4 pb-24">
        <div className="flex items-center gap-2 bg-indigo-50 border border-indigo-100 text-indigo-800 rounded-2xl px-3 py-2.5 text-[11px] font-bold">
          <Lock size={14} className="shrink-0" />
          Puedes cambiar tu parte. El resto del reparto solo lo edita quien creó el ticket.
        </div>

        <div className="bg-white border border-gray-100 rounded-2xl px-4 py-3">
          <label
            htmlFor="shared-ticket-category"
            className="text-[10px] font-black text-gray-500 uppercase tracking-widest block"
          >
            Mi categoría
          </label>
          <div className="relative">
          <select
            id="shared-ticket-category"
            value={shared.categoryId && categories.some((c) => c.id === shared.categoryId) ? shared.categoryId : ''}
            onChange={(e) => changeCategory(e.target.value || null)}
            className="block w-full appearance-none rounded-none bg-transparent border-0 border-b border-gray-200 py-1.5 pl-0 pr-7 font-bold text-sm text-gray-700 focus:outline-none focus:border-indigo-500 transition-colors"
          >
            <option value="">Sin categoría</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>
          <ChevronDown
            size={16}
            aria-hidden="true"
            className="absolute right-0 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
          />
          </div>
          <p className="text-[11px] text-gray-500 mt-1.5">Solo la ves tú. No cambia la de quien creó el ticket.</p>
        </div>

        {error && (
          <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-2xl p-3 text-xs font-bold">
            {error}
          </div>
        )}

        {myParticipantId && myTotal !== undefined ? (
          <div className="bg-indigo-600 text-white rounded-3xl p-5">
            <div className="text-[10px] font-black uppercase tracking-widest opacity-80">
              Tu parte{myName ? ` (${myName})` : ''}
            </div>
            <div className="text-3xl font-black mt-1">{formatMoney(myTotal)}</div>
            <div className="mt-3 space-y-1">
              {(items[myParticipantId] || []).map((it, i) => (
                <div key={i} className="flex justify-between gap-3 text-xs font-bold opacity-95">
                  <span className="truncate">
                    {it.quantityLabel} × {it.description}
                  </span>
                  <span className="shrink-0">{formatMoney(it.amount)}</span>
                </div>
              ))}
              {(items[myParticipantId] || []).length === 0 && (
                <div className="text-xs font-bold opacity-80">Todavía no tienes nada asignado.</div>
              )}
            </div>
          </div>
        ) : (
          <div className="bg-white border border-gray-100 rounded-2xl p-4 text-xs font-semibold text-gray-600">
            Todavía no estás vinculado a ningún nombre de este ticket. Pídele a {shared.ownerName} que
            te vincule para ver tu parte.
          </div>
        )}

        {myParticipantId && (
          <MyShareEditor
            ticket={ticket}
            myPid={myParticipantId}
            labelOf={labelOf}
            protectedIds={new Set(ticket.participants.filter((p) => p.userId).map((p) => p.id))}
            canEdit={ticket.status !== 'pagado' && shared.myPaymentStatus === 'pending'}
            lockReason={
              ticket.status === 'pagado'
                ? 'Este ticket ya está saldado: no se puede cambiar el reparto.'
                : shared.myPaymentStatus !== 'pending'
                ? 'Ya has marcado tu pago como enviado. Pulsa «Deshacer» en tu pago para volver a editar tu parte.'
                : undefined
            }
            onEdit={editMine}
          />
        )}

        {myParticipantId && myTotal !== undefined && myTotal > 0.005 && (
          <div className="bg-white border border-gray-100 rounded-2xl p-4 space-y-3">
            <div className="text-[10px] font-black text-gray-400 uppercase tracking-widest">
              Tu pago a {shared.ownerName}
            </div>
            {shared.myPaymentStatus === 'confirmed' && (
              <div className="bg-green-50 border border-green-100 text-green-700 rounded-xl px-3 py-2.5 text-xs font-black">
                Pagado ✓ {shared.ownerName} ya lo ha confirmado.
              </div>
            )}
            {shared.myPaymentStatus === 'sent' && (
              <>
                <div className="bg-amber-50 border border-amber-200 text-amber-700 rounded-xl px-3 py-2.5 text-xs font-black">
                  Enviado. Esperando a que {shared.ownerName} lo confirme.
                </div>
                <button
                  onClick={() => changePayment(() => sharingService.undoPaymentSent(ticketId))}
                  disabled={paying}
                  className="w-full border border-gray-200 bg-white text-gray-600 text-[11px] font-black uppercase tracking-widest rounded-xl py-3 disabled:opacity-50"
                >
                  Deshacer
                </button>
              </>
            )}
            {shared.myPaymentStatus === 'pending' && (
              <>
                <div className="text-xs font-semibold text-gray-600">
                  Cuando le hayas pagado {formatMoney(myTotal)}, márcalo. No pasa a pagado hasta que
                  {' '}{shared.ownerName} lo confirme.
                </div>
                <button
                  onClick={() => changePayment(() => sharingService.markPaymentSent(ticketId))}
                  disabled={paying}
                  className="w-full bg-indigo-600 text-white text-[11px] font-black uppercase tracking-widest rounded-xl py-3 disabled:opacity-50"
                >
                  Marcar como enviado
                </button>
              </>
            )}
          </div>
        )}

        <div>
          <div className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">
            Reparto de todos
          </div>
          <div className="space-y-2">
            {ticket.participants.map((p) => {
              const isMe = p.id === myParticipantId;
              const open = openId === p.id;
              return (
                <div
                  key={p.id}
                  className={`bg-white rounded-2xl border ${
                    isMe ? 'border-indigo-300' : 'border-gray-100'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setOpenId(open ? null : p.id)}
                    className="w-full flex items-center gap-2 p-3 text-left"
                  >
                    <span className="flex-1 min-w-0 text-sm font-black text-gray-900 truncate">
                      {labelOf(p)}
                      {isMe && (
                        <span className="ml-2 text-[9px] font-black uppercase tracking-widest bg-indigo-100 text-indigo-700 rounded-full px-2 py-0.5">
                          Tú
                        </span>
                      )}
                    </span>
                    <span className="text-sm font-black text-gray-900">
                      {formatMoney(totals[p.id] || 0)}
                    </span>
                    <ChevronDown
                      size={16}
                      className={`text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`}
                    />
                  </button>
                  {open && (
                    <div className="px-3 pb-3 space-y-1 border-t border-gray-50 pt-2">
                      {(items[p.id] || []).length === 0 && (
                        <div className="text-xs font-semibold text-gray-400">Sin productos asignados</div>
                      )}
                      {(items[p.id] || []).map((it, i) => (
                        <div key={i} className="flex justify-between gap-3 text-xs font-bold text-gray-600">
                          <span className="truncate">
                            {it.quantityLabel} × {it.description}
                          </span>
                          <span className="shrink-0">{formatMoney(it.amount)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div>
          <div className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">
            Productos
          </div>
          <div className="space-y-2">
            {ticket.lines.map((line) => {
              const groups = line.assignments.filter((a) => a.personIds.length > 0 && a.units > 0);
              const left = pending.find((x) => x.lineId === line.id);
              return (
                <div key={line.id} className="bg-white border border-gray-100 rounded-2xl p-3">
                  <div className="flex justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-black text-gray-900 truncate">{line.description}</div>
                      <div className="text-[11px] font-bold text-gray-500">
                        {line.quantity} {line.quantity === 1 ? 'ud' : 'uds'} × {formatMoney(line.unitPrice)}
                      </div>
                    </div>
                    <div className="text-sm font-black text-gray-900 shrink-0">
                      {formatMoney(line.total)}
                    </div>
                  </div>
                  <div className="mt-2 space-y-0.5">
                    {groups.map((g) => (
                      <div key={g.id} className="text-[11px] font-bold text-gray-600">
                        {g.units} {g.units === 1 ? 'ud' : 'uds'}:{' '}
                        {g.personIds.map((id) => nameById.get(id) || '?').join(', ')}
                      </div>
                    ))}
                    {left && (
                      <div className="text-[11px] font-black text-amber-700">
                        Sin asignar: {left.units} {left.units === 1 ? 'ud' : 'uds'}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between bg-white border border-gray-100 rounded-2xl p-4">
          <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">
            Total del ticket
          </span>
          <span className="text-lg font-black text-gray-900">{formatMoney(ticket.totalAmount)}</span>
        </div>

        <button
          onClick={leave}
          disabled={leaving}
          className="w-full flex items-center justify-center gap-1.5 border border-gray-200 bg-white text-gray-600 text-[11px] font-black uppercase tracking-widest rounded-xl py-3"
        >
          <LogOut size={14} /> Salir del ticket
        </button>
      </div>
    </div>
    </PullToRefresh>
  );
};

export default SharedTicketView;
