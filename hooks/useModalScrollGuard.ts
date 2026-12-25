import { useEffect } from 'react';

/** Ventanas emergentes con fondo oscuro que tapan toda la pantalla. */
const OVERLAY_SELECTOR = '.fixed.inset-0[class*="bg-black"]';

const isScrollable = (el: HTMLElement): boolean => {
  const oy = getComputedStyle(el).overflowY;
  return (oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1;
};

/**
 * Evita que, al hacer scroll con el dedo dentro de una ventana emergente, se mueva
 * la pantalla de detras. El gesto solo se permite si algo DENTRO de la ventana puede
 * desplazarse en esa direccion; si no (o si ya esta en el limite), se bloquea.
 * Se activa una sola vez para toda la app.
 */
export function useModalScrollGuard() {
  useEffect(() => {
    let lastY = 0;
    let lastX = 0;

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      lastY = e.touches[0].clientY;
      lastX = e.touches[0].clientX;
    };

    const onMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const target = e.target as HTMLElement | null;
      const overlay = target?.closest?.(OVERLAY_SELECTOR) as HTMLElement | null;
      const y = e.touches[0].clientY;
      const x = e.touches[0].clientX;
      const dy = y - lastY;
      const dx = x - lastX;
      lastY = y;
      lastX = x;
      if (!overlay || !target) return;
      if (Math.abs(dx) > Math.abs(dy)) return; // gesto horizontal

      let el: HTMLElement | null = target;
      while (el) {
        if (isScrollable(el)) {
          const canScroll =
            dy > 0
              ? el.scrollTop > 0
              : el.scrollTop + el.clientHeight < el.scrollHeight - 1;
          if (canScroll) return; // se mueve el contenido de la ventana
        }
        if (el === overlay) break;
        el = el.parentElement;
      }
      if (e.cancelable) e.preventDefault();
    };

    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchmove', onMove, { passive: false });
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchmove', onMove);
    };
  }, []);
}
