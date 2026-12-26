import React, { useEffect, useMemo, useState } from 'react';
import {
  Check, ChevronDown, ChevronUp, Lock, LogOut, Minus, Pencil, Plus, Trash2, User, Users, X,
} from 'lucide-react';
import { Assignment, Person, Ticket } from '../types';
import { formatMoney } from '../utils/format';
import { fractionTerm, summarizeNames, withUnitsSuffix } from '../utils/shareDisplay';
import BottomSheet from './BottomSheet';
import { GroupAvatars, PersonCheckRow, UnitsStepper } from './shareParts';

interface MyShareEditorProps {
  ticket: Ticket;
  /** Mi nombre dentro del ticket (id del participante al que estoy vinculada). */
  myPid: string;
  labelOf: (p: Person) => string;
  /** Participantes con la app: no se pueden anadir ni quitar desde aqui (cada uno se une o sale solo). */
  protectedIds: Set<string>;
  canEdit: boolean;
  /** Si se indica, solo se muestra ese producto (sin título ni filtros). */
  onlyLineId?: string;
  /** Por que no se puede editar (se muestra arriba). */
  lockReason?: string;
  /** Aplica el cambio en el servidor. Lanza un Error con un mensaje legible si no se puede. */
  onEdit: (lineId: string, upsert: Assignment[], remove: string[]) => Promise<void>;
}

type Filter = 'all' | 'pending' | 'mine';

const EPS = 0.001;

