import React, { useEffect, useState } from 'react';
import PullToRefresh from '../components/PullToRefresh';
import { RefreshCw, AlertCircle, ArrowDown, ArrowUp, Check, ChevronRight, Bell } from 'lucide-react';
import { db } from '../db';
import { Ticket, TicketStatus } from '../types';
import { notificationsService, AppNotification } from '../notificationsService';
import { friendsService, Friend, friendLabel } from '../friendsService';
import { notificationText } from '../utils/notificationText';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { formatMoney } from '../utils/format';
import { useBalances } from '../hooks/useBalances';

export type BalanceFilter = 'owed' | 'owe';

interface HomeProps {
  /** Abre Amigos con el filtro Te deben o Debes. */
  onOpenFriends: (filter: BalanceFilter) => void;
  /** Abre Amigos en la pestaña de avisos. */
  onOpenInbox: () => void;
  onOpenTicket: (id: string) => void;
  onOpenTickets: () => void;
}

const EPS = 0.005;
const paymentsText = (n: number) =>
  n === 0 ? 'Ningún pago' : n === 1 ? '1 pago abierto' : `${n} pagos abiertos`;

interface TileProps {
  label: string;
  amount: number;
  count: number;
  accent: string;
  chip?: string;
  icon: React.ReactNode;
  onClick: () => void;
}

