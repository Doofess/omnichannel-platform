import { useEffect, useRef, type CSSProperties } from 'react';
import './backdrop.css';

const MAX_SHIFT = 6; // percent of the window the centre may move toward the pointer

function clamp(v: number): number {
  return Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, v));
}

/** Full-window layered radial gradients. The centre drifts toward the pointer unless the user asks for reduced motion. */
export function Backdrop() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    let pending = false;
    let x = 0;
    let y = 0;
    const apply = () => {
      pending = false;
      const dx = (x / Math.max(window.innerWidth, 1) - 0.5) * 2 * MAX_SHIFT;
      const dy = (y / Math.max(window.innerHeight, 1) - 0.5) * 2 * MAX_SHIFT;
      el.style.setProperty('--bx', `${50 + clamp(dx)}%`);
      el.style.setProperty('--by', `${50 + clamp(dy)}%`);
    };
    const onMove = (e: PointerEvent) => {
      x = e.clientX;
      y = e.clientY;
      if (pending) return;
      pending = true;
      frame = requestAnimationFrame(apply);
    };
    window.addEventListener('pointermove', onMove);
    return () => {
      window.removeEventListener('pointermove', onMove);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return <div ref={ref} className="backdrop" aria-hidden="true" style={{ '--bx': '50%', '--by': '50%' } as CSSProperties} />;
}
