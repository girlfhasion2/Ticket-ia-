import React, { useState, useEffect, useRef } from 'react';
import PullToRefresh from '../components/PullToRefresh';
import { db } from '../db';
import { Ticket, Person, TicketLine, Assignment, Category } from '../types';
import { parseTicketImage } from '../geminiService';
import {
  ArrowLeft, ArrowRight, Camera, Images, Trash2, Plus, Users,
  AlertCircle, Info, CheckCircle2, RefreshCw, UserPlus, X, Undo2, ArchiveX,
  Maximize2, Sparkles, MessageCircle, CreditCard, RotateCcw, Check, Download,
  ChevronDown, UserRound, Wallet, Search, Clock, Circle, User, Pencil, Minus, LogOut, ChevronUp
} from 'lucide-react';
import LiveCameraModal from '../components/LiveCameraModal';
import TicketSharePanel from '../components/TicketSharePanel';
import ParticipantPicker from '../components/ParticipantPicker';
import { useParticipantLabels } from '../hooks/useParticipantLabels';
import { useAutoRefresh } from '../hooks/useAutoRefresh';
import { Friend } from '../friendsService';
import { sharingService, PaymentStatus } from '../sharingService';
import BottomSheet from '../components/BottomSheet';
import ChangePersonSheet from '../components/ChangePersonSheet';
import { prepareReceiptImage } from '../utils/imageUtils';
import { formatMoney, formatPriceForInput } from '../utils/format';
import { settlePersonTotals, isRoundedUp } from '../utils/money';
import { fractionTerm, withUnitsSuffix, summarizeNames } from '../utils/shareDisplay';
import { UnitsStepper, GroupAvatars, PersonCheckRow } from '../components/shareParts';

/** Zona realmente visible de la pantalla (se reduce cuando aparece el teclado del móvil). */
const useVisualViewportBox = (active: boolean) => {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    if (!active) return;
    const vv = window.visualViewport;
    if (!vv) { setBox(null); return; }
    const update = () => setBox({ top: vv.offsetTop, height: vv.height });
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [active]);
  return box;
};

const PriceInput: React.FC<{
  value: number;
  onChange: (value: number) => void;
  className?: string;
}> = ({ value, onChange, className }) => {
  const [text, setText] = useState(() => formatPriceForInput(value));
  const [focused, setFocused] = useState(false);

  // Mientras no se está editando, el texto sigue al valor guardado (coma decimal, sin ceros sobrantes)
  useEffect(() => {
    if (!focused) setText(formatPriceForInput(value));
  }, [value, focused]);

  return (
    <input
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={text}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onChange={(e) => {
        const raw = e.target.value;
        if (!/^-?\d*([.,]\d{0,2})?$/.test(raw)) return; // solo números y como máximo 2 decimales
        setText(raw.replace('.', ','));
        const n = parseFloat(raw.replace(',', '.'));
        onChange(Number.isFinite(n) ? n : 0);
      }}
      className={className}
    />
  );
};

interface TicketDetailProps {
  ticketId: string;
  initialTicket?: Ticket;
  onBack: () => void;
}


type PaymentUiState = 'payer' | 'sin' | 'conf' | 'ok';

/** Etiqueta de estado de pago de una persona en el Resumen. */
const PaymentPill: React.FC<{ state: PaymentUiState }> = ({ state }) => {
  const base = 'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wide whitespace-nowrap shrink-0';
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

/** Cantidad de un producto: se puede borrar y escribir de nuevo; solo se guarda al terminar de editar. */
const QuantityInput: React.FC<{ value: number; onCommit: (value: number) => void }> = ({ value, onCommit }) => {
  const show = (v: number) => String(Number(v.toFixed(2))).replace('.', ',');
  const [draft, setDraft] = useState<string | null>(null);
  const finish = () => {
    if (draft === null) return;
    const parsed = parseFloat(draft.replace(',', '.'));
    setDraft(null);
    if (Number.isFinite(parsed) && parsed > 0 && Math.abs(parsed - value) > 0.0001) onCommit(parsed);
  };
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label="Cantidad"
      value={draft ?? show(value)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        if (/^[0-9]*[.,]?[0-9]{0,2}$/.test(e.target.value)) setDraft(e.target.value);
      }}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
      className="w-10 bg-transparent font-black text-xs text-center outline-none text-indigo-600 tabular-nums"
    />
  );
};

