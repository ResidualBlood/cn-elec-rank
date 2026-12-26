import type { RankedProvinceResult } from './tariff-calc';
import { prefersReducedMotion } from './useScrollReveal';

export const INTRO_START_KWH = 150;
export const INTRO_PEAK_KWH = 400;
export const CURVE_REVEAL_MS = 1180;
export const FOCUS_REVEAL_DELAY_MS = 670;
export const FOCUS_REVEAL_MS = 740;
export const INTRO_MOVE_AT_MS = 2300;
export const INTRO_PEAK_AT_MS = INTRO_MOVE_AT_MS + 2100;
export const INTRO_RETURN_AT_MS = INTRO_PEAK_AT_MS + 1950;
export const INTRO_END_MS = INTRO_RETURN_AT_MS + 1420;
export const INTRO_REPLAY_AT_MS = 24_000;
export const INTRO_REPLAY_APPROACH_MS = 1150;
export const INTRO_REPLAY_SWEEP_AT_MS = INTRO_REPLAY_APPROACH_MS + 1100;
export const INTRO_REPLAY_END_MS = INTRO_REPLAY_AT_MS + INTRO_REPLAY_SWEEP_AT_MS + INTRO_END_MS - INTRO_MOVE_AT_MS;

export interface CurveIntroFrame {
  kwh: number;
  compactTitle: boolean;
  ranked: readonly RankedProvinceResult[];
}

type Listener = () => void;
type CommitFrame = (commit: () => void) => void;

function glide(from: number, to: number, elapsed: number, duration: number): number {
  const progress = Math.min(1, Math.max(0, elapsed / duration));
  const eased = progress * progress * (3 - 2 * progress);
  return Math.round(from + (to - from) * eased);
}

export function canPlayCurveIntro(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  const navigation = window.performance.getEntriesByType('navigation')[0] as
    | PerformanceNavigationTiming
    | undefined;
  return (
    !window.location.search &&
    !window.location.hash &&
    !window.scrollY &&
    !document.hidden &&
    navigation?.type !== 'back_forward' &&
    !prefersReducedMotion()
  );
}

function readSweep(elapsed: number, restingKwh: number): number | null {
  if (elapsed < INTRO_MOVE_AT_MS) {
    return INTRO_START_KWH;
  }
  if (elapsed < INTRO_PEAK_AT_MS) {
    return glide(INTRO_START_KWH, INTRO_PEAK_KWH, elapsed - INTRO_MOVE_AT_MS, INTRO_PEAK_AT_MS - INTRO_MOVE_AT_MS);
  }
  if (elapsed < INTRO_RETURN_AT_MS) {
    return INTRO_PEAK_KWH;
  }
  if (elapsed < INTRO_END_MS) {
    return glide(INTRO_PEAK_KWH, restingKwh, elapsed - INTRO_RETURN_AT_MS, INTRO_END_MS - INTRO_RETURN_AT_MS);
  }
  return null;
}

export function createCurveIntro(
  eligible: boolean,
  restingKwh: number,
  rankAtKwh: (kwh: number) => readonly RankedProvinceResult[],
) {
  let snapshot: CurveIntroFrame | null = eligible
    ? { kwh: INTRO_START_KWH, compactTitle: false, ranked: rankAtKwh(INTRO_START_KWH) }
    : null;
  let firstVisibleAt: number | null = null;
  let stopped = !eligible;
  const listeners = new Set<Listener>();

  function publish(next: CurveIntroFrame | null): void {
    if (next === snapshot) {
      return;
    }
    snapshot = next;
    for (const listener of listeners) {
      listener();
    }
  }

  function advance(now: number, commitFrame: CommitFrame = (commit) => commit()): void {
    if (stopped || firstVisibleAt === null) {
      return;
    }
    const elapsed = now - firstVisibleAt;
    const replay = elapsed >= INTRO_REPLAY_AT_MS;
    const sinceReplay = elapsed - INTRO_REPLAY_AT_MS;
    const sweepElapsed = replay ? sinceReplay - INTRO_REPLAY_SWEEP_AT_MS + INTRO_MOVE_AT_MS : elapsed;
    const compactTitle = replay || elapsed >= INTRO_MOVE_AT_MS;
    const kwh = replay && sinceReplay < INTRO_REPLAY_APPROACH_MS
      ? glide(restingKwh, INTRO_START_KWH, sinceReplay, INTRO_REPLAY_APPROACH_MS)
      : readSweep(sweepElapsed, restingKwh);
    if (replay && kwh === null) {
      stopped = true;
    }
    if (kwh === null ? snapshot === null : snapshot?.kwh === kwh && snapshot.compactTitle === compactTitle) {
      return;
    }
    commitFrame(() => publish(kwh === null ? null : {
      kwh,
      compactTitle,
      ranked: snapshot?.kwh === kwh ? snapshot.ranked : rankAtKwh(kwh),
    }));
  }

  return {
    advance,
    getSnapshot: () => snapshot,
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    markVisible(now: number) {
      firstVisibleAt ??= now;
    },
    leaveViewport() {
      if (firstVisibleAt !== null) {
        stopped = true;
        publish(null);
      }
    },
    isDemonstrating: () => snapshot !== null,
    isPlaying: () => !stopped && snapshot !== null,
    canGuide: () => !stopped,
    hold() {
      stopped = true;
    },
    stop() {
      stopped = true;
      publish(null);
    },
  };
}

export type CurveIntro = ReturnType<typeof createCurveIntro>;
