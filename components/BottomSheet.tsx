import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

interface BottomSheetProps {
  onClose: () => void;
  /** Texto para lectores de pantalla. */
  ariaLabel: string;
  /** Parte fija de arriba (título, cerrar, buscador...). */
  header: React.ReactNode;
  /** Parte fija de abajo (botones de acción). Queda siempre visible. */
  footer?: React.ReactNode;
  /** Contenido que se desplaza si no cabe. */
  children: React.ReactNode;
}

/** Zona realmente visible de la pantalla (se reduce al salir el teclado del móvil). */
const useVisibleBox = () => {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setBox({ top: vv.offsetTop, height: vv.height });
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);
  return box;
};

/**
 * Ventana que sale desde abajo. Siempre cabe en la parte visible de la pantalla:
 * la cabecera y los botones quedan fijos y solo se desplaza el contenido del medio.
 */
const BottomSheet: React.FC<BottomSheetProps> = ({ onClose, ariaLabel, header, footer, children }) => {
  const box = useVisibleBox();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Se dibuja directamente en <body>: así ningún contenedor con transformaciones, scroll o animaciones
  // de la pantalla de detrás puede descolocarla ni recortarla.
  const sheet = (
    <div className="fixed inset-0 z-[110] bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <div
        className="absolute left-0 right-0 flex items-end justify-center pointer-events-none"
        style={{ top: box?.top ?? 0, height: box ? box.height : '100dvh' }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel}
          onClick={(e) => e.stopPropagation()}
          className="pointer-events-auto bg-white w-full max-w-md rounded-t-3xl shadow-2xl flex flex-col animate-in slide-in-from-bottom-4 duration-200"
          style={{ maxHeight: '92%' }}
        >
          <div className="w-10 h-1.5 bg-gray-200 rounded-full mx-auto mt-3 shrink-0" />
          <div className="shrink-0">{header}</div>
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">{children}</div>
          {footer && (
            <div
              className="shrink-0 border-t border-gray-100"
              style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
            >
              {footer}
            </div>
          )}
          {!footer && <div className="shrink-0" style={{ height: 'max(0.75rem, env(safe-area-inset-bottom))' }} />}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(sheet, document.body) : sheet;
};

export default BottomSheet;