const MyShareEditor: React.FC<MyShareEditorProps> = ({
  ticket, myPid, labelOf, protectedIds, canEdit, onlyLineId, lockReason, onEdit,
}) => {
  const [filter, setFilter] = useState<Filter>('all');
  const [retained, setRetained] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shareLineId, setShareLineId] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ units: number; personIds: string[] } | null>(null);
  const [editGroup, setEditGroup] = useState<{ lineId: string; asgnId: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Productos contraidos: se recuerda por ticket en este dispositivo.
  const collapsedKey = `ticketia:guest-collapsed:${ticket.id}`;
  const [collapsed, setCollapsed] = useState<string[]>([]);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(collapsedKey);
      setCollapsed(raw ? JSON.parse(raw) : []);
    } catch {
      setCollapsed([]);
    }
  }, [collapsedKey]);
  const toggleCollapsed = (lineId: string) => {
    setCollapsed((prev) => {
      const next = prev.includes(lineId) ? prev.filter((id) => id !== lineId) : [...prev, lineId];
      try {
        localStorage.setItem(collapsedKey, JSON.stringify(next));
      } catch {
        /* sin almacenamiento */
      }
      return next;
    });
  };

  const me = ticket.participants.find((p) => p.id === myPid);
  const myName = me ? labelOf(me) : 'Tú';
  const otherPeople = useMemo(
    () => ticket.participants.filter((p) => p.id !== myPid),
    [ticket.participants, myPid]
  );

  const run = async (lineId: string, upsert: Assignment[], remove: string[] = []) => {
    if (busy || !canEdit) return false;
    setBusy(true);
    setError(null);
    setRetained((prev) => (prev.includes(lineId) ? prev : [...prev, lineId]));
    try {
      await onEdit(lineId, upsert, remove);
      return true;
    } catch (e: any) {
      setError(e?.message || 'No se pudo guardar el cambio.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const stats = (line: Ticket['lines'][number]) => {
    const withPeople = line.assignments.filter((a) => a.personIds.length > 0);
    const usedWithPeople = withPeople.reduce((s, a) => s + a.units, 0);
    const pendingRaw = Math.max(0, line.quantity - usedWithPeople);
    const solo = line.assignments.find(
      (a) => a.personIds.length === 1 && a.personIds[0] === myPid && a.units > 0
    );
    const wholeUnits = line.assignments.reduce(
      (s, a) => (a.personIds.length === 1 && a.personIds[0] === myPid ? s + a.units : s),
      0
    );
    const sharedMine = line.assignments.filter(
      (a) => a.personIds.length > 1 && a.personIds.includes(myPid) && a.units > 0
    );
    const joinable = line.assignments.filter(
      (a) => a.personIds.length > 0 && !a.personIds.includes(myPid) && a.units > 0
    );
    const amount = line.assignments.reduce((s, a) => {
      if (a.units <= 0 || !a.personIds.includes(myPid)) return s;
      return s + (a.units * line.unitPrice) / a.personIds.length;
    }, 0);
    return { pendingRaw, solo, wholeUnits, sharedMine, joinable, amount };
  };

  const visibleLines = ticket.lines.filter((line) => {
    if (onlyLineId) return line.id === onlyLineId;
    if (filter === 'all' || retained.includes(line.id)) return true;
    const s = stats(line);
    if (filter === 'pending') return s.pendingRaw > EPS;
    return s.wholeUnits > EPS || s.sharedMine.length > 0;
  });
  const pendingCount = ticket.lines.filter((l) => stats(l).pendingRaw > EPS).length;

  const changeFilter = (f: Filter) => {
    setFilter(f);
    setRetained([]);
  };

  const addWhole = (lineId: string) => {
    const line = ticket.lines.find((l) => l.id === lineId);
    if (!line) return;
    const s = stats(line);
    if (s.pendingRaw < 1 - EPS) return;
    const next: Assignment = s.solo
      ? { ...s.solo, units: s.solo.units + 1 }
      : { id: crypto.randomUUID(), units: 1, personIds: [myPid] };
    run(lineId, [next]);
  };

  const removeWhole = (lineId: string) => {
    const line = ticket.lines.find((l) => l.id === lineId);
    const solo = line ? stats(line).solo : undefined;
    if (!line || !solo) return;
    if (solo.units - 1 <= EPS) run(lineId, [], [solo.id]);
    else run(lineId, [{ ...solo, units: solo.units - 1 }]);
  };

  const openShare = (lineId: string) => {
    const line = ticket.lines.find((l) => l.id === lineId);
    if (!line) return;
    const used = line.assignments.reduce((s, a) => (a.personIds.length > 0 ? s + a.units : s), 0);
    const remaining = Math.max(0, line.quantity - used);
    setDraft(
      remaining > EPS
        ? { units: remaining >= 1 ? 1 : Number(remaining.toFixed(2)), personIds: [] }
        : null
    );
    setShareLineId(lineId);
  };
  const closeShare = () => {
    setShareLineId(null);
    setDraft(null);
  };
  const closeEdit = () => {
    setEditGroup(null);
    setConfirmDelete(false);
  };

  const chip = (active: boolean) =>
    `min-h-[44px] px-4 py-2 rounded-full text-[11px] font-black border transition-all ${
      active ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-gray-500 border-gray-200'
    }`;

  const sheetLine = shareLineId ? ticket.lines.find((l) => l.id === shareLineId) : null;
  const editLine = editGroup ? ticket.lines.find((l) => l.id === editGroup.lineId) : null;
  const editAsgn = editLine?.assignments.find((a) => a.id === editGroup?.asgnId);

  return (
    <div className="space-y-3">
      {!onlyLineId && <div className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Tu reparto</div>}

      {!canEdit && lockReason && (
        <div className="flex items-start gap-2 bg-gray-100 border border-gray-200 text-gray-700 rounded-2xl px-3 py-2.5 text-xs font-bold">
          <Lock size={14} className="shrink-0 mt-0.5" />
          {lockReason}
        </div>
      )}

      {error && (
        <div role="alert" className="bg-amber-50 border border-amber-200 text-amber-900 rounded-2xl p-3 text-xs font-bold">
          {error}
        </div>
      )}

      {!onlyLineId && (
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => changeFilter('all')} className={chip(filter === 'all')}>
          Todos
        </button>
        <button type="button" onClick={() => changeFilter('pending')} className={chip(filter === 'pending')}>
          Pendientes {pendingCount > 0 && `(${pendingCount})`}
        </button>
        <button type="button" onClick={() => changeFilter('mine')} className={chip(filter === 'mine')}>
          Míos
        </button>
      </div>
      )}

      {visibleLines.length === 0 && (
        <div className="text-center py-10 text-gray-500 font-bold text-sm">
          {filter === 'pending' ? 'Todo repartido' : 'Todavía no tienes productos'}
        </div>
      )}

      {visibleLines.map((line) => {
        const s = stats(line);
        const isFull = s.pendingRaw <= EPS;
        const isCollapsed = collapsed.includes(line.id);
        const terms: string[] = [];
        if (s.wholeUnits > EPS) {
          terms.push(
            Number.isInteger(s.wholeUnits)
              ? String(s.wholeUnits)
              : String(Number(s.wholeUnits.toFixed(2))).replace('.', ',')
          );
        }
        s.sharedMine.forEach((a) => terms.push(fractionTerm(a.units, a.personIds.length)));
        const carries = terms.length > 0 ? withUnitsSuffix(terms.join(' + ')) : 'Sin unidades';
        const canShare = s.joinable.length > 0 || s.pendingRaw > EPS;

        return (
          <div key={line.id} className="bg-white border border-gray-100 rounded-3xl shadow-sm overflow-hidden">
            <button
              type="button"
              aria-expanded={!isCollapsed}
              aria-label={`${isCollapsed ? 'Desplegar' : 'Contraer'} ${line.description}`}
              onClick={() => toggleCollapsed(line.id)}
              className={`block w-full text-left text-white ${isFull ? 'bg-green-600' : 'bg-indigo-900'}`}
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
                    isFull ? 'bg-white/20' : 'bg-amber-500'
                  }`}
                >
                  {isFull ? <Check size={16} strokeWidth={3} /> : `${Number(s.pendingRaw.toFixed(2))} PEND.`}
                </div>
                <span className="w-11 h-11 flex items-center justify-center shrink-0" aria-hidden="true">
                  {isCollapsed ? <ChevronDown size={22} strokeWidth={2.4} /> : <ChevronUp size={22} strokeWidth={2.4} />}
                </span>
              </div>
              <div
                className={`px-4 py-2.5 flex items-center justify-between gap-3 ${
                  isFull ? 'bg-green-100 text-green-950' : 'bg-indigo-100 text-indigo-950'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <span
                    className={`block text-[10px] font-black uppercase tracking-widest ${
                      isFull ? 'text-green-800' : 'text-indigo-800'
                    }`}
                  >
                    Tu parte
                  </span>
                  <span className="block text-sm font-bold tabular-nums break-words">{carries}</span>
                </div>
                <span className="text-[22px] leading-none font-black tabular-nums shrink-0">
                  {formatMoney(s.amount)}
                </span>
              </div>
            </button>

            {!isCollapsed && (
              <>
                <div className="flex items-center justify-between gap-2 pl-4 pr-2.5 py-2 border-l-4 border-indigo-600 bg-white">
                  <div className="flex items-center gap-2.5 min-w-0 text-indigo-700">
                    <User size={20} className="shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <span className="block text-[13px] font-black text-indigo-950">Individuales</span>
                      <span className="block text-xs text-gray-600">Solo para ti</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      aria-label={`Quitar una unidad entera de ${line.description}`}
                      disabled={busy || !canEdit || s.wholeUnits <= EPS}
                      onClick={() => removeWhole(line.id)}
                      className="w-11 h-11 rounded-full border-[1.5px] border-indigo-600 bg-white text-indigo-700 flex items-center justify-center active-scale disabled:opacity-30"
                    >
                      <Minus size={18} strokeWidth={2.6} />
                    </button>
                    <span className="min-w-[1.75rem] text-center font-black text-xl text-gray-900 tabular-nums">
                      {Number.isInteger(s.wholeUnits) ? s.wholeUnits : Number(s.wholeUnits.toFixed(2))}
                    </span>
                    <button
                      type="button"
                      aria-label={`Añadir una unidad entera de ${line.description}`}
                      disabled={busy || !canEdit || s.pendingRaw < 1 - EPS}
                      onClick={() => addWhole(line.id)}
                      className="w-11 h-11 rounded-full border-[1.5px] border-indigo-600 bg-white text-indigo-700 flex items-center justify-center active-scale disabled:opacity-30"
                    >
                      <Plus size={18} strokeWidth={2.6} />
                    </button>
                  </div>
                </div>

                <div className="h-px bg-gray-200" />

                <div className="pl-4 pr-3 py-3 border-l-4 border-violet-600 bg-violet-50 space-y-2">
                  <div className="flex items-center gap-2 text-violet-800">
                    <Users size={18} className="shrink-0" aria-hidden="true" />
                    <span className="text-[13px] font-black text-violet-950">Compartidas</span>
                    <span className="text-xs text-violet-800">con otras personas</span>
                  </div>

                  {s.sharedMine.map((asgn) => {
                    const others = ticket.participants.filter((p) => asgn.personIds.includes(p.id) && p.id !== myPid);
                    const names = others.map((p) => labelOf(p));
                    const perPerson = (asgn.units * line.unitPrice) / asgn.personIds.length;
                    return (
                      <div
                        key={asgn.id}
                        className="flex items-center gap-2.5 pl-3 pr-1 min-h-[56px] bg-white border border-violet-200 rounded-xl"
                      >
                        <GroupAvatars names={names} />
                        <div className="min-w-0 flex-1">
                          <span className="block text-[13px] font-bold text-violet-950 truncate">
                            {summarizeNames(names)}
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
                          aria-label={`Editar el reparto compartido ${summarizeNames(names)}`}
                          disabled={!canEdit}
                          onClick={() => {
                            setConfirmDelete(false);
                            setEditGroup({ lineId: line.id, asgnId: asgn.id });
                          }}
                          className="w-11 h-11 rounded-xl text-violet-700 flex items-center justify-center active-scale shrink-0 disabled:opacity-30"
                        >
                          <Pencil size={16} />
                        </button>
                      </div>
                    );
                  })}

                  {canShare ? (
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => openShare(line.id)}
                      className="w-full min-h-[44px] rounded-xl border-[1.5px] border-dashed border-violet-400 bg-white text-violet-800 text-xs font-black flex items-center justify-center gap-1.5 active-scale disabled:opacity-40"
                    >
                      <Plus size={14} strokeWidth={2.6} />
                      Compartir
                      {s.joinable.length > 0 && (
                        <span className="ml-1 px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] leading-none tabular-nums whitespace-nowrap">
                          +{s.joinable.length} {s.joinable.length === 1 ? 'grupo' : 'grupos'}
                        </span>
                      )}
                    </button>
                  ) : (
                    s.sharedMine.length === 0 && (
                      <p className="text-xs text-violet-800 py-1">No quedan unidades libres para compartir.</p>
                    )
                  )}
                </div>
              </>
            )}
          </div>
        );
      })}

      {/* Hoja: compartir una unidad */}
      {sheetLine && (() => {
        const joinable = sheetLine.assignments.filter(
          (a) => a.personIds.length > 0 && !a.personIds.includes(myPid) && a.units > 0
        );
        const used = sheetLine.assignments.reduce((sum, a) => (a.personIds.length > 0 ? sum + a.units : sum), 0);
        const remaining = Math.max(0, sheetLine.quantity - used);
        const picked = draft?.personIds ?? [];
        return (
          <BottomSheet
            onClose={closeShare}
            ariaLabel={`Compartir ${sheetLine.description}`}
            header={
              <div className="px-5 pt-3 pb-1 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-lg font-black text-gray-900">Compartir</h3>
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
                    disabled={busy || picked.length === 0}
                    onClick={async () => {
                      const ok = await run(sheetLine.id, [
                        { id: crypto.randomUUID(), units: draft.units, personIds: [myPid, ...picked] },
                      ]);
                      if (ok) closeShare();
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
                  {joinable.map((asgn) => {
                    const names = ticket.participants.filter((p) => asgn.personIds.includes(p.id)).map((p) => labelOf(p));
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
                            Pasarías a {withUnitsSuffix(fractionTerm(asgn.units, asgn.personIds.length + 1))}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            const ok = await run(sheetLine.id, [{ ...asgn, personIds: [...asgn.personIds, myPid] }]);
                            if (ok) closeShare();
                          }}
                          className="min-h-[44px] px-4 rounded-xl bg-violet-600 text-white text-xs font-black active-scale shrink-0 disabled:opacity-40"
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
                      <span className="text-sm font-bold text-gray-800">Unidades a compartir</span>
                      <UnitsStepper
                        value={draft.units}
                        canIncrease={draft.units < remaining - EPS}
                        onChange={(v) => setDraft({ ...draft, units: v })}
                      />
                    </div>
                  )}
                  {otherPeople.length === 0 && (
                    <p className="text-sm text-gray-600">No hay más personas en el ticket.</p>
                  )}
                  {otherPeople.map((p) => {
                    const locked = protectedIds.has(p.id);
                    return (
                      <PersonCheckRow
                        key={p.id}
                        name={labelOf(p)}
                        checked={picked.includes(p.id)}
                        locked={locked}
                        hint={locked ? 'Con la app: se une ella o él desde su móvil' : undefined}
                        onToggle={() =>
                          setDraft({
                            ...draft,
                            personIds: picked.includes(p.id)
                              ? picked.filter((id) => id !== p.id)
                              : [...picked, p.id],
                          })
                        }
                      />
                    );
                  })}
                  <div className="flex items-center justify-between gap-3 px-3.5 py-3 rounded-2xl bg-indigo-50 text-indigo-950">
                    <span className="text-sm leading-snug">
                      {picked.length === 0
                        ? 'Elige con quién la compartes'
                        : `${draft.units} ${draft.units === 1 ? 'ud' : 'uds'} entre ${picked.length + 1} personas`}
                      {picked.length > 0 && (
                        <>
                          <br />
                          <b>{withUnitsSuffix(fractionTerm(draft.units, picked.length + 1))} cada una</b>
                        </>
                      )}
                    </span>
                    {picked.length > 0 && (
                      <b className="text-xl tabular-nums shrink-0">
                        {formatMoney((draft.units * sheetLine.unitPrice) / (picked.length + 1))}
                      </b>
                    )}
                  </div>
                </section>
              ) : (
                joinable.length === 0 && (
                  <p className="text-sm text-gray-600">No quedan unidades libres para compartir.</p>
                )
              )}
            </div>
          </BottomSheet>
        );
      })()}

      {/* Hoja: editar, salir o eliminar un reparto compartido */}
      {editLine && editAsgn && (() => {
        const used = editLine.assignments.reduce((sum, a) => (a.personIds.length > 0 ? sum + a.units : sum), 0);
        const hasAppPeople = editAsgn.personIds.some((id) => protectedIds.has(id));
        const count = editAsgn.personIds.length;
        const change = (personIds: string[]) => run(editLine.id, [{ ...editAsgn, personIds }]);
        return (
          <BottomSheet
            onClose={closeEdit}
            ariaLabel="Editar reparto compartido"
            header={
              <div className="px-5 pt-3 pb-1 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-lg font-black text-gray-900">Editar unidad compartida</h3>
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
              <h4 className="text-[11px] font-black uppercase tracking-widest text-gray-600">Quién la comparte</h4>

              {hasAppPeople ? (
                <p className="text-xs text-gray-600">
                  Hay personas con la app en este reparto: cada una se une o sale desde su móvil, y solo la
                  administradora puede cambiar las unidades.
                </p>
              ) : (
                <div className="flex items-center justify-between gap-3 px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-2xl">
                  <span className="text-sm font-bold text-gray-800">Unidades del reparto</span>
                  <UnitsStepper
                    value={editAsgn.units}
                    canIncrease={used < editLine.quantity - EPS}
                    onChange={(v) => run(editLine.id, [{ ...editAsgn, units: v }])}
                  />
                </div>
              )}

              {ticket.participants.map((p) => {
                const checked = editAsgn.personIds.includes(p.id);
                const isSelf = p.id === myPid;
                const locked = protectedIds.has(p.id);
                return (
                  <PersonCheckRow
                    key={p.id}
                    name={isSelf ? `${myName} (tú)` : labelOf(p)}
                    checked={checked}
                    locked={locked}
                    hint={protectedIds.has(p.id) ? 'Con la app' : isSelf && checked ? 'Desmarca para salir' : undefined}
                    onToggle={() =>
                      change(
                        checked
                          ? editAsgn.personIds.filter((id) => id !== p.id)
                          : [...editAsgn.personIds, p.id]
                      )
                    }
                  />
                );
              })}

              <div className="flex items-center justify-between gap-3 px-3.5 py-3 rounded-2xl bg-indigo-50 text-indigo-950">
                <span className="text-sm leading-snug">
                  {`${editAsgn.units} ${editAsgn.units === 1 ? 'ud' : 'uds'} entre ${count} ${count === 1 ? 'persona' : 'personas'}`}
                  <br />
                  <b>{withUnitsSuffix(fractionTerm(editAsgn.units, count))} cada una</b>
                </span>
                <b className="text-xl tabular-nums shrink-0">
                  {formatMoney((editAsgn.units * editLine.unitPrice) / Math.max(count, 1))}
                </b>
              </div>

              <div className="border-t border-gray-200 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    const ok = await change(editAsgn.personIds.filter((id) => id !== myPid));
                    if (ok) closeEdit();
                  }}
                  className="w-full min-h-[56px] flex items-center gap-3 text-left active-scale disabled:opacity-40"
                >
                  <LogOut size={20} className="text-gray-600 shrink-0" />
                  <span>
                    <b className="block text-sm text-gray-900">Salir del reparto</b>
                    <span className="block text-xs text-gray-600">
                      Dejas de compartirla. Los demás la mantienen.
                    </span>
                  </span>
                </button>

                {!hasAppPeople &&
                  (!confirmDelete ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="w-full min-h-[56px] flex items-center gap-3 text-left active-scale"
                    >
                      <Trash2 size={20} className="text-red-700 shrink-0" />
                      <span>
                        <b className="block text-sm text-red-700">Eliminar este reparto</b>
                        <span className="block text-xs text-red-900">Las unidades quedarán sin asignar.</span>
                      </span>
                    </button>
                  ) : (
                    <div className="p-3 rounded-2xl bg-red-50 border border-red-200 space-y-2">
                      <p className="text-sm text-red-900 font-bold">
                        ¿Eliminar este reparto? Las unidades quedarán sin asignar.
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="flex-1 min-h-[44px] rounded-xl bg-white border border-gray-200 text-sm font-black text-gray-700 active-scale"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            const ok = await run(editLine.id, [], [editAsgn.id]);
                            if (ok) closeEdit();
                          }}
                          className="flex-1 min-h-[44px] rounded-xl bg-red-600 text-white text-sm font-black active-scale disabled:opacity-40"
                        >
                          Eliminar
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          </BottomSheet>
        );
      })()}
    </div>
  );
};

export default MyShareEditor;
