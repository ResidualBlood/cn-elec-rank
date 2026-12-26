import { curvePointerIntent } from './curve-pointer';
import {
  drawPaperCharge, drawPaperDischarge, drawPaperGlow, makeDischargeFibres, makePaperGlow, type PaperCore,
} from './paper-discharge';

const CHARGE_VISIBLE_MS = 760;
const RELEASE_MIN_MS = 1650;
const AUTO_DISCHARGE_MS = 4750;
const FOLLOW_MS = 35;
const REBOUND_MS = 330;
const RECOIL_MS = 415;
const SCATTER_MS = 1620;
const PAPER_SCROLL_ANCHOR = 'data-paper-hold';

const curveSurface = 'canvas.curve-canvas';
const interactive = [
  'a', 'button', 'input', 'select', 'textarea', 'label', 'summary', 'img', 'iframe', 'video',
  '[contenteditable]:not([contenteditable="false"])', '[tabindex]:not([tabindex="-1"])', '[role="button"]', '[role="slider"]',
].join(',');
const reservedCurvePresses = new WeakSet<PointerEvent>();
const consumedCurveEvents = new WeakSet<PointerEvent>();

interface Hold {
  id: number;
  since: number;
  lastFrame: number;
  onCurve: boolean;
  startX: number;
  startY: number;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  fired: boolean;
  focusAfterClick: HTMLElement | null;
}

interface Discharge {
  x: number;
  y: number;
  since: number;
  energy: number;
  burst: boolean;
}

interface PressFrame {
  core: PaperCore;
  dim: number;
}

export function reserveCurvePress(event: PointerEvent): void {
  reservedCurvePresses.add(event);
}

export function isPaperPressEvent(event: PointerEvent): boolean {
  return consumedCurveEvents.has(event);
}

function chargeAt(age: number): number {
  return Math.max(0, Math.min(1, (age - CHARGE_VISIBLE_MS) / (AUTO_DISCHARGE_MS - CHARGE_VISIBLE_MS)));
}

function hitsText(x: number, y: number): boolean {
  const caret = document.caretPositionFromPoint?.(x, y);
  const fallback = caret ? null : document.caretRangeFromPoint?.(x, y);
  const node = caret?.offsetNode ?? fallback?.startContainer;
  const offset = caret?.offset ?? fallback?.startOffset;
  if (!(node instanceof Text) || offset === undefined) return false;
  const range = document.createRange();
  range.setStart(node, Math.max(0, offset - 1));
  range.setEnd(node, Math.min(node.length, offset + 1));
  return Array.from(range.getClientRects()).some(rect =>
    x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom);
}

function insideViewport(x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight;
}

function clearSelection(): void {
  const selection = document.getSelection();
  if (selection && !selection.isCollapsed) selection.removeAllRanges();
}

export class PaperPress {
  private hold: Hold | null = null;
  private discharge: Discharge | null = null;
  private consumedCurveId: number | null = null;
  private scrollAnchor = 0;
  private readonly fibres;
  private glow: HTMLCanvasElement | null | undefined;

  constructor(random: () => number) {
    this.fibres = makeDischargeFibres(random);
  }

  down(event: PointerEvent, enabled: boolean): void {
    if (!event.isPrimary || event.pointerType !== 'mouse' || event.button !== 0 || event.buttons !== 1) return;
    this.cancel();
    this.consumedCurveId = null;
    if (!enabled) return;
    const { target, clientX, clientY, pointerId, timeStamp, altKey, ctrlKey, metaKey, shiftKey } = event;
    if (!(target instanceof Element) || altKey || ctrlKey || metaKey || shiftKey || target instanceof SVGElement ||
      reservedCurvePresses.has(event) ||
      document.querySelector('dialog[open], [aria-modal="true"]')) return;
    const onCurve = target.matches(curveSurface);
    if (!onCurve && (target.closest(interactive) || hitsText(clientX, clientY))) return;
    if (!onCurve) document.documentElement.setAttribute(PAPER_SCROLL_ANCHOR, '');
    this.scrollAnchor = window.scrollY;
    this.hold = {
      id: pointerId, since: timeStamp, lastFrame: timeStamp, onCurve, startX: clientX, startY: clientY,
      x: clientX, y: clientY, targetX: clientX, targetY: clientY, fired: false, focusAfterClick: null,
    };
  }

  move(event: PointerEvent): void {
    const hold = this.hold;
    const { clientX: x, clientY: y, pointerId, timeStamp } = event;
    if (hold?.id === pointerId) {
      const charged = timeStamp - hold.since >= CHARGE_VISIBLE_MS;
      if (event.buttons !== 1 || !insideViewport(x, y)) {
        this.cancel();
      } else if (hold.onCurve && !charged &&
        curvePointerIntent(x - hold.startX, y - hold.startY, event.pointerType) !== 'waiting') {
        this.hold = null;
      } else {
        if (hold.onCurve && charged) this.consumedCurveId = pointerId;
        hold.targetX = x;
        hold.targetY = y;
      }
    }
    if (this.consumedCurveId === pointerId) consumedCurveEvents.add(event);
  }

