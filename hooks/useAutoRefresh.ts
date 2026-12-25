import { useEffect, useRef } from 'react';

/**
 * Ejecuta `callback` cada `intervalMs` mientras la pantalla esta a la vista, y de
 * inmediato al volver a la app (cambio de pestana o foco). No solapa llamadas.
 */
export function useAutoRefresh(callback: () => void | Promise<void>, intervalMs: number, enabled = true) {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => {
    if (!enabled) return;
    let running = false;
    const tick = async () => {
      if (running || document.visibilityState !== 'visible') return;
      running = true;
      try {
        await callbackRef.current();
      } catch {
        /* sin conexion: se reintenta en el siguiente ciclo */
      } finally {
        running = false;
      }
    };
    const timer = window.setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('focus', tick);
    };
  }, [intervalMs, enabled]);
}
