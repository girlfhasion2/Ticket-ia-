import React, { useCallback, useEffect, useState } from 'react';
import PullToRefresh from '../components/PullToRefresh';
import { db } from '../db';
import { Assignment, Category } from '../types';
import MyShareEditor from '../components/MyShareEditor';
import { ArrowLeft, Check, ChevronDown, Circle, Clock, Download, Lock, Maximize2, RefreshCw, AlertCircle, LogOut, Users, Wallet, X, Info } from 'lucide-react';
import BottomSheet from '../components/BottomSheet';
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
  const [pendingLineId, setPendingLineId] = useState<string | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [showLightbox, setShowLightbox] = useState(false);
  const [detailPid, setDetailPid] = useState<string | null>(null);
  const [showRoundingInfo, setShowRoundingInfo] = useState(false);
  const [payFilter, setPayFilter] = useState<'todos' | 'sin' | 'conf' | 'ok'>('todos');

  useEffect(() => {
    let active = true;
    sharingService
      .getSharedTicketImage(ticketId)
      .then((img) => active && setImage(img || null))
      .catch(() => {
        /* sin foto o sin la migración 014: se oculta */
      });
    return () => {
      active = false;
    };
  }, [ticketId]);

  const saveImageToDevice = async () => {
    if (!image) return;
    try {
      const blob = await (await fetch(image)).blob();
      const baseName =
        (shared?.ticket.merchant || 'ticket')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-zA-Z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .toLowerCase() || 'ticket';
      const fileName = `${baseName}-${shared?.ticket.date || 'foto'}.jpg`;
      const file = new File([blob], fileName, { type: blob.type || 'image/jpeg' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file] });
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      if (e?.name === 'AbortError') return;
      setError('No se pudo guardar la foto.');
    }
  };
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
    <header className="p-4 border-b border-gray-100 flex items-center justify-between bg-white shrink-0">
      <button type="button" onClick={onBack} aria-label="Volver" className="p-3 -ml-2 text-gray-500 hover:text-indigo-600 active-scale">
        <ArrowLeft size={24} />
      </button>
      <div className="flex-1 px-2 text-center overflow-hidden">
        <h2 className="font-black truncate text-gray-900 leading-tight">
          {shared?.ticket.merchant && shared.ticket.merchant.trim().toLowerCase() !== 'null'
            ? shared.ticket.merchant
            : 'Ticket compartido'}
        </h2>
        {shared && (
          <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest truncate">
            De {shared.ownerName} · {shared.ticket.date}
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={() => {
          setLoading(true);
          load();
        }}
        aria-label="Actualizar"
        className="p-3 -mr-2 text-gray-500 hover:text-indigo-600 active-scale"
      >
        <RefreshCw size={22} className={loading ? 'animate-spin' : ''} />
      </button>
    </header>
  );

  if (!shared) {
    return (
      <div className="flex flex-col h-full bg-white">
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
  const canEditMine = ticket.status !== 'pagado' && ticket.status !== 'repartido' && shared.myPaymentStatus === 'pending';
  const pendingCount = pending.length;
  const lockReason: string | undefined =
              ticket.status === 'pagado'
                ? 'Este ticket ya está saldado: no se puede cambiar el reparto.'
                : ticket.status === 'repartido'
                ? `${shared.ownerName} ya ha confirmado el reparto. Para cambiarlo, debe reabrirlo con «Editar reparto».`
                : shared.myPaymentStatus !== 'pending'
                ? 'Ya has marcado tu pago como enviado. Pulsa «Deshacer» en tu pago para volver a editar tu parte.'
                : undefined;
  const merchantName =
    ticket.merchant && ticket.merchant.trim() && ticket.merchant.trim().toLowerCase() !== 'null'
      ? ticket.merchant.trim()
      : 'Sin nombre';

  // Cifras del resumen: mismas reglas que ve quien creó el ticket.
  const totalRepartido = ticket.lines.reduce(
    (sum, l) =>
      sum +
      l.assignments.reduce((s, a) => (a.personIds.length > 0 && a.units > 0 ? s + a.units * l.unitPrice : s), 0),
    0
  );
  const settledSum = Object.values(totals).reduce((a, b) => a + b, 0);
  const roundingDiff = Math.round((settledSum - totalRepartido) * 100) / 100;
  const isRepartoCompleto = pending.length === 0 && Math.abs(totalRepartido - ticket.totalAmount) < 0.01;
  const paidByPerson =
    ticket.participants.find((p) => p.id === ticket.paidById) ||
    (ticket.participants.length === 1 ? ticket.participants[0] : null);
  const paymentTracked = ticket.status === 'repartido' || ticket.status === 'pagado';
  const showPayStates = paymentTracked && ticket.participants.length > 1 && !!paidByPerson;

  type PayState = 'payer' | 'sin' | 'conf' | 'ok';
  // De los demás solo sabemos lo que marcó quien creó el ticket; de mí, mi propio estado.
  const payStateOf = (pid: string): PayState | null => {
    if (!showPayStates || !paidByPerson) return null;
    if (paidByPerson.id === pid) return 'payer';
    if ((totals[pid] || 0) <= 0) return null;
    if (pid === myParticipantId) {
      return shared.myPaymentStatus === 'confirmed' ? 'ok' : shared.myPaymentStatus === 'sent' ? 'conf' : 'sin';
    }
    return (ticket.paidPersonIds || []).includes(pid) ? 'ok' : null;
  };
  const collectedAmount = ticket.participants.reduce((acc, p) => {
    const st = payStateOf(p.id);
    return st === 'ok' || st === 'payer' ? acc + (totals[p.id] || 0) : acc;
  }, 0);
  const pendingAmount = Math.max(0, settledSum - collectedAmount);
  const stateCounts = { todos: ticket.participants.length, sin: 0, conf: 0, ok: 0 };
  ticket.participants.forEach((p) => {
    const st = payStateOf(p.id);
    if (st === 'sin') stateCounts.sin++;
    else if (st === 'conf') stateCounts.conf++;
    else if (st === 'ok' || st === 'payer') stateCounts.ok++;
  });
  const activeFilter = showPayStates ? payFilter : 'todos';
  const visibleParticipants = ticket.participants.filter((p) => {
    if (activeFilter === 'todos') return true;
    const st = payStateOf(p.id);
    return activeFilter === 'ok' ? st === 'ok' || st === 'payer' : st === activeFilter;
  });

  const Pill: React.FC<{ state: PayState }> = ({ state }) => {
    const base =
      'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wide whitespace-nowrap shrink-0';
    if (state === 'payer')
      return (
        <span className={`${base} bg-indigo-600 text-white`}>
          <Wallet size={11} /> PAGÓ
        </span>
      );
    if (state === 'ok')
      return (
        <span className={`${base} bg-green-50 text-green-700`}>
          <Check size={11} strokeWidth={3.5} /> Pagado
        </span>
      );
    if (state === 'conf')
      return (
        <span className={`${base} bg-yellow-100 text-yellow-800`}>
          <Clock size={11} strokeWidth={2.8} /> Por confirmar
        </span>
      );
    return (
      <span className={`${base} bg-red-100 text-red-700`}>
        <Circle size={11} strokeWidth={2.8} /> Sin pagar
      </span>
    );
  };

  const steps = [
    { id: 'ticket' as const, num: 1, label: 'Ticket', isDone: !!ticket.merchant || ticket.totalAmount > 0 || !!image },
    { id: 'items' as const, num: 2, label: 'Productos', isDone: ticket.lines.length > 0 },
    { id: 'people' as const, num: 3, label: 'Personas', isDone: ticket.participants.length > 0 && (ticket.participants.length < 2 || !!paidByPerson) },
    { id: 'split' as const, num: 4, label: 'Reparto', isDone: ticket.lines.length > 0 && ticket.participants.length > 0 && pendingCount === 0 },
    { id: 'summary' as const, num: 5, label: 'Cuentas', isDone: false },
  ];
  const showSplitProgress = ticket.lines.length > 0 && ticket.participants.length > 0;

  const nav = (
    <nav aria-label="Pasos del ticket" className="flex items-stretch border-b border-gray-100 bg-white shrink-0 px-2 shadow-sm">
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
                className={`w-7 h-7 rounded-full text-xs font-black flex items-center justify-center transition-colors tabular-nums ${
                  isActive
                    ? 'bg-white border-2 border-indigo-600 text-indigo-600 shadow-sm'
                    : step.isDone
                    ? 'bg-indigo-600 border-2 border-indigo-600 text-white'
                    : 'bg-gray-200 border-2 border-gray-200 text-gray-600'
                }`}
              >
                {isActive ? step.num : step.isDone ? <Check size={14} strokeWidth={3.5} /> : step.num}
              </span>
              {step.id === 'split' && showSplitProgress &&
                (pendingCount > 0 ? (
                  <span
                    aria-label={`${pendingCount} productos pendientes`}
                    className={`absolute -top-1.5 -right-2.5 min-w-[17px] h-[17px] rounded-full bg-amber-400 text-amber-950 text-[10px] font-black leading-none inline-flex items-center justify-center shrink-0 tabular-nums border border-white ${pendingCount > 9 ? 'px-1' : ''}`}
                  >
                    {pendingCount}
                  </span>
                ) : (
                  <span
                    aria-label="Todo repartido"
                    className="absolute -top-1.5 -right-2.5 w-[17px] h-[17px] rounded-full bg-green-600 text-white inline-flex items-center justify-center shrink-0 border border-white"
                  >
                    <Check size={11} strokeWidth={3.5} />
                  </span>
                ))}
            </span>
            <span
              className={`mt-1 text-[10px] leading-none whitespace-nowrap tracking-tight ${
                isActive ? 'text-indigo-600 font-black' : step.isDone ? 'text-gray-700 font-bold' : 'text-gray-500 font-bold'
              }`}
            >
              {step.label}
            </span>
          </button>
        );
      })}
    </nav>
  );

  const detailPerson = detailPid ? ticket.participants.find((p) => p.id === detailPid) : null;

  return (
    <div className="flex flex-col h-full bg-white">
      {header}
      {nav}

      <div className="flex-1 p-4 overflow-y-auto">
        <PullToRefresh
          onRefresh={async () => {
            const s = await sharingService.getSharedTicket(ticketId);
            if (s) setShared(s);
          }}
        >
          {error && (
            <div role="alert" className="mb-4 bg-amber-50 border border-amber-200 text-amber-800 rounded-2xl p-3 text-xs font-bold">
              {error}
            </div>
          )}

          {tab === 'ticket' && (
            <div className="space-y-6 pb-10">
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Imagen del Ticket</label>
                </div>
                {image ? (
                  <div className="space-y-3">
                    <div
                      onClick={() => setShowLightbox(true)}
                      className="relative rounded-3xl border border-gray-200 bg-gray-900/5 overflow-hidden cursor-pointer group shadow-inner"
                    >
                      <img src={image} alt={`Ticket de ${merchantName}`} className="w-full max-h-96 object-contain mx-auto" />
                      <div className="absolute bottom-3 right-3 bg-black/60 backdrop-blur-sm text-white px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5">
                        <Maximize2 size={12} />
                        Ampliar
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={saveImageToDevice}
                      className="w-full min-h-[44px] py-3 px-4 rounded-2xl bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200 text-[11px] font-black uppercase tracking-widest flex items-center justify-center gap-2 active-scale"
                    >
                      <Download size={16} className="text-indigo-600" />
                      Guardar foto en el dispositivo
                    </button>
                  </div>
                ) : (
                  <div className="rounded-3xl border-2 border-dashed border-gray-200 bg-gray-50 p-6 flex flex-col items-center justify-center text-center shadow-inner">
                    <p className="text-sm font-bold text-gray-800 mb-1">Este ticket no tiene foto</p>
                    <p className="text-xs text-gray-500 max-w-xs leading-relaxed">
                      La foto solo la puede añadir quien creó el ticket.
                    </p>
                  </div>
                )}
              </div>

              <div className="bg-gray-50 p-5 rounded-2xl space-y-5 border border-gray-100 shadow-inner">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block">Establecimiento</label>
                  <div className="w-full border-b border-gray-200 py-1.5 font-bold text-sm text-gray-800">{merchantName}</div>
                </div>
                <div className="space-y-1">
                  <label htmlFor="shared-ticket-category" className="text-[10px] font-black text-gray-400 uppercase tracking-widest block">
                    Categoría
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
                    <ChevronDown size={16} aria-hidden="true" className="absolute right-0 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                  </div>
                  <p className="text-[11px] text-gray-500 pt-1">Solo la ves tú. No cambia la de quien creó el ticket.</p>
                </div>
                <div className="grid grid-cols-2 gap-6">
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block">Fecha</label>
                    <div className="w-full border-b border-gray-200 py-1.5 font-bold text-sm text-gray-800">{ticket.date}</div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block">Total Ticket (€)</label>
                    <div className="text-2xl font-black text-gray-900 py-1 tabular-nums">{formatMoney(ticket.totalAmount)}</div>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={leave}
                disabled={leaving}
                className="w-full min-h-[44px] flex items-center justify-center gap-1.5 border border-gray-200 bg-white text-gray-600 text-[11px] font-black uppercase tracking-widest rounded-2xl py-3 active-scale"
              >
                <LogOut size={14} /> Salir del ticket
              </button>
            </div>
          )}

          {tab === 'items' && (
            <div className="pb-10 animate-in fade-in duration-300">
              <div className="sticky -top-4 z-10 -mx-4 -mt-4 px-4 py-3 bg-gray-50 border-b border-gray-100 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[9px] font-black text-gray-400 uppercase tracking-widest leading-none mb-1">Total cuenta</p>
                  <div className="flex items-baseline gap-2 min-w-0">
                    <span className="text-xl font-black text-indigo-600 tabular-nums leading-none shrink-0">{formatMoney(ticket.totalAmount)}</span>
                    <span className="text-xs font-bold text-gray-500 truncate">
                      · {ticket.lines.length} {ticket.lines.length === 1 ? 'producto' : 'productos'}
                    </span>
                  </div>
                </div>
                <span
                  aria-hidden="true"
                  className="flex items-center gap-1.5 text-[10px] font-black text-gray-400 bg-gray-100 px-4 py-2.5 rounded-xl shrink-0 opacity-60"
                >
                  <Lock size={12} /> AÑADIR
                </span>
              </div>

              <div className="space-y-3 pt-3">
                {ticket.lines.map((line) => (
                  <div key={line.id} className="bg-white p-4 rounded-2xl border border-gray-100 shadow-sm">
                    <div className="mb-3">
                      <p className="w-full font-bold text-gray-800 text-sm py-1">{line.description}</p>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center bg-gray-50 rounded-lg px-2 py-1.5 gap-2 ring-1 ring-gray-100">
                        <span className="min-w-[2rem] font-black text-xs text-center text-indigo-600 tabular-nums">{line.quantity}</span>
                        <span className="text-gray-400 text-[10px] font-bold">x</span>
                        <span className="font-black text-xs text-gray-600 tabular-nums">
                          {formatMoney(line.unitPrice)}
                        </span>
                      </div>
                      <span className="font-black text-gray-900 text-base tabular-nums">{formatMoney(line.total)}</span>
                    </div>
                  </div>
                ))}
                {ticket.lines.length === 0 && (
                  <div className="text-center py-10 text-gray-500 font-bold text-sm">Todavía no hay productos</div>
                )}
              </div>
              <p className="text-[11px] text-gray-500 text-center pt-4">Los productos solo los edita quien creó el ticket.</p>
            </div>
          )}

          {tab === 'people' && (
            <div className="space-y-4 pb-16 animate-in fade-in duration-300">
              {ticket.participants.length > 0 && paidByPerson && (
                <div className="bg-white border border-gray-200 p-4 rounded-3xl shadow-sm">
                  <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2.5">Pagó el ticket</p>
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="relative w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-700 font-black text-lg flex items-center justify-center shrink-0">
                      {labelOf(paidByPerson).charAt(0).toUpperCase()}
                      <span aria-hidden="true" className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-indigo-600 text-white flex items-center justify-center border-2 border-white">
                        <Wallet size={11} />
                      </span>
                    </div>
                    <span className="font-black text-base text-gray-900 truncate">{labelOf(paidByPerson)}</span>
                  </div>
                </div>
              )}

              <div className="bg-white border border-gray-200 p-5 rounded-3xl shadow-sm space-y-4">
                <div className="flex items-center gap-2">
                  <Users size={18} className="text-indigo-600" />
                  <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">
                    Participantes · {ticket.participants.length}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {ticket.participants.map((p) => {
                    const isPayer = paidByPerson?.id === p.id;
                    const initial = (labelOf(p)[0] || '?').toUpperCase();
                    const isMe = p.id === myParticipantId;
                    return (
                      <div
                        key={p.id}
                        className={`min-h-[44px] max-w-full inline-flex items-center gap-2 pl-2 pr-3 py-1 border rounded-2xl text-sm font-bold ${
                          isPayer
                            ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                            : p.userId
                            ? 'bg-indigo-50 border-indigo-100 text-indigo-700'
                            : 'bg-gray-100 border-gray-200 text-gray-700'
                        }`}
                      >
                        <span
                          className={`w-7 h-7 rounded-full text-xs font-black flex items-center justify-center shrink-0 ${
                            isPayer ? 'bg-white/20 text-white' : p.userId ? 'bg-indigo-100 text-indigo-700' : 'bg-gray-200 text-gray-700'
                          }`}
                        >
                          {initial}
                        </span>
                        {isPayer && <Wallet size={14} className="shrink-0" aria-label="Pagó el ticket" />}
                        <span className="truncate min-w-0 max-w-[160px]">{labelOf(p)}</span>
                        {isMe && (
                          <span className={`text-[9px] font-black uppercase tracking-widest rounded-full px-2 py-0.5 ${isPayer ? 'bg-white/20 text-white' : 'bg-indigo-100 text-indigo-700'}`}>
                            Tú
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
                <p className="text-[11px] font-semibold text-gray-400">
                  Las personas se gestionan desde la cuenta de quien creó el ticket.
                </p>
              </div>
            </div>
          )}

          {tab === 'split' && (
            <div className="pb-20 animate-in fade-in duration-300">
        {myParticipantId && (
          <MyShareEditor
            ticket={ticket}
            myPid={myParticipantId}
            labelOf={labelOf}
            protectedIds={new Set(ticket.participants.filter((p) => p.userId).map((p) => p.id))}
            canEdit={canEditMine}
            lockReason={lockReason}
            onEdit={editMine}
          />
        )}


            </div>
          )}

          {tab === 'summary' && (
            <div className="space-y-6 pb-20 animate-in fade-in duration-500">
              <div className={`relative rounded-[2rem] p-6 text-white shadow-2xl transition-colors duration-700 ${ticket.status === 'pagado' ? 'bg-green-600' : 'bg-indigo-700'}`}>
                <p className="text-white/70 text-[10px] font-black uppercase tracking-[0.2em] mb-2 text-center">
                  {ticket.status === 'pagado' ? 'Ticket pagado' : 'Resumen de Cuenta'}
                </p>
                {isRepartoCompleto && roundingDiff >= 0.01 && (
                  <>
                    <button
                      type="button"
                      aria-label="Por qué la suma no coincide con el ticket"
                      aria-expanded={showRoundingInfo}
                      onClick={() => setShowRoundingInfo((v) => !v)}
                      className="absolute right-3 top-3 w-11 h-11 rounded-full flex items-center justify-center text-white/80 hover:bg-white/15 active-scale"
                    >
                      <Info size={20} />
                    </button>
                    {showRoundingInfo && (
                      <>
                        <div className="fixed inset-0 z-[60]" onClick={() => setShowRoundingInfo(false)} />
                        <div className="absolute left-3 right-3 top-14 z-[70] bg-white text-gray-900 rounded-2xl shadow-2xl p-4 text-xs font-bold leading-relaxed">
                          Suma de personas <span className="font-black">{formatMoney(settledSum)}</span> · Ticket{' '}
                          <span className="font-black">{formatMoney(ticket.totalAmount)}</span>
                          <span className="block font-semibold text-gray-600 mt-1">
                            Los {formatMoney(roundingDiff)} de diferencia vienen de redondear hacia arriba, en los casos que corresponda, lo que paga cada persona.
                          </span>
                        </div>
                      </>
                    )}
                  </>
                )}
                <h2 className={`text-6xl font-black tracking-tighter text-center tabular-nums ${showPayStates && settledSum > 0 ? 'mb-5' : 'mb-2'}`}>
                  {formatMoney(totalRepartido)}
                </h2>
                {showPayStates && settledSum > 0 ? (
                  <>
                    <div className="h-3.5 bg-black/20 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-white rounded-full transition-all duration-700 ease-out"
                        style={{ width: `${ticket.status === 'pagado' ? 100 : Math.min(100, (collectedAmount / settledSum) * 100)}%` }}
                      />
                    </div>
                    <div className="mt-2 flex justify-between text-[11px] font-bold text-white/90">
                      {ticket.status === 'pagado' ? (
                        <span className="w-full text-center font-black tracking-widest uppercase">Todo cobrado</span>
                      ) : (
                        <>
                          <span>Cobrado {formatMoney(collectedAmount)}</span>
                          <span>Falta {formatMoney(pendingAmount)}</span>
                        </>
                      )}
                    </div>
                  </>
                ) : isRepartoCompleto ? (
                  <>
                    <p className="flex items-center justify-center gap-1.5 text-sm font-black text-white">
                      <Check size={16} strokeWidth={3.5} /> Reparto completo
                    </p>
                    {!paymentTracked && (
                      <p className="mt-2 text-center text-xs font-bold text-white/80">
                        {shared.ownerName} debe confirmar que el reparto es correcto. Hasta entonces no podrás marcar tu pago.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="flex items-center justify-center gap-1.5 text-sm font-black text-amber-200">
                    <AlertCircle size={16} strokeWidth={2.8} /> de {formatMoney(ticket.totalAmount)} del ticket
                  </p>
                )}
              </div>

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
                  {paymentTracked
                    ? `Cuando le hayas pagado ${formatMoney(myTotal)}, márcalo. No pasa a pagado hasta que ${shared.ownerName} lo confirme.`
                    : `${shared.ownerName} aún no ha confirmado el reparto. Podrás marcar tu pago cuando lo confirme.`}
                </div>
                <button
                  onClick={() => changePayment(() => sharingService.markPaymentSent(ticketId))}
                  disabled={paying || !paymentTracked}
                  className="w-full bg-indigo-600 text-white text-[11px] font-black uppercase tracking-widest rounded-xl py-3 disabled:opacity-40"
                >
                  Marcar como enviado
                </button>
              </>
            )}
          </div>
        )}

              {pending.length > 0 && (
                <div className="bg-amber-50 border-2 border-amber-100 p-6 rounded-3xl animate-in shake duration-500">
                  <div className="flex items-center gap-3 text-amber-800 mb-5 font-black text-xs uppercase tracking-widest">
                    <AlertCircle size={20} />
                    Faltan repartos
                  </div>
                  <div className="space-y-3">
                    {pending.map((p) => (
                      <button
                        key={p.lineId}
                        type="button"
                        onClick={() => setPendingLineId(p.lineId)}
                        className="w-full flex justify-between items-center bg-white p-4 rounded-2xl border border-amber-100 shadow-sm hover:border-indigo-200 active-scale transition-all text-left"
                      >
                        <span className="text-sm font-bold text-gray-700 truncate mr-4">{p.description}</span>
                        <span className="bg-amber-100 text-amber-700 text-[10px] font-black px-3 py-1.5 rounded-full whitespace-nowrap shrink-0 uppercase">
                          {Number(p.units.toFixed(2))} uds pend.
                        </span>
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-amber-900 mt-4">
                    Toca un producto para repartirlo: unidades individuales, compartidas o unirte a un grupo.
                  </p>
                </div>
              )}

              <div className="space-y-4">
                {showPayStates && (
                  <div className="grid gap-1.5" style={{ gridTemplateColumns: '0.75fr 1fr 1.2fr 1.1fr' }} role="group" aria-label="Filtrar por estado de pago">
                    {([
                      ['todos', 'Todos', null, ''],
                      ['sin', 'Sin pagar', Circle, 'text-red-500'],
                      ['conf', 'Por confirmar', Clock, 'text-yellow-600'],
                      ['ok', 'Pagados', Check, 'text-green-600'],
                    ] as const).map(([key, label, Icon, iconColor]) => {
                      const on = activeFilter === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setPayFilter(key)}
                          className={`min-w-0 min-h-[48px] rounded-2xl border px-1.5 flex items-center justify-between gap-1 active-scale transition-colors ${
                            on ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-gray-200 text-gray-600'
                          }`}
                        >
                          <span className="flex items-center gap-1 min-w-0">
                            {Icon && <Icon size={14} strokeWidth={3} className={`shrink-0 ${on ? 'text-white' : iconColor}`} />}
                            <span className="text-[10px] font-black leading-[1.1] text-left">{label}</span>
                          </span>
                          <span className="text-base font-black tabular-nums leading-none">{stateCounts[key]}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
                <h3 className="font-black text-gray-900 px-2 flex items-center gap-2 uppercase text-[10px] tracking-widest">
                  <Users size={18} className="text-indigo-600" />
                  Cuentas por Persona
                </h3>
                <div className="grid gap-4">
                  {visibleParticipants.length === 0 && (
                    <p className="text-center py-6 text-sm font-bold text-gray-400">Nadie en este estado.</p>
                  )}
                  {visibleParticipants.map((p) => {
                    const amount = totals[p.id] || 0;
                    const share = totalRepartido > 0 ? (amount / totalRepartido) * 100 : 0;
                    const st = payStateOf(p.id);
                    const isMe = p.id === myParticipantId;
                    return (
                      <button
                        type="button"
                        key={p.id}
                        onClick={() => setDetailPid(p.id)}
                        className={`w-full text-left bg-white p-5 rounded-3xl border flex items-center justify-between gap-3 shadow-sm active-scale ${isMe ? 'border-indigo-300' : 'border-gray-100'}`}
                      >
                        <div className="flex items-center gap-4 min-w-0 flex-1">
                          <div className="w-12 h-12 bg-gradient-to-br from-indigo-50 to-indigo-100 text-indigo-700 rounded-2xl flex items-center justify-center font-black text-xl shadow-inner shrink-0">
                            {(labelOf(p)[0] || '?').toUpperCase()}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="font-black text-gray-900 text-lg tracking-tight leading-tight truncate">
                              {labelOf(p)}
                              {isMe && (
                                <span className="ml-2 align-middle text-[9px] font-black uppercase tracking-widest bg-indigo-100 text-indigo-700 rounded-full px-2 py-0.5">
                                  Tú
                                </span>
                              )}
                            </p>
                            <div className="flex items-center gap-2 flex-wrap mt-1">
                              {st && <Pill state={st} />}
                              <p className="text-[10px] text-gray-400 font-black uppercase tracking-widest">{share.toFixed(0)}% del reparto</p>
                            </div>
                          </div>
                        </div>
                        <p className="text-2xl font-black text-gray-900 tracking-tighter tabular-nums shrink-0">{formatMoney(amount)}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </PullToRefresh>
      </div>

      {pendingLineId && myParticipantId && (() => {
        const line = ticket.lines.find((l) => l.id === pendingLineId);
        if (!line) return null;
        const left = Math.max(0, line.quantity - line.assignments.reduce((s, a) => (a.personIds.length > 0 ? s + a.units : s), 0));
        const full = left <= 0.001;
        const close = () => setPendingLineId(null);
        return (
          <BottomSheet
            onClose={close}
            ariaLabel={`Repartir ${line.description}`}
            header={
              <div className={`mx-0 px-4 py-3 flex justify-between items-center text-white ${full ? 'bg-green-600' : 'bg-indigo-900'}`}>
                <div className="min-w-0 mr-3">
                  <h4 className="font-black text-sm uppercase truncate">{line.description}</h4>
                  <p className="text-[11px] opacity-80 font-bold tabular-nums">{line.quantity} uds × {formatMoney(line.unitPrice)}/ud</p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className={`px-3 py-1.5 rounded-full text-[10px] font-black tracking-widest ${full ? 'bg-white/20' : 'bg-amber-500'}`}>
                    {full ? 'OK' : `${Number(left.toFixed(2))} PEND.`}
                  </span>
                  <button type="button" onClick={close} aria-label="Cerrar" className="w-11 h-11 -mr-2 flex items-center justify-center bg-white/20 rounded-xl active-scale">
                    <X size={18} />
                  </button>
                </div>
              </div>
            }
            footer={
              <div className="px-5 pt-3">
                <button type="button" onClick={close} className="w-full min-h-[52px] rounded-2xl bg-indigo-600 text-white text-sm font-black active-scale">
                  Listo
                </button>
              </div>
            }
          >
            <div className="p-4">
              <MyShareEditor
                ticket={ticket}
                myPid={myParticipantId}
                labelOf={labelOf}
                protectedIds={new Set(ticket.participants.filter((p) => p.userId).map((p) => p.id))}
                canEdit={canEditMine}
                lockReason={lockReason}
                onlyLineId={line.id}
                onEdit={editMine}
              />
            </div>
          </BottomSheet>
        );
      })()}

      {detailPerson && (() => {
        const list = items[detailPerson.id] || [];
        const total = totals[detailPerson.id] || 0;
        const st = payStateOf(detailPerson.id);
        const close = () => setDetailPid(null);
        return (
          <BottomSheet
            onClose={close}
            ariaLabel={`Detalle de ${labelOf(detailPerson)}`}
            header={
              <div className="px-5 pt-3 pb-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="font-black text-lg text-gray-900 truncate">{labelOf(detailPerson)}</h4>
                  <div className="flex items-center gap-2 flex-wrap mt-0.5">
                    {st && <Pill state={st} />}
                    <p className="text-[11px] text-gray-400 font-bold uppercase tracking-widest">
                      {list.length} {list.length === 1 ? 'producto' : 'productos'}
                    </p>
                  </div>
                </div>
                <button type="button" onClick={close} aria-label="Cerrar" className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl text-gray-400 hover:text-gray-600 flex items-center justify-center active-scale">
                  <X size={20} />
                </button>
              </div>
            }
            footer={
              <div className="px-5 pt-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Total</span>
                  <span className="text-2xl font-black text-gray-900 tabular-nums">{formatMoney(total)}</span>
                </div>
              </div>
            }
          >
            <div className="px-5 py-1">
              {list.length === 0 ? (
                <p className="text-center py-6 text-gray-400 font-bold text-sm">Sin productos asignados</p>
              ) : (
                <ul className="divide-y divide-gray-100">
                  {list.map((it, i) => (
                    <li key={i} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-black text-gray-900 text-sm uppercase truncate">{it.description}</p>
                        <p className="text-[11px] text-gray-400 font-bold">{it.quantityLabel} ud{it.quantityLabel === '1' ? '' : 's'}</p>
                      </div>
                      <p className="font-black text-gray-900 tabular-nums shrink-0">{formatMoney(it.amount)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </BottomSheet>
        );
      })()}

      {showLightbox && image && (
        <div onClick={() => setShowLightbox(false)} className="fixed inset-0 z-[100] bg-black/90 flex flex-col max-w-2xl mx-auto p-4"
          style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))', paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}>
          <div className="flex justify-end mb-2">
            <button type="button" onClick={() => setShowLightbox(false)} className="p-2.5 rounded-full bg-white/15 text-white hover:bg-white/25 active-scale" aria-label="Cerrar vista ampliada">
              <X size={22} />
            </button>
          </div>
          <div className="flex-1 flex items-center justify-center overflow-auto">
            <img src={image} alt={`Ticket de ${merchantName}`} className="max-w-full max-h-full object-contain rounded-xl" onClick={(e) => e.stopPropagation()} />
          </div>
        </div>
      )}
    </div>
  );
};

export default SharedTicketView;
