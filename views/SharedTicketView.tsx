import React, { useCallback, useEffect, useState } from 'react';
import PullToRefresh from '../components/PullToRefresh';
import { db } from '../db';
import { Assignment, Category } from '../types';
import MyShareEditor from '../components/MyShareEditor';
import { Check, ChevronLeft, ChevronDown, Lock, RefreshCw, AlertCircle, LogOut } from 'lucide-react';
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
  const [tab, setTab] = useState<'ticket' | 'items' | 'people' | 'split' | 'summary'>('ticket');
  const [assigning, setAssigning] = useState(false);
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
  const payerName = ticket.paidById ? nameById.get(ticket.paidById) : undefined;
  const canEditMine = ticket.status !== 'pagado' && shared.myPaymentStatus === 'pending';
  const pendingCount = pending.length;

  const assignToMe = async (lineId: string, units: number) => {
    if (!myParticipantId || assigning) return;
    const line = ticket.lines.find((l) => l.id === lineId);
    if (!line) return;
    const solo = line.assignments.find((a) => a.personIds.length === 1 && a.personIds[0] === myParticipantId);
    const next: Assignment = solo
      ? { ...solo, units: solo.units + units }
      : { id: crypto.randomUUID(), units, personIds: [myParticipantId] };
    setAssigning(true);
    try {
      await editMine(lineId, [next], []);
    } catch (e: any) {
      setError(e?.message || 'No se pudo asignar.');
    } finally {
      setAssigning(false);
    }
  };

  const steps = [
    { id: 'ticket' as const, num: 1, label: 'Ticket', isDone: true },
    { id: 'items' as const, num: 2, label: 'Productos', isDone: ticket.lines.length > 0 },
    { id: 'people' as const, num: 3, label: 'Personas', isDone: ticket.participants.length > 0 },
    { id: 'split' as const, num: 4, label: 'Reparto', isDone: ticket.lines.length > 0 && pendingCount === 0 },
    { id: 'summary' as const, num: 5, label: 'Cuentas', isDone: false },
  ];

  const nav = (
    <nav aria-label="Pasos del ticket" className="flex items-stretch border-b border-gray-100 bg-white px-2 shadow-sm">
      {steps.map((step, idx) => {
        const isActive = tab === step.id;
        const prevDone = idx > 0 && steps[idx - 1].isDone;
        return (
          <button
            key={step.id}
            type="button"
            onClick={() => setTab(step.id)}
            aria-current={isActive ? 'step' : undefined}
            className="relative flex-1 min-w-0 min-h-[58px] py-2 px-0.5 flex flex-col items-center justify-center focus:outline-none active-scale"
          >
            {idx > 0 && (
              <span aria-hidden="true" className={`absolute top-[22px] left-0 right-1/2 h-[2px] ${prevDone ? 'bg-indigo-600' : 'bg-gray-200'}`} />
            )}
            {idx < steps.length - 1 && (
              <span aria-hidden="true" className={`absolute top-[22px] left-1/2 right-0 h-[2px] ${step.isDone ? 'bg-indigo-600' : 'bg-gray-200'}`} />
            )}
            <span className="relative z-10 inline-flex items-center justify-center">
              <span
                className={`w-7 h-7 rounded-full text-xs font-black flex items-center justify-center tabular-nums ${
                  isActive
                    ? 'bg-white border-2 border-indigo-600 text-indigo-600 shadow-sm'
                    : step.isDone
                    ? 'bg-indigo-600 border-2 border-indigo-600 text-white'
                    : 'bg-gray-200 border-2 border-gray-200 text-gray-600'
                }`}
              >
                {isActive ? step.num : step.isDone ? <Check size={14} strokeWidth={3.5} /> : step.num}
              </span>
              {step.id === 'split' && pendingCount > 0 && (
                <span
                  aria-label={`${pendingCount} productos pendientes`}
                  className="absolute -top-1.5 -right-2.5 min-w-[17px] h-[17px] rounded-full bg-amber-400 text-amber-950 text-[10px] font-black leading-none inline-flex items-center justify-center tabular-nums border border-white"
                >
                  {pendingCount}
                </span>
              )}
            </span>
            <span className={`mt-1 text-[10px] font-black uppercase tracking-wide truncate max-w-full ${isActive ? 'text-indigo-600' : 'text-gray-500'}`}>
              {step.label}
            </span>
          </button>
        );
      })}
    </nav>
  );

  return (
    <PullToRefresh
      onRefresh={async () => {
        const s = await sharingService.getSharedTicket(ticketId);
        if (s) setShared(s);
      }}
    >
    <div className="bg-gray-50 min-h-full">
      <div className="sticky top-0 z-20">
        {header}
        {nav}
      </div>
      <div className="p-4 space-y-4 pb-24">

        {error && (
          <div role="alert" className="bg-amber-50 border border-amber-200 text-amber-800 rounded-2xl p-3 text-xs font-bold">
            {error}
          </div>
        )}

        {tab === 'ticket' && (
          <>
            {ticket.imageBase64 && (
              <img src={ticket.imageBase64} alt="Foto del ticket" className="w-full rounded-2xl border border-gray-100" />
            )}
            <div className="bg-white border border-gray-100 rounded-2xl p-4 space-y-2">
              <div className="flex justify-between gap-3 text-sm"><span className="font-bold text-gray-500">Comercio</span><span className="font-black text-gray-900 text-right truncate">{ticket.merchant || 'Sin nombre'}</span></div>
              <div className="flex justify-between gap-3 text-sm"><span className="font-bold text-gray-500">Fecha</span><span className="font-black text-gray-900">{ticket.date}</span></div>
              <div className="flex justify-between gap-3 text-sm"><span className="font-bold text-gray-500">Total</span><span className="font-black text-gray-900 tabular-nums">{formatMoney(ticket.totalAmount)}</span></div>
              <div className="flex justify-between gap-3 text-sm"><span className="font-bold text-gray-500">Creado por</span><span className="font-black text-gray-900 truncate">{shared.ownerName}</span></div>
              {payerName && (
                <div className="flex justify-between gap-3 text-sm"><span className="font-bold text-gray-500">Pagó</span><span className="font-black text-gray-900 truncate">{payerName}</span></div>
              )}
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

            <div className="flex items-center gap-2 bg-indigo-50 border border-indigo-100 text-indigo-800 rounded-2xl px-3 py-2.5 text-[11px] font-bold">
              <Lock size={14} className="shrink-0" />
              Los datos del ticket solo los edita quien lo creó. Tú cambias tu reparto en el paso 4.
            </div>
        <button
          onClick={leave}
          disabled={leaving}
          className="w-full flex items-center justify-center gap-1.5 border border-gray-200 bg-white text-gray-600 text-[11px] font-black uppercase tracking-widest rounded-xl py-3"
        >
          <LogOut size={14} /> Salir del ticket
        </button>
          </>
        )}

        {tab === 'items' && (
          <>
            <div className="flex items-center justify-between bg-white border border-gray-100 rounded-2xl p-4">
              <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">
                Total · {ticket.lines.length} {ticket.lines.length === 1 ? 'producto' : 'productos'}
              </span>
              <span className="text-lg font-black text-gray-900 tabular-nums">{formatMoney(ticket.totalAmount)}</span>
            </div>
            <div className="space-y-2">
              {ticket.lines.map((line) => (
                <div key={line.id} className="bg-white border border-gray-100 rounded-2xl p-3 flex justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-black text-gray-900 truncate">{line.description}</div>
                    <div className="text-[11px] font-bold text-gray-500 tabular-nums">
                      {line.quantity} {line.quantity === 1 ? 'ud' : 'uds'} × {formatMoney(line.unitPrice)}
                    </div>
                  </div>
                  <div className="text-sm font-black text-gray-900 shrink-0 tabular-nums">{formatMoney(line.total)}</div>
                </div>
              ))}
              {ticket.lines.length === 0 && (
                <div className="text-center py-10 text-gray-500 font-bold text-sm">Todavía no hay productos</div>
              )}
            </div>
          </>
        )}

        {tab === 'people' && (
          <div className="space-y-2">
            {ticket.participants.map((p) => {
              const isMe = p.id === myParticipantId;
              return (
                <div key={p.id} className={`bg-white rounded-2xl border p-3 flex items-center gap-2 ${isMe ? 'border-indigo-300' : 'border-gray-100'}`}>
                  <span className="flex-1 min-w-0 text-sm font-black text-gray-900 truncate">{labelOf(p)}</span>
                  {ticket.paidById === p.id && (
                    <span className="text-[9px] font-black uppercase tracking-widest bg-green-100 text-green-800 rounded-full px-2 py-0.5">Pagó</span>
                  )}
                  {isMe && (
                    <span className="text-[9px] font-black uppercase tracking-widest bg-indigo-100 text-indigo-700 rounded-full px-2 py-0.5">Tú</span>
                  )}
                </div>
              );
            })}
            <p className="text-[11px] text-gray-500 px-1 pt-1">La lista de personas solo la edita quien creó el ticket.</p>
          </div>
        )}

        {tab === 'split' && (
          <>
        {myParticipantId && (
          <MyShareEditor
            ticket={ticket}
            myPid={myParticipantId}
            labelOf={labelOf}
            protectedIds={new Set(ticket.participants.filter((p) => p.userId).map((p) => p.id))}
            canEdit={canEditMine}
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

          </>
        )}

        {tab === 'summary' && (
          <>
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


            {myParticipantId && pending.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-2">
                <div className="text-[10px] font-black text-amber-800 uppercase tracking-widest">Faltan por asignar</div>
                {pending.map((x) => {
                  const line = ticket.lines.find((l) => l.id === x.lineId);
                  if (!line) return null;
                  const give = Math.min(1, x.units);
                  return (
                    <div key={x.lineId} className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-black text-gray-900 truncate">{line.description}</div>
                        <div className="text-[11px] font-bold text-amber-800 tabular-nums">
                          Sin asignar: {Number(x.units.toFixed(2))} {x.units === 1 ? 'ud' : 'uds'}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!canEditMine || assigning}
                        onClick={() => assignToMe(line.id, give)}
                        className="min-h-[44px] px-3 rounded-xl bg-indigo-600 text-white text-[11px] font-black active-scale shrink-0 disabled:opacity-40"
                      >
                        Asignarme {Number(give.toFixed(2))} ud
                      </button>
                    </div>
                  );
                })}
                <p className="text-[11px] text-amber-900">Solo puedes asignarte unidades a ti. Para repartirlas con otros usa el paso 4.</p>
              </div>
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

        <div className="flex items-center justify-between bg-white border border-gray-100 rounded-2xl p-4">
          <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">
            Total del ticket
          </span>
          <span className="text-lg font-black text-gray-900">{formatMoney(ticket.totalAmount)}</span>
        </div>

          </>
        )}
      </div>
    </div>
    </PullToRefresh>
  );
};

export default SharedTicketView;