  up(event: PointerEvent): void {
    const hold = this.hold;
    if (event.button !== 0) return;
    if (hold?.id === event.pointerId) {
      const age = event.timeStamp - hold.since;
      if (!insideViewport(event.clientX, event.clientY)) {
        this.cancel();
      } else if (!hold.fired && age >= CHARGE_VISIBLE_MS) {
        this.release(hold, event.timeStamp, event.clientX, event.clientY, age >= RELEASE_MIN_MS);
      } else if (age < CHARGE_VISIBLE_MS) {
        hold.focusAfterClick?.focus({ preventScroll: true });
      }
      this.hold = null;
      if (!this.discharge) this.restoreScrollAnchoring();
    }
    if (this.consumedCurveId === event.pointerId) {
      consumedCurveEvents.add(event);
      this.consumedCurveId = null;
    }
  }

  select(event: Event): void {
    if (!this.hold || this.hold.onCurve) return;
    clearSelection();
    event.preventDefault();
  }

  focusBlank(event: MouseEvent): void {
    if (!this.hold || this.hold.onCurve || event.button !== 0 || !(event.target instanceof Element)) return;
    const anchor = event.target.closest('[tabindex="-1"]');
    if (!(anchor instanceof HTMLElement)) return;
    this.hold.focusAfterClick = anchor;
    this.select(event);
  }

  cancel(): void {
    const hold = this.hold;
    if (hold?.onCurve) this.consumedCurveId = hold.id;
    this.hold = null;
    this.discharge = null;
    this.restoreScrollAnchoring();
  }

  private restoreScrollAnchoring(): void {
    document.documentElement.removeAttribute(PAPER_SCROLL_ANCHOR);
  }

  lostCapture(event: PointerEvent): void {
    if (this.hold?.onCurve && this.hold.id === event.pointerId) this.cancel();
  }

  scroll(): void {
    if (Math.abs(window.scrollY - this.scrollAnchor) > 4) this.cancel();
  }

  private release(hold: Hold, now: number, x: number, y: number, burst: boolean): void {
    hold.fired = burst;
    if (hold.onCurve) this.consumedCurveId = hold.id;
    this.discharge = { x, y, since: now, energy: chargeAt(now - hold.since), burst };
  }

  draw(ctx: CanvasRenderingContext2D, now: number, width: number, height: number): PressFrame | null {
    const hold = this.hold;
    if (!hold && !this.discharge) return null;
    if (hold && !hold.fired) {
      const follow = 1 - Math.exp(-Math.max(0, now - hold.lastFrame) / FOLLOW_MS);
      hold.lastFrame = now;
      hold.x += (hold.targetX - hold.x) * follow;
      hold.y += (hold.targetY - hold.y) * follow;
      if (now - hold.since >= AUTO_DISCHARGE_MS) this.release(hold, now, hold.targetX, hold.targetY, true);
    }
    const discharge = this.discharge;
    const holdingCharge = hold && !hold.fired && now - hold.since >= CHARGE_VISIBLE_MS;
    if (!discharge && !holdingCharge) return null;
    if (this.glow === undefined) this.glow = makePaperGlow();
    const scale = Math.max(0.72, Math.min(1.35, height / 900));
    if (discharge) {
      const { x, y, energy, burst } = discharge;
      const age = Math.max(0, now - discharge.since);
      if (!burst && age < REBOUND_MS) {
        const fade = 1 - age / REBOUND_MS;
        return { core: drawPaperCharge(ctx, this.fibres, x, y, scale, energy, now, 0, fade), dim: 0 };
      }
      if (burst && age < RECOIL_MS) {
        const recoil = age / RECOIL_MS;
        const radius = (100 + 105 * energy) * (1 - recoil * 0.67) * scale;
        drawPaperGlow(ctx, this.glow, x, y, radius, 0.25 + 0.58 * recoil, width, height);
        return {
          core: drawPaperCharge(ctx, this.fibres, x, y, scale, energy, now, recoil),
          dim: 0.11 * energy + 0.24 * recoil,
        };
      }
      if (burst && age < RECOIL_MS + SCATTER_MS) {
        const progress = (age - RECOIL_MS) / SCATTER_MS;
        const reach = Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
        const spread = 1 - Math.pow(Math.max(0, 1 - progress * 1.9), 2.35);
        const radius = 40 * scale + reach * spread * 1.07;
        const fade = Math.min(1, (1 - progress) / 0.43);
        drawPaperGlow(ctx, this.glow, x, y, radius, 0.94 * Math.sqrt(fade), width, height);
        return { core: drawPaperDischarge(ctx, this.fibres, x, y, scale, radius, energy, progress), dim: 0.33 * fade };
      }
      this.discharge = null;
      if (!hold) this.restoreScrollAnchoring();
    }
    if (holdingCharge) {
      const { x, y } = hold;
      const charge = chargeAt(now - hold.since);
      if (charge > 0) drawPaperGlow(ctx, this.glow, x, y, (85 + 125 * charge) * scale, 0.25 * charge, width, height);
      return { core: drawPaperCharge(ctx, this.fibres, x, y, scale, charge, now), dim: 0.14 * charge ** 1.45 };
    }
    return null;
  }
}
