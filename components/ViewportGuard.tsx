'use client';
import { useEffect } from 'react';

/**
 * After the on-screen keyboard closes, iPhone can leave the screen shifted (a known iOS bug), which knocks the top
 * bar and tabs out of place. Only the content area scrolls in this app, never the page itself, so snapping the
 * window back to the top once typing ends is always safe and puts everything back where it belongs.
 */
export function ViewportGuard() {
  useEffect(() => {
    const vv = window.visualViewport;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const typing = () => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return false;
      return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
    };

    const settle = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (typing()) return; // keyboard still up: let iPhone keep the field in view
        if (vv && vv.scale > 1.01) return; // pinch-zoomed on purpose
        const shifted =
          window.scrollX !== 0 || window.scrollY !== 0 || (vv != null && (Math.abs(vv.offsetTop) > 0.5 || Math.abs(vv.offsetLeft) > 0.5));
        if (shifted) window.scrollTo(0, 0);
      }, 150);
    };

    document.addEventListener('focusout', settle);
    vv?.addEventListener('resize', settle);
    window.addEventListener('pageshow', settle);
    document.addEventListener('visibilitychange', settle);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('focusout', settle);
      vv?.removeEventListener('resize', settle);
      window.removeEventListener('pageshow', settle);
      document.removeEventListener('visibilitychange', settle);
    };
  }, []);

  return null;
}
