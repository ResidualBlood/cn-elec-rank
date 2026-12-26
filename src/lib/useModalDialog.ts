import { useCallback, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react';

export function useModalDialog() {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return ref;
}

export function keepDialogTab(event: KeyboardEvent<HTMLDialogElement>): void {
  if (event.key !== 'Tab') return;
  const stops = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('a[href], button, input, [tabindex]'))
    .filter(node => node.tabIndex >= 0 && !node.matches(':disabled') && node.getClientRects().length > 0);
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (event.shiftKey && event.target === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && event.target === last) {
    event.preventDefault();
    first.focus();
  }
}

export function useModalTrigger(open: boolean, fallback?: RefObject<HTMLButtonElement | null>) {
  const triggerRef = useRef<{ element: HTMLButtonElement; scrollY: number } | null>(null);

  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    if (open || !trigger) return;
    triggerRef.current = null;
    const button = trigger.element.isConnected ? trigger.element : fallback?.current;
    if (!button) return;
    button.focus({ preventScroll: true });
    if (window.scrollY !== trigger.scrollY) window.scrollTo({ top: trigger.scrollY, behavior: 'instant' });
    const { top, bottom } = button.getBoundingClientRect();
    if (top < 0 || bottom > window.innerHeight) {
      button.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
  }, [open, fallback]);

  return useCallback((element: HTMLButtonElement | null): void => {
    triggerRef.current = element ? { element, scrollY: window.scrollY } : null;
  }, []);
}
