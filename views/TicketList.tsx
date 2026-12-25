import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { db } from '../db';
import { Ticket, Category, TicketSortConfig, TicketStatus } from '../types';
import CategoryManagerModal from '../components/CategoryManagerModal';
import SortTicketsModal from '../components/SortTicketsModal';
import SharedTicketsSection from '../components/SharedTicketsSection';
import SwipeRow from '../components/SwipeRow';
import { sharingService, buildInviteUrl, OwnedMember } from '../sharingService';
import { shareTicket } from '../utils/ticketShare';
import { formatMoney } from '../utils/format';
import {
  Calendar,
  Store,
  Receipt,
  Trash2,
  AlertCircle,
  RefreshCw,
  CheckSquare,
  Check,
  X,
  Tag,
  ArrowUpDown,
  MoreVertical,
  RotateCcw,
  Share2,
  Search,
  Archive,
  ArchiveRestore,
  Link2,
  User,
  ShoppingBag,
} from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';

interface TicketListProps {
  onSelectTicket: (id: string) => void;
  onOpenShared?: (id: string) => void;
  onCreateTicket: () => void;
  onSelectionModeChange?: (active: boolean) => void;
  sortConfig?: TicketSortConfig;
  onSortChange?: (sort: TicketSortConfig) => void;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
}

const DEFAULT_SORT: TicketSortConfig = { field: 'date', direction: 'desc' };
const LONG_PRESS_MS = 450;
const MOVE_THRESHOLD_PX = 10;

