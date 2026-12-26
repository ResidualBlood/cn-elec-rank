import { describe, expect, it } from 'vitest';
import { TARIFF_DATASET } from './data';
import { buildFlowData, buildReversalData, buildStoryData, buildSubregionData } from './story-charts';
import {
  buildStoryPreviews,
  flowScene,
  flowShareContent,
  reversalScene,
  reversalShareContent,
  subregionScene,
  subregionShareContent,
} from './story-scenes';
import { createStoryShareImage } from './story-share-card';
import { storyScenarioState, type StoryJumpTarget } from './story-state';
import { rankProvinces } from './tariff-calc';
import { buildShareUrl, parseUrlState } from './url-state';

const provinces = TARIFF_DATASET.provinces;
const byCode = new Map(provinces.map((province) => [province.code, province]));

function shareScenario(target: StoryJumpTarget, chapter: string) {
  const url = new URL(buildShareUrl(storyScenarioState(target), provinces, 'https://example.test/cn-elec-rank/'));
  url.hash = chapter;
  const state = parseUrlState(url.search, provinces);
  const ranked = rankProvinces(provinces, state.monthlyKwh, state.mode, state.selectedRegions);
  return {
    url: url.toString(),
    state,
    bill: ranked.find((item) => item.province.code === state.provinceCode)!,
  };
}

describe('story share scenarios', () => {
  it('keeps preview destinations and poster conditions tied to the selected chart scenarios', () => {
    const entries = buildStoryPreviews(buildStoryData(provinces));
    expect(entries.map(({ origin, target }) => [origin.chapter, origin.selection.key, target.kwh, target.mode]))
      .toEqual([
        ['story-reversal', 'SH', 400, 'annual_avg'],
        ['story-subregions', 'GD-gd-9', 200, 'annual_avg'],
        ['story-reverse-tier', 'XZ', 400, 'summer_jul'],
        ['story-reversal', 'QH', 400, 'annual_avg'],
      ]);
    for (const entry of entries) {
      const { bill } = shareScenario(entry.target, entry.origin.chapter);
      expect(entry.finding.join('')).toContain(entry.label);
      expect(entry.finding[1]).toContain(entry.label === '上海' ? String(bill.rank) : bill.monthlyBill.toFixed(2));
    }
  });

  it('shares the reversal chart with the same selected province, price, and 400-degree position', () => {
    const data = buildReversalData(provinces, byCode);
    for (const [code, expected] of [['SH', 253.8], ['QH', 205.84]] as const) {
      const scene = reversalScene(data, code);
      const { url, state, bill } = shareScenario(scene.target, 'story-reversal');
      const content = reversalShareContent(data, code, url);
      expect(content.chart.kind).toBe('curve');
      if (content.chart.kind === 'curve') {
        expect(content.chart.focusKwh).toBe(state.monthlyKwh);
        expect(content.chart.curves.find((curve) => curve.focused)?.priceAtFocus).toBe(bill.avgPrice);
      }
      expect(bill.monthlyBill).toBeCloseTo(expected);
      if (code === 'SH') {
        expect(bill.rank).toBe(7);
      }
      const card = createStoryShareImage(content);
      expect(card.url).toBe(url);
      expect(card.summary).toContain(scene.conclusion);
      expect(card.subtitle).toContain('400 度/月');
    }
  });

  it('keeps the summer story and its share centered on the clicked July tariff', () => {
    const data = buildFlowData(provinces, byCode);
    for (const [code, expected] of [['XZ', 159.25], ['XJ', 156]] as const) {
      const scene = flowScene(data, code);
      const { url, state, bill } = shareScenario(scene.target, 'story-reverse-tier');
      const content = flowShareContent(data, code, url);
      expect(state.mode).toBe('summer_jul');
      expect(bill.monthlyBill).toBeCloseTo(expected);
      expect(content.chart.kind).toBe('curve');
      if (content.chart.kind === 'curve') {
        expect(content.chart.focusKwh).toBe(state.monthlyKwh);
        expect(content.chart.curves.find((curve) => curve.focused)?.priceAtFocus).toBe(bill.avgPrice);
      }
    }
  });

  it('round-trips every displayed subregion, including default regions omitted by URL serialization', () => {
    const data = buildSubregionData(byCode);
    for (const row of data.rows) {
      const scene = subregionScene(data, row);
      const { url, state, bill } = shareScenario(scene.target, 'story-subregions');
      const content = subregionShareContent(data, row, url);
      expect(state.monthlyKwh).toBe(200);
      expect(row.key).toBe(`${state.provinceCode}-${bill.region.id}`);
      expect(row.bill200).toBeCloseTo(bill.monthlyBill);
      expect(content.chart.kind).toBe('bars');
      if (content.chart.kind === 'bars') {
        expect(content.chart.rows.filter((item) => item.selected).map((item) => item.label)).toEqual([row.label]);
      }
    }
  });
});