/** Mismo tamaño y peso visual para las dos cuentas: ninguna es "la buena". */
const Tile: React.FC<TileProps> = ({ label, amount, count, accent, chip, icon, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={`${label} ${formatMoney(amount)}, ${paymentsText(count)}, ver en Amigos`}
    className="flex-1 min-w-0 min-h-[44px] flex flex-col justify-start items-stretch text-left rounded-2xl p-3.5 active-scale"
    style={{
      backgroundColor: 'rgba(255,255,255,0.09)',
      color: '#ffffff',
      opacity: amount <= EPS ? 0.55 : 1,
    }}
  >
    <div className="flex items-center gap-1.5">
      <span
        className="w-[22px] h-[22px] rounded-full flex items-center justify-center shrink-0"
        style={{ backgroundColor: 'rgba(255,255,255,0.14)' }}
      >
        {icon}
      </span>
      <span className="text-[10px] font-black uppercase tracking-widest" style={{ color: '#c7d2fe' }}>
        {label}
      </span>
    </div>
    <div className="text-[26px] leading-tight font-black tracking-tight mt-2 truncate">
      {formatMoney(amount)}
    </div>
    <div className="text-[11px] font-bold mt-0.5" style={{ color: '#c7d2fe' }}>
      {paymentsText(count)}
    </div>
    {chip && (
      <span
        className="self-start mt-2 rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wide"
        style={{ backgroundColor: 'rgba(255,255,255,0.12)', color: accent }}
      >
        {chip}
      </span>
    )}
  </button>
);

const STATUS_BADGE: Record<TicketStatus, { label: string; cls: string }> = {
  borrador: { label: 'Abierto', cls: 'bg-indigo-100 text-indigo-700' },
  repartido: { label: 'Repartido', cls: 'bg-orange-100 text-orange-700' },
  pagado: { label: 'Pagado', cls: 'bg-green-100 text-green-700' },
};

const ticketName = (t: Ticket) =>
  t.merchant && t.merchant.trim() && t.merchant.trim().toLowerCase() !== 'null' ? t.merchant.trim() : 'Sin nombre';

const Home: React.FC<HomeProps> = ({ onOpenFriends, onOpenInbox, onOpenTicket, onOpenTickets }) => {
  const [recentTickets, setRecentTickets] = useState<Ticket[]>([]);
  const [recentNotices, setRecentNotices] = useState<AppNotification[]>([]);
  const [friends, setFriends] = useState<Friend[]>([]);

  useEffect(() => {
    let active = true;
    db.tickets
      .orderBy('date')
      .reverse()
      .toArray()
      .then((t) => active && setRecentTickets(t.slice(0, 3)))
      .catch(() => {});
    notificationsService
      .list()
      .then((n) => active && setRecentNotices(n.slice(0, 3)))
      .catch(() => {
        /* sin buzón disponible: no se muestran avisos */
      });
    friendsService
      .listFriends()
      .then((f) => active && setFriends(f))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const noticeName = (n: AppNotification) => {
    const f = n.actorId ? friends.find((x) => x.friendId === n.actorId) : undefined;
    return f ? friendLabel(f) : n.actorName;
  };

  const { summary, loading, error, reload } = useBalances();

  const today = format(new Date(), "EEEE d 'de' MMMM", { locale: es });
  const todayLabel = today.charAt(0).toUpperCase() + today.slice(1);

  const owedOpen = summary.owedTotal > EPS;
  const oweOpen = summary.oweTotal > EPS;
  const allClear = !loading && !error && !owedOpen && !oweOpen;

  return (
    <PullToRefresh onRefresh={() => reload(true)}>
    <div className="bg-gray-50 min-h-full">
      <header className="px-4 pt-5 pb-2">
        <p className="text-xs font-bold text-gray-500">{todayLabel}</p>
        <h1 className="text-2xl font-black text-gray-900 tracking-tight">Inicio</h1>
        <p className="text-sm text-gray-500">Gestiona y reparte tus gastos</p>
      </header>

      <div className="p-4 space-y-3 pb-24">
        {loading && (
          <div className="flex justify-center py-10">
            <RefreshCw size={24} className="animate-spin text-indigo-600" />
          </div>
        )}

        {!loading && error && (
          <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-2xl p-4 text-xs font-bold flex gap-2">
            <AlertCircle size={16} className="shrink-0 mt-0.5" />
            <div>
              {error}
              <button onClick={() => reload()} className="block mt-2 underline">
                Reintentar
              </button>
            </div>
          </div>
        )}

        {!loading && !error && allClear && (
          <div
            className="rounded-3xl p-5 flex items-center gap-3.5"
            style={{ backgroundColor: '#4338ca', color: '#ffffff' }}
          >
            <span
              className="w-11 h-11 rounded-full flex items-center justify-center shrink-0"
              style={{ backgroundColor: 'rgba(110,231,183,0.18)' }}
            >
              <Check size={24} strokeWidth={3} style={{ color: '#6ee7b7' }} />
            </span>
            <div>
              <div className="text-lg font-black">Todo saldado</div>
              <div className="text-xs font-bold mt-0.5" style={{ color: '#c7d2fe' }}>
                No tienes pagos pendientes con nadie.
              </div>
            </div>
          </div>
        )}

        {!loading && !error && !allClear && (
          <div className="rounded-3xl p-5" style={{ backgroundColor: '#4338ca', color: '#ffffff' }}>
            <div className="text-[10px] font-black uppercase tracking-widest" style={{ color: '#a5b4fc' }}>
              Pagos pendientes
            </div>

            <div className="flex items-stretch gap-2.5 mt-3">
              <Tile
                label="Te deben"
                amount={summary.owedTotal}
                count={summary.owedCount}
                accent="#7dd3fc"
                chip={summary.toConfirmCount > 0 ? `${summary.toConfirmCount} por confirmar` : undefined}
                icon={<ArrowDown size={13} strokeWidth={3} style={{ color: '#7dd3fc' }} />}
                onClick={() => onOpenFriends('owed')}
              />
              <Tile
                label="Debes"
                amount={summary.oweTotal}
                count={summary.oweCount}
                accent="#fbbf24"
                icon={<ArrowUp size={13} strokeWidth={3} style={{ color: '#fbbf24' }} />}
                onClick={() => onOpenFriends('owe')}
              />
            </div>

          </div>
        )}

        {!loading && recentNotices.length > 0 && (
          <section className="pt-2">
            <div className="flex items-center justify-between px-1 mb-2">
              <h2 className="text-[11px] font-black uppercase tracking-widest text-gray-500">Últimos avisos</h2>
              <button type="button" onClick={onOpenInbox} className="min-h-[44px] -my-2 px-2 text-[11px] font-black text-indigo-600 active-scale">
                Ver todos
              </button>
            </div>
            <div className="space-y-2">
              {recentNotices.map((n) => {
                const { title, body } = notificationText(n, noticeName(n), null);
                const unread = !n.readAt;
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={onOpenInbox}
                    className="w-full min-h-[56px] text-left bg-white border border-gray-100 rounded-2xl px-3.5 py-3 flex items-start gap-3 active-scale"
                  >
                    <span className={`mt-0.5 w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${unread ? 'bg-indigo-100 text-indigo-700' : 'bg-gray-100 text-gray-400'}`}>
                      <Bell size={15} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={`block text-sm leading-snug ${unread ? 'font-black text-gray-900' : 'font-bold text-gray-700'}`}>{title}</span>
                      {body && <span className="block text-xs font-semibold text-gray-500 mt-0.5 line-clamp-2">{body}</span>}
                    </span>
                    {unread && <span className="mt-2 w-2 h-2 rounded-full bg-indigo-600 shrink-0" aria-label="Sin leer" />}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {!loading && recentTickets.length > 0 && (
          <section className="pt-2">
            <div className="flex items-center justify-between px-1 mb-2">
              <h2 className="text-[11px] font-black uppercase tracking-widest text-gray-500">Últimos tickets</h2>
              <button type="button" onClick={onOpenTickets} className="min-h-[44px] -my-2 px-2 text-[11px] font-black text-indigo-600 active-scale">
                Ver todos
              </button>
            </div>
            <div className="space-y-2">
              {recentTickets.map((t) => {
                const badge = STATUS_BADGE[t.status || 'borrador'];
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onOpenTicket(t.id)}
                    className="w-full min-h-[56px] text-left bg-white border border-gray-100 rounded-2xl px-3.5 py-3 flex items-center gap-3 active-scale"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-black text-gray-900 truncate">{ticketName(t)}</span>
                      <span className="block text-[11px] font-bold text-gray-400">{t.date}</span>
                    </span>
                    <span className="text-right shrink-0">
                      <span className="block text-sm font-black text-gray-900 tabular-nums">{formatMoney(t.totalAmount)}</span>
                      <span className={`inline-block mt-0.5 rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${badge.cls}`}>{badge.label}</span>
                    </span>
                    <ChevronRight size={18} className="text-gray-300 shrink-0" />
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
    </PullToRefresh>
  );
};

export default Home;
