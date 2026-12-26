import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';

const READING_STEP_KWH = 5;
const TOUCH_DIRECTION_THRESHOLD = 8;

interface ChapterReading {
  kwh: number;
  source: 'pointer' | 'keyboard';
}

interface ChapterTouch {
  id: number;
  x: number;
  y: number;
  horizontal: boolean;
}

export function useChapterReading(
  maxKwh: number,
  anchorKwh: number,
  ratioAt: (x: number, width: number) => number,
) {
  const [reading, setReading] = useState<ChapterReading | null>(null);
  const touch = useRef<ChapterTouch | null>(null);
  const reset = useCallback((): void => {
    touch.current = null;
    setReading(null);
  }, []);

  useEffect(() => {
    const hide = (): void => {
      if (document.hidden) {
        reset();
      }
    };
    window.addEventListener('blur', reset);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('blur', reset);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [reset]);

  const onPointerDown = (event: PointerEvent<Element>): void => {
    if (event.pointerType !== 'mouse' && event.isPrimary) {
      touch.current = { id: event.pointerId, x: event.clientX, y: event.clientY, horizontal: false };
    }
  };

  const onPointerMove = (event: PointerEvent<Element>): void => {
    if (event.pointerType !== 'mouse') {
      const contact = touch.current;
      if (contact?.id !== event.pointerId) {
        return;
      }
      if (!contact.horizontal) {
        const dx = Math.abs(event.clientX - contact.x);
        const dy = Math.abs(event.clientY - contact.y);
        if (dy >= TOUCH_DIRECTION_THRESHOLD && dy >= dx) {
          reset();
          return;
        }
        if (dx < TOUCH_DIRECTION_THRESHOLD || dx <= dy) {
          return;
        }
        contact.horizontal = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }
    }

    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width > 0) {
      const ratio = Math.max(0, Math.min(1, ratioAt(event.clientX - rect.left, rect.width)));
      const kwh = Math.round(ratio * maxKwh / READING_STEP_KWH) * READING_STEP_KWH;
      setReading(previous => previous?.kwh === kwh && previous.source === 'pointer' ? previous : { kwh, source: 'pointer' });
    }
  };

  const endTouch = (event: PointerEvent<Element>): void => {
    if (touch.current?.id === event.pointerId) {
      reset();
    }
  };

  const loseCapture = (event: PointerEvent<Element>): void => {
    if (event.target === event.currentTarget) {
      endTouch(event);
    }
  };

  const leave = (event: PointerEvent<Element>): void => {
    if (event.pointerType === 'mouse') {
      setReading(previous => previous?.source === 'pointer' ? null : previous);
    }
  };

  const onKeyDown = (event: KeyboardEvent<Element>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    if (event.key === 'Escape' && reading) {
      event.preventDefault();
      event.stopPropagation();
      reset();
      return;
    }

    const current = reading?.kwh ?? anchorKwh;
    let kwh: number;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        kwh = Math.min(maxKwh, current + READING_STEP_KWH);
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        kwh = Math.max(0, current - READING_STEP_KWH);
        break;
      case 'Home':
        kwh = 0;
        break;
      case 'End':
        kwh = maxKwh;
        break;
      default:
        return;
    }
    event.preventDefault();
    setReading({ kwh, source: 'keyboard' });
  };

  return {
    kwh: reading?.kwh ?? null,
    reset,
    attributes: {
      role: 'slider',
      tabIndex: 0,
      'aria-valuemin': 0,
      'aria-valuemax': maxKwh,
      'aria-valuenow': reading?.kwh ?? anchorKwh,
      onPointerDown,
      onPointerMove,
      onPointerUp: endTouch,
      onPointerCancel: endTouch,
      onLostPointerCapture: loseCapture,
      onPointerLeave: leave,
      onKeyDown,
      onBlur: reset,
    },
  };
}