const TicketDetail: React.FC<TicketDetailProps> = ({ ticketId, initialTicket, onBack }) => {
  const [ticket, setTicket] = useState<Ticket | null>(
    initialTicket
      ? { ...initialTicket, discardedLines: initialTicket.discardedLines || [] }
      : null
  );
  const [categories, setCategories] = useState<Category[]>([]);
  const [activeTab, setActiveTab] = useState<'ticket' | 'items' | 'people' | 'split' | 'summary'>('ticket');
  // Al entrar al reparto se empieza siempre por producto.
  const [splitMode, setSplitMode] = useState<'by-product' | 'by-person'>('by-product');
  const [splitFilter, setSplitFilter] = useState<'all' | 'pending' | 'person'>('all');
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [isPersonPickerOpen, setIsPersonPickerOpen] = useState(false);
  const [expandedShareLineId, setExpandedShareLineId] = useState<string | null>(null);
  // Borrador de un grupo compartido nuevo (modo persona). No se guarda hasta pulsar "Crear grupo".
  const [newGroupDraft, setNewGroupDraft] = useState<{
    lineId: string;
    units: number;
    personIds: string[];
  } | null>(null);
  // Hoja de edición de un reparto compartido (modo persona).
  const [editGroup, setEditGroup] = useState<{ lineId: string; asgnId: string } | null>(null);
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState(false);
  // Productos contraídos en la vista Por persona: se recuerda por ticket y por persona.
  const [collapsedMap, setCollapsedMap] = useState<Record<string, string[]>>({});
  const collapsedKey = ticket ? `ticketia:split-collapsed:${ticket.id}` : null;
  useEffect(() => {
    if (!collapsedKey) return;
    try {
      const raw = localStorage.getItem(collapsedKey);
      setCollapsedMap(raw ? JSON.parse(raw) : {});
    } catch {
      setCollapsedMap({});
    }
  }, [collapsedKey]);
  const toggleCollapsedLine = (personId: string, lineId: string) => {
    setCollapsedMap(prev => {
      const current = prev[personId] ?? [];
      const next = {
        ...prev,
        [personId]: current.includes(lineId)
          ? current.filter(id => id !== lineId)
          : [...current, lineId],
      };
      try {
        if (collapsedKey) localStorage.setItem(collapsedKey, JSON.stringify(next));
      } catch {
        /* sin almacenamiento: el estado solo dura mientras la pantalla está abierta */
      }
      return next;
    });
  };
  const [retainedLineIds, setRetainedLineIds] = useState<string[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [newParticipantName, setNewParticipantName] = useState("");
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [showImageLightbox, setShowImageLightbox] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showPayerSheet, setShowPayerSheet] = useState(false);
  const [payerSearch, setPayerSearch] = useState('');
  const [friendStatuses, setFriendStatuses] = useState<Record<string, PaymentStatus>>({});
  const [statusReload, setStatusReload] = useState(0);
  const [paymentBusyId, setPaymentBusyId] = useState<string | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [showRoundingInfo, setShowRoundingInfo] = useState(false);
  const [changingPersonId, setChangingPersonId] = useState<string | null>(null);
  const [payFilter, setPayFilter] = useState<'todos' | 'sin' | 'conf' | 'ok'>('todos');
  const autoPayRef = useRef<() => void>();
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [pendingLineModal, setPendingLineModal] = useState<string | null>(null);
  const [personDetailModal, setPersonDetailModal] = useState<string | null>(null);
  const [newLineModal, setNewLineModal] = useState<{ name: string; quantity: number; price: string } | null>(null);
  const newLineBox = useVisualViewportBox(!!newLineModal);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const newLinePriceRef = useRef<HTMLInputElement>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement>(null);
  const personPickerRef = useRef<HTMLDivElement>(null);
  const isPersistedRef = useRef<boolean>(!initialTicket);
  const pendingSaveRef = useRef<Promise<void>>(Promise.resolve());
  // Ids de participantes que esta pantalla ya conoce. Sirve para distinguir a quien el
  // propietario ha quitado (esta aqui y ya no) de quien se ha unido mientras tanto (no esta aqui).
  const knownParticipantIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setRetainedLineIds([]);
    setIsPersonPickerOpen(false);
    setShowPayerSheet(false);
    setPayerSearch('');
  }, [activeTab]);

  useEffect(() => {
    if (!isPersonPickerOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (personPickerRef.current && !personPickerRef.current.contains(e.target as Node)) {
        setIsPersonPickerOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsPersonPickerOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isPersonPickerOpen]);

  useEffect(() => {
    if (initialTicket && initialTicket.id === ticketId) {
      isPersistedRef.current = false;
      knownParticipantIdsRef.current = new Set(initialTicket.participants.map((p) => p.id));
      setTicket({
        ...initialTicket,
        discardedLines: initialTicket.discardedLines || [],
      });
      return;
    }

    isPersistedRef.current = true;
    const loadData = async () => {
      const t = await db.tickets.get(ticketId);
      if (t) {
        if (!t.discardedLines) t.discardedLines = [];
        knownParticipantIdsRef.current = new Set(t.participants.map((p) => p.id));
        setTicket(t);
      } else {
        onBack();
      }
    };
    loadData();
  }, [ticketId, initialTicket]);

  useEffect(() => {
    let active = true;
    db.categories
      .toArray()
      .then((cats) => {
        if (active) setCategories(cats);
      })
      .catch(() => {
        // Ignore if categories table is not ready yet
      });
    return () => {
      active = false;
    };
  }, []);

  const labelOf = useParticipantLabels(ticket?.id, ticket?.participants ?? []);

  // Si alguien se une al ticket (por enlace) mientras esta abierto, aparece solo en esta pantalla.
  const ticketRevRef = useRef(0);
  useEffect(() => {
    ticketRevRef.current = Math.max(ticketRevRef.current, ticket?.rev || 0);
  }, [ticket?.rev]);
  const [revNotice, setRevNotice] = useState(false);
  const refreshJoinedPeople = async () => {
      if (!ticket || !isPersistedRef.current) return;
      const serverPeople = await db.tickets.getParticipants(ticket.id);
      if (!serverPeople) return;
      // Un invitado ha cambiado su reparto: traemos los productos nuevos.
      const shared = await db.tickets.getSharedState(ticket.id);
      if (shared && shared.rev > (ticketRevRef.current || 0)) {
        ticketRevRef.current = shared.rev;
        setTicket((cur) => (cur ? { ...cur, lines: shared.lines, rev: shared.rev } : cur));
      }
      setTicket((cur) => {
        if (!cur) return cur;
        const have = new Set(cur.participants.map((p) => p.id));
        const joined = serverPeople.filter((p) => !have.has(p.id) && !knownParticipantIdsRef.current.has(p.id));
        return joined.length > 0 ? { ...cur, participants: [...cur.participants, ...joined] } : cur;
      });
  };
  useAutoRefresh(refreshJoinedPeople, 8000, !!ticket?.id);

  // Estado de pago de los amigos de la app vinculados a este ticket (solo lectura, vuelve a cargarse al abrir el Resumen).
  const linkedFriendsKey = ticket ? ticket.participants.filter((p) => p.userId).map((p) => p.id).join('|') : '';
  useEffect(() => {
    if (!ticket || !linkedFriendsKey) {
      setFriendStatuses({});
      return;
    }
    let cancelled = false;
    sharingService
      .listOwnedSharedTickets()
      .then((list) => {
        if (cancelled) return;
        const mine = list.find((t) => t.ticketId === ticket.id);
        const next: Record<string, PaymentStatus> = {};
        (mine?.members || []).forEach((m) => {
          if (m.participantId) next[m.participantId] = m.status;
        });
        setFriendStatuses(next);
      })
      .catch(() => {
        /* sin conexión: se usa el estado manual */
      });
    return () => {
      cancelled = true;
    };
  }, [ticket?.id, linkedFriendsKey, activeTab, statusReload]);

  // Si todos han pagado, el ticket pasa solo a "pagado" (solo hacia delante: volver atrás se hace al desmarcar).
  useEffect(() => {
    autoPayRef.current?.();
  });

  if (!ticket) return <div className="p-8 text-center font-medium text-gray-500 italic">Cargando ticket...</div>;

  const ticketHasUsefulData = (t: Ticket): boolean => {
    return t.participants.length > 0 || t.lines.length > 0 || !!t.imageBase64;
  };

  const persistTicket = (ticketToSave: Ticket): Promise<void> => {
    setTicket(ticketToSave);
    const shouldSave = isPersistedRef.current || ticketHasUsefulData(ticketToSave);
    if (!shouldSave) {
      return Promise.resolve();
    }
    isPersistedRef.current = true;
    ticketToSave.participants.forEach((p) => knownParticipantIdsRef.current.add(p.id));
    const nextSave = pendingSaveRef.current
      .catch(() => {})
      .then(async () => {
        // Si alguien se ha unido al ticket mientras estaba abierto, no lo borramos al guardar.
        let toSave = ticketToSave;
        const serverPeople = await db.tickets.getParticipants(ticketToSave.id);
        if (serverPeople) {
          const have = new Set(toSave.participants.map((p) => p.id));
          const joined = serverPeople.filter(
            (p) => !have.has(p.id) && !knownParticipantIdsRef.current.has(p.id)
          );
          if (joined.length > 0) {
            toSave = { ...toSave, participants: [...toSave.participants, ...joined] };
            setTicket((cur) =>
              cur
                ? {
                    ...cur,
                    participants: [
                      ...cur.participants,
                      ...joined.filter((j) => !cur.participants.some((p) => p.id === j.id)),
                    ],
                  }
                : cur
            );
          }
        }
        try {
          await db.tickets.put({ ...toSave, rev: Math.max(toSave.rev || 0, ticketRevRef.current) });
        } catch (e: any) {
          if (String(e?.message || '').includes('REV_STALE')) {
            const shared = await db.tickets.getSharedState(toSave.id);
            if (shared) {
              ticketRevRef.current = shared.rev;
              setTicket((cur) => (cur ? { ...cur, lines: shared.lines, rev: shared.rev } : cur));
            }
            setRevNotice(true);
            return;
          }
          throw e;
        }
      });
    pendingSaveRef.current = nextSave;
    return nextSave;
  };

  const saveTicketAndSyncTotal = async (updated: Ticket) => {
    const newSum = Number(updated.lines.reduce((sum, l) => sum + l.total, 0).toFixed(2));
    const ticketWithCorrectTotal = { ...updated, totalAmount: newSum };
    await persistTicket(ticketWithCorrectTotal);
  };

  const handleBack = async () => {
    try {
      await pendingSaveRef.current;
    } catch {
      // Ignore save errors on navigation back
    }
    onBack();
  };

  const runOcrOnImage = async (targetTicket: Ticket, base64Image: string) => {
    setOcrError(null);
    setIsProcessing(true);
    try {
      const parsed = await parseTicketImage(base64Image);
      const newLines: TicketLine[] = (parsed.items || []).map((item) => ({
        id: crypto.randomUUID(),
        description: item.description,
        quantity: Math.max(1, Math.round(item.quantity || 1)),
        unitPrice: Number(item.unitPrice) || 0,
        total: Number(item.total) || 0,
        assignments: []
      }));

      const cleanedParsedMerchant =
        parsed.merchant && parsed.merchant.trim() && parsed.merchant.trim().toLowerCase() !== 'null'
          ? parsed.merchant.trim()
          : '';
      const cleanedTargetMerchant =
        targetTicket.merchant &&
        targetTicket.merchant.trim() &&
        targetTicket.merchant.trim().toLowerCase() !== 'null'
          ? targetTicket.merchant.trim()
          : '';

      const nextTicket: Ticket = {
        ...targetTicket,
        imageBase64: base64Image,
        merchant: cleanedParsedMerchant || cleanedTargetMerchant,
        lines: newLines,
        discardedLines: []
      };

      await saveTicketAndSyncTotal(nextTicket);

      if (newLines.length === 0) {
        setOcrError(
          "La IA no detectó productos en esta imagen. Prueba con una foto más nítida o añádelos manualmente en la pestaña Productos."
        );
      } else {
        setActiveTab('items');
      }
    } catch (error: any) {
      console.error("AI Parsing error", error);
      setOcrError(
        error?.message ||
          "No se pudo procesar automáticamente. La imagen se ha guardado y puedes editar los productos manualmente."
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const processImageSource = async (source: File | string) => {
    setOcrError(null);
    setIsProcessing(true);
    try {
      const normalizedBase64 = await prepareReceiptImage(source);
      const updatedTicket: Ticket = { ...ticket, imageBase64: normalizedBase64 };
      await persistTicket(updatedTicket);
      await runOcrOnImage(updatedTicket, normalizedBase64);
    } catch (error: any) {
      console.error("Image processing error", error);
      setOcrError(error?.message || "No se pudo cargar la imagen seleccionada.");
      setIsProcessing(false);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processImageSource(file);
  };

  const handleDropImage = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) {
      await processImageSource(file);
    }
  };

  const saveImageToDevice = async () => {
    if (!ticket.imageBase64) return;
    try {
      const blob = await (await fetch(ticket.imageBase64)).blob();
      const baseName = (ticket.merchant || 'ticket')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .toLowerCase() || 'ticket';
      const fileName = `${baseName}-${ticket.date || 'foto'}.jpg`;
      const file = new File([blob], fileName, { type: blob.type || 'image/jpeg' });

      // Hoja de compartir del sistema (permite "Guardar imagen" en la galería)
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file] });
        return;
      }

      // Alternativa: descarga normal
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error: any) {
      if (error?.name === 'AbortError') return; // el usuario cerró la hoja de compartir
      console.error('Error al guardar la imagen', error);
      setOcrError('No se pudo guardar la foto en el dispositivo.');
    }
  };

  const removeTicketImage = async () => {
    const updatedTicket: Ticket = { ...ticket, imageBase64: undefined };
    await persistTicket(updatedTicket);
    setOcrError(null);
  };

  const openAddLineModal = () => setNewLineModal({ name: '', quantity: 1, price: '' });

  const parsePrice = (raw: string): number => {
    const n = parseFloat(raw.replace(',', '.'));
    return Number.isFinite(n) ? n : NaN;
  };

  const confirmAddLine = async () => {
    if (!newLineModal) return;
    const name = newLineModal.name.trim();
    const price = parsePrice(newLineModal.price);
    const quantity = Math.max(1, Math.round(newLineModal.quantity || 1));
    if (!name || !Number.isFinite(price) || price < 0) return;

    const newLine: TicketLine = {
      id: crypto.randomUUID(),
      description: name,
      quantity,
      unitPrice: price,
      total: Math.round(quantity * price * 100) / 100,
      assignments: []
    };
    setNewLineModal(null);
    await saveTicketAndSyncTotal({ ...ticket, lines: [...ticket.lines, newLine] });
    // Lleva la vista al producto recién añadido, al final de la lista
    setTimeout(() => {
      document.getElementById(`line-${newLine.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 150);
  };

  const updateLine = (lineId: string, data: Partial<TicketLine>) => {
    let currentDiscarded = [...(ticket.discardedLines || [])];
    const newLines = ticket.lines.map(l => {
      if (l.id === lineId) {
        const updatedLine = { ...l, ...data };
        if (data.quantity !== undefined && data.quantity < l.quantity) {
          const diff = l.quantity - data.quantity;
          const discardedLine: TicketLine = {
            id: crypto.randomUUID(),
            description: `${l.description} (Sobrante)`,
            quantity: diff,
            unitPrice: l.unitPrice,
            total: Number((diff * l.unitPrice).toFixed(2)),
            assignments: []
          };
          currentDiscarded = [discardedLine, ...currentDiscarded];
        }
        if (data.quantity !== undefined || data.unitPrice !== undefined) {
          updatedLine.total = Number((updatedLine.quantity * (data.unitPrice ?? l.unitPrice)).toFixed(2));
        }
        return updatedLine;
      }
      return l;
    });
    saveTicketAndSyncTotal({ ...ticket, lines: newLines, discardedLines: currentDiscarded });
  };

  const discardLine = (lineId: string) => {
    const lineToDiscard = ticket.lines.find(l => l.id === lineId);
    if (!lineToDiscard) return;
    saveTicketAndSyncTotal({
      ...ticket,
      lines: ticket.lines.filter(l => l.id !== lineId),
      discardedLines: [lineToDiscard, ...(ticket.discardedLines || [])]
    });
  };

  const restoreLine = (lineId: string) => {
    const lineToRestore = ticket.discardedLines.find(l => l.id === lineId);
    if (!lineToRestore) return;
    saveTicketAndSyncTotal({
      ...ticket,
      discardedLines: ticket.discardedLines.filter(l => l.id !== lineId),
      lines: [...ticket.lines, lineToRestore]
    });
  };

  const deletePermanently = (lineId: string) => {
    saveTicketAndSyncTotal({
      ...ticket,
      discardedLines: (ticket.discardedLines || []).filter(l => l.id !== lineId)
    });
  };

  const addLocalParticipant = (name: string) => {
    if (!name.trim()) return;
    const newPerson: Person = { id: crypto.randomUUID(), name: name.trim() };
    saveTicketAndSyncTotal({ ...ticket, participants: [...ticket.participants, newPerson] });
    setNewParticipantName("");
  };

  const addFriendParticipant = (friend: Friend) => {
    if (ticket.participants.some(p => p.userId === friend.friendId)) return;
    // En el ticket se guarda el nombre público del amigo, nunca tu apodo privado.
    const newPerson: Person = { id: crypto.randomUUID(), name: friend.displayName, userId: friend.friendId };
    saveTicketAndSyncTotal({ ...ticket, participants: [...ticket.participants, newPerson] });
  };

  /** Sustituye a una persona por otra manteniendo su id: sus productos y su estado de pago se conservan. */
  const replaceParticipant = (personId: string, next: { name: string; userId?: string }) => {
    const old = ticket.participants.find(p => p.id === personId);
    if (!old) return;
    if (old.userId && old.userId !== next.userId) {
      sharingService.removeMember(ticket.id, old.userId).catch(() => {});
    }
    saveTicketAndSyncTotal({
      ...ticket,
      participants: ticket.participants.map(p =>
        p.id === personId ? { id: p.id, name: next.name, ...(next.userId ? { userId: next.userId } : {}) } : p
      ),
    });
    setChangingPersonId(null);
  };

  const unlinkFriendParticipant = (participantId: string) => {
    saveTicketAndSyncTotal({
      ...ticket,
      participants: ticket.participants.map(p => {
        if (p.id !== participantId) return p;
        const { userId: _omit, ...rest } = p;
        return rest;
      })
    });
  };

  const removeLocalParticipant = (id: string) => {
    const removed = ticket.participants.find(p => p.id === id);
    if (removed?.userId) {
      // Quitar a un amigo del ticket también le retira el acceso.
      sharingService.removeMember(ticket.id, removed.userId).catch(() => {});
    }
    const participants = ticket.participants.filter(p => p.id !== id);
    const lines = ticket.lines.map(line => ({
      ...line,
      assignments: line.assignments.map(asgn => ({
        ...asgn,
        personIds: asgn.personIds.filter(pid => pid !== id)
      })).filter(asgn => asgn.personIds.length > 0)
    }));
    const nextPaidById = ticket.paidById === id ? undefined : ticket.paidById;
    const nextPaidPersonIds = (ticket.paidPersonIds || []).filter((pid) => pid !== id);
    saveTicketAndSyncTotal({ ...ticket, participants, lines, paidById: nextPaidById, paidPersonIds: nextPaidPersonIds });
  };

  const handleConfirmDelete = async () => {
    if (isDeleting) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await pendingSaveRef.current.catch(() => {});
      if (isPersistedRef.current) {
        await db.tickets.delete(ticket.id);
      }
      setShowDeleteConfirm(false);
      onBack();
    } catch (err: any) {
      setDeleteError(err?.message || 'No se pudo eliminar el ticket.');
      setIsDeleting(false);
    }
  };

  const addAssignment = (lineId: string) => {
    const lines = ticket.lines.map(l => {
      if (l.id === lineId) {
        const consumedInGroups = l.assignments.reduce((sum, a) => sum + a.units, 0);
        const remainingToGroup = Math.max(0, l.quantity - consumedInGroups);
        if (remainingToGroup <= 0) return l;
        const newAssignment: Assignment = { id: crypto.randomUUID(), units: Math.floor(remainingToGroup), personIds: [] };
        return { ...l, assignments: [...l.assignments, newAssignment] };
      }
      return l;
    });
    saveTicketAndSyncTotal({ ...ticket, lines });
  };

  const updateAssignment = (lineId: string, assignmentId: string, data: Partial<Assignment>) => {
    const lines = ticket.lines.map(l => {
      if (l.id === lineId) {
        const assignments = l.assignments.map(a => a.id === assignmentId ? { ...a, ...data } : a);
        return { ...l, assignments };
      }
      return l;
    });
    saveTicketAndSyncTotal({ ...ticket, lines });
  };

  const deleteAssignment = (lineId: string, assignmentId: string) => {
    const lines = ticket.lines.map(l => {
      if (l.id === lineId) {
        return { ...l, assignments: l.assignments.filter(a => a.id !== assignmentId) };
      }
      return l;
    });
    saveTicketAndSyncTotal({ ...ticket, lines });
  };

  const retainLineOnFilter = (lineId: string) => {
    if (splitMode === 'by-person' && (splitFilter === 'pending' || splitFilter === 'person')) {
      setRetainedLineIds(prev => (prev.includes(lineId) ? prev : [...prev, lineId]));
    }
  };

  const handleChangeSplitMode = (mode: 'by-product' | 'by-person') => {
    setSplitMode(mode);
    setIsPersonPickerOpen(false);
    setExpandedShareLineId(null);
    setNewGroupDraft(null);
    setRetainedLineIds([]);
    if (mode === 'by-product' && splitFilter === 'person') {
      setSplitFilter('all');
    }
  };

  const handleChangeSplitFilter = (nextFilter: 'all' | 'pending' | 'person') => {
    setSplitFilter(nextFilter);
    setRetainedLineIds([]);
  };

  const handleSelectPerson = (personId: string) => {
    setSelectedPersonId(personId);
    setIsPersonPickerOpen(false);
    setRetainedLineIds([]);
    setNewGroupDraft(null);
  };

  const addPersonWholeUnit = (lineId: string, personId: string) => {
    const targetLine = ticket.lines.find(l => l.id === lineId);
    if (!targetLine) return;
    const assignedToPeople = targetLine.assignments.reduce(
      (sum, a) => (a.personIds.length > 0 ? sum + a.units : sum),
      0
    );
    if (targetLine.quantity - assignedToPeople < 1 - 0.001) return;

    retainLineOnFilter(lineId);

    const lines = ticket.lines.map(l => {
      if (l.id !== lineId) return l;

      let nextAssignments = l.assignments.map(a => ({ ...a }));
      const totalInGroups = nextAssignments.reduce((sum, a) => sum + a.units, 0);
      let overflow = Math.max(0, totalInGroups + 1 - l.quantity);
      if (overflow > 0.001) {
        nextAssignments = nextAssignments
          .map(a => {
            if (overflow <= 0.001 || a.personIds.length > 0 || a.units <= 0) return a;
            const take = Math.min(a.units, overflow);
            overflow -= take;
            return { ...a, units: Number((a.units - take).toFixed(4)) };
          })
          .filter(a => a.units > 0.001 || a.personIds.length > 0);
      }

      const soloIdx = nextAssignments.findIndex(
        a => a.personIds.length === 1 && a.personIds[0] === personId
      );
      if (soloIdx >= 0) {
        nextAssignments[soloIdx] = {
          ...nextAssignments[soloIdx],
          units: nextAssignments[soloIdx].units + 1,
        };
      } else {
        nextAssignments.push({
          id: crypto.randomUUID(),
          units: 1,
          personIds: [personId],
        });
      }

      return { ...l, assignments: nextAssignments };
    });

    saveTicketAndSyncTotal({ ...ticket, lines });
  };

  const removePersonWholeUnit = (lineId: string, personId: string) => {
    const targetLine = ticket.lines.find(l => l.id === lineId);
    if (!targetLine) return;
    const hasSolo = targetLine.assignments.some(
      a => a.personIds.length === 1 && a.personIds[0] === personId && a.units > 0
    );
    if (!hasSolo) return;

    retainLineOnFilter(lineId);

    const lines = ticket.lines.map(l => {
      if (l.id !== lineId) return l;
      let decremented = false;
      const nextAssignments = l.assignments
        .map(a => {
          if (!decremented && a.personIds.length === 1 && a.personIds[0] === personId && a.units > 0) {
            decremented = true;
            return { ...a, units: a.units - 1 };
          }
          return a;
        })
        .filter(a => !(a.personIds.length === 1 && a.personIds[0] === personId && a.units <= 0));
      return { ...l, assignments: nextAssignments };
    });

    saveTicketAndSyncTotal({ ...ticket, lines });
  };

  const createSharedGroupFromDraft = (personId: string) => {
    if (!newGroupDraft) return;
    const others = newGroupDraft.personIds.filter(id => id !== personId);
    if (others.length === 0) return;
    const targetLine = ticket.lines.find(l => l.id === newGroupDraft.lineId);
    if (!targetLine) return;
    const consumed = targetLine.assignments.reduce((sum, a) => sum + a.units, 0);
    const remaining = Math.max(0, targetLine.quantity - consumed);
    const units = Math.min(newGroupDraft.units, remaining);
    if (units <= 0.001) return;
    retainLineOnFilter(targetLine.id);
    const lines = ticket.lines.map(l =>
      l.id !== targetLine.id
        ? l
        : {
            ...l,
            assignments: [
              ...l.assignments,
              { id: crypto.randomUUID(), units, personIds: [personId, ...others] },
            ],
          }
    );
    saveTicketAndSyncTotal({ ...ticket, lines });
    setNewGroupDraft(null);
  };

  const toggleAllParticipantsInAssignment = (
    lineId: string,
    assignmentId: string,
    keepPersonId?: string
  ) => {
    const targetLine = ticket.lines.find(l => l.id === lineId);
    const targetAsgn = targetLine?.assignments.find(a => a.id === assignmentId);
    if (!targetAsgn) return;
    retainLineOnFilter(lineId);
    const allIds = ticket.participants.map(p => p.id);
    const allSelected =
      allIds.length > 0 && allIds.every(id => targetAsgn.personIds.includes(id));
    updateAssignment(lineId, assignmentId, {
      personIds: allSelected
        ? keepPersonId && targetAsgn.personIds.includes(keepPersonId)
          ? [keepPersonId]
          : []
        : allIds,
    });
  };

  const gcd = (a: number, b: number): number => {
    let x = Math.abs(Math.round(a));
    let y = Math.abs(Math.round(b));
    while (y !== 0) {
      const t = y;
      y = x % y;
      x = t;
    }
    return x || 1;
  };

  const formatShareQuantity = (num: number, den: number): string => {
    const g = gcd(num, den);
    const n = num / g;
    const d = den / g;
    const whole = Math.floor(n / d);
    const rem = n % d;

    if (rem === 0) {
      return whole <= 1 ? '' : ` (×${whole})`;
    }
    if (whole === 0) {
      return ` (×${rem}/${d})`;
    }
    return ` (×${whole}+${rem}/${d})`;
  };

  const formatShareText = (num: number, den: number): string => {
    const g = gcd(num, den);
    const n = num / g;
    const d = den / g;
    const whole = Math.floor(n / d);
    const rem = n % d;
    if (rem === 0) return `${whole}`;
    if (whole === 0) return `${rem}/${d}`;
    return `${whole} + ${rem}/${d}`;
  };

  const userTotals: { [key: string]: number } = {};
  const personAssignedItems: Record<
    string,
    Map<string, { description: string; num: number; den: number; amount: number }>
  > = {};
  ticket.participants.forEach((p) => {
    userTotals[p.id] = 0;
    personAssignedItems[p.id] = new Map();
  });
  const pendingAssignments: { lineId: string; description: string; units: number }[] = [];

  ticket.lines.forEach((line) => {
    const unitsAssignedToPeople = line.assignments.reduce(
      (sum, a) => (a.personIds.length > 0 ? sum + a.units : sum),
      0
    );
    const lineRemaining = line.quantity - unitsAssignedToPeople;
    if (lineRemaining > 0) {
      pendingAssignments.push({ lineId: line.id, description: line.description, units: lineRemaining });
    }
    line.assignments.forEach((asgn) => {
      if (asgn.personIds.length === 0 || asgn.units <= 0) return;
      const groupTotal = asgn.units * line.unitPrice;
      const perPerson = groupTotal / asgn.personIds.length;
      const addNum = Number.isInteger(asgn.units)
        ? asgn.units
        : Math.round(asgn.units * 100);
      const addDen = Number.isInteger(asgn.units)
        ? asgn.personIds.length
        : 100 * asgn.personIds.length;

      asgn.personIds.forEach((pId) => {
        userTotals[pId] = (userTotals[pId] || 0) + perPerson;
        if (!personAssignedItems[pId]) personAssignedItems[pId] = new Map();
        const existing = personAssignedItems[pId].get(line.id);
        if (existing) {
          const rawNum = existing.num * addDen + addNum * existing.den;
          const rawDen = existing.den * addDen;
          const g = gcd(rawNum, rawDen);
          existing.num = rawNum / g;
          existing.den = rawDen / g;
          existing.amount += perPerson;
        } else {
          const g = gcd(addNum, addDen);
          personAssignedItems[pId].set(line.id, {
            description: line.description,
            num: addNum / g,
            den: addDen / g,
            amount: perPerson,
          });
        }
      });
    });
  });

  // La comprobación de "reparto completo" usa la suma exacta, sin redondear por persona.
  const totalRepartido = Object.values(userTotals).reduce((a, b) => a + b, 0);
  // Lo que paga cada persona se redondea hacia arriba al céntimo y sus productos se ajustan para cuadrar.
  const rawUserTotals: Record<string, number> = { ...userTotals };
  settlePersonTotals(
    userTotals,
    Object.fromEntries(
      Object.entries(personAssignedItems).map(([pid, m]) => [pid, Array.from(m.values())])
    )
  );
  // Personas cuyo total ha subido al redondear (para avisarlo solo cuando corresponde).
  const roundedUpIds = new Set(
    Object.keys(userTotals).filter((id) => isRoundedUp(rawUserTotals[id] || 0, userTotals[id] || 0))
  );
  const settledSum = Object.values(userTotals).reduce((a, b) => a + b, 0);
  const roundingDiff = Math.round((settledSum - totalRepartido) * 100) / 100;
  const isRepartoCompleto =
    pendingAssignments.length === 0 && Math.abs(totalRepartido - ticket.totalAmount) < 0.01;
  const pendingCount = ticket.lines.filter((line) => {
    const assigned = line.assignments.reduce(
      (s, a) => (a.personIds.length > 0 ? s + a.units : s),
      0
    );
    return line.quantity - assigned > 0.001;
  }).length;
  const showSplitProgress = ticket.lines.length > 0 && ticket.participants.length > 0;

  const handleStatusChange = async (newStatus: 'borrador' | 'repartido' | 'pagado') => {
    const updated = { ...ticket, status: newStatus };
    await persistTicket(updated);
  };

  const merchantDisplayName =
    ticket.merchant && ticket.merchant.trim() && ticket.merchant.trim().toLowerCase() !== 'null'
      ? ticket.merchant.trim()
      : 'Sin nombre';

  const merchantInputValue =
    ticket.merchant && ticket.merchant.toLowerCase() !== 'null' ? ticket.merchant : '';

  const participantsWithItems = ticket.participants.filter(
    (p) => (personAssignedItems[p.id]?.size || 0) > 0
  );
  const hasAssignedItems = participantsWithItems.length > 0;

  // El que pagó se elige a mano. Solo con una persona en el ticket no hay nada que elegir.
  const paidByPerson =
    ticket.participants.find(p => p.id === ticket.paidById) ||
    (ticket.participants.length === 1 ? ticket.participants[0] : null);
  const needsPayer = ticket.participants.length > 1 && !paidByPerson;

  // Estado de pago de cada persona: solo cuando el ticket está repartido o pagado.
  const paymentTracked = ticket.status === 'repartido' || ticket.status === 'pagado';
  const paymentStateOf = (p: Person, forcedPaidIds?: string[]): PaymentUiState | null => {
    if (!paymentTracked || ticket.participants.length < 2 || !paidByPerson) return null;
    if (paidByPerson?.id === p.id) return 'payer';
    if ((userTotals[p.id] || 0) <= 0) return null;
    const member = p.userId ? friendStatuses[p.id] : undefined;
    if (member) return member === 'confirmed' ? 'ok' : member === 'sent' ? 'conf' : 'sin';
    return (forcedPaidIds ?? ticket.paidPersonIds ?? []).includes(p.id) ? 'ok' : 'sin';
  };
  const payingPeople = ticket.participants.filter(
    (p) => paidByPerson?.id !== p.id && (userTotals[p.id] || 0) > 0
  );
  const paidCount = payingPeople.filter((p) => paymentStateOf(p) === 'ok').length;
  const allPaid = payingPeople.length > 0 && paidCount === payingPeople.length;
  const showPayStates = paymentTracked && ticket.participants.length > 1 && !!paidByPerson;
  const stateCounts = { todos: ticket.participants.length, sin: 0, conf: 0, ok: 0 };
  ticket.participants.forEach((p) => {
    const st = paymentStateOf(p);
    if (st === 'sin') stateCounts.sin++;
    else if (st === 'conf') stateCounts.conf++;
    else if (st === 'ok' || st === 'payer') stateCounts.ok++;
  });
  const collectedAmount = ticket.participants.reduce((acc, p) => {
    const st = paymentStateOf(p);
    return st === 'ok' || st === 'payer' ? acc + (userTotals[p.id] || 0) : acc;
  }, 0);
  const pendingAmount = Math.max(0, settledSum - collectedAmount);
  const activeFilter = showPayStates ? payFilter : 'todos';
  const visibleParticipants = ticket.participants.filter((p) => {
    if (activeFilter === 'todos') return true;
    const st = paymentStateOf(p);
    return activeFilter === 'ok' ? st === 'ok' || st === 'payer' : st === activeFilter;
  });
  autoPayRef.current = () => {
    if (ticket.status === 'repartido' && (allPaid || payingPeople.length === 0) && !needsPayer) void persistTicket({ ...ticket, status: 'pagado' });
  };

  const togglePaidManually = async (p: Person) => {
    const current = ticket.paidPersonIds || [];
    const nextIds = current.includes(p.id) ? current.filter((id) => id !== p.id) : [...current, p.id];
    const everyone = payingPeople.every((q) => paymentStateOf(q, nextIds) === 'ok');
    let status = ticket.status;
    if (status === 'repartido' && everyone) status = 'pagado';
    else if (status === 'pagado' && !everyone) status = 'repartido';
    await persistTicket({ ...ticket, paidPersonIds: nextIds, status });
  };

  const changeFriendPayment = async (p: Person, action: 'confirm' | 'reopen') => {
    if (!p.userId) return;
    setPaymentBusyId(p.id);
    setPaymentError(null);
    try {
      if (action === 'confirm') await sharingService.confirmPayment(ticket.id, p.userId);
      else {
        await sharingService.reopenPayment(ticket.id, p.userId);
        setFriendStatuses((prev) => ({ ...prev, [p.id]: 'pending' }));
        if (ticket.status === 'pagado') await persistTicket({ ...ticket, status: 'repartido' });
      }
      setStatusReload((n) => n + 1);
    } catch (e: any) {
      setPaymentError(e?.message || 'No se pudo actualizar el pago.');
    } finally {
      setPaymentBusyId(null);
    }
  };

  const whatsappUrl = (() => {
    if (!hasAssignedItems) return '';
    const sections: string[] = [
      `*${merchantDisplayName}*`,
      `${ticket.date} · Total: ${formatMoney(ticket.totalAmount)}`,
    ];
    if (!ticket.status || ticket.status === 'borrador') {
      sections.push('_Propuesta de reparto: decidme si estáis de acuerdo._');
    }

    participantsWithItems.forEach((p) => {
      const items = Array.from(personAssignedItems[p.id]?.values() || []);
      const personLines = items.map(
        (item) =>
          `  • ${item.description}${formatShareQuantity(item.num, item.den)} — ${formatMoney(item.amount)}`
      );
      const total = formatMoney(userTotals[p.id] || 0);
      const paidSuffix = paymentStateOf(p) === 'ok' ? ' (PAGADO)' : '';
      sections.push('', [`*${labelOf(p)} — ${total}${paidSuffix}*`, ...personLines].join('\n'));
    });

    return `https://wa.me/?text=${encodeURIComponent(sections.join('\n'))}`;
  })();

  const handleSelectPayer = (personId: string) => {
    setShowPayerSheet(false);
    setPayerSearch('');
    if (ticket.paidById === personId) return;
    persistTicket({ ...ticket, paidById: personId });
  };

  const hasMerchant = !!(
    ticket.merchant &&
    ticket.merchant.trim() &&
    ticket.merchant.trim().toLowerCase() !== 'null'
  );
  const steps: {
    id: 'ticket' | 'items' | 'people' | 'split' | 'summary';
    num: number;
    label: string;
    isDone: boolean;
  }[] = [
    {
      id: 'ticket',
      num: 1,
      label: 'Ticket',
      isDone: hasMerchant || ticket.totalAmount > 0 || !!ticket.imageBase64,
    },
    {
      id: 'items',
      num: 2,
      label: 'Productos',
      isDone: ticket.lines.length > 0,
    },
    {
      id: 'people',
      num: 3,
      label: 'Personas',
      isDone: ticket.participants.length > 0 && (ticket.participants.length < 2 || !!paidByPerson),
    },
    {
      id: 'split',
      num: 4,
      label: 'Reparto',
      isDone: ticket.lines.length > 0 && ticket.participants.length > 0 && pendingCount === 0,
    },
    {
      id: 'summary',
      num: 5,
      label: 'Cuentas',
      isDone: false,
    },
  ];

  return (
    <div className="flex flex-col h-full bg-white">
      <header className="p-4 border-b border-gray-100 flex items-center justify-between sticky top-0 bg-white z-20 shrink-0">
        <button type="button" onClick={handleBack} className="p-3 -ml-2 text-gray-500 hover:text-indigo-600 active-scale">
          <ArrowLeft size={24} />
        </button>
        <div className="flex-1 px-2 text-center overflow-hidden">
          <h2 className="font-black truncate text-gray-900 leading-tight">{merchantDisplayName}</h2>
          <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest">{ticket.date}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setDeleteError(null);
            setShowDeleteConfirm(true);
          }}
          aria-label="Eliminar ticket"
          className="p-3 -mr-2 text-red-400 hover:text-red-600 active-scale"
        >
          <Trash2 size={24} />
        </button>
      </header>

      <nav
        aria-label="Pasos del ticket"
        className="flex items-stretch border-b border-gray-100 sticky top-[68px] bg-white z-20 shrink-0 px-2 shadow-sm"
      >
        {steps.map((step, idx) => {
          const isActive = activeTab === step.id;
          const prevDone = idx > 0 && steps[idx - 1].isDone;
          const isSplitTabWithProgress = step.id === 'split' && showSplitProgress;

          return (
            <button
              key={step.id}
              type="button"
              onClick={() => setActiveTab(step.id)}
              aria-current={isActive ? 'step' : undefined}
              className="relative flex-1 min-w-0 min-h-[58px] py-2 px-0.5 flex flex-col items-center justify-center focus:outline-none active-scale"
            >
              {idx > 0 && (
                <span
                  aria-hidden="true"
                  className={`absolute top-[22px] left-0 right-1/2 h-[2px] ${
                    prevDone ? 'bg-indigo-600' : 'bg-gray-200'
                  }`}
                />
              )}
              {idx < steps.length - 1 && (
                <span
                  aria-hidden="true"
                  className={`absolute top-[22px] left-1/2 right-0 h-[2px] ${
                    step.isDone ? 'bg-indigo-600' : 'bg-gray-200'
                  }`}
                />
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
                  {isActive ? (
                    step.num
                  ) : step.isDone ? (
                    <Check size={14} strokeWidth={3.5} />
                  ) : (
                    step.num
                  )}
                </span>

                {isSplitTabWithProgress &&
                  (pendingCount > 0 ? (
                    <span
                      aria-label={`${pendingCount} productos pendientes`}
                      className={`absolute -top-1.5 -right-2.5 min-w-[17px] h-[17px] rounded-full bg-amber-400 text-amber-950 text-[10px] font-black leading-none inline-flex items-center justify-center shrink-0 tabular-nums border border-white ${
                        pendingCount > 9 ? 'px-1' : ''
                      }`}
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
                  isActive
                    ? 'text-indigo-600 font-black'
                    : step.isDone
                    ? 'text-gray-700 font-bold'
                    : 'text-gray-500 font-bold'
                }`}
              >
                {step.label}
              </span>
            </button>
          );
        })}
      </nav>

      <div className="flex-1 p-4 overflow-y-auto">
        {revNotice && (
          <div role="status" className="mb-3 flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-900 rounded-2xl p-3 text-xs font-bold">
            <span className="flex-1">
              Un invitado ha cambiado su reparto mientras editabas. Hemos cargado sus cambios; revisa tu último cambio y repítelo si no aparece.
            </span>
            <button type="button" onClick={() => setRevNotice(false)} className="min-h-[44px] px-2 -my-2 font-black uppercase tracking-widest text-[10px]">
              Entendido
            </button>
          </div>
        )}
        <PullToRefresh
          disabled={activeTab !== 'people' && activeTab !== 'summary'}
          onRefresh={async () => {
            await refreshJoinedPeople();
            setStatusReload((n) => n + 1);
          }}
        >
        {activeTab === 'ticket' && (
          <div className="space-y-6 pb-10">
            <div className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest">
                  Imagen del Ticket
                </label>
                {ticket.imageBase64 && (
                  <button
                    type="button"
                    onClick={removeTicketImage}
                    disabled={isProcessing}
                    className="min-h-[44px] px-2 text-[10px] font-black text-red-400 hover:text-red-600 uppercase tracking-widest active-scale disabled:opacity-40"
                  >
                    Quitar foto
                  </button>
                )}
              </div>

              {isProcessing && (
                <div className="flex items-center justify-center gap-3 p-4 bg-indigo-600 rounded-2xl text-white shadow-lg">
                  <RefreshCw className="animate-spin shrink-0" size={20} />
                  <span className="text-xs font-black tracking-widest uppercase">
                    Analizando ticket con IA...
                  </span>
                </div>
              )}

              {ocrError && (
                <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-start gap-3 text-amber-900">
                  <AlertCircle size={18} className="text-amber-600 shrink-0 mt-0.5" />
                  <div className="flex-1 text-xs font-medium leading-relaxed">
                    {ocrError}
                  </div>
                  <button
                    type="button"
                    onClick={() => setOcrError(null)}
                    className="text-amber-500 hover:text-amber-700 min-w-[44px] min-h-[44px] -m-2 flex items-center justify-center"
                    aria-label="Cerrar aviso"
                  >
                    <X size={16} />
                  </button>
                </div>
              )}

              {ticket.imageBase64 ? (
                <div className="space-y-3">
                  <div
                    onClick={() => !isProcessing && setShowImageLightbox(true)}
                    className="relative rounded-3xl border border-gray-200 bg-gray-900/5 overflow-hidden cursor-pointer group shadow-inner"
                  >
                    <img
                      src={ticket.imageBase64}
                      alt={`Ticket de ${merchantDisplayName}`}
                      className="w-full max-h-96 object-contain mx-auto"
                    />
                    {isProcessing && (
                      <div className="absolute inset-0 bg-indigo-950/55 backdrop-blur-[2px] flex flex-col items-center justify-center gap-3 text-white p-4">
                        <RefreshCw className="animate-spin" size={32} />
                        <span className="text-xs font-black uppercase tracking-widest text-center">
                          Extrayendo productos...
                        </span>
                      </div>
                    )}
                    {!isProcessing && (
                      <div className="absolute bottom-3 right-3 bg-black/60 backdrop-blur-sm text-white px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5">
                        <Maximize2 size={12} />
                        Ampliar
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={isProcessing}
                      onClick={() => setShowCameraModal(true)}
                      className="min-h-[44px] py-3.5 px-4 rounded-2xl bg-indigo-600 text-white text-[11px] font-black uppercase tracking-widest flex items-center justify-center gap-2 shadow-md active-scale disabled:opacity-50"
                    >
                      <Camera size={18} />
                      Nueva Foto
                    </button>
                    <button
                      type="button"
                      disabled={isProcessing}
                      onClick={() => galleryInputRef.current?.click()}
                      className="min-h-[44px] py-3.5 px-4 rounded-2xl bg-indigo-50 text-indigo-700 border border-indigo-100 text-[11px] font-black uppercase tracking-widest flex items-center justify-center gap-2 active-scale disabled:opacity-50"
                    >
                      <Images size={18} />
                      De Galería
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={isProcessing}
                    onClick={() => ticket.imageBase64 && runOcrOnImage(ticket, ticket.imageBase64)}
                    className="w-full min-h-[44px] py-3 px-4 rounded-2xl bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200 text-[11px] font-black uppercase tracking-widest flex items-center justify-center gap-2 active-scale disabled:opacity-50 transition-colors"
                  >
                    <Sparkles size={16} className="text-indigo-600" />
                    Re-escanear ticket con IA
                  </button>

                  <button
                    type="button"
                    onClick={saveImageToDevice}
                    className="w-full min-h-[44px] py-3 px-4 rounded-2xl bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200 text-[11px] font-black uppercase tracking-widest flex items-center justify-center gap-2 active-scale transition-colors"
                  >
                    <Download size={16} className="text-indigo-600" />
                    Guardar foto en el dispositivo
                  </button>
                </div>
              ) : (
                <>
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragging(true);
                    }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={handleDropImage}
                    className={`rounded-3xl border-2 border-dashed p-6 sm:p-8 flex flex-col items-center justify-center text-center transition-colors shadow-inner ${
                      isDragging
                        ? 'border-indigo-500 bg-indigo-50/70'
                        : 'border-gray-200 bg-gray-50'
                    }`}
                  >
                    <div className="w-16 h-16 rounded-2xl bg-indigo-50 text-indigo-500 flex items-center justify-center mb-4">
                      <Camera size={32} />
                    </div>
                    <p className="text-sm font-bold text-gray-800 mb-1">
                      Adjunta la foto del ticket
                    </p>
                    <p className="text-xs text-gray-500 mb-6 max-w-xs leading-relaxed">
                      Escanear Ticket con IA automáticamente con la cámara o desde tu galería.
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={() => setShowCameraModal(true)}
                        className="min-h-[48px] py-4 px-5 rounded-2xl bg-indigo-600 text-white text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2.5 shadow-lg shadow-indigo-200 active-scale disabled:opacity-50"
                      >
                        <Camera size={20} />
                        Cámara en Directo
                      </button>

                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={() => galleryInputRef.current?.click()}
                        className="min-h-[48px] py-4 px-5 rounded-2xl bg-white text-indigo-700 border-2 border-indigo-100 hover:border-indigo-200 text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2.5 shadow-sm active-scale disabled:opacity-50"
                      >
                        <Images size={20} />
                        Subir de Galería
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveTab('items')}
                    className="w-full min-h-[44px] flex items-center justify-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-700 active-scale transition-colors"
                  >
                    <span>¿Sin foto? Añádelo a mano</span>
                    <ArrowRight size={15} />
                  </button>
                </>
              )}
            </div>

            <div className="bg-gray-50 p-5 rounded-2xl space-y-5 border border-gray-100 shadow-inner">
              <div className="space-y-1">
                <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block">Establecimiento</label>
                <input type="text" placeholder="Sin nombre" value={merchantInputValue} onChange={(e) => saveTicketAndSyncTotal({...ticket, merchant: e.target.value})} className="w-full bg-transparent border-b border-gray-200 py-1 font-bold text-xl text-indigo-900 focus:outline-none focus:border-indigo-500 transition-colors" />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="ticket-category-select"
                  className="text-[10px] font-black text-gray-400 uppercase tracking-widest block"
                >
                  Categoría
                </label>
                <div className="relative">
                  <select
                    id="ticket-category-select"
                    value={ticket.categoryId || ''}
                    onChange={(e) =>
                      saveTicketAndSyncTotal({
                        ...ticket,
                        categoryId: e.target.value || undefined,
                      })
                    }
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
              </div>
              <div className="grid grid-cols-2 gap-6">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block">Fecha</label>
                  <input type="date" value={ticket.date} onChange={(e) => saveTicketAndSyncTotal({...ticket, date: e.target.value})} className="block w-full min-w-0 appearance-none rounded-none bg-transparent border-0 border-b border-gray-200 py-1 pl-0 text-left font-bold text-gray-700 focus:outline-none focus:border-indigo-500 [&::-webkit-date-and-time-value]:text-left [&::-webkit-date-and-time-value]:m-0" />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block">Total Ticket (€)</label>
                  <div className="text-2xl font-black text-gray-900 py-1 tabular-nums">{formatMoney(ticket.totalAmount)}</div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'items' && (
          <div className="pb-10 animate-in fade-in duration-300">
            <div className="sticky -top-4 z-10 -mx-4 -mt-4 px-4 py-3 bg-gray-50 border-b border-gray-100 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[9px] font-black text-gray-400 uppercase tracking-widest leading-none mb-1">
                  Total cuenta
                </p>
                <div className="flex items-baseline gap-2 min-w-0">
                  <span className="text-xl font-black text-indigo-600 tabular-nums leading-none shrink-0">
                    {formatMoney(ticket.totalAmount)}
                  </span>
                  <span className="text-xs font-bold text-gray-500 truncate">
                    · {ticket.lines.length} {ticket.lines.length === 1 ? 'producto' : 'productos'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={openAddLineModal}
                className="flex items-center gap-1.5 text-[10px] font-black text-indigo-600 bg-indigo-50 px-4 py-2.5 rounded-xl active-scale shadow-sm ring-2 ring-indigo-100 shrink-0"
              >
                <Plus size={14} /> AÑADIR
              </button>
            </div>

            <div className="space-y-3 pt-3">
              {ticket.lines.map(line => (
                <div key={line.id} id={`line-${line.id}`} className="bg-white p-4 rounded-2xl border border-gray-100 shadow-sm transition-all hover:shadow-md animate-in slide-in-from-left-2">
                  <div className="mb-3"><input type="text" value={line.description} onChange={(e) => updateLine(line.id, { description: e.target.value })} className="w-full font-bold text-gray-800 text-sm outline-none border-b border-transparent focus:border-indigo-100 py-1 transition-colors" /></div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center bg-gray-50 rounded-lg px-2 py-1.5 gap-2 ring-1 ring-gray-100">
                      <QuantityInput value={line.quantity} onCommit={(q) => updateLine(line.id, { quantity: q })} />
                      <span className="text-gray-400 text-[10px] font-bold">x</span>
                      <div className="flex items-center"><PriceInput value={line.unitPrice} onChange={(v) => updateLine(line.id, { unitPrice: v })} className="w-14 bg-transparent font-black text-xs text-gray-600 outline-none text-right" /><span className="text-[10px] font-bold text-gray-400 ml-0.5">€</span></div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-black text-gray-900 text-base tabular-nums">{formatMoney(line.total)}</span>
                      <button onClick={() => discardLine(line.id)} className="text-gray-400 hover:text-red-500 p-2 active-scale transition-colors bg-gray-100 rounded-lg"><ArchiveX size={16} /></button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {ticket.discardedLines && ticket.discardedLines.length > 0 && (
              <div className="mt-12 space-y-4 pt-8 border-t-2 border-dashed border-gray-100">
                <h3 className="font-black text-gray-400 uppercase text-[10px] tracking-widest px-2">Productos Descartados</h3>
                <div className="space-y-2">
                  {ticket.discardedLines.map(line => (
                    <div key={line.id} className="bg-gray-50/50 p-4 rounded-2xl border border-gray-200 flex items-center justify-between opacity-60 grayscale scale-[0.98] transition-all hover:opacity-80">
                      <div className="flex-1 min-w-0 mr-4">
                        <p className="font-bold text-gray-500 text-xs truncate line-through italic">{line.description}</p>
                        <p className="text-[10px] text-gray-400 font-bold uppercase">{line.quantity} uds × {formatMoney(line.unitPrice)}</p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-black text-gray-400 text-sm line-through tabular-nums">{formatMoney(line.total)}</span>
                        <div className="flex items-center gap-1">
                          <button onClick={() => restoreLine(line.id)} className="bg-indigo-50 text-indigo-600 p-2 rounded-lg active-scale"><Undo2 size={16} /></button>
                          <button onClick={() => deletePermanently(line.id)} className="text-gray-300 hover:text-red-600 p-2 active-scale"><X size={16} /></button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'people' && (
          <div className="space-y-4 pb-16 animate-in fade-in duration-300">
            {needsPayer && (
              <div className="bg-amber-50 border-2 border-amber-200 p-4 rounded-3xl shadow-sm">
                <p className="text-[10px] font-black text-amber-800 uppercase tracking-widest mb-2">
                  Falta indicar quién pagó el ticket
                </p>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-semibold text-amber-900 min-w-0">
                    Elígelo tú: así los pagos de los demás se cuentan bien.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setPayerSearch('');
                      setShowPayerSheet(true);
                    }}
                    className="min-h-[44px] px-4 rounded-xl bg-amber-500 text-white text-[11px] font-black uppercase tracking-widest active-scale shrink-0"
                  >
                    Elegir
                  </button>
                </div>
              </div>
            )}

            {ticket.participants.length > 0 && paidByPerson && (
              <div className="bg-white border border-gray-200 p-4 rounded-3xl shadow-sm">
                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2.5">
                  Pagó el ticket
                </p>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="relative w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-700 font-black text-lg flex items-center justify-center shrink-0">
                      {labelOf(paidByPerson).charAt(0).toUpperCase()}
                      <span
                        aria-hidden="true"
                        className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-indigo-600 text-white flex items-center justify-center border-2 border-white"
                      >
                        <Wallet size={11} />
                      </span>
                    </div>
                    <span className="font-black text-base text-gray-900 truncate">
                      {labelOf(paidByPerson)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPayerSearch('');
                      setShowPayerSheet(true);
                    }}
                    className="min-h-[44px] px-4 rounded-xl bg-indigo-50 text-indigo-700 border border-indigo-100 text-[11px] font-black uppercase tracking-widest active-scale shrink-0"
                  >
                    Cambiar
                  </button>
                </div>
              </div>
            )}

            <div className="bg-white border border-gray-200 p-4 rounded-3xl shadow-sm">
              <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block">
                Añadir participantes
              </label>
              <ParticipantPicker
                participants={ticket.participants}
                onAddFree={addLocalParticipant}
                onAddFriend={addFriendParticipant}
              />
            </div>

            <div className="bg-white border border-gray-200 p-5 rounded-3xl shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Users size={18} className="text-indigo-600" />
                  <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">
                    Participantes · {ticket.participants.length}
                  </span>
                </div>
              </div>

              {ticket.participants.length === 0 ? (
                <p className="text-xs font-semibold text-gray-400 py-2">
                  Añade nombres o amigos de la app para empezar a repartir este ticket.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {ticket.participants.map(p => {
                    const isPayer = paidByPerson?.id === p.id;
                    const initial = (labelOf(p)[0] || '?').toUpperCase();
                    return (
                      <div
                        key={p.id}
                        className={`min-h-[44px] max-w-full inline-flex items-center gap-2 pl-2 pr-1 py-1 border rounded-2xl text-sm font-bold ${
                          isPayer
                            ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                            : p.userId
                            ? 'bg-indigo-50 border-indigo-100 text-indigo-700'
                            : 'bg-gray-100 border-gray-200 text-gray-700'
                        }`}
                      >
                        <span
                          className={`w-7 h-7 rounded-full text-xs font-black flex items-center justify-center shrink-0 ${
                            isPayer
                              ? 'bg-white/20 text-white'
                              : p.userId
                              ? 'bg-indigo-100 text-indigo-700'
                              : 'bg-gray-200 text-gray-700'
                          }`}
                        >
                          {initial}
                        </span>
                        {isPayer ? (
                          <Wallet size={14} className="shrink-0" aria-label="Pagó el ticket" />
                        ) : (
                          p.userId && (
                            <UserRound size={14} className="shrink-0" aria-label="Amigo de la app" />
                          )
                        )}
                        <button
                          type="button"
                          onClick={() => setChangingPersonId(p.id)}
                          aria-label={`Cambiar a ${labelOf(p)} por otra persona`}
                          className="truncate min-w-0 max-w-[160px] min-h-[44px] text-left font-bold active-scale"
                        >
                          {labelOf(p)}
                        </button>
                        <button
                          type="button"
                          onClick={() => removeLocalParticipant(p.id)}
                          aria-label={`Quitar a ${labelOf(p)}`}
                          className={`min-w-[44px] min-h-[44px] -my-1 -mr-1 flex items-center justify-center rounded-xl active-scale shrink-0 transition-colors ${
                            isPayer
                              ? 'text-white/80 hover:text-white'
                              : 'text-gray-400 hover:text-red-500'
                          }`}
                        >
                          <X size={15} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {ticket.participants.length > 0 && (
                <p className="text-[11px] font-semibold text-gray-400">
                  Toca un nombre para cambiarlo por otra persona o vincularlo con un amigo de la app: sus productos se mantienen.
                </p>
              )}
              {ticket.participants.some(p => p.userId) && (
                <p className="text-[11px] font-semibold text-gray-400">
                  Las personas con icono son amigos de la app: verán este ticket cuando tenga productos.
                </p>
              )}
            </div>

            {(ticket.participants.length > 0 || ticket.lines.length > 0) && (
              <TicketSharePanel
                ticketId={ticket.id}
                participants={ticket.participants}
                labelOf={labelOf}
                onUnlinkFriend={unlinkFriendParticipant}
              />
            )}
          </div>
        )}

        {activeTab === 'split' && (
          <div className="pb-20 animate-in fade-in duration-300">
             {ticket.participants.length === 0 ? (
               <div className="text-center py-20 bg-gray-50 rounded-3xl border-2 border-dashed border-gray-200 m-4">
                 <UserPlus size={48} className="mx-auto text-gray-300 mb-4" />
                 <p className="text-gray-500 font-bold px-8">Añade participantes en Personas para repartir.</p>
                 <button onClick={() => setActiveTab('people')} className="min-h-[44px] bg-indigo-600 text-white font-black text-[10px] px-8 py-4 rounded-full mt-6 active-scale uppercase tracking-widest shadow-lg">Añadir Personas</button>
               </div>
             ) : (() => {
               const activePerson =
                 ticket.participants.find(p => p.id === selectedPersonId) ||
                 ticket.participants[0];

               const effectiveFilter =
                 splitMode === 'by-product' && splitFilter === 'person' ? 'all' : splitFilter;

               const visibleLines =
                 splitMode === 'by-product'
                   ? effectiveFilter === 'pending'
                     ? ticket.lines.filter(line => {
                         const assigned = line.assignments.reduce(
                           (s, a) => (a.personIds.length > 0 ? s + a.units : s),
                           0
                         );
                         return line.quantity - assigned > 0.001;
                       })
                     : ticket.lines
                   : ticket.lines.filter(line => {
                       if (effectiveFilter === 'all') return true;
                       if (retainedLineIds.includes(line.id)) return true;
                       if (effectiveFilter === 'pending') {
                         const assigned = line.assignments.reduce(
                           (s, a) => (a.personIds.length > 0 ? s + a.units : s),
                           0
                         );
                         return line.quantity - assigned > 0.001;
                       }
                       return line.assignments.some(
                         a => a.units > 0 && a.personIds.includes(activePerson.id)
                       );
                     });

               return (
                 <>
                   {/* Cabecera fija: conmutador, selector de persona (modo persona) y chips de filtro */}
                   <div className="sticky -top-4 z-10 -mx-4 -mt-4 px-4 py-3 bg-gray-50 border-b border-gray-100 space-y-2.5">
                     {/* Fila: conmutador Por producto | Por persona y, en modo persona, el selector de persona al lado */}
                     <div className="relative flex items-stretch gap-2" ref={personPickerRef}>
                       <div
                         className={`grid grid-cols-2 gap-1 p-1 bg-gray-200 rounded-2xl ${
                           splitMode === 'by-person' ? 'shrink-0' : 'flex-1'
                         }`}
                       >
                         <button
                           type="button"
                           onClick={() => handleChangeSplitMode('by-product')}
                           className={`min-h-[44px] px-2.5 sm:px-3 rounded-xl text-[11px] font-black whitespace-nowrap normal-case sm:uppercase tracking-normal sm:tracking-wider transition-all ${
                             splitMode === 'by-product'
                               ? 'bg-white text-indigo-600 shadow-sm'
                               : 'text-gray-500 hover:text-gray-700'
                           }`}
                         >
                           Por producto
                         </button>
                         <button
                           type="button"
                           onClick={() => handleChangeSplitMode('by-person')}
                           className={`min-h-[44px] px-2.5 sm:px-3 rounded-xl text-[11px] font-black whitespace-nowrap normal-case sm:uppercase tracking-normal sm:tracking-wider transition-all ${
                             splitMode === 'by-person'
                               ? 'bg-white text-indigo-600 shadow-sm'
                               : 'text-gray-500 hover:text-gray-700'
                           }`}
                         >
                           Por persona
                         </button>
                       </div>

                       {splitMode === 'by-person' && (
                         <button
                           type="button"
                           aria-expanded={isPersonPickerOpen}
                           aria-label={`Persona seleccionada: ${labelOf(activePerson)}, ${formatMoney(userTotals[activePerson.id] || 0)}`}
                           onClick={() => setIsPersonPickerOpen(prev => !prev)}
                           className="flex-1 min-w-0 min-h-[52px] px-3 rounded-2xl bg-white border border-gray-200 hover:border-indigo-200 shadow-sm flex items-center justify-between gap-2 active-scale transition-colors"
                         >
                           <div className="flex items-center gap-2.5 min-w-0">
                             <div className="hidden sm:flex w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 font-black text-sm items-center justify-center shrink-0">
                               {labelOf(activePerson).charAt(0).toUpperCase()}
                             </div>
                             <span className="font-black text-sm text-gray-900 truncate">
                               {labelOf(activePerson)}
                             </span>
                           </div>
                           <div className="flex items-center gap-1.5 shrink-0">
                             <span className="text-sm sm:text-base font-black text-indigo-600 tabular-nums">
                               {formatMoney(userTotals[activePerson.id] || 0)}
                             </span>
                             <ChevronDown
                               size={16}
                               className={`text-gray-400 transition-transform duration-200 ${
                                 isPersonPickerOpen ? 'rotate-180 text-indigo-600' : ''
                               }`}
                             />
                           </div>
                         </button>
                       )}

                       {splitMode === 'by-person' && isPersonPickerOpen && (
                         <div className="absolute left-0 right-0 top-full mt-2 z-30 bg-white border border-gray-200 rounded-2xl shadow-xl p-2.5 max-h-[45dvh] overflow-y-auto">
                           <div className="grid grid-cols-2 gap-2">
                             {ticket.participants.map(p => {
                               const isSelected = p.id === activePerson.id;
                               return (
                                 <button
                                   key={p.id}
                                   type="button"
                                   onClick={() => handleSelectPerson(p.id)}
                                   className={`min-h-[44px] px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-1.5 transition-all active-scale ${
                                     isSelected
                                       ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                                       : 'bg-gray-50 border-gray-100 text-gray-800 hover:border-indigo-200'
                                   }`}
                                 >
                                   <span className="text-xs font-bold truncate min-w-0">
                                     {labelOf(p)}
                                   </span>
                                   <span
                                     className={`text-xs font-black tabular-nums shrink-0 ${
                                       isSelected ? 'text-white' : 'text-indigo-600'
                                     }`}
                                   >
                                     {formatMoney(userTotals[p.id] || 0)}
                                   </span>
                                 </button>
                               );
                             })}
                           </div>
                         </div>
                       )}
                     </div>

                     {/* Chips de filtro */}
                     <div className="flex flex-wrap gap-2">
                       <button
                         type="button"
                         onClick={() => handleChangeSplitFilter('all')}
                         className={`min-h-[44px] px-4 py-2 rounded-full text-[11px] font-black border transition-all ${
                           effectiveFilter === 'all'
                             ? 'bg-indigo-600 text-white border-indigo-600'
                             : 'bg-white text-gray-500 border-gray-200'
                         }`}
                       >
                         Todos
                       </button>
                       <button
                         type="button"
                         onClick={() => handleChangeSplitFilter('pending')}
                         className={`min-h-[44px] px-4 py-2 rounded-full text-[11px] font-black border transition-all ${
                           effectiveFilter === 'pending'
                             ? 'bg-indigo-600 text-white border-indigo-600'
                             : 'bg-white text-gray-500 border-gray-200'
                         }`}
                       >
                         Pendientes {pendingCount > 0 && `(${pendingCount})`}
                       </button>
                       {splitMode === 'by-person' && (
                         <button
                           type="button"
                           onClick={() => handleChangeSplitFilter('person')}
                           className={`min-h-[44px] max-w-[160px] px-4 py-2 rounded-full text-[11px] font-black border transition-all inline-flex items-center ${
                             effectiveFilter === 'person'
                               ? 'bg-indigo-600 text-white border-indigo-600'
                               : 'bg-white text-gray-500 border-gray-200'
                           }`}
                         >
                           <span className="truncate">De {labelOf(activePerson)}</span>
                         </button>
                       )}
                     </div>
                   </div>

                   {/* Lista de productos */}
                   {splitMode === 'by-product' ? (
                     <div className="space-y-4 pt-4">
                       {visibleLines.length === 0 && (
                         <div className="text-center py-16 text-gray-400 font-bold text-sm">Todo repartido</div>
                       )}
                       {visibleLines.map(line => {
                         const unitsAssignedToPeople = line.assignments.reduce((sum, a) => a.personIds.length > 0 ? sum + a.units : sum, 0);
                         const pendingUnitsRaw = Math.max(0, line.quantity - unitsAssignedToPeople);
                         const pendingUnits = Number(pendingUnitsRaw.toFixed(2));
                         const isFullyAssigned = pendingUnitsRaw <= 0.001;
                         const totalUnitsInAllGroups = line.assignments.reduce((sum, a) => sum + a.units, 0);
                         const isCollapsed = (collapsedMap['*'] ?? []).includes(line.id);
                         const repartidas = Number(unitsAssignedToPeople.toFixed(2));
                         return (
                           <div key={line.id} className="bg-white border border-gray-100 rounded-3xl shadow-sm overflow-hidden transition-all">
                             <button
                               type="button"
                               aria-expanded={!isCollapsed}
                               aria-label={`${isCollapsed ? 'Desplegar' : 'Contraer'} ${line.description}`}
                               onClick={() => toggleCollapsedLine('*', line.id)}
                               className={`block w-full text-left text-white transition-colors duration-500 ${
                                 isFullyAssigned ? 'bg-green-600' : 'bg-indigo-900'
                               }`}
                             >
                               <div className="pl-4 pr-2 pt-2.5 pb-2 flex justify-between items-center gap-2">
                                 <div className="min-w-0 flex-1">
                                   <h4 className="font-black text-xs uppercase truncate">{line.description}</h4>
                                   <p className="text-[11px] opacity-80 font-bold tabular-nums">
                                     {line.quantity} uds × {formatMoney(line.unitPrice)}/ud
                                   </p>
                                 </div>
                                 <div
                                   className={`px-3.5 py-1.5 rounded-full text-[10px] font-black tracking-widest shadow-inner flex items-center justify-center shrink-0 ${
                                     isFullyAssigned ? 'bg-white/20' : 'bg-amber-500 animate-pulse'
                                   }`}
                                 >
                                   {isFullyAssigned ? <Check size={16} strokeWidth={3} /> : `${pendingUnits} PEND.`}
                                 </div>
                                 <span className="w-11 h-11 flex items-center justify-center shrink-0" aria-hidden="true">
                                   {isCollapsed ? <ChevronDown size={22} strokeWidth={2.4} /> : <ChevronUp size={22} strokeWidth={2.4} />}
                                 </span>
                               </div>
                               <div
                                 className={`px-4 py-2.5 flex items-center justify-between gap-3 transition-colors duration-500 ${
                                   isFullyAssigned ? 'bg-green-100 text-green-950' : 'bg-indigo-100 text-indigo-950'
                                 }`}
                               >
                                 <div className="min-w-0 flex-1">
                                   <span
                                     className={`block text-[10px] font-black uppercase tracking-widest truncate ${
                                       isFullyAssigned ? 'text-green-800' : 'text-indigo-800'
                                     }`}
                                   >
                                     Repartido
                                   </span>
                                   <span className="block text-sm font-bold tabular-nums break-words">
                                     {repartidas} de {line.quantity} uds
                                   </span>
                                 </div>
                                 <span className="text-[22px] leading-none font-black tabular-nums shrink-0">
                                   {formatMoney(line.total)}
                                 </span>
                               </div>
                             </button>

                             {!isCollapsed && (
                               <div className="p-3 space-y-3 bg-gray-50">
                                 {line.assignments.map(asgn => {
                                   const n = asgn.personIds.length;
                                   const perPerson = n > 0 ? (asgn.units * line.unitPrice) / n : 0;
                                   const isGroup = n > 1;
                                   return (
                                     <div
                                       key={asgn.id}
                                       className={`p-3 border border-l-4 rounded-2xl shadow-sm space-y-3 ${
                                         n === 0
                                           ? 'bg-amber-50 border-amber-200 border-l-amber-500'
                                           : isGroup
                                           ? 'bg-violet-50 border-violet-200 border-l-violet-600'
                                           : 'bg-white border-gray-100 border-l-indigo-600'
                                       }`}
                                     >
                                       <div className="flex items-center justify-between gap-2">
                                         <div className="flex items-center gap-2.5 min-w-0">
                                           {isGroup ? (
                                             <Users size={18} className="text-violet-700 shrink-0" aria-hidden="true" />
                                           ) : (
                                             <User size={18} className="text-indigo-700 shrink-0" aria-hidden="true" />
                                           )}
                                           <div className="min-w-0">
                                             <span className="block text-[13px] font-black text-gray-900">
                                               {n === 0 ? 'Sin asignar' : isGroup ? 'Compartida' : 'Entera'}
                                             </span>
                                             <span className="block text-[10px] font-black text-gray-500 uppercase tracking-widest">Unidades</span>
                                           </div>
                                         </div>
                                         <div className="flex items-center gap-1 shrink-0">
                                           <UnitsStepper
                                             value={asgn.units}
                                             canIncrease={totalUnitsInAllGroups < line.quantity - 0.001}
                                             onChange={(v) => updateAssignment(line.id, asgn.id, { units: v })}
                                           />
                                           <button
                                             type="button"
                                             aria-label="Eliminar este reparto"
                                             onClick={() => deleteAssignment(line.id, asgn.id)}
                                             className="w-11 h-11 text-gray-400 hover:text-red-500 flex items-center justify-center active-scale transition-colors rounded-xl"
                                           >
                                             <Trash2 size={18} />
                                           </button>
                                         </div>
                                       </div>
                                       <div className="flex flex-wrap gap-2">
                                         {ticket.participants.map(p => {
                                           const isSelected = asgn.personIds.includes(p.id);
                                           return (
                                             <button
                                               key={p.id}
                                               type="button"
                                               aria-pressed={isSelected}
                                               onClick={() => {
                                                 const newPids = isSelected ? asgn.personIds.filter(id => id !== p.id) : [...asgn.personIds, p.id];
                                                 updateAssignment(line.id, asgn.id, { personIds: newPids });
                                               }}
                                               className={`min-h-[40px] px-4 py-2 rounded-xl text-[11px] font-black border transition-all ${
                                                 isSelected ? 'bg-indigo-600 border-indigo-600 text-white shadow-md' : 'bg-white border-gray-200 text-gray-500'
                                               }`}
                                             >
                                               {labelOf(p)}
                                             </button>
                                           );
                                         })}
                                       </div>
                                       <p className="text-[11px] leading-snug tabular-nums font-bold text-gray-600">
                                         {n === 0 ? (
                                           'Elige a quién se la asignas'
                                         ) : (
                                           <>
                                             <span className="whitespace-nowrap">{asgn.units === 1 ? '1 ud' : `${Number(asgn.units.toFixed(2))} uds`}</span>
                                             {' · '}
                                             <span className="whitespace-nowrap">{withUnitsSuffix(fractionTerm(asgn.units, n))}/pers.</span>
                                             {' · '}
                                             <span className="whitespace-nowrap">{formatMoney(perPerson)}/pers.</span>
                                           </>
                                         )}
                                       </p>
                                     </div>
                                   );
                                 })}
                                 {totalUnitsInAllGroups < line.quantity - 0.001 && (
                                   <button
                                     type="button"
                                     onClick={() => addAssignment(line.id)}
                                     className="w-full min-h-[44px] border-[1.5px] border-dashed border-indigo-300 bg-white rounded-2xl py-3 text-[11px] font-black text-indigo-600 uppercase tracking-wide active-scale"
                                   >
                                     + Añadir reparto
                                   </button>
                                 )}
                               </div>
                             )}
                           </div>
                         );
                       })}
                     </div>
                   ) : (
                     <div className="space-y-4 pt-4">
                       {visibleLines.length === 0 && (
                         <div className="text-center py-16 text-gray-400 font-bold text-sm">
                           {effectiveFilter === 'pending'
                             ? 'Todo repartido'
                             : effectiveFilter === 'person'
                             ? `${labelOf(activePerson)} no tiene productos asignados`
                             : 'No hay productos en este ticket'}
                         </div>
                       )}
                       {visibleLines.map(line => {
                         const unitsAssignedToPeople = line.assignments.reduce(
                           (sum, a) => (a.personIds.length > 0 ? sum + a.units : sum),
                           0
                         );
                         const pendingUnitsRaw = Math.max(0, line.quantity - unitsAssignedToPeople);
                         const pendingUnits = Number(pendingUnitsRaw.toFixed(2));
                         const isFullyAssigned = pendingUnitsRaw <= 0.001;
                         const totalUnitsInAllGroups = line.assignments.reduce(
                           (sum, a) => sum + a.units,
                           0
                         );

                         const wholeUnits = line.assignments.reduce(
                           (sum, a) =>
                             a.personIds.length === 1 &&
                             a.personIds[0] === activePerson.id &&
                             a.units > 0
                               ? sum + a.units
                               : sum,
                           0
                         );

                         const sharedGroups = line.assignments.filter(
                           a =>
                             a.personIds.length > 1 &&
                             a.personIds.includes(activePerson.id) &&
                             a.units > 0
                         );

                         const joinableGroupsCount = line.assignments.filter(
                           a =>
                             a.personIds.length > 0 &&
                             !a.personIds.includes(activePerson.id) &&
                             a.units > 0
                         ).length;

                         const quantityTerms: string[] = [];
                         if (wholeUnits > 0.001) {
                           quantityTerms.push(
                             Number.isInteger(wholeUnits)
                               ? String(wholeUnits)
                               : String(Number(wholeUnits.toFixed(2))).replace('.', ',')
                           );
                         }
                         sharedGroups.forEach(asgn => {
                           quantityTerms.push(fractionTerm(asgn.units, asgn.personIds.length));
                         });
                         const carriesText =
                           quantityTerms.length > 0
                             ? withUnitsSuffix(quantityTerms.join(' + '))
                             : 'Sin unidades';

                         const personLineAmount = line.assignments.reduce((sum, a) => {
                           if (a.units <= 0 || !a.personIds.includes(activePerson.id)) return sum;
                           return sum + (a.units * line.unitPrice) / a.personIds.length;
                         }, 0);

                         const remainingToGroup = Math.max(0, line.quantity - totalUnitsInAllGroups);
                         const canAddWholeUnit = pendingUnitsRaw >= 1 - 0.001;
                         const canRemoveWholeUnit = wholeUnits > 0.001;
                         const canShare = joinableGroupsCount > 0 || remainingToGroup > 0.001;
                         const personName = labelOf(activePerson);
                         const isCollapsed = (collapsedMap[activePerson.id] ?? []).includes(line.id);

                         return (
                           <div
                             key={line.id}
                             className="bg-white border border-gray-100 rounded-3xl shadow-sm overflow-hidden transition-all"
                           >
                             {/* Cabecera: producto, unidades x precio y, debajo, la parte de la persona */}
                             <button
                               type="button"
                               aria-expanded={!isCollapsed}
                               aria-label={`${isCollapsed ? 'Desplegar' : 'Contraer'} ${line.description}`}
                               onClick={() => toggleCollapsedLine(activePerson.id, line.id)}
                               className={`block w-full text-left text-white transition-colors duration-500 ${
                                 isFullyAssigned ? 'bg-green-600' : 'bg-indigo-900'
                               }`}
                             >
                               <div className="pl-4 pr-2 pt-2.5 pb-2 flex justify-between items-center gap-2">
                                 <div className="min-w-0 flex-1">
                                   <h4 className="font-black text-xs uppercase truncate">
                                     {line.description}
                                   </h4>
                                   <p className="text-[11px] opacity-80 font-bold tabular-nums">
                                     {line.quantity} uds × {formatMoney(line.unitPrice)}/ud
                                   </p>
                                 </div>
                                 <div
                                   className={`px-3.5 py-1.5 rounded-full text-[10px] font-black tracking-widest shadow-inner flex items-center justify-center shrink-0 ${
                                     isFullyAssigned ? 'bg-white/20' : 'bg-amber-500 animate-pulse'
                                   }`}
                                 >
                                   {isFullyAssigned ? (
                                     <Check size={16} strokeWidth={3} />
                                   ) : (
                                     `${pendingUnits} PEND.`
                                   )}
                                 </div>
                                 <span className="w-11 h-11 flex items-center justify-center shrink-0" aria-hidden="true">
                                   {isCollapsed ? <ChevronDown size={22} strokeWidth={2.4} /> : <ChevronUp size={22} strokeWidth={2.4} />}
                                 </span>
                               </div>
                               <div
                                 className={`px-4 py-2.5 flex items-center justify-between gap-3 transition-colors duration-500 ${
                                   isFullyAssigned ? 'bg-green-100 text-green-950' : 'bg-indigo-100 text-indigo-950'
                                 }`}
                               >
                                 <div className="min-w-0 flex-1">
                                   <span
                                     className={`block text-[10px] font-black uppercase tracking-widest truncate ${
                                       isFullyAssigned ? 'text-green-800' : 'text-indigo-800'
                                     }`}
                                   >
                                     Parte de {personName}
                                   </span>
                                   <span className="block text-sm font-bold tabular-nums break-words">
                                     {carriesText}
                                   </span>
                                 </div>
                                 <span className="text-[22px] leading-none font-black tabular-nums shrink-0">
                                   {formatMoney(personLineAmount)}
                                 </span>
                               </div>
                             </button>

                             {!isCollapsed && (
                             <>
                             {/* Bloque 1: unidades enteras, solo para esta persona */}
                             <div className="flex items-center justify-between gap-2 pl-4 pr-2.5 py-2 border-l-4 border-indigo-600 bg-white">
                               <div className="flex items-center gap-2.5 min-w-0 text-indigo-700">
                                 <User size={20} className="shrink-0" aria-hidden="true" />
                                 <div className="min-w-0">
                                   <span className="block text-[13px] font-black text-indigo-950">Enteras</span>
                                   <span className="block text-xs text-gray-600 truncate">
                                     Solo para {personName}
                                   </span>
                                 </div>
                               </div>
                               <div className="flex items-center gap-0.5 shrink-0">
                                 <button
                                   type="button"
                                   aria-label={`Quitar una unidad entera de ${line.description}`}
                                   disabled={!canRemoveWholeUnit}
                                   onClick={() => removePersonWholeUnit(line.id, activePerson.id)}
                                   className="w-11 h-11 rounded-full border-[1.5px] border-indigo-600 bg-white text-indigo-700 flex items-center justify-center active-scale disabled:opacity-30 transition-opacity"
                                 >
                                   <Minus size={18} strokeWidth={2.6} />
                                 </button>
                                 <span className="min-w-[1.75rem] text-center font-black text-xl text-gray-900 tabular-nums">
                                   {Number.isInteger(wholeUnits)
                                     ? wholeUnits
                                     : Number(wholeUnits.toFixed(2))}
                                 </span>
                                 <button
                                   type="button"
                                   aria-label={`Añadir una unidad entera de ${line.description}`}
                                   disabled={!canAddWholeUnit}
                                   onClick={() => addPersonWholeUnit(line.id, activePerson.id)}
                                   className="w-11 h-11 rounded-full border-[1.5px] border-indigo-600 bg-white text-indigo-700 flex items-center justify-center active-scale disabled:opacity-30 transition-opacity"
                                 >
                                   <Plus size={18} strokeWidth={2.6} />
                                 </button>
                               </div>
                             </div>

                             <div className="h-px bg-gray-200" />

                             {/* Bloque 2: unidades compartidas con otras personas */}
                             <div className="pl-4 pr-3 py-3 border-l-4 border-violet-600 bg-violet-50 space-y-2">
                               <div className="flex items-center gap-2 text-violet-800">
                                 <Users size={18} className="shrink-0" aria-hidden="true" />
                                 <span className="text-[13px] font-black text-violet-950">Compartidas</span>
                                 <span className="text-xs text-violet-800">con otras personas</span>
                               </div>

                               {sharedGroups.map(asgn => {
                                 const others = ticket.participants.filter(
                                   p => asgn.personIds.includes(p.id) && p.id !== activePerson.id
                                 );
                                 const otherNames = others.map(p => labelOf(p));
                                 const perPerson = (asgn.units * line.unitPrice) / asgn.personIds.length;
                                 return (
                                   <div
                                     key={asgn.id}
                                     className="flex items-center gap-2.5 pl-3 pr-1 min-h-[56px] bg-white border border-violet-200 rounded-xl"
                                   >
                                     <GroupAvatars names={otherNames} />
                                     <div className="min-w-0 flex-1">
                                       <span className="block text-[13px] font-bold text-violet-950 truncate">
                                         {summarizeNames(otherNames)}
                                       </span>
                                       <p className="text-[11px] leading-snug text-violet-800 tabular-nums">
                                         <span className="whitespace-nowrap">
                                           {asgn.units === 1 ? '1 ud' : `${Number(asgn.units.toFixed(2))} uds`}
                                         </span>
                                         {' · '}
                                         <span className="whitespace-nowrap">
                                           {withUnitsSuffix(fractionTerm(asgn.units, asgn.personIds.length))}/pers.
                                         </span>
                                         {' · '}
                                         <span className="whitespace-nowrap">{formatMoney(perPerson)}/pers.</span>
                                       </p>
                                     </div>
                                     <button
                                       type="button"
                                       aria-label={`Editar el reparto compartido ${summarizeNames(otherNames)}`}
                                       onClick={() => {
                                         setConfirmDeleteGroup(false);
                                         setEditGroup({ lineId: line.id, asgnId: asgn.id });
                                       }}
                                       className="w-11 h-11 rounded-xl text-violet-700 flex items-center justify-center active-scale shrink-0"
                                     >
                                       <Pencil size={16} />
                                     </button>
                                   </div>
                                 );
                               })}

                               {canShare ? (
                                 <button
                                   type="button"
                                   aria-label={
                                     joinableGroupsCount > 0
                                       ? `Compartir una unidad de ${line.description} (${joinableGroupsCount} ${
                                           joinableGroupsCount === 1 ? 'reparto disponible' : 'repartos disponibles'
                                         } para unirse)`
                                       : `Compartir una unidad de ${line.description}`
                                   }
                                   onClick={() => {
                                     setNewGroupDraft(
                                       remainingToGroup > 0.001
                                         ? {
                                             lineId: line.id,
                                             units:
                                               remainingToGroup >= 1
                                                 ? 1
                                                 : Number(remainingToGroup.toFixed(2)),
                                             personIds: [activePerson.id],
                                           }
                                         : null
                                     );
                                     setExpandedShareLineId(line.id);
                                   }}
                                   className="w-full min-h-[44px] rounded-xl border-[1.5px] border-dashed border-violet-400 bg-white text-violet-800 text-xs font-black flex items-center justify-center gap-1.5 active-scale"
                                 >
                                   <Plus size={14} strokeWidth={2.6} />
                                   Compartir una unidad
                                   {joinableGroupsCount > 0 && (
                                     <span className="ml-1 px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] leading-none tabular-nums">
                                       +{joinableGroupsCount}
                                     </span>
                                   )}
                                 </button>
                               ) : (
                                 sharedGroups.length === 0 && (
                                   <p className="text-xs text-violet-800 py-1">
                                     No quedan unidades libres para compartir.
                                   </p>
                                 )
                               )}
                             </div>
                             </>
                             )}
                           </div>
                         );
                       })}
                       {/* Hoja: compartir una unidad (unirse a un reparto o crear uno nuevo) */}
                       {(() => {
                         const sheetLine = expandedShareLineId
                           ? ticket.lines.find(l => l.id === expandedShareLineId)
                           : null;
                         if (!sheetLine) return null;
                         const used = sheetLine.assignments.reduce((s, a) => s + a.units, 0);
                         const remaining = Math.max(0, sheetLine.quantity - used);
                         const joinable = sheetLine.assignments.filter(
                           a =>
                             a.personIds.length > 0 &&
                             !a.personIds.includes(activePerson.id) &&
                             a.units > 0
                         );
                         const draft =
                           newGroupDraft && newGroupDraft.lineId === sheetLine.id ? newGroupDraft : null;
                         const draftOthers = draft
                           ? draft.personIds.filter(id => id !== activePerson.id)
                           : [];
                         const otherPeople = ticket.participants.filter(p => p.id !== activePerson.id);
                         const closeShare = () => {
                           setExpandedShareLineId(null);
                           setNewGroupDraft(null);
                         };
                         const personName = labelOf(activePerson);
                         return (
                           <BottomSheet
                             onClose={closeShare}
                             ariaLabel={`Compartir una unidad de ${sheetLine.description}`}
                             header={
                               <div className="px-5 pt-3 pb-1 flex items-start justify-between gap-3">
                                 <div className="min-w-0">
                                   <h3 className="text-lg font-black text-gray-900">Compartir una unidad</h3>
                                   <p className="text-sm text-gray-600 truncate">
                                     {sheetLine.description} · {formatMoney(sheetLine.unitPrice)}/ud
                                   </p>
                                 </div>
                                 <button
                                   type="button"
                                   aria-label="Cerrar"
                                   onClick={closeShare}
                                   className="w-11 h-11 -mr-2 flex items-center justify-center text-gray-500 active-scale shrink-0"
                                 >
                                   <X size={20} />
                                 </button>
                               </div>
                             }
                             footer={
                               <div className="flex gap-3 px-5 pt-3">
                                 <button
                                   type="button"
                                   onClick={closeShare}
                                   className="flex-1 min-h-[52px] rounded-2xl bg-gray-100 text-gray-700 text-sm font-black active-scale"
                                 >
                                   {draft ? 'Cancelar' : 'Cerrar'}
                                 </button>
                                 {draft && (
                                   <button
                                     type="button"
                                     disabled={draftOthers.length === 0}
                                     onClick={() => {
                                       createSharedGroupFromDraft(activePerson.id);
                                       setExpandedShareLineId(null);
                                     }}
                                     className="flex-[1.4] min-h-[52px] rounded-2xl bg-indigo-600 text-white text-sm font-black active-scale disabled:opacity-40"
                                   >
                                     Compartir
                                   </button>
                                 )}
                               </div>
                             }
                           >
                             <div className="px-5 pt-3 pb-2 space-y-5">
                               {joinable.length > 0 && (
                                 <section className="space-y-2">
                                   <h4 className="text-[11px] font-black uppercase tracking-widest text-gray-600">
                                     Unirte a una ya compartida
                                   </h4>
                                   {joinable.map(asgn => {
                                     const names = ticket.participants
                                       .filter(p => asgn.personIds.includes(p.id))
                                       .map(p => labelOf(p));
                                     return (
                                       <div
                                         key={asgn.id}
                                         className="flex items-center gap-2 pl-3.5 pr-2 py-2 bg-violet-50 border border-violet-200 rounded-2xl"
                                       >
                                         <div className="min-w-0 flex-1">
                                           <span className="block text-sm font-bold text-violet-950 truncate">
                                             {summarizeNames(names, 28)}
                                           </span>
                                           <span className="block text-xs text-violet-800 tabular-nums">
                                             {personName} pasaría a{' '}
                                             {withUnitsSuffix(fractionTerm(asgn.units, asgn.personIds.length + 1))}
                                           </span>
                                         </div>
                                         <button
                                           type="button"
                                           onClick={() => {
                                             retainLineOnFilter(sheetLine.id);
                                             updateAssignment(sheetLine.id, asgn.id, {
                                               personIds: [...asgn.personIds, activePerson.id],
                                             });
                                             closeShare();
                                           }}
                                           className="min-h-[44px] px-4 rounded-xl bg-violet-600 text-white text-xs font-black active-scale shrink-0"
                                         >
                                           Unirme
                                         </button>
                                       </div>
                                     );
                                   })}
                                 </section>
                               )}

                               {draft ? (
                                 <section className="space-y-2">
                                   <h4 className="text-[11px] font-black uppercase tracking-widest text-gray-600">
                                     {joinable.length > 0 ? 'O crear una nueva contigo' : 'Crear una nueva contigo'}
                                   </h4>
                                   {remaining >= 1 && (
                                     <div className="flex items-center justify-between gap-3 px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-2xl">
                                       <span className="text-sm font-bold text-gray-800">
                                         Unidades a compartir
                                       </span>
                                       <UnitsStepper
                                         value={draft.units}
                                         canIncrease={draft.units < remaining - 0.001}
                                         onChange={v => setNewGroupDraft({ ...draft, units: v })}
                                       />
                                     </div>
                                   )}
                                   {otherPeople.length === 0 && (
                                     <p className="text-sm text-gray-600">
                                       No hay más personas en el ticket. Añádelas en la pestaña Personas.
                                     </p>
                                   )}
                                   {otherPeople.map(p => (
                                     <PersonCheckRow
                                       key={p.id}
                                       name={labelOf(p)}
                                       checked={draft.personIds.includes(p.id)}
                                       onToggle={() =>
                                         setNewGroupDraft({
                                           ...draft,
                                           personIds: draft.personIds.includes(p.id)
                                             ? draft.personIds.filter(id => id !== p.id)
                                             : [...draft.personIds, p.id],
                                         })
                                       }
                                     />
                                   ))}
                                   <div className="flex items-center justify-between gap-3 px-3.5 py-3 rounded-2xl bg-indigo-50 text-indigo-950">
                                     <span className="text-sm leading-snug">
                                       {draftOthers.length === 0
                                         ? 'Elige con quién la compartes'
                                         : `${draft.units} ${draft.units === 1 ? 'ud' : 'uds'} entre ${
                                             draftOthers.length + 1
                                           } personas`}
                                       {draftOthers.length > 0 && (
                                         <>
                                           <br />
                                           <b>
                                             {withUnitsSuffix(fractionTerm(draft.units, draftOthers.length + 1))} cada una
                                           </b>
                                         </>
                                       )}
                                     </span>
                                     {draftOthers.length > 0 && (
                                       <b className="text-xl tabular-nums shrink-0">
                                         {formatMoney(
                                           (draft.units * sheetLine.unitPrice) / (draftOthers.length + 1)
                                         )}
                                       </b>
                                     )}
                                   </div>
                                 </section>
                               ) : (
                                 joinable.length === 0 && (
                                   <p className="text-sm text-gray-600">
                                     No quedan unidades libres para compartir.
                                   </p>
                                 )
                               )}
                             </div>
                           </BottomSheet>
                         );
                       })()}

                       {/* Hoja: editar, salir o eliminar un reparto compartido */}
                       {(() => {
                         const editLine = editGroup
                           ? ticket.lines.find(l => l.id === editGroup.lineId)
                           : null;
                         const editAsgn = editLine?.assignments.find(a => a.id === editGroup?.asgnId);
                         if (!editGroup || !editLine || !editAsgn) return null;
                         const used = editLine.assignments.reduce((s, a) => s + a.units, 0);
                         const isMember = editAsgn.personIds.includes(activePerson.id);
                         const closeEdit = () => {
                           setEditGroup(null);
                           setConfirmDeleteGroup(false);
                         };
                         const count = editAsgn.personIds.length;
                         return (
                           <BottomSheet
                             onClose={closeEdit}
                             ariaLabel="Editar reparto compartido"
                             header={
                               <div className="px-5 pt-3 pb-1 flex items-start justify-between gap-3">
                                 <div className="min-w-0">
                                   <h3 className="text-lg font-black text-gray-900">
                                     Editar unidad compartida
                                   </h3>
                                   <p className="text-sm text-gray-600 truncate">
                                     {editLine.description} · {formatMoney(editLine.unitPrice)}/ud
                                   </p>
                                 </div>
                                 <button
                                   type="button"
                                   aria-label="Cerrar"
                                   onClick={closeEdit}
                                   className="w-11 h-11 -mr-2 flex items-center justify-center text-gray-500 active-scale shrink-0"
                                 >
                                   <X size={20} />
                                 </button>
                               </div>
                             }
                             footer={
                               <div className="px-5 pt-3">
                                 <button
                                   type="button"
                                   onClick={closeEdit}
                                   className="w-full min-h-[52px] rounded-2xl bg-indigo-600 text-white text-sm font-black active-scale"
                                 >
                                   Listo
                                 </button>
                               </div>
                             }
                           >
                             <div className="px-5 pt-3 pb-2 space-y-3">
                               <h4 className="text-[11px] font-black uppercase tracking-widest text-gray-600">
                                 Quién la comparte
                               </h4>
                               <div className="flex items-center justify-between gap-3 px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-2xl">
                                 <span className="text-sm font-bold text-gray-800">Unidades del reparto</span>
                                 <UnitsStepper
                                   value={editAsgn.units}
                                   canIncrease={used < editLine.quantity - 0.001}
                                   onChange={v => {
                                     retainLineOnFilter(editLine.id);
                                     updateAssignment(editLine.id, editAsgn.id, { units: v });
                                   }}
                                 />
                               </div>
                               {ticket.participants.map(p => {
                                 const checked = editAsgn.personIds.includes(p.id);
                                 const isSelf = p.id === activePerson.id;
                                 return (
                                   <PersonCheckRow
                                     key={p.id}
                                     name={labelOf(p)}
                                     checked={checked}
                                     hint={isSelf && checked ? 'Desmarca para salir' : undefined}
                                     onToggle={() => {
                                       retainLineOnFilter(editLine.id);
                                       updateAssignment(editLine.id, editAsgn.id, {
                                         personIds: checked
                                           ? editAsgn.personIds.filter(id => id !== p.id)
                                           : [...editAsgn.personIds, p.id],
                                       });
                                     }}
                                   />
                                 );
                               })}
                               <div className="flex items-center justify-between gap-3 px-3.5 py-3 rounded-2xl bg-indigo-50 text-indigo-950">
                                 <span className="text-sm leading-snug">
                                   {count === 0
                                     ? 'Sin personas asignadas'
                                     : `${editAsgn.units} ${editAsgn.units === 1 ? 'ud' : 'uds'} entre ${count} ${
                                         count === 1 ? 'persona' : 'personas'
                                       }`}
                                   {count > 0 && (
                                     <>
                                       <br />
                                       <b>
                                         {withUnitsSuffix(fractionTerm(editAsgn.units, count))} cada una
                                       </b>
                                     </>
                                   )}
                                 </span>
                                 {count > 0 && (
                                   <b className="text-xl tabular-nums shrink-0">
                                     {formatMoney((editAsgn.units * editLine.unitPrice) / count)}
                                   </b>
                                 )}
                               </div>

                               <div className="border-t border-gray-200 pt-2">
                                 {isMember && (
                                   <button
                                     type="button"
                                     onClick={() => {
                                       retainLineOnFilter(editLine.id);
                                       updateAssignment(editLine.id, editAsgn.id, {
                                         personIds: editAsgn.personIds.filter(id => id !== activePerson.id),
                                       });
                                       closeEdit();
                                     }}
                                     className="w-full min-h-[56px] flex items-center gap-3 text-left active-scale"
                                   >
                                     <LogOut size={20} className="text-gray-600 shrink-0" />
                                     <span>
                                       <b className="block text-sm text-gray-900">Salir del reparto</b>
                                       <span className="block text-xs text-gray-600">
                                         {labelOf(activePerson)} deja de compartirla. Los demás la mantienen.
                                       </span>
                                     </span>
                                   </button>
                                 )}
                                 {!confirmDeleteGroup ? (
                                   <button
                                     type="button"
                                     onClick={() => setConfirmDeleteGroup(true)}
                                     className="w-full min-h-[56px] flex items-center gap-3 text-left active-scale"
                                   >
                                     <Trash2 size={20} className="text-red-700 shrink-0" />
                                     <span>
                                       <b className="block text-sm text-red-700">Eliminar para todos</b>
                                       <span className="block text-xs text-red-900">
                                         Nadie la tendrá asignada.
                                       </span>
                                     </span>
                                   </button>
                                 ) : (
                                   <div className="p-3 rounded-2xl bg-red-50 border border-red-200 space-y-2">
                                     <p className="text-sm text-red-900 font-bold">
                                       ¿Eliminar este reparto? Las unidades quedarán pendientes de asignar.
                                     </p>
                                     <div className="flex gap-2">
                                       <button
                                         type="button"
                                         onClick={() => setConfirmDeleteGroup(false)}
                                         className="flex-1 min-h-[44px] rounded-xl bg-white border border-gray-200 text-sm font-black text-gray-700 active-scale"
                                       >
                                         Cancelar
                                       </button>
                                       <button
                                         type="button"
                                         onClick={() => {
                                           retainLineOnFilter(editLine.id);
                                           deleteAssignment(editLine.id, editAsgn.id);
                                           closeEdit();
                                         }}
                                         className="flex-1 min-h-[44px] rounded-xl bg-red-600 text-white text-sm font-black active-scale"
                                       >
                                         Eliminar
                                       </button>
                                     </div>
                                   </div>
                                 )}
                               </div>
                             </div>
                           </BottomSheet>
                         );
                       })()}
                     </div>
                   )}
                 </>
               );
             })()}
          </div>
        )}

        {activeTab === 'summary' && (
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
                    onClick={() => setShowRoundingInfo(v => !v)}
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
              <h2 className={`text-6xl font-black tracking-tighter text-center tabular-nums ${showPayStates && settledSum > 0 ? 'mb-5' : 'mb-2'}`}>{formatMoney(totalRepartido)}</h2>
              {showPayStates && settledSum > 0 ? (
                <>
                  <div className="h-3.5 bg-black/20 rounded-full overflow-hidden">
                    <div className="h-full bg-white rounded-full transition-all duration-700 ease-out" style={{ width: `${ticket.status === 'pagado' ? 100 : Math.min(100, (collectedAmount / settledSum) * 100)}%` }} />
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
                <p className="flex items-center justify-center gap-1.5 text-sm font-black text-white">
                  <Check size={16} strokeWidth={3.5} /> Reparto completo
                </p>
              ) : (
                <p className="flex items-center justify-center gap-1.5 text-sm font-black text-amber-200">
                  <AlertCircle size={16} strokeWidth={2.8} /> de {formatMoney(ticket.totalAmount)} del ticket
                </p>
              )}

              {/* Acciones del ticket, dentro de la caja del resumen */}
              {(() => {
                const isDraft = !ticket.status || ticket.status === 'borrador';
                const showConfirm = isDraft && isRepartoCompleto;
                const showWhatsapp = hasAssignedItems && (!isDraft || isRepartoCompleto);
                const canReopen = ticket.status === 'repartido' || ticket.status === 'pagado';
                if (!showWhatsapp && !showConfirm && !canReopen) return null;
                const slim = 'flex-1 min-h-[40px] px-3 rounded-xl text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 active-scale transition-colors border';
                const leftStyle = 'bg-white/15 border-white/30 text-white hover:bg-white/25';
                return (
                  <div className="mt-5 flex gap-2">
                    {/* Izquierda: lo que cambia el estado del reparto. Derecha: compartir, siempre en el mismo sitio. */}
                    {showConfirm && (
                      <button
                        type="button"
                        onClick={() => {
                          if (needsPayer) setActiveTab('people');
                          else handleStatusChange('repartido');
                        }}
                        className={`${slim} ${leftStyle}`}
                      >
                        <CreditCard size={15} />
                        {needsPayer ? 'Indica quién pagó' : 'Confirmar reparto'}
                      </button>
                    )}
                    {canReopen && (
                      <button
                        type="button"
                        onClick={() => { setPayFilter('todos'); handleStatusChange('borrador'); }}
                        className={`${slim} ${leftStyle}`}
                      >
                        <RotateCcw size={14} />
                        {ticket.status === 'pagado' ? 'Reabrir' : 'Editar reparto'}
                      </button>
                    )}
                    {showWhatsapp && (
                      <a
                        href={whatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`${slim} bg-[#25D366]/25 border-green-200/50 text-green-100 hover:bg-[#25D366]/35`}
                      >
                        <MessageCircle size={15} />
                        Compartir
                      </a>
                    )}
                  </div>
                );
              })()}
            </div>

            {paymentTracked && needsPayer && (
              <button
                type="button"
                onClick={() => setActiveTab('people')}
                className="w-full text-left bg-amber-50 border-2 border-amber-200 rounded-2xl p-4 text-xs font-bold text-amber-900 active-scale"
              >
                Falta indicar quién pagó el ticket para seguir los pagos. Toca aquí para elegirlo.
              </button>
            )}

            {pendingAssignments.length > 0 && (
              <div className="bg-amber-50 border-2 border-amber-100 p-6 rounded-3xl animate-in shake duration-500">
                <div className="flex items-center gap-3 text-amber-800 mb-5 font-black text-xs uppercase tracking-widest"><AlertCircle size={20} />Faltan repartos</div>
                <div className="space-y-3">
                  {pendingAssignments.map((p, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setPendingLineModal(p.lineId)}
                      className="w-full flex justify-between items-center bg-white p-4 rounded-2xl border border-amber-100 shadow-sm hover:border-indigo-200 hover:shadow-md active-scale transition-all text-left"
                    >
                      <span className="text-sm font-bold text-gray-700 truncate mr-4">{p.description}</span>
                      <span className="bg-amber-100 text-amber-700 text-[10px] font-black px-3 py-1.5 rounded-full whitespace-nowrap shrink-0">{p.units} UDS PEND.</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-4">
              {showPayStates && (
                <div
                  className="grid gap-1.5"
                  style={{ gridTemplateColumns: '0.75fr 1fr 1.2fr 1.1fr' }}
                  role="group"
                  aria-label="Filtrar por estado de pago"
                >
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
              <h3 className="font-black text-gray-900 px-2 flex items-center gap-2 uppercase text-[10px] tracking-widest"><Users size={18} className="text-indigo-600" />Cuentas por Persona{activeFilter !== 'todos' ? ` · ${visibleParticipants.length}` : ''}</h3>
              <div className="grid gap-4">
                {visibleParticipants.length === 0 && (
                  <p className="text-center py-6 text-sm font-bold text-gray-400">Nadie en este estado.</p>
                )}
                {visibleParticipants.map(p => {
                  const amount = userTotals[p.id] || 0;
                  const share = totalRepartido > 0 ? (amount / totalRepartido) * 100 : 0;
                  const payState = paymentStateOf(p);
                  const isPayerRow = ticket.participants.length > 1 && paidByPerson?.id === p.id && paymentTracked;
                  const pill: PaymentUiState | null = isPayerRow ? 'payer' : payState;
                  return (
                    <button type="button" key={p.id} onClick={() => { setPaymentError(null); setPersonDetailModal(p.id); }} className="w-full text-left bg-white p-5 rounded-3xl border border-gray-100 flex items-center justify-between gap-3 shadow-sm hover:shadow-md transition-shadow active-scale">
                      <div className="flex items-center gap-4 min-w-0 flex-1">
                        <div className="w-12 h-12 bg-gradient-to-br from-indigo-50 to-indigo-100 text-indigo-700 rounded-2xl flex items-center justify-center font-black text-xl shadow-inner shrink-0">{(labelOf(p)[0] || '?').toUpperCase()}</div>
                        <div className="min-w-0 flex-1">
                          <p className="font-black text-gray-900 text-lg tracking-tight leading-tight truncate">{labelOf(p)}</p>
                          <div className="flex items-center gap-2 flex-wrap mt-1">
                            {pill && <PaymentPill state={pill} />}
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

      {changingPersonId && (() => {
        const person = ticket.participants.find(p => p.id === changingPersonId);
        if (!person) return null;
        return (
          <ChangePersonSheet
            person={person}
            participants={ticket.participants}
            currentLabel={labelOf(person)}
            onClose={() => setChangingPersonId(null)}
            onPickFree={(name) => replaceParticipant(person.id, { name })}
            onPickFriend={(f) => replaceParticipant(person.id, { name: f.displayName, userId: f.friendId })}
          />
        );
      })()}

      {/* Ventana inferior: detalle y estado de pago de una persona (Resumen) */}
      {personDetailModal && (() => {
        const person = ticket.participants.find(p => p.id === personDetailModal);
        if (!person) return null;
        const items = Array.from(personAssignedItems[person.id]?.values() || []);
        const total = userTotals[person.id] || 0;
        const isPayerPerson = paymentTracked && ticket.participants.length > 1 && paidByPerson?.id === person.id;
        const state = isPayerPerson ? 'payer' : paymentStateOf(person);
        const memberStatus = person.userId ? friendStatuses[person.id] : undefined;
        const busy = paymentBusyId === person.id;
        const closeDetail = () => setPersonDetailModal(null);
        const btn = 'w-full min-h-[48px] py-3 px-5 rounded-2xl font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 active-scale transition-colors disabled:opacity-50';
        let actions: React.ReactNode = null;
        if (state === 'payer') {
          actions = <p className="text-center text-xs font-bold text-gray-500">Esta persona pagó el ticket, no tiene que pagar a nadie.</p>;
        } else if (state) {
          if (memberStatus) {
            if (state === 'sin') {
              actions = (
                <div className="space-y-2">
                  <button type="button" disabled={busy} onClick={() => changeFriendPayment(person, 'confirm')} className={`${btn} bg-green-600 hover:bg-green-700 text-white`}>
                    <Check size={18} /> Marcar como pagado
                  </button>
                  <p className="text-center text-xs font-bold text-gray-500">Aún no lo ha marcado desde su app. Si ya te ha pagado, márcalo tú y se le avisará.</p>
                </div>
              );
            } else if (state === 'conf') {
              actions = (
                <div className="space-y-2">
                  <button type="button" disabled={busy} onClick={() => changeFriendPayment(person, 'confirm')} className={`${btn} bg-green-600 hover:bg-green-700 text-white`}>
                    <Check size={18} /> Confirmar recibido
                  </button>
                  <button type="button" disabled={busy} onClick={() => changeFriendPayment(person, 'reopen')} className={`${btn} bg-gray-100 hover:bg-gray-200 text-gray-600`}>
                    No lo he recibido
                  </button>
                </div>
              );
            } else {
              actions = (
                <button type="button" disabled={busy} onClick={() => changeFriendPayment(person, 'reopen')} className={`${btn} bg-gray-100 hover:bg-gray-200 text-gray-600`}>
                  <Undo2 size={16} /> Marcar como sin pagar
                </button>
              );
            }
          } else if (state === 'sin') {
            actions = (
              <button type="button" onClick={() => togglePaidManually(person)} className={`${btn} bg-green-600 hover:bg-green-700 text-white`}>
                <Check size={18} /> Marcar como pagado
              </button>
            );
          } else {
            actions = (
              <button type="button" onClick={() => togglePaidManually(person)} className={`${btn} bg-gray-100 hover:bg-gray-200 text-gray-600`}>
                <Undo2 size={16} /> Marcar como sin pagar
              </button>
            );
          }
        }
        return (
          <BottomSheet
            onClose={closeDetail}
            ariaLabel={`Detalle de ${labelOf(person)}`}
            header={
              <div className="px-5 pt-3 pb-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="font-black text-lg text-gray-900 truncate">{labelOf(person)}</h4>
                  <div className="flex items-center gap-2 flex-wrap mt-0.5">
                    {state && <PaymentPill state={state} />}
                    <p className="text-[11px] text-gray-400 font-bold uppercase tracking-widest">{items.length} {items.length === 1 ? 'producto' : 'productos'}</p>
                  </div>
                </div>
                <button type="button" onClick={closeDetail} aria-label="Cerrar" className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl text-gray-400 hover:text-gray-600 flex items-center justify-center active-scale shrink-0">
                  <X size={20} />
                </button>
              </div>
            }
            footer={
              <div className="px-5 pt-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Total</span>
                  <span className="text-2xl font-black text-gray-900 tabular-nums">{formatMoney(total)}</span>
                </div>
                {roundedUpIds.has(person.id) && (
                  <p className="text-right text-[11px] font-bold text-gray-400">Incluye menos de 1 céntimo de redondeo</p>
                )}
                {paymentError && <p className="text-xs font-bold text-red-600">{paymentError}</p>}
                {actions && <div className="pt-1">{actions}</div>}
              </div>
            }
          >
            <div className="px-5 py-1">
              {items.length === 0 ? (
                <p className="text-center py-6 text-gray-400 font-bold text-sm">Sin productos asignados</p>
              ) : (
                <ul className="divide-y divide-gray-100">
                  {items.map((it, i) => (
                    <li key={i} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-black text-gray-900 text-sm uppercase truncate">{it.description}</p>
                        <p className="text-[11px] text-gray-400 font-bold">{formatShareText(it.num, it.den)} ud{it.num / it.den > 1 ? 's' : ''}</p>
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

      {/* Modal: añadir un producto nuevo (centrado en la zona visible: sube solo cuando aparece el teclado) */}
      {newLineModal && (() => {
        const price = parsePrice(newLineModal.price);
        const qty = Math.max(0, Math.round(newLineModal.quantity || 0));
        const nameOk = newLineModal.name.trim().length > 0;
        const priceOk = Number.isFinite(price) && price >= 0;
        const canSubmit = nameOk && priceOk && qty >= 1;
        const lineTotal = canSubmit ? Math.round(qty * price * 100) / 100 : 0;
        return (
          <div
            className="fixed inset-0 z-[110] bg-black/60 backdrop-blur-sm"
            onClick={() => setNewLineModal(null)}
          >
            {/* El fondo oscuro cubre toda la pantalla; la ventana se centra solo en la zona visible */}
            <div
              className="absolute left-0 right-0 flex items-center justify-center p-3 sm:p-4 pointer-events-none"
              style={{ top: newLineBox?.top ?? 0, height: newLineBox ? newLineBox.height : '100%' }}
            >
            <form
              className="pointer-events-auto bg-white w-full sm:max-w-md rounded-3xl shadow-2xl overflow-hidden max-h-full flex flex-col"
              onClick={e => e.stopPropagation()}
              onSubmit={(e) => { e.preventDefault(); void confirmAddLine(); }}
            >
              <div className="px-4 py-3 flex justify-between items-center text-white bg-indigo-900">
                <h4 className="font-black text-xs uppercase tracking-widest">Nuevo producto</h4>
                <button
                  type="button"
                  onClick={() => setNewLineModal(null)}
                  aria-label="Cerrar"
                  className="p-1.5 bg-white/20 hover:bg-white/30 rounded-xl transition-colors"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="p-4 space-y-3 overflow-y-auto overscroll-contain">
                <label className="block">
                  <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Producto</span>
                  <input
                    type="text"
                    name="producto-nuevo"
                    autoFocus
                    autoComplete="off"
                    autoCorrect="off"
                    enterKeyHint="next"
                    placeholder="Ej. Cerveza"
                    value={newLineModal.name}
                    onChange={(e) => setNewLineModal({ ...newLineModal, name: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') { e.preventDefault(); newLinePriceRef.current?.focus(); }
                    }}
                    className="mt-1 w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 text-sm font-bold text-gray-900 focus:outline-none focus:border-indigo-400"
                  />
                </label>

                <div className="flex items-end justify-between gap-3">
                  <div>
                    <span className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">Uds</span>
                    <UnitsStepper
                      value={newLineModal.quantity}
                      canIncrease
                      onChange={(v) => setNewLineModal({ ...newLineModal, quantity: v })}
                    />
                  </div>
                  <label className="block flex-1 min-w-0">
                    <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Precio unidad</span>
                    <div className="mt-1 flex items-center bg-gray-50 border border-gray-200 rounded-xl px-3 focus-within:border-indigo-400">
                      <input
                        ref={newLinePriceRef}
                        type="text"
                        name="precio-nuevo"
                        inputMode="decimal"
                        autoComplete="off"
                        enterKeyHint="done"
                        placeholder="0,00"
                        value={newLineModal.price}
                        onChange={(e) => { if (!/^\d*([.,]\d{0,2})?$/.test(e.target.value)) return; setNewLineModal({ ...newLineModal, price: e.target.value.replace('.', ',') }); }}
                        className="w-full min-w-0 bg-transparent py-2.5 text-sm font-bold text-gray-900 focus:outline-none"
                      />
                      <span className="text-gray-400 font-bold text-sm ml-1">€</span>
                    </div>
                  </label>
                </div>
              </div>

              <div className="px-4 pb-4 flex gap-2">
                <button
                  type="button"
                  onClick={() => setNewLineModal(null)}
                  className="flex-1 py-3 rounded-2xl bg-gray-100 text-gray-600 text-[11px] font-black uppercase tracking-widest active-scale"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={!canSubmit}
                  className="flex-[2] py-3 rounded-2xl bg-indigo-600 text-white text-[11px] font-black uppercase tracking-widest shadow-lg shadow-indigo-200 active-scale disabled:opacity-40"
                >
                  {canSubmit ? `Añadir · ${formatMoney(lineTotal)}` : 'Añadir producto'}
                </button>
              </div>
            </form>
            </div>
          </div>
        );
      })()}

      {/* Mini modal: repartir producto pendiente desde Resumen */}
      {pendingLineModal && (() => {
        const line = ticket.lines.find(l => l.id === pendingLineModal);
        if (!line) return null;
        const unitsAssignedToPeople = line.assignments.reduce((s, a) => a.personIds.length > 0 ? s + a.units : s, 0);
        const unitsAssigned = line.assignments.reduce((s, a) => s + a.units, 0);
        const pendingUnits = Math.max(0, line.quantity - unitsAssignedToPeople);
        const isFullyAssigned = pendingUnits <= 0;
        return (
          <div
            className="fixed inset-0 z-[110] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setPendingLineModal(null)}
          >
            <div
              className="bg-white w-full max-w-md rounded-3xl shadow-2xl overflow-hidden max-h-[calc(100%-2rem)] flex flex-col"
              onClick={e => e.stopPropagation()}
            >
              {/* Cabecera del producto */}
              <div className={`px-4 py-3 flex justify-between items-center text-white transition-colors ${isFullyAssigned ? 'bg-green-600' : 'bg-indigo-900'}`}>
                <div className="min-w-0 mr-3">
                  <h4 className="font-black text-sm uppercase truncate">{line.description}</h4>
                  <p className="text-[11px] opacity-70 font-bold">{line.quantity} uds × {formatMoney(line.unitPrice)}</p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className={`px-3 py-1.5 rounded-full text-[10px] font-black tracking-widest ${isFullyAssigned ? 'bg-white/20' : 'bg-amber-500'}`}>
                    {isFullyAssigned ? 'OK' : `${pendingUnits} PEND.`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPendingLineModal(null)}
                    className="p-1.5 bg-white/20 hover:bg-white/30 rounded-xl transition-colors"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              {/* Cuerpo con los grupos de reparto */}
              <div className="overflow-y-auto flex-1 p-3 space-y-3 bg-gray-50/40">
                {ticket.participants.length === 0 ? (
                  <div className="text-center py-4">
                    <p className="text-gray-500 text-sm font-bold">Añade participantes en la pestaña Personas primero.</p>
                  </div>
                ) : (
                  <>
                    {line.assignments.map(asgn => (
                      <div key={asgn.id} className={`p-3 border rounded-2xl shadow-sm ${asgn.personIds.length > 0 ? 'bg-white border-gray-100' : 'bg-amber-50/50 border-amber-100'}`}>
                        <div className="flex items-center justify-between mb-3">
                          <div className="flex flex-col">
                            <span className="text-[9px] font-black text-gray-400 uppercase tracking-tighter">Unidades</span>
                            <UnitsStepper
                              value={asgn.units}
                              canIncrease={line.assignments.reduce((sum, a) => sum + a.units, 0) < line.quantity}
                              onChange={v => updateAssignment(line.id, asgn.id, { units: v })}
                            />
                          </div>
                          <button
                            onClick={() => deleteAssignment(line.id, asgn.id)}
                            className="text-gray-300 hover:text-red-500 p-2 active-scale transition-colors bg-gray-100/50 rounded-xl"
                          >
                            <Trash2 size={18} />
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {ticket.participants.map(p => {
                            const isSelected = asgn.personIds.includes(p.id);
                            return (
                              <button
                                key={p.id}
                                onClick={() => {
                                  const newPids = isSelected
                                    ? asgn.personIds.filter(id => id !== p.id)
                                    : [...asgn.personIds, p.id];
                                  updateAssignment(line.id, asgn.id, { personIds: newPids });
                                }}
                                className={`px-4 py-2 rounded-xl text-[11px] font-black border transition-all active-scale ${isSelected ? 'bg-indigo-600 border-indigo-600 text-white shadow-md' : 'bg-white border-gray-200 text-gray-500 hover:bg-gray-50'}`}
                              >
                                {labelOf(p)}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                    {unitsAssigned < line.quantity && (
                      <button
                        onClick={() => addAssignment(line.id)}
                        className="w-full border-2 border-dashed border-indigo-100 bg-white/80 rounded-2xl py-3 text-[10px] font-black text-indigo-400 uppercase tracking-widest active-scale"
                      >
                        + NUEVO GRUPO DE REPARTO
                      </button>
                    )}

                  </>
                )}
              </div>

              {/* Footer */}
              <div className="p-3 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setPendingLineModal(null)}
                  className="w-full py-3 rounded-2xl bg-indigo-600 text-white font-black text-xs uppercase tracking-widest active-scale"
                >
                  Listo
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      <LiveCameraModal
        isOpen={showCameraModal}
        onClose={() => setShowCameraModal(false)}
        onCapture={async (dataUrl) => {
          setShowCameraModal(false);
          await processImageSource(dataUrl);
        }}
        onOpenGallery={() => galleryInputRef.current?.click()}
        onOpenNativeCamera={() => nativeCameraInputRef.current?.click()}
      />

      {showImageLightbox && ticket.imageBase64 && (
        <div
          onClick={() => setShowImageLightbox(false)}
          className="fixed inset-0 z-[100] bg-black/90 flex flex-col max-w-2xl mx-auto p-4"
        >
          <div className="flex justify-end mb-2">
            <button
              type="button"
              onClick={() => setShowImageLightbox(false)}
              className="p-2.5 rounded-full bg-white/15 text-white hover:bg-white/25 active-scale"
              aria-label="Cerrar vista ampliada"
            >
              <X size={22} />
            </button>
          </div>
          <div className="flex-1 flex items-center justify-center overflow-auto">
            <img
              src={ticket.imageBase64}
              alt={`Ticket de ${merchantDisplayName}`}
              className="max-w-full max-h-full object-contain rounded-xl"
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        </div>
      )}

      {showDeleteConfirm && (
        <div
          onClick={() => !isDeleting && setShowDeleteConfirm(false)}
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
                  ¿Eliminar este ticket? Esta acción no se puede deshacer.
                </p>
              </div>
            </div>

            {deleteError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs font-medium text-red-700">
                {deleteError}
              </div>
            )}

            <div className="flex gap-3 pt-1">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setShowDeleteConfirm(false)}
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
      {showPayerSheet && (() => {
        const normalizedQuery = payerSearch
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .trim();
        const filteredParticipants = ticket.participants.filter(p => {
          if (!normalizedQuery) return true;
          const labelNorm = labelOf(p)
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
          const nameNorm = p.name
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
          return labelNorm.includes(normalizedQuery) || nameNorm.includes(normalizedQuery);
        });

        const closePayer = () => {
          setShowPayerSheet(false);
          setPayerSearch('');
        };
        return (
          <BottomSheet
            onClose={closePayer}
            ariaLabel="¿Quién ha pagado?"
            header={
              <>
                <div className="px-5 pt-3 pb-3 flex items-center justify-between gap-3">
                  <h3 className="text-base font-black text-gray-900">¿Quién ha pagado?</h3>
                  <button
                    type="button"
                    onClick={closePayer}
                    aria-label="Cerrar"
                    className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl text-gray-400 hover:text-gray-600 flex items-center justify-center active-scale"
                  >
                    <X size={20} />
                  </button>
                </div>
                <div className="px-5 pb-3">
                  <div className="flex items-center gap-2.5 bg-gray-50 border border-gray-200 focus-within:border-indigo-400 rounded-2xl px-3.5 min-h-[44px]">
                    <Search size={16} className="text-gray-400 shrink-0" />
                    <input
                      type="search"
                      value={payerSearch}
                      onChange={e => setPayerSearch(e.target.value)}
                      placeholder={`Buscar entre los ${ticket.participants.length} participantes`}
                      className="w-full min-w-0 bg-transparent py-2.5 text-sm font-bold text-gray-900 placeholder:text-gray-400 focus:outline-none"
                    />
                  </div>
                </div>
              </>
            }
          >
            <div className="px-5 pb-4 space-y-2">
                {filteredParticipants.length === 0 ? (
                  <p className="text-center py-6 text-xs font-bold text-gray-400">
                    Ningún participante coincide con tu búsqueda.
                  </p>
                ) : (
                  filteredParticipants.map(p => {
                    const isSelected = paidByPerson?.id === p.id;
                    const initial = (labelOf(p)[0] || '?').toUpperCase();
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleSelectPayer(p.id)}
                        className={`w-full min-h-[52px] px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-3 text-left transition-colors active-scale ${
                          isSelected
                            ? 'bg-indigo-50 border-indigo-200'
                            : 'bg-gray-50 border-gray-100 hover:border-indigo-200'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={`w-9 h-9 rounded-xl font-black text-sm flex items-center justify-center shrink-0 ${
                              isSelected
                                ? 'bg-indigo-600 text-white'
                                : 'bg-white border border-gray-200 text-gray-700'
                            }`}
                          >
                            {initial}
                          </span>
                          <span className="font-black text-sm text-gray-900 truncate">
                            {labelOf(p)}
                          </span>
                          {p.userId && (
                            <UserRound
                              size={14}
                              className="text-indigo-500 shrink-0"
                              aria-label="Amigo de la app"
                            />
                          )}
                        </div>
                        <span
                          className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                            isSelected
                              ? 'border-indigo-600 bg-indigo-600'
                              : 'border-gray-300 bg-white'
                          }`}
                        >
                          {isSelected && (
                            <span
                              className="w-2 h-2 rounded-full"
                              style={{ backgroundColor: '#ffffff' }}
                            />
                          )}
                        </span>
                      </button>
                    );
                  })
                )}
            </div>
          </BottomSheet>
        );
      })()}

      {/* Gallery input (NO capture attribute -> opens photo library / file picker) */}
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleImageUpload}
      />

      {/* Native camera fallback input (WITH capture="environment" for mobile fallback) */}
      <input
        ref={nativeCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={handleImageUpload}
      />
    </div>
  );
};

export default TicketDetail;
