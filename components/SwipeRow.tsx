import React, { useRef, useState } from 'react';

export interface SwipeAction {
  key: string;
  label: string;
  icon: React.ReactNode;
  /** Colores del boton, p. ej. "bg-red-600 text-white". */
  className: string;
  onClick: () => void;
}

interface SwipeRowProps {
  actions: SwipeAction[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled?: boolean;
  /** Se llama al empezar a arrastrar (p. ej. para cancelar una pulsacion larga). */
  onDragStart?: () => void;
  /** Clase de redondeo de la tarjeta, para que el recorte coincida. */
  roundedClass?: string;
  children: React.ReactNode;
}

const ACTION_WIDTH = 76;
const LOCK_PX = 8;

/**
 * Fila que se desliza hacia la izquierda y deja ver acciones, como los chats de WhatsApp.
 * Los botones tambien estan en el menu de la fila: deslizar es un atajo, no la unica via.
 */
const SwipeRow: React.FC<SwipeRowProps> = ({
  actions,
  open,
  onOpenChange,
  disabled,
  onDragStart,
  roundedClass = 'rounded-xl',
  children,
}) => {
  const total = ACTION_WIDTH * actions.length;
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  const startRef = useRef<{ x: number; y: number; base: number; locked: boolean } | null>(null);
  const movedRef = useRef(false);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    startRef.current = { x: e.clientX, y: e.clientY, base: open ? -total : 0, locked: false };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (!start.locked) {
      if (Math.abs(dy) > LOCK_PX && Math.abs(dy) > Math.abs(dx)) {
        startRef.current = null; // es un desplazamiento vertical de la lista
        return;
      }
      if (Math.abs(dx) > LOCK_PX && Math.abs(dx) > Math.abs(dy)) {
        start.locked = true;
        movedRef.current = true;
        onDragStart?.();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* ignorar */
        }
      } else {
        return;
      }
    }
    setDragOffset(Math.max(-total, Math.min(0, start.base + dx)));
  };

  const finish = () => {
    const start = startRef.current;
    startRef.current = null;
    if (start?.locked && dragOffset !== null) {
      onOpenChange(dragOffset < -total / 2);
    }
    setDragOffset(null);
    if (movedRef.current) {
      // El click que sigue a un arrastre no debe abrir el ticket.
      window.setTimeout(() => {
        movedRef.current = false;
      }, 0);
    }
  };

  const onClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (movedRef.current) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (open) {
      e.preventDefault();
      e.stopPropagation();
      onOpenChange(false);
    }
  };

  const offset = dragOffset !== null ? dragOffset : open ? -total : 0;

  return (
    <div className={`relative overflow-hidden ${roundedClass}`}>
      <div
        className="absolute inset-y-0 right-0 flex"
        style={{ width: total }}
        aria-hidden={!open}
      >
        {actions.map((a) => (
          <button
            key={a.key}
            type="button"
            tabIndex={open ? 0 : -1}
            onClick={(e) => {
              e.stopPropagation();
              a.onClick();
            }}
            className={`flex flex-col items-center justify-center gap-1 text-[11px] font-bold ${a.className}`}
            style={{ width: ACTION_WIDTH }}
          >
            {a.icon}
            {a.label}
          </button>
        ))}
      </div>
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={finish}
        onClickCapture={onClickCapture}
        className="relative"
        style={{
          transform: `translateX(${offset}px)`,
          transition: dragOffset === null ? 'transform 180ms ease-out' : 'none',
          touchAction: 'pan-y',
        }}
      >
        {children}
      </div>
    </div>
  );
};

export default SwipeRow;
