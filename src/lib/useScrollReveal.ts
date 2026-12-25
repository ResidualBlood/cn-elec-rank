import { useEffect, useState, type RefObject } from 'react';

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function useScrollReveal(ref: RefObject<HTMLElement | null>): boolean {
  const [revealed, setRevealed] = useState<boolean>(() => {
    if (typeof window === 'undefined') {
      return true;
    }
    return prefersReducedMotion() || typeof IntersectionObserver === 'undefined';
  });

  useEffect(() => {
    if (revealed) {
      return;
    }
    const node = ref.current;
    if (!node) {
      return;
    }
    const rect = node.getBoundingClientRect();
    if (rect.top < window.innerHeight * 0.96) {
      setRevealed(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setRevealed(true);
          observer.disconnect();
        }
      },
      { threshold: 0.06, rootMargin: '0px 0px -32px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, revealed]);

  return revealed;
}