function normalizeText(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function normalizeWithIndexMap(original: string): {
  norm: string;
  origStart: number[];
  origEnd: number[];
} {
  let norm = '';
  const origStart: number[] = [];
  const origEnd: number[] = [];

  let i = 0;
  while (i < original.length) {
    const code = original.codePointAt(i)!;
    const charLen = code > 0xffff ? 2 : 1;
    const ch = original.slice(i, i + charLen);
    const stripped = ch
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

    for (let k = 0; k < stripped.length; k++) {
      norm += stripped[k];
      origStart.push(i);
      origEnd.push(i + charLen);
    }
    if (stripped.length === 0 && /[\u0300-\u036f]/.test(ch) && origEnd.length > 0) {
      origEnd[origEnd.length - 1] = i + charLen;
    }
    i += charLen;
  }

  return { norm, origStart, origEnd };
}

function getMatchRanges(original: string, tokens: string[]): [number, number][] {
  if (!original || tokens.length === 0) return [];
  const { norm, origStart, origEnd } = normalizeWithIndexMap(original);
  if (!norm) return [];

  const ranges: [number, number][] = [];
  for (const token of tokens) {
    if (!token) continue;
    let from = 0;
    while (from <= norm.length - token.length) {
      const idx = norm.indexOf(token, from);
      if (idx === -1) break;
      const start = origStart[idx];
      const end = origEnd[idx + token.length - 1];
      if (start !== undefined && end !== undefined && end > start) {
        ranges.push([start, end]);
      }
      from = idx + token.length;
    }
  }

  if (ranges.length === 0) return [];

  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: [number, number][] = [ranges[0]];
  for (let i = 1; i < ranges.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = ranges[i];
    if (curr[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], curr[1]);
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

function highlightText(text: string, tokens: string[]): React.ReactNode {
  if (!text || tokens.length === 0) return text;
  const ranges = getMatchRanges(text, tokens);
  if (ranges.length === 0) return text;

  const parts: React.ReactNode[] = [];
  let cursor = 0;
  ranges.forEach(([start, end], idx) => {
    if (start > cursor) {
      parts.push(text.slice(cursor, start));
    }
    parts.push(
      <mark key={`${start}-${end}-${idx}`} className="bg-amber-200 text-amber-950 rounded px-0.5">
        {text.slice(start, end)}
      </mark>
    );
    cursor = end;
  });
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts;
}

interface MatchPill {
  key: string;
  type: 'item' | 'person';
  label: string;
}

function getMatchedPills(ticket: Ticket, tokens: string[]): MatchPill[] {
  if (tokens.length === 0) return [];
  const pills: MatchPill[] = [];
  const seen = new Set<string>();

  for (const line of ticket.lines) {
    const label = line.description?.trim();
    if (!label) continue;
    const norm = normalizeText(label);
    if (tokens.some((t) => norm.includes(t))) {
      const dedupeKey = `item:${norm}`;
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        pills.push({ key: `item-${line.id}`, type: 'item', label });
      }
    }
  }

  for (const person of ticket.participants) {
    const label = person.name?.trim();
    if (!label) continue;
    const norm = normalizeText(label);
    if (tokens.some((t) => norm.includes(t))) {
      const dedupeKey = `person:${norm}`;
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        pills.push({ key: `person-${person.id}`, type: 'person', label });
      }
    }
  }

  return pills;
}

const TicketList: React.FC<TicketListProps> = ({
  onSelectTicket,
  onOpenShared,
  onCreateTicket,
  onSelectionModeChange,
  sortConfig: controlledSortConfig,
  onSortChange,
  searchQuery: controlledSearchQuery,
  onSearchChange,
}) => {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([]);
  const [showCategoryManager, setShowCategoryManager] = useState(false);
  const [showSortModal, setShowSortModal] = useState(false);
  const [localSortConfig, setLocalSortConfig] = useState<TicketSortConfig>(DEFAULT_SORT);
  const sortConfig = controlledSortConfig ?? localSortConfig;
  const setSortConfig = onSortChange ?? setLocalSortConfig;
  const [localSearchQuery, setLocalSearchQuery] = useState('');
  const searchQuery = controlledSearchQuery ?? localSearchQuery;
  const setSearchQuery = onSearchChange ?? setLocalSearchQuery;
  const [isSearchOpen, setIsSearchOpen] = useState(() =>
    Boolean((controlledSearchQuery ?? '').trim())
  );
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[] | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  // El menu se pinta fuera de la fila (portal) para que SwipeRow no lo recorte.
  const [menuPos, setMenuPos] = useState<{ top?: number; bottom?: number; right: number } | null>(null);

  useEffect(() => {
    if (!openMenuId) return;
    const close = () => setOpenMenuId(null);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [openMenuId]);
  const [shareToast, setShareToast] = useState<string | null>(null);
  const [swipeOpenId, setSwipeOpenId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [sharedArchivedCount, setSharedArchivedCount] = useState(0);
  // Tickets mios que he compartido: quien los tiene y como van sus pagos.
  const [ownedShared, setOwnedShared] = useState<Record<string, OwnedMember[]>>({});

  const longPressTimerRef = useRef<number | null>(null);
  const pressStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressTriggeredRef = useRef(false);

  useEffect(() => {
    onSelectionModeChange?.(selectionMode);
  }, [selectionMode, onSelectionModeChange]);

  useEffect(() => {
    return () => {
      onSelectionModeChange?.(false);
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  const loadTickets = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [ticketsRes, categoriesRes] = await Promise.allSettled([
        db.tickets.orderBy('date').reverse().toArray(),
        db.categories.toArray(),
      ]);

      if (ticketsRes.status === 'fulfilled') {
        setTickets(ticketsRes.value);
      } else {
        throw ticketsRes.reason;
      }

      sharingService
        .listOwnedSharedTickets()
        .then((list) => {
          const map: Record<string, OwnedMember[]> = {};
          list.forEach((t) => {
            map[t.ticketId] = t.members;
          });
          setOwnedShared(map);
        })
        .catch(() => setOwnedShared({}));

      if (categoriesRes.status === 'fulfilled') {
        setCategories(categoriesRes.value);
      } else {
        console.warn(
          'Error loading categories:',
          categoriesRes.reason?.message || categoriesRes.reason
        );
      }
    } catch (err: any) {
      console.warn('Error loading tickets:', err?.message || err);
      setError(err?.message || 'No se pudieron cargar tus tickets desde Supabase.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadTickets();
  }, []);

  const enterSelectionMode = (initialId?: string) => {
    setIsSearchOpen(false);
    setSelectionMode(true);
    if (initialId) {
      setSelectedIds((prev) => (prev.includes(initialId) ? prev : [...prev, initialId]));
    }
  };

  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedIds([]);
  };

  const closeSearch = () => {
    setSearchQuery('');
    setIsSearchOpen(false);
  };

  const toggleTicketSelection = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleCategoryFilter = (categoryId: string) => {
    setSelectedCategoryIds((prev) =>
      prev.includes(categoryId)
        ? prev.filter((id) => id !== categoryId)
        : [...prev, categoryId]
    );
  };

  const getMerchantDisplayName = (ticket: Ticket): string =>
    ticket.merchant &&
    ticket.merchant.trim() &&
    ticket.merchant.trim().toLowerCase() !== 'null'
      ? ticket.merchant.trim()
      : 'Sin nombre';

  const trimmedSearch = searchQuery.trim();
  const searchTokens = trimmedSearch
    ? normalizeText(trimmedSearch).split(/\s+/).filter(Boolean)
    : [];
  const hasSearch = searchTokens.length > 0;

  const ticketMatchesSearch = (ticket: Ticket): boolean => {
    if (!hasSearch) return true;
    const merchantNorm = normalizeText(getMerchantDisplayName(ticket));
    const lineNorms = ticket.lines.map((l) => normalizeText(l.description || ''));
    const participantNorms = ticket.participants.map((p) => normalizeText(p.name || ''));

    return searchTokens.every(
      (token) =>
        merchantNorm.includes(token) ||
        lineNorms.some((desc) => desc.includes(token)) ||
        participantNorms.some((name) => name.includes(token))
    );
  };

  const archivedOwnCount = tickets.filter((t) => t.archived).length;
  const archivedCount = archivedOwnCount + sharedArchivedCount;

  const filteredTickets = tickets.filter((t) => {
    if (Boolean(t.archived) !== showArchived) return false;
    const matchesCategory =
      selectedCategoryIds.length === 0 ||
      (Boolean(t.categoryId) && selectedCategoryIds.includes(t.categoryId!));
    if (!matchesCategory) return false;
    return ticketMatchesSearch(t);
  });

  const allVisibleSelected =
    filteredTickets.length > 0 &&
    filteredTickets.every((t) => selectedIds.includes(t.id));

  const toggleSelectAll = () => {
    const visibleIds = filteredTickets.map((t) => t.id);
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleIds);
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pressStartRef.current = null;
  };

  const handleCardPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    ticketId: string
  ) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (selectionMode) return;

    longPressTriggeredRef.current = false;
    pressStartRef.current = { x: e.clientX, y: e.clientY };

    clearLongPressTimer();
    pressStartRef.current = { x: e.clientX, y: e.clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(15);
      }
      enterSelectionMode(ticketId);
      clearLongPressTimer();
    }, LONG_PRESS_MS);
  };

  const handleCardPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pressStartRef.current) return;
    const dx = e.clientX - pressStartRef.current.x;
    const dy = e.clientY - pressStartRef.current.y;
    if (Math.hypot(dx, dy) > MOVE_THRESHOLD_PX) {
      clearLongPressTimer();
    }
  };

  const handleCardClick = (ticketId: string) => {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }

    if (selectionMode) {
      toggleTicketSelection(ticketId);
    } else {
      onSelectTicket(ticketId);
    }
  };

  const handleSingleTrashClick = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    clearLongPressTimer();
    setPendingDeleteIds([id]);
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteIds || pendingDeleteIds.length === 0) return;

    setIsDeleting(true);
    setError(null);
    try {
      if (pendingDeleteIds.length === 1) {
        await db.tickets.delete(pendingDeleteIds[0]);
      } else {
        await db.tickets.deleteMany(pendingDeleteIds);
      }

      const deletedSet = new Set(pendingDeleteIds);
      setTickets((prev) => prev.filter((t) => !deletedSet.has(t.id)));
      setPendingDeleteIds(null);
      if (selectionMode) {
        exitSelectionMode();
      }
    } catch (err: any) {
      console.warn('Error deleting ticket(s):', err?.message || err);
      setError(err?.message || 'No se pudieron eliminar los tickets seleccionados.');
      setPendingDeleteIds(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const flashToast = (msg: string) => {
    setShareToast(msg);
    window.setTimeout(() => setShareToast(null), 2500);
  };

  const handleArchive = async (ids: string[], archived: boolean) => {
    setSwipeOpenId(null);
    setOpenMenuId(null);
    setError(null);
    try {
      await db.tickets.setArchived(ids, archived);
      const idSet = new Set(ids);
      setTickets((prev) =>
        prev.map((t) => (idSet.has(t.id) ? { ...t, archived: archived ? true : undefined } : t))
      );
      if (selectionMode) exitSelectionMode();
      flashToast(
        archived
          ? ids.length === 1 ? 'Ticket archivado' : 'Tickets archivados'
          : ids.length === 1 ? 'Ticket recuperado' : 'Tickets recuperados'
      );
    } catch (err: any) {
      setError(err?.message || 'No se pudo archivar el ticket.');
    }
  };

  const handleShareInvite = async (ticket: Ticket) => {
    setOpenMenuId(null);
    setSwipeOpenId(null);
    try {
      let token = await sharingService.getActiveInvite(ticket.id);
      if (!token) token = await sharingService.createInvite(ticket.id);
      const url = buildInviteUrl(token);
      if (navigator.share) {
        await navigator.share({
          title: getMerchantDisplayName(ticket),
          text: 'Te invito a repartir este ticket en Ticket-ia',
          url,
        });
      } else {
        await navigator.clipboard.writeText(url);
        flashToast('Enlace de invitación copiado');
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return; // canceló el menú de compartir
      setError(err?.message || 'No se pudo crear el enlace de invitación.');
    }
  };

  const handleShare = async (ticket: Ticket) => {
    setOpenMenuId(null);
    try {
      await shareTicket(ticket);
      if (!navigator.share) {
        setShareToast('Resumen copiado al portapapeles');
        setTimeout(() => setShareToast(null), 2500);
      }
    } catch {
      // El usuario canceló el share — no es un error
    }
  };

  const getStatusBadge = (status?: TicketStatus) => {
    if (!status || status === 'borrador') return null;
    if (status === 'repartido') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-orange-100 text-orange-600">
          Repartido
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-green-100 text-green-700">
        Pagado
      </span>
    );
  };

  const sortedFilteredTickets = [...filteredTickets].sort((a, b) => {
    if (sortConfig.field === 'name') {
      const cmp = getMerchantDisplayName(a).localeCompare(
        getMerchantDisplayName(b),
        'es',
        { sensitivity: 'base' }
      );
      if (cmp !== 0) {
        return sortConfig.direction === 'asc' ? cmp : -cmp;
      }
      return b.createdAt - a.createdAt;
    }

    if (sortConfig.field === 'amount') {
      const cmp = a.totalAmount - b.totalAmount;
      if (cmp !== 0) {
        return sortConfig.direction === 'asc' ? cmp : -cmp;
      }
      return b.createdAt - a.createdAt;
    }

    const dateCmp = a.date.localeCompare(b.date);
    if (dateCmp !== 0) {
      return sortConfig.direction === 'asc' ? dateCmp : -dateCmp;
    }
    return sortConfig.direction === 'asc'
      ? a.createdAt - b.createdAt
      : b.createdAt - a.createdAt;
  });

  const groupedTickets = sortedFilteredTickets.reduce(
    (acc: { [key: string]: Ticket[] }, ticket) => {
      const month = format(parseISO(ticket.date), 'MMMM yyyy', { locale: es });
      if (!acc[month]) acc[month] = [];
      acc[month].push(ticket);
      return acc;
    },
    {}
  );

  const isDefaultSort =
    sortConfig.field === 'date' && sortConfig.direction === 'desc';

  const categoryMap = new Map<string, string>(
    categories.map((cat) => [cat.id, cat.name])
  );
  const activeCategoryNames = selectedCategoryIds
    .map((id) => categoryMap.get(id))
    .filter((name): name is string => Boolean(name));

  const deleteCount = pendingDeleteIds?.length || 0;
  const membersToDelete = (pendingDeleteIds || []).flatMap((id) => ownedShared[id] || []);
  const sharedPeopleCount = new Set(membersToDelete.map((m) => m.userId)).size;
  const confirmedPaymentsCount = membersToDelete.filter((m) => m.status === 'confirmed').length;

  const renderTicketCard = (ticket: Ticket, datePattern: string) => {
    const isSelected = selectedIds.includes(ticket.id);
    const merchantName = getMerchantDisplayName(ticket);
    const matchedPills = hasSearch ? getMatchedPills(ticket, searchTokens) : [];
    const visiblePills = matchedPills.slice(0, 3);
    const extraPillsCount = matchedPills.length - visiblePills.length;

    const card = (
      <div
        key={ticket.id}
        onPointerDown={(e) => handleCardPointerDown(e, ticket.id)}
        onPointerMove={handleCardPointerMove}
        onPointerUp={clearLongPressTimer}
        onPointerCancel={clearLongPressTimer}
        onContextMenu={(e) => {
          if (selectionMode) e.preventDefault();
        }}
        onClick={() => handleCardClick(ticket.id)}
        className={`p-4 rounded-xl shadow-sm border transition-colors cursor-pointer relative select-none ${
          selectionMode && isSelected
            ? 'bg-indigo-50/70 border-indigo-300 ring-2 ring-indigo-100'
            : 'bg-white border-gray-100 active:bg-gray-50'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            {selectionMode && (
              <div
                className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center shrink-0 transition-colors ${
                  isSelected
                    ? 'bg-indigo-600 border-indigo-600 text-white'
                    : 'bg-white border-gray-300'
                }`}
                aria-checked={isSelected}
                role="checkbox"
              >
                {isSelected && <Check size={14} strokeWidth={3} />}
              </div>
            )}

            <div className="w-12 h-12 bg-indigo-50 rounded-lg flex items-center justify-center text-indigo-600 shrink-0">
              <Store size={24} />
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold text-gray-900 truncate">
                {hasSearch ? highlightText(merchantName, searchTokens) : merchantName}
              </h3>
              <div className="flex items-center gap-2 text-xs text-gray-500 flex-wrap">
                <span className="inline-flex items-center gap-1.5">
                  <Calendar size={12} />
                  <span>
                    {format(parseISO(ticket.date), datePattern, { locale: es })}
                  </span>
                </span>
                {ticket.categoryId && categoryMap.has(ticket.categoryId) && (
                  <span className="text-indigo-600 font-semibold">
                    · {categoryMap.get(ticket.categoryId)}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0 ml-2">
            <div className="text-right">
              <span className="text-lg font-bold text-gray-900 tabular-nums block">
                {formatMoney(ticket.totalAmount)}
              </span>
              {getStatusBadge(ticket.status)}
            </div>
            {!selectionMode && (
              <div className="relative">
                <button
                  type="button"
                  aria-label={`Opciones de ${merchantName}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    clearLongPressTimer();
                    if (openMenuId === ticket.id) {
                      setOpenMenuId(null);
                      return;
                    }
                    const rect = e.currentTarget.getBoundingClientRect();
                    const right = Math.max(8, window.innerWidth - rect.right);
                    // Si no cabe debajo, se abre hacia arriba.
                    const opensUp = window.innerHeight - rect.bottom < 260 && rect.top > 260;
                    setMenuPos(
                      opensUp
                        ? { bottom: window.innerHeight - rect.top + 4, right }
                        : { top: rect.bottom + 4, right }
                    );
                    setOpenMenuId(ticket.id);
                  }}
                  className="p-2 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-lg active-scale transition-colors"
                >
                  <MoreVertical size={18} />
                </button>
                {openMenuId === ticket.id && menuPos && createPortal(
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    style={{ position: 'fixed', top: menuPos.top, bottom: menuPos.bottom, right: menuPos.right }}
                    className="z-[150] bg-white border border-gray-200 rounded-2xl shadow-xl min-w-[190px] max-w-[calc(100vw-16px)] py-2 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); handleShareInvite(ticket); }}
                      className="w-full flex items-center gap-3 px-4 py-3 text-sm font-bold text-indigo-600 hover:bg-indigo-50 transition-colors"
                    >
                      <Link2 size={16} />
                      Compartir enlace de invitación
                    </button>
                    {ticket.status === 'repartido' && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); handleShare(ticket); }}
                        className="w-full flex items-center gap-3 px-4 py-3 text-sm font-bold text-indigo-600 hover:bg-indigo-50 transition-colors"
                      >
                        <Share2 size={16} />
                        Compartir resumen
                      </button>
                    )}
                    <div className="border-t border-gray-100 my-1" />
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); handleArchive([ticket.id], !ticket.archived); }}
                      className="w-full flex items-center gap-3 px-4 py-3 text-sm font-bold text-gray-700 hover:bg-gray-50 transition-colors"
                    >
                      {ticket.archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
                      {ticket.archived ? 'Recuperar' : 'Archivar'}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setOpenMenuId(null); handleSingleTrashClick(e, ticket.id); }}
                      className="w-full flex items-center gap-3 px-4 py-3 text-sm font-bold text-red-500 hover:bg-red-50 transition-colors"
                    >
                      <Trash2 size={16} />
                      Eliminar
                    </button>
                  </div>,
                  document.body
                )}
              </div>
            )}
          </div>
        </div>

        {matchedPills.length > 0 && (
          <div className="mt-3 pt-2.5 border-t border-dashed border-gray-200 flex items-center gap-1.5 flex-wrap min-w-0">
            <span className="text-[10px] font-black uppercase tracking-wider text-gray-400 mr-0.5 shrink-0">
              Coincide
            </span>
            {visiblePills.map((pill) => (
              <span
                key={pill.key}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 text-[11px] font-semibold max-w-full min-w-0"
              >
                {pill.type === 'person' ? (
                  <User size={11} className="shrink-0" />
                ) : (
                  <ShoppingBag size={11} className="shrink-0" />
                )}
                <span className="truncate">{highlightText(pill.label, searchTokens)}</span>
              </span>
            ))}
            {extraPillsCount > 0 && (
              <span className="text-[11px] font-bold text-indigo-600 px-1 shrink-0">
                +{extraPillsCount} más
              </span>
            )}
          </div>
        )}
      </div>
    );

    if (selectionMode) return card;
    return (
      <SwipeRow
        key={ticket.id}
        open={swipeOpenId === ticket.id}
        onOpenChange={(o) => {
          setOpenMenuId(null);
          setSwipeOpenId(o ? ticket.id : null);
        }}
        onDragStart={clearLongPressTimer}
        actions={[
          {
            key: 'archive',
            label: ticket.archived ? 'Recuperar' : 'Archivar',
            icon: ticket.archived ? <ArchiveRestore size={18} /> : <Archive size={18} />,
            className: 'bg-gray-600 text-white',
            onClick: () => handleArchive([ticket.id], !ticket.archived),
          },
          {
            key: 'delete',
            label: 'Eliminar',
            icon: <Trash2 size={18} />,
            className: 'bg-red-600 text-white',
            onClick: () => {
              setSwipeOpenId(null);
              setPendingDeleteIds([ticket.id]);
            },
          },
        ]}
      >
        {card}
      </SwipeRow>
    );
  };

  return (
    <div
      className="p-4 bg-gray-50 min-h-full"
      onClick={() => {
        if (openMenuId) setOpenMenuId(null);
        if (swipeOpenId) setSwipeOpenId(null);
      }}
    >
      <header className="mb-4 min-h-[52px] flex items-center justify-between gap-3">
        {selectionMode ? (
          <>
            <div className="min-w-0 flex-1">
              <h1 className="text-xl font-bold text-gray-900 truncate">
                {selectedIds.length === 0
                  ? 'Selecciona tickets'
                  : `${selectedIds.length} ${
                      selectedIds.length === 1 ? 'seleccionado' : 'seleccionados'
                    }`}
              </h1>
              <p className="text-xs text-gray-500 truncate">
                Toca los tickets que quieras archivar o eliminar
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {filteredTickets.length > 0 && (
                <button
                  type="button"
                  onClick={toggleSelectAll}
                  className="px-3 py-2 rounded-xl text-xs font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 active-scale transition-colors"
                >
                  {allVisibleSelected ? 'Ninguno' : 'Todos'}
                </button>
              )}
              <button
                type="button"
                onClick={exitSelectionMode}
                className="px-3.5 py-2 rounded-xl text-xs font-bold text-gray-700 bg-white border border-gray-200 hover:bg-gray-100 active-scale transition-colors flex items-center gap-1.5"
              >
                <X size={15} />
                Cancelar
              </button>
            </div>
          </>
        ) : isSearchOpen ? (
          <div className="flex items-center gap-2.5 w-full search-bar-enter">
            <div className="flex-1 min-w-0 h-[46px] rounded-2xl bg-white border border-indigo-200 focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100 flex items-center pl-3.5 pr-1.5 gap-2 shadow-sm transition-all">
              <Search size={18} className="text-indigo-500 shrink-0" />
              <input
                ref={searchInputRef}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    closeSearch();
                  }
                }}
                placeholder="Comercio, producto o persona"
                autoFocus
                enterKeyHint="search"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                aria-label="Buscar tickets por comercio, producto o persona"
                className="flex-1 min-w-0 bg-transparent text-sm font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none"
              />
              {searchQuery.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Limpiar búsqueda"
                  className="w-8 h-8 rounded-xl text-gray-400 hover:text-gray-600 hover:bg-gray-100 flex items-center justify-center shrink-0 active-scale transition-colors"
                >
                  <X size={16} />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={closeSearch}
              className="text-sm font-bold text-indigo-600 hover:text-indigo-700 px-1.5 py-2 shrink-0 active-scale transition-colors"
            >
              Cerrar
            </button>
          </div>
        ) : (
          <>
            <div className="min-w-0 flex-1">
              <h1 className="text-2xl font-bold text-gray-900 truncate">Mis Tickets</h1>
              <p className="text-sm text-gray-500 truncate">Gestiona y reparte tus gastos</p>
            </div>
            {tickets.length > 0 && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsSearchOpen(true)}
                  aria-label="Buscar tickets"
                  className="relative p-2.5 rounded-xl bg-white border border-gray-200 text-gray-600 hover:text-indigo-600 hover:border-indigo-200 active-scale transition-colors flex items-center justify-center shadow-sm"
                >
                  <Search size={18} />
                  {hasSearch && (
                    <span
                      aria-label="Búsqueda activa"
                      className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-purple-600 ring-2 ring-gray-50"
                    />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setShowSortModal(true)}
                  aria-label="Ordenar tickets"
                  className="relative p-2.5 rounded-xl bg-white border border-gray-200 text-gray-600 hover:text-indigo-600 hover:border-indigo-200 active-scale transition-colors flex items-center justify-center shadow-sm"
                >
                  <ArrowUpDown size={18} />
                  {!isDefaultSort && (
                    <span
                      aria-label="Orden personalizado activo"
                      className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-purple-600 ring-2 ring-gray-50"
                    />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => enterSelectionMode()}
                  aria-label="Seleccionar tickets"
                  className="p-2.5 rounded-xl bg-white border border-gray-200 text-gray-600 hover:text-indigo-600 hover:border-indigo-200 active-scale transition-colors flex items-center justify-center shadow-sm"
                >
                  <CheckSquare size={18} />
                </button>
              </div>
            )}
          </>
        )}
      </header>

      {!selectionMode && !hasSearch && onOpenShared && (
        <SharedTicketsSection
          onOpen={onOpenShared}
          showArchived={showArchived}
          onArchivedCountChange={setSharedArchivedCount}
        />
      )}

      {/* Fila horizontal de chips de categorías */}
      <div className="mb-5">
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setShowCategoryManager(true)}
            aria-label="Gestionar categorías"
            className="w-9 h-9 rounded-full bg-white border border-gray-200 text-gray-600 hover:text-indigo-600 hover:border-indigo-300 flex items-center justify-center shrink-0 shadow-sm active-scale transition-colors"
          >
            <Tag size={16} />
          </button>

          <button
            type="button"
            onClick={() => {
              setSelectedCategoryIds([]);
              setShowArchived(false);
            }}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 border transition-colors active-scale ${
              selectedCategoryIds.length === 0 && !showArchived
                ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                : 'bg-white border-gray-200 text-gray-600 hover:border-indigo-200 hover:text-indigo-600'
            }`}
          >
            Todos
          </button>

          {categories.map((cat) => {
            const isSelected = selectedCategoryIds.includes(cat.id);
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => toggleCategoryFilter(cat.id)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 border transition-colors active-scale ${
                  isSelected
                    ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                    : 'bg-white border-gray-200 text-gray-600 hover:border-indigo-200 hover:text-indigo-600'
                }`}
              >
                {cat.name}
              </button>
            );
          })}

          {(archivedCount > 0 || showArchived) && (
            <button
              type="button"
              aria-pressed={showArchived}
              onClick={() => setShowArchived((v) => !v)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 border transition-colors active-scale flex items-center gap-1.5 ${
                showArchived
                  ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                  : 'bg-white border-gray-200 text-gray-600 hover:border-indigo-200 hover:text-indigo-600'
              }`}
            >
              <Archive size={13} />
              Archivados
              <span>{archivedCount}</span>
            </button>
          )}
        </div>

        {activeCategoryNames.length > 0 && (
          <p className="text-xs text-indigo-600 font-semibold mt-1.5 px-1">
            Categorías activas: {activeCategoryNames.join(', ')}
          </p>
        )}
      </div>

      {error && (
        <div className="mb-4 p-4 bg-red-50 border border-red-200 rounded-2xl flex items-start gap-3 text-red-700 text-xs font-medium">
          <AlertCircle size={18} className="shrink-0 mt-0.5" />
          <span className="flex-1">{error}</span>
          <button
            type="button"
            onClick={loadTickets}
            className="font-black uppercase tracking-widest text-[10px] underline"
          >
            Reintentar
          </button>
        </div>
      )}

      {!isLoading && hasSearch && filteredTickets.length > 0 && (
        <div className="mb-3 px-1 flex items-center justify-between gap-2 text-xs font-semibold text-indigo-600">
          <span className="truncate min-w-0">
            {filteredTickets.length}{' '}
            {filteredTickets.length === 1 ? 'ticket' : 'tickets'} para «{trimmedSearch}»
          </span>
          <button
            type="button"
            onClick={closeSearch}
            className="underline font-bold shrink-0 hover:text-indigo-700 active-scale"
          >
            Quitar búsqueda
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="text-center py-20 bg-white rounded-2xl shadow-sm border border-gray-100">
          <RefreshCw size={32} className="mx-auto text-indigo-600 animate-spin mb-3" />
          <p className="text-xs font-bold uppercase tracking-widest text-gray-400">
            Cargando tickets...
          </p>
        </div>
      ) : Object.keys(groupedTickets).length === 0 ? (
        hasSearch ? (
          <div className="text-center py-16 bg-white rounded-2xl shadow-sm border border-dashed border-gray-300 px-4">
            <Search size={40} className="mx-auto text-gray-300 mb-3" />
            <p className="text-gray-800 font-bold text-sm break-words">
              Sin resultados para «{trimmedSearch}»
            </p>
            <p className="text-gray-500 text-xs mt-1.5">
              Prueba con el nombre de un producto o de una persona.
            </p>
            <button
              type="button"
              onClick={closeSearch}
              className="mt-4 text-indigo-600 text-sm font-semibold underline active-scale"
            >
              Quitar búsqueda
            </button>
          </div>
        ) : showArchived ? (
          <div className="text-center py-16 bg-white rounded-2xl shadow-sm border border-dashed border-gray-300 px-4">
            <Archive size={40} className="mx-auto text-gray-300 mb-3" />
            <p className="text-gray-500 text-sm">
              {archivedCount > 0 ? 'No hay tickets archivados con estos filtros.' : 'No tienes tickets archivados.'}
            </p>
            <button
              type="button"
              onClick={() => setShowArchived(false)}
              className="mt-4 text-indigo-600 text-sm font-semibold underline"
            >
              Ver los tickets activos
            </button>
          </div>
        ) : selectedCategoryIds.length > 0 && tickets.length > 0 ? (
          <div className="text-center py-16 bg-white rounded-2xl shadow-sm border border-dashed border-gray-300 px-4">
            <Tag size={40} className="mx-auto text-gray-300 mb-3" />
            <p className="text-gray-500 text-sm">
              No hay tickets en las categorías seleccionadas.
            </p>
            <button
              type="button"
              onClick={() => setSelectedCategoryIds([])}
              className="mt-4 text-indigo-600 text-sm font-semibold underline"
            >
              Ver todos los tickets
            </button>
          </div>
        ) : (
          <div className="text-center py-20 bg-white rounded-2xl shadow-sm border border-dashed border-gray-300">
            <Receipt size={48} className="mx-auto text-gray-300 mb-4" />
            <p className="text-gray-500">No hay tickets registrados aún.</p>
            <button
              type="button"
              onClick={onCreateTicket}
              className="mt-4 text-indigo-600 font-semibold underline"
            >
              Crea el primero ahora
            </button>
          </div>
        )
      ) : sortConfig.field === 'date' ? (
        (Object.entries(groupedTickets) as [string, Ticket[]][]).map(([month, monthTickets]) => (
          <section key={month} className="mb-8">
            <h2 className="text-sm font-bold text-gray-400 uppercase tracking-wider mb-3 px-2">
              {month}
            </h2>
            <div className="space-y-3">
              {monthTickets.map((ticket) => renderTicketCard(ticket, "dd 'de' MMM"))}
            </div>
          </section>
        ))
      ) : (
        <div className="space-y-3 pb-8">
          {sortedFilteredTickets.map((ticket) => renderTicketCard(ticket, "dd 'de' MMM yyyy"))}
        </div>
      )}

      {/* Barra inferior de acciones en modo selección */}
      {selectionMode && (
        <div className="fixed bottom-0 left-0 right-0 max-w-2xl mx-auto bg-white border-t border-gray-200 px-5 py-4 flex items-center justify-between gap-4 z-[60] shadow-[0_-8px_24px_rgba(0,0,0,0.06)]">
          <div className="text-sm font-bold text-gray-700 min-w-0 truncate">
            {selectedIds.length === 0
              ? '0 tickets seleccionados'
              : `${selectedIds.length} ${
                  selectedIds.length === 1 ? 'ticket seleccionado' : 'tickets seleccionados'
                }`}
          </div>
          <button
            type="button"
            disabled={selectedIds.length === 0 || isDeleting}
            onClick={() => handleArchive([...selectedIds], !showArchived)}
            className="px-3 py-3 rounded-2xl bg-white border border-gray-300 text-gray-700 text-xs font-black uppercase tracking-widest flex items-center gap-2 shrink-0 active-scale disabled:opacity-40 transition-colors"
          >
            {showArchived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
            {showArchived ? 'Recuperar' : 'Archivar'}
          </button>
          <button
            type="button"
            disabled={selectedIds.length === 0 || isDeleting}
            onClick={() => setPendingDeleteIds([...selectedIds])}
            className="px-4 py-3 rounded-2xl bg-red-600 hover:bg-red-700 text-white text-xs font-black uppercase tracking-widest flex items-center gap-2 shrink-0 shadow-lg shadow-red-200 active-scale disabled:opacity-40 disabled:shadow-none transition-colors"
          >
            <Trash2 size={16} />
            Eliminar ({selectedIds.length})
          </button>
        </div>
      )}

      {/* Popup de confirmación de eliminación */}
      {pendingDeleteIds && pendingDeleteIds.length > 0 && (
        <div
          onClick={() => !isDeleting && setPendingDeleteIds(null)}
          className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-sm rounded-3xl shadow-2xl border border-gray-100 p-6 space-y-5"
          >
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                <Trash2 size={22} />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-black text-gray-900">
                  Confirmar eliminación
                </h3>
                <p className="text-sm text-gray-600 leading-relaxed">
                  ¿Eliminar {deleteCount} {deleteCount === 1 ? 'ticket' : 'tickets'}? Esta
                  acción no se puede deshacer.
                </p>
                {sharedPeopleCount > 0 && (
                  <p className="text-sm font-semibold text-red-700 leading-relaxed">
                    {deleteCount === 1 ? 'Está compartido' : 'Hay tickets compartidos'} con{' '}
                    {sharedPeopleCount} {sharedPeopleCount === 1 ? 'persona' : 'personas'}. Se
                    borrará también para {sharedPeopleCount === 1 ? 'ella' : 'ellas'}, con los
                    pagos registrados, y recibirán un aviso.
                    {confirmedPaymentsCount > 0 &&
                      ` Hay ${confirmedPaymentsCount} ${
                        confirmedPaymentsCount === 1 ? 'pago confirmado' : 'pagos confirmados'
                      } que se perderán.`}
                  </p>
                )}
              </div>
            </div>

            {sharedPeopleCount > 0 && (
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => {
                  const ids = pendingDeleteIds;
                  setPendingDeleteIds(null);
                  handleArchive(ids, true);
                }}
                className="w-full py-3 px-4 rounded-2xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2 active-scale disabled:opacity-50 transition-colors"
              >
                <Archive size={15} />
                Archivar en su lugar
              </button>
            )}

            <div className="flex gap-3 pt-1">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setPendingDeleteIds(null)}
                className="flex-1 py-3 px-4 rounded-2xl bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-black uppercase tracking-widest active-scale disabled:opacity-50 transition-colors"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="flex-1 py-3 px-4 rounded-2xl bg-red-600 hover:bg-red-700 text-white text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2 shadow-lg shadow-red-200 active-scale disabled:opacity-50 transition-colors"
              >
                {isDeleting ? (
                  <>
                    <RefreshCw size={15} className="animate-spin" />
                    Borrando...
                  </>
                ) : (
                  'Eliminar'
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      <CategoryManagerModal
        isOpen={showCategoryManager}
        categories={categories}
        onClose={() => setShowCategoryManager(false)}
        onCategoriesUpdated={(updatedCategories, deletedCategoryId) => {
          setCategories(updatedCategories);
          if (deletedCategoryId) {
            setSelectedCategoryIds((prev) =>
              prev.filter((id) => id !== deletedCategoryId)
            );
            setTickets((prev) =>
              prev.map((t) =>
                t.categoryId === deletedCategoryId
                  ? { ...t, categoryId: undefined }
                  : t
              )
            );
          }
        }}
      />
      <SortTicketsModal
        isOpen={showSortModal}
        currentSort={sortConfig}
        onClose={() => setShowSortModal(false)}
        onApply={(nextSort) => setSortConfig(nextSort)}
      />

      {/* Toast de copiado al portapapeles (fallback cuando no hay navigator.share) */}
      {shareToast && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[200] bg-gray-900 text-white text-xs font-bold px-5 py-3 rounded-2xl shadow-xl animate-in fade-in slide-in-from-bottom-2 duration-300">
          {shareToast}
        </div>
      )}
    </div>
  );
};

export default TicketList;
