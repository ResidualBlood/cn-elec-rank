import { describe, expect, it, vi } from 'vitest';
import {
  createCurveIntro,
  INTRO_END_MS,
  INTRO_MOVE_AT_MS,
  INTRO_PEAK_AT_MS,
  INTRO_REPLAY_APPROACH_MS,
  INTRO_REPLAY_AT_MS,
  INTRO_REPLAY_END_MS,
  INTRO_REPLAY_SWEEP_AT_MS,
  INTRO_RETURN_AT_MS,
} from './curve-intro';
import { TARIFF_DATASET } from './data';
import { rankProvinces } from './tariff-calc';
import { parseUrlState } from './url-state';

const provinces = TARIFF_DATASET.provinces;
const initial = parseUrlState('', provinces);
const resting = initial.monthlyKwh;
const visibleAt = 5000;

const rankAtKwh = (kwh: number) => rankProvinces(provinces, kwh, initial.mode, initial.selectedRegions);

describe('first visible electricity curve', () => {
  it('glides through the real readings and repeats once on the first-visible clock', () => {
    const intro = createCurveIntro(true, resting, rankAtKwh);
    const reading = () => intro.getSnapshot()?.ranked.find((row) => row.province.code === initial.provinceCode);
    intro.advance(visibleAt - 1);
    expect(intro.getSnapshot()?.kwh).toBe(150);
    expect(reading()?.monthlyBill).toBeCloseTo(79.24, 2);
    expect(reading()?.rank).toBe(11);
    expect(intro.getSnapshot()?.compactTitle).toBe(false);

    intro.markVisible(visibleAt);
    intro.markVisible(visibleAt + 20);
    intro.advance(visibleAt + INTRO_MOVE_AT_MS + 900);
    expect(intro.getSnapshot()?.kwh).toBeGreaterThan(150);
    expect(intro.getSnapshot()?.kwh).toBeLessThan(400);
    expect(intro.getSnapshot()?.compactTitle).toBe(true);
    intro.advance(visibleAt + INTRO_PEAK_AT_MS);
    expect(intro.getSnapshot()?.kwh).toBe(400);
    expect(reading()?.monthlyBill).toBeCloseTo(219.82, 2);
    expect(reading()?.rank).toBe(21);
    intro.advance(visibleAt + INTRO_RETURN_AT_MS + 700);
    expect(intro.getSnapshot()?.kwh).toBeGreaterThan(300);
    expect(intro.getSnapshot()?.kwh).toBeLessThan(400);
    intro.advance(visibleAt + INTRO_END_MS);
    expect(intro.getSnapshot()).toBeNull();
    expect(intro.canGuide()).toBe(true);

    intro.advance(visibleAt + INTRO_REPLAY_AT_MS - 1);
    expect(intro.getSnapshot()).toBeNull();
    intro.advance(visibleAt + INTRO_REPLAY_AT_MS + INTRO_REPLAY_APPROACH_MS);
    expect(intro.getSnapshot()?.kwh).toBe(150);
    intro.advance(visibleAt + INTRO_REPLAY_AT_MS + INTRO_REPLAY_SWEEP_AT_MS + INTRO_PEAK_AT_MS - INTRO_MOVE_AT_MS);
    expect(intro.getSnapshot()?.kwh).toBe(400);
    intro.advance(visibleAt + INTRO_REPLAY_END_MS);
    expect(intro.getSnapshot()).toBeNull();
    expect(intro.canGuide()).toBe(false);
    intro.advance(visibleAt + INTRO_REPLAY_AT_MS * 4);
    expect(intro.getSnapshot()).toBeNull();
  });

  it.each([INTRO_MOVE_AT_MS, INTRO_REPLAY_AT_MS])(
    'honors both input and frame order at %d ms without another published frame',
    (boundary) => {
      for (const frameFirst of [false, true]) {
        const rank = vi.fn(rankAtKwh);
        const intro = createCurveIntro(true, resting, rank);
        intro.markVisible(visibleAt);
        intro.advance(visibleAt + boundary - 1);
        if (frameFirst) {
          intro.advance(visibleAt + boundary);
        }
        intro.stop();
        rank.mockClear();
        const listener = vi.fn();
        const unsubscribe = intro.subscribe(listener);

        intro.advance(visibleAt + boundary);
        intro.advance(visibleAt + INTRO_REPLAY_AT_MS + 2000);
        expect(intro.getSnapshot()).toBeNull();
        expect(listener).not.toHaveBeenCalled();
        expect(rank).not.toHaveBeenCalled();
        unsubscribe();
      }
    },
  );

  it('holds the rendered usage for a grab, then clears it on commit or cancel', () => {
    const intro = createCurveIntro(true, resting, rankAtKwh);
    intro.markVisible(visibleAt);
    intro.advance(visibleAt + INTRO_MOVE_AT_MS + 950);
    const visible = intro.getSnapshot();
    intro.hold();
    intro.advance(visibleAt + INTRO_PEAK_AT_MS);
    expect(intro.getSnapshot()).toBe(visible);
    expect(intro.isPlaying()).toBe(false);
    expect(intro.canGuide()).toBe(false);
    intro.stop();
    intro.advance(visibleAt + INTRO_REPLAY_AT_MS + 2000);
    expect(intro.getSnapshot()).toBeNull();
  });

  it('skips an ineligible entry and permanently stops after leaving a visible chart', () => {
    const rank = vi.fn(rankAtKwh);
    const direct = createCurveIntro(false, resting, rank);
    direct.markVisible(visibleAt);
    direct.advance(visibleAt + INTRO_PEAK_AT_MS);
    expect(direct.getSnapshot()).toBeNull();
    expect(rank).not.toHaveBeenCalled();

    const intro = createCurveIntro(true, resting, rank);
    intro.markVisible(visibleAt);
    intro.leaveViewport();
    intro.markVisible(visibleAt + 500);
    intro.advance(visibleAt + INTRO_PEAK_AT_MS);
    expect(intro.getSnapshot()).toBeNull();
  });
});
