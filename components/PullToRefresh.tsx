import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, Check, WifiOff, ArrowDown } from 'lucide-react';

interface PullToRefreshProps {
  /** Vuelve a cargar los datos. Si lanza un error se muestra "Sin conexión". */
  onRefresh: () => void | Promise<void>;
  /** Desactiva el gesto (p. ej. en modo selección o mientras se edita). */
  disabled?: boolean;
  children: React.ReactNode;
}

const THRESHOLD = 64; // px que hay que arrastrar para refrescar
const MAX_PULL = 96;
const HOLD = 48; // altura mientras carga

const isScrollable = (el: HTMLElement) => {
  const oy = getComputedStyle(el).overflowY;
  return oy === 'auto' || oy === 'scroll';
};

const findScrollParent = (el: HTMLElement | null): HTMLElement | null => {
  let node = el?.parentElement ?? null;
  while (node && node !== document.body) {
    if (isScrollable(node)) return node;
    node = node.parentElement;
  }
  return null;
};

/**
 * "Tirar hacia abajo para actualizar". Solo actúa si el contenido está arriba del todo,
 * así que no molesta al hacer scroll normal. También evita que el navegador recargue la página.
 */
const PullToRefresh: React.FC<PullToRefreshProps> = ({ onRefresh, disabled = false, children }) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const [pull, setPull] = useState(0);
  const [phase, setPhase] = useState<'idle' | 'pulling' | 'refreshing' | 'done' | 'error'>('idle');
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  useEffect(() => {
    const root = rootRef.current;
    if (!root || disabled) return;
    const scroller = findScrollParent(root);

    // Evita la recarga nativa del navegador (Android) y el rebote que la acompaña.
    const prevOverscroll = scroller?.style.overscrollBehaviorY ?? '';
    if (scroller) scroller.style.overscrollBehaviorY = 'contain';

    let startY = 0;
    let startX = 0;
    let tracking = false;
    let active = false;
    let current = 0;
    let timer: number | undefined;

    const atTop = () => (scroller ? scroller.scrollTop <= 0 : window.scrollY <= 0);

    const finish = async () => {
      if (current >= THRESHOLD) {
        setPhase('refreshing');
        setPull(HOLD);
        const started = Date.now();
        let failed = false;
        try {
          await onRefreshRef.current();
        } catch {
          failed = true;
        }
        const wait = Math.max(0, 500 - (Date.now() - started));
        await new Promise((r) => window.setTimeout(r, wait));
        setPhase(failed ? 'error' : 'done');
        timer = window.setTimeout(() => {
          setPull(0);
          setPhase('idle');
        }, 800);
      } else {
        setPull(0);
        setPhase('idle');
      }
      current = 0;
    };

    const onStart = (e: TouchEvent) => {
      if (phaseRef.current === 'refreshing' || phaseRef.current === 'done' || phaseRef.current === 'error') return;
      if (e.touches.length !== 1 || !atTop()) return;
      tracking = true;
      active = false;
      startY = e.touches[0].clientY;
      startX = e.touches[0].clientX;
    };

    const onMove = (e: TouchEvent) => {
      if (!tracking) return;
      const dy = e.touches[0].clientY - startY;
      const dx = e.touches[0].clientX - startX;
      if (!active) {
        if (dy < -4 || Math.abs(dx) > Math.abs(dy)) {
          tracking = false; // es un scroll normal o un gesto horizontal
          return;
        }
        if (dy < 8 || !atTop()) return;
        active = true;
        setPhase('pulling');
      }
      if (e.cancelable) e.preventDefault();
      current = Math.min(MAX_PULL, dy * 0.5);
      setPull(current);
    };

    const onEnd = () => {
      if (!tracking) return;
      tracking = false;
      if (!active) return;
      active = false;
      void finish();
    };

    root.addEventListener('touchstart', onStart, { passive: true });
    root.addEventListener('touchmove', onMove, { passive: false });
    root.addEventListener('touchend', onEnd);
    root.addEventListener('touchcancel', onEnd);
    return () => {
      root.removeEventListener('touchstart', onStart);
      root.removeEventListener('touchmove', onMove);
      root.removeEventListener('touchend', onEnd);
      root.removeEventListener('touchcancel', onEnd);
      window.clearTimeout(timer);
      if (scroller) scroller.style.overscrollBehaviorY = prevOverscroll;
    };
  }, [disabled]);

  const ready = pull >= THRESHOLD;
  const label =
    phase === 'refreshing' ? 'Actualizando…' : phase === 'done' ? 'Actualizado' : phase === 'error' ? 'Sin conexión' : ready ? 'Suelta para actualizar' : 'Tira para actualizar';

  return (
    <div ref={rootRef} className="relative">
      <div
        className="absolute left-0 right-0 top-0 flex flex-col items-center justify-center overflow-hidden pointer-events-none text-indigo-700"
        style={{
          height: pull,
          transition: phase === 'pulling' ? 'none' : 'height 200ms ease',
        }}
        aria-live="polite"
      >
        {pull > 8 && (
          <div className="flex flex-col items-center gap-0.5">
            {phase === 'refreshing' ? (
              <RefreshCw size={20} className="animate-spin" aria-hidden="true" />
            ) : phase === 'done' ? (
              <Check size={20} aria-hidden="true" />
            ) : phase === 'error' ? (
              <WifiOff size={20} aria-hidden="true" />
            ) : (
              <ArrowDown
                size={20}
                aria-hidden="true"
                style={{ transform: ready ? 'rotate(180deg)' : 'none', transition: 'transform 150ms ease' }}
              />
            )}
            {pull >= 36 && <span className="text-[11px] font-bold">{label}</span>}
          </div>
        )}
      </div>
      <div style={{ paddingTop: pull, transition: phase === 'pulling' ? 'none' : 'padding-top 200ms ease' }}>
        {children}
      </div>
    </div>
  );
};

export default PullToRefresh;
