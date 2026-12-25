import { describe, expect, it } from 'vitest';
import {
  buildCurveDataset,
  computeCurveEnvelope,
  computeCurveXMax,
  computeProvinceCrossovers,
  resolveCalloutLayout,
} from './curve-data';
import { TARIFF_DATASET } from './data';
import { formatProvinceCardName, parseKwhInput } from './format';
import { generateQrMatrix } from './qr-code';
import { buildTextSummary } from './share-card';
import {
  calcProvinceBill,
  calcThreePersonReferenceKwh,
  calcTieredBill,
  computeDynamicInsights,
  rankProvinces,
  type CalculationMode,
} from './tariff-calc';
import { buildShareUrl, parseUrlState, serializeUrlState } from './url-state';

const BOUNDARY_KWH_LIST = [0, 1, 100, 150, 170, 200, 260, 300, 400, 500, 600, 1000, 2000];
const ALL_MODES: CalculationMode[] = ['annual_avg', 'summer_jul', 'winter_jan'];

describe('calcTieredBill', () => {
  it('handles zero kWh using first tier price for avg and marginal price', () => {
    const res = calcTieredBill(
      [
        { label: '第一档', upTo: 200, price: 0.5 },
        { label: '第二档', upTo: 400, price: 0.55 },
        { label: '第三档', upTo: null, price: 0.8 },
      ],
      0,
    );
    expect(res.totalCost).toBe(0);
    expect(res.avgPrice).toBe(0.5);
    expect(res.marginalPrice).toBe(0.5);
    expect(res.segments.every((s) => s.kwh === 0 && s.cost === 0)).toBe(true);
  });

  it('rejects negative kWh and empty tiers', () => {
    expect(() => calcTieredBill([{ label: '一档', upTo: null, price: 0.5 }], -1)).toThrow();
    expect(() => calcTieredBill([], 100)).toThrow();
  });

  it('computes four-segment Yunnan tariff accurately', () => {
    const yn = TARIFF_DATASET.provinces.find((p) => p.code === 'YN')!;
    const res = calcProvinceBill(yn, 400, 'annual_avg');
    const expectedAnnual = 1560 * 0.36 + (3600 - 1560) * 0.45 + (4680 - 3600) * 0.5 + (4800 - 4680) * 0.8;
    expect(res.annualBill).toBeCloseTo(expectedAnnual, 6);
    expect(res.monthlyBill).toBeCloseTo(expectedAnnual / 12, 6);
    expect(res.breakdown).toHaveLength(4);
    expect(res.marginalPrice).toBe(0.8);
  });
});

describe('CALC-SPEC invariants across all 31 provinces, sub-regions, modes, and kWh boundaries', () => {
  it('has exactly 31 provinces in dataset', () => {
    expect(TARIFF_DATASET.provinces).toHaveLength(31);
  });

  it('preserves conservation of kWh and cost across all combinations', () => {
    for (const province of TARIFF_DATASET.provinces) {
      for (const region of province.regions) {
        for (const mode of ALL_MODES) {
          for (const kwh of BOUNDARY_KWH_LIST) {
            const res = calcProvinceBill(province, kwh, mode, region.id);
            const sumKwh = res.breakdown.reduce((acc, item) => acc + item.kwh, 0);
            const sumCost = res.breakdown.reduce((acc, item) => acc + item.cost, 0);

            expect(Math.abs(sumKwh - kwh)).toBeLessThan(1e-6);
            expect(Math.abs(sumCost - res.monthlyBill)).toBeLessThan(1e-6);
            expect(res.monthlyBill).toBeGreaterThanOrEqual(0);
            if (kwh > 0) {
              expect(Math.abs(res.avgPrice - res.monthlyBill / kwh)).toBeLessThan(1e-9);
            }
            for (const seg of res.breakdown) {
              expect(Math.abs(seg.cost - seg.kwh * seg.price)).toBeLessThan(1e-6);
            }
          }
        }
      }
    }
  });

  it('maintains strict monotonicity of total monthlyBill as kWh increases', () => {
    for (const province of TARIFF_DATASET.provinces) {
      for (const region of province.regions) {
        for (const mode of ALL_MODES) {
          let prevBill = -1;
          for (const kwh of BOUNDARY_KWH_LIST) {
            const res = calcProvinceBill(province, kwh, mode, region.id);
            expect(res.monthlyBill).toBeGreaterThan(prevBill);
            prevBill = res.monthlyBill;
          }
        }
      }
    }
  });

  it('exhibits strictly decreasing average price in Tibet wet season (summer_jul) above 100 kWh', () => {
    const xz = TARIFF_DATASET.provinces.find((p) => p.code === 'XZ')!;
    const r100 = calcProvinceBill(xz, 100, 'summer_jul');
    const r200 = calcProvinceBill(xz, 200, 'summer_jul');
    const r300 = calcProvinceBill(xz, 300, 'summer_jul');
    const r400 = calcProvinceBill(xz, 400, 'summer_jul');
    const r500 = calcProvinceBill(xz, 500, 'summer_jul');

    expect(r100.avgPrice).toBeCloseTo(0.49, 6);
    expect(r300.avgPrice).toBeCloseTo(0.4165, 6);
    expect(r500.avgPrice).toBeCloseTo(0.3871, 6);

    expect(r100.avgPrice).toBeGreaterThan(r200.avgPrice);
    expect(r200.avgPrice).toBeGreaterThan(r300.avgPrice);
    expect(r300.avgPrice).toBeGreaterThan(r400.avgPrice);
    expect(r400.avgPrice).toBeGreaterThan(r500.avgPrice);
  });

  it('is strictly linear for all Xinjiang flat-rate regions across all modes', () => {
    const xj = TARIFF_DATASET.provinces.find((p) => p.code === 'XJ')!;
    const expectedRates: Record<string, number> = {
      'xj-1': 0.39,
      'xj-2': 0.376,
      'xj-3': 0.37,
    };

    for (const region of xj.regions) {
      const rate = expectedRates[region.id];
      for (const mode of ALL_MODES) {
        for (const kwh of BOUNDARY_KWH_LIST) {
          const res = calcProvinceBill(xj, kwh, mode, region.id);
          expect(res.monthlyBill).toBeCloseTo(kwh * rate, 9);
          expect(res.avgPrice).toBeCloseTo(rate, 9);
          expect(res.marginalPrice).toBeCloseTo(rate, 9);
        }
      }
    }
  });

  it('uses stable code tie-breaking and standard competition ranking (1, 2, 2, 4)', () => {
    const rankedZero = rankProvinces(TARIFF_DATASET.provinces, 0, 'annual_avg');
    expect(rankedZero).toHaveLength(31);
    expect(rankedZero.every((r) => r.rank === 1)).toBe(true);
    for (let i = 1; i < rankedZero.length; i += 1) {
      expect(rankedZero[i - 1].province.code.localeCompare(rankedZero[i].province.code)).toBeLessThan(0);
    }

    const synthetic = [
      { ...TARIFF_DATASET.provinces[0], code: 'ZZ' },
      { ...TARIFF_DATASET.provinces[0], code: 'AA' },
      { ...TARIFF_DATASET.provinces.find((p) => p.code === 'SH')!, code: 'SH' },
      { ...TARIFF_DATASET.provinces.find((p) => p.code === 'XJ')!, code: 'XJ' },
    ];
    const ranked = rankProvinces(synthetic, 200, 'annual_avg');
    expect(ranked.map((r) => [r.province.code, r.rank])).toEqual([
      ['SH', 1],
      ['AA', 2],
      ['ZZ', 2],
      ['XJ', 4],
    ]);
  });
});

describe('CALC-SPEC regression assertions on verified official facts', () => {
  it('200 kWh annual_avg: Shanghai #1 (123.40), Qinghai #31 (77.92)', () => {
    const ranked = rankProvinces(TARIFF_DATASET.provinces, 200, 'annual_avg');
    expect(ranked[0].province.code).toBe('SH');
    expect(ranked[0].rank).toBe(1);
    expect(ranked[0].monthlyBill.toFixed(2)).toBe('123.40');

    const last = ranked[ranked.length - 1];
    expect(last.province.code).toBe('QH');
    expect(last.rank).toBe(31);
    expect(last.monthlyBill.toFixed(2)).toBe('77.92');
  });

  it('300 kWh annual_avg: Hainan #1 (188.78) overtakes Shanghai #2 (187.10), Xinjiang #31 (117.00)', () => {
    const ranked = rankProvinces(TARIFF_DATASET.provinces, 300, 'annual_avg');
    expect(ranked[0].province.code).toBe('HI');
    expect(ranked[0].rank).toBe(1);
    expect(ranked[0].monthlyBill.toFixed(2)).toBe('188.78');

    expect(ranked[1].province.code).toBe('SH');
    expect(ranked[1].rank).toBe(2);
    expect(ranked[1].monthlyBill.toFixed(2)).toBe('187.10');

    const last = ranked[ranked.length - 1];
    expect(last.province.code).toBe('XJ');
    expect(last.rank).toBe(31);
    expect(last.monthlyBill.toFixed(2)).toBe('117.00');
  });

  it('400 kWh annual_avg: Hainan #1 (270.86), Henan #2 (270.00), Shanghai #7 (253.80), Qinghai (205.84) > Beijing (203.32)', () => {
    const ranked = rankProvinces(TARIFF_DATASET.provinces, 400, 'annual_avg');
    expect(ranked[0].province.code).toBe('HI');
    expect(ranked[0].rank).toBe(1);
    expect(ranked[0].monthlyBill.toFixed(2)).toBe('270.86');

    expect(ranked[1].province.code).toBe('HA');
    expect(ranked[1].rank).toBe(2);
    expect(ranked[1].monthlyBill.toFixed(2)).toBe('270.00');

    const sh = ranked.find((r) => r.province.code === 'SH')!;
    expect(sh.rank).toBe(7);
    expect(sh.monthlyBill.toFixed(2)).toBe('253.80');

    const qh = ranked.find((r) => r.province.code === 'QH')!;
    const bj = ranked.find((r) => r.province.code === 'BJ')!;
    expect(qh.monthlyBill.toFixed(2)).toBe('205.84');
    expect(bj.monthlyBill.toFixed(2)).toBe('203.32');
    expect(qh.monthlyBill).toBeGreaterThan(bj.monthlyBill);
    expect(qh.rank).toBeLessThan(bj.rank);
  });

  it('summer_jul 400 kWh: Tibet = 159.25, second cheapest above Xinjiang 156.00', () => {
    const ranked = rankProvinces(TARIFF_DATASET.provinces, 400, 'summer_jul');
    const xz = ranked.find((r) => r.province.code === 'XZ')!;
    const xj = ranked.find((r) => r.province.code === 'XJ')!;
    expect(xz.monthlyBill).toBeCloseTo(159.25, 6);
    expect(xz.monthlyBill.toFixed(2)).toBe('159.25');
    expect(xj.monthlyBill.toFixed(2)).toBe('156.00');
    expect(xz.rank).toBe(30);
    expect(xj.rank).toBe(31);
  });

  it('Guangdong switched to gd-9 (0.6789) at 200 kWh becomes #1 (135.78) above Shanghai (123.40)', () => {
    const ranked = rankProvinces(TARIFF_DATASET.provinces, 200, 'annual_avg', { GD: 'gd-9' });
    expect(ranked[0].province.code).toBe('GD');
    expect(ranked[0].region.id).toBe('gd-9');
    expect(ranked[0].rank).toBe(1);
    expect(ranked[0].monthlyBill.toFixed(2)).toBe('135.78');

    expect(ranked[1].province.code).toBe('SH');
    expect(ranked[1].rank).toBe(2);
    expect(ranked[1].monthlyBill.toFixed(2)).toBe('123.40');
  });

  it('generates two live dynamic insights and valid 3-person reference kWh', () => {
    const ranked = rankProvinces(TARIFF_DATASET.provinces, 300, 'annual_avg');
    const insights = computeDynamicInsights(TARIFF_DATASET.provinces, ranked, 'SH', 300, 'annual_avg');
    expect(insights).toHaveLength(2);
    expect(insights.every((item) => item.headline.length > 0 && item.detail.length > 0)).toBe(true);

    const bj = TARIFF_DATASET.provinces.find((p) => p.code === 'BJ')!;
    expect(calcThreePersonReferenceKwh(bj.yearbookPerCapita2023)).toBe(385);
  });

  it('keeps dynamic insights consistent when GD is switched to gd-9 at 200 kWh and 400 kWh', () => {
    const regions = { GD: 'gd-9' };
    const ranked200 = rankProvinces(TARIFF_DATASET.provinces, 200, 'annual_avg', regions);
    const insights200 = computeDynamicInsights(
      TARIFF_DATASET.provinces,
      ranked200,
      'GD',
      200,
      'annual_avg',
      regions,
    );
    expect(insights200.every((item) => !item.headline.includes('上海第一'))).toBe(true);
    expect(insights200.every((item) => !item.headline.includes('跌至第 7'))).toBe(true);

    const ranked400 = rankProvinces(TARIFF_DATASET.provinces, 400, 'annual_avg', regions);
    const sh400 = ranked400.find((r) => r.province.code === 'SH')!;
    expect(sh400.rank).toBe(8);
    const insights400 = computeDynamicInsights(
      TARIFF_DATASET.provinces,
      ranked400,
      'GD',
      400,
      'annual_avg',
      regions,
    );
    expect(insights400.every((item) => !item.detail.includes('上海排第 7'))).toBe(true);
    expect(insights400.some((item) => item.detail.includes('上海排第 8'))).toBe(true);
  });

  it('uses actual monthlyKwh in summer_jul Tibet insight when kWh < 100', () => {
    const ranked50 = rankProvinces(TARIFF_DATASET.provinces, 50, 'summer_jul');
    const insights50 = computeDynamicInsights(TARIFF_DATASET.provinces, ranked50, 'XZ', 50, 'summer_jul');
    const tibetInsight = insights50.find((item) => item.id === 'tibet-reverse-live');
    expect(tibetInsight).toBeDefined();
    expect(tibetInsight!.detail).toContain('50 度');
    expect(tibetInsight!.detail).not.toContain('当前 100 度');
  });

  it('surfaces xinjiang-flat insight when Xinjiang is selected or monthlyKwh >= 500', () => {
    const ranked300 = rankProvinces(TARIFF_DATASET.provinces, 300, 'annual_avg');
    const insightsXj = computeDynamicInsights(TARIFF_DATASET.provinces, ranked300, 'XJ', 300, 'annual_avg');
    expect(insightsXj.some((item) => item.id === 'xinjiang-flat')).toBe(true);

    const ranked600 = rankProvinces(TARIFF_DATASET.provinces, 600, 'annual_avg');
    const insights600 = computeDynamicInsights(TARIFF_DATASET.provinces, ranked600, 'SH', 600, 'annual_avg');
    expect(insights600.some((item) => item.id === 'xinjiang-flat')).toBe(true);
  });

  it('formats buildTextSummary accurately for 0 kWh and non-default sub-regions', () => {
    const rankedZero = rankProvinces(TARIFF_DATASET.provinces, 0, 'annual_avg');
    const shZero = rankedZero.find((r) => r.province.code === 'SH')!;
    const insightsZero = computeDynamicInsights(TARIFF_DATASET.provinces, rankedZero, 'SH', 0, 'annual_avg');
    const summaryZero = buildTextSummary({
      selected: shZero,
      ranked: rankedZero,
      monthlyKwh: 0,
      mode: 'annual_avg',
      insight: insightsZero[0],
    });
    expect(summaryZero).toContain('各省同为 ¥0.00，暂无排名差异');
    expect(summaryZero).not.toContain('同电量最贵');

    const regions = { GD: 'gd-9' };
    const rankedGd9 = rankProvinces(TARIFF_DATASET.provinces, 200, 'annual_avg', regions);
    const shGd9 = rankedGd9.find((r) => r.province.code === 'SH')!;
    const insightsGd9 = computeDynamicInsights(
      TARIFF_DATASET.provinces,
      rankedGd9,
      'SH',
      200,
      'annual_avg',
      regions,
    );
    const summaryGd9 = buildTextSummary({
      selected: shGd9,
      ranked: rankedGd9,
      monthlyKwh: 200,
      mode: 'annual_avg',
      insight: insightsGd9[0],
    });
    expect(summaryGd9).toContain('广东（潮汕/揭阳/肇庆/云浮等）');
  });

  it('parses decimal kWh inputs cleanly without 10x amplification or leading zeros', () => {
    expect(parseKwhInput('35.5')).toEqual({ draft: '35.5', kwh: 36 });
    expect(parseKwhInput('300.5')).toEqual({ draft: '300.5', kwh: 301 });
    expect(parseKwhInput('35.')).toEqual({ draft: '35.', kwh: 35 });
    expect(parseKwhInput('')).toEqual({ draft: '', kwh: 0 });
    expect(parseKwhInput('0250')).toEqual({ draft: '250', kwh: 250 });
    expect(parseKwhInput('2500.4')).toEqual({ draft: '2000', kwh: 2000 });
  });

  it('preserves 0.376 official precision for Karamay urban district in xinjiang-flat insight', () => {
    const regions = { XJ: 'xj-2', GD: 'gd-9' };
    const ranked = rankProvinces(TARIFF_DATASET.provinces, 300, 'annual_avg', regions);
    const insights = computeDynamicInsights(
      TARIFF_DATASET.provinces,
      ranked,
      'XJ',
      300,
      'annual_avg',
      regions,
    );
    const xjInsight = insights.find((item) => item.id === 'xinjiang-flat');
    expect(xjInsight).toBeDefined();
    expect(xjInsight!.headline).toContain('0.376');
    expect(xjInsight!.headline).not.toContain('0.38');
    expect(xjInsight!.headline).toContain('广东·潮汕等');
  });

  it('formats ultra-short non-nested card names for all multi-region provinces', () => {
    const gd = TARIFF_DATASET.provinces.find((p) => p.code === 'GD')!;
    const xj = TARIFF_DATASET.provinces.find((p) => p.code === 'XJ')!;
    const nm = TARIFF_DATASET.provinces.find((p) => p.code === 'NM')!;
    expect(formatProvinceCardName(gd.province, gd.regions.find((r) => r.id === 'gd-9')!)).toBe('广东·潮汕等');
    expect(formatProvinceCardName(xj.province, xj.regions.find((r) => r.id === 'xj-3')!)).toBe('新疆·独山子');
    expect(formatProvinceCardName(nm.province, nm.regions.find((r) => r.id === 'nm-3')!)).toBe('内蒙古·呼伦贝尔');
    for (const prov of TARIFF_DATASET.provinces) {
      for (const reg of prov.regions) {
        const label = formatProvinceCardName(prov.province, reg);
        expect(label).not.toContain('（');
        expect(label).not.toContain('(');
      }
    }
  });
});

describe('curve-data sampling and callout anti-overlap', () => {
  it('samples all 31 provinces accurately, aligns 0-1000 default range, and adapts smoothly above 1000 kWh', () => {
    expect(computeCurveXMax(0)).toBe(1000);
    expect(computeCurveXMax(300)).toBe(1000);
    expect(computeCurveXMax(800)).toBe(1000);
    expect(computeCurveXMax(1000)).toBe(1000);
    expect(computeCurveXMax(1050)).toBe(1100);
    expect(computeCurveXMax(1250)).toBe(1300);
    expect(computeCurveXMax(2000)).toBe(2000);

    const ds = buildCurveDataset(TARIFF_DATASET.provinces, 'annual_avg', {}, 1000, false);
    expect(ds.series).toHaveLength(31);
    expect(ds.xMax).toBe(1000);
    expect(ds.yMin).toBeLessThanOrEqual(0.35);
    expect(ds.yMax).toBeGreaterThanOrEqual(0.8);

    const xj = ds.series.find((s) => s.province.code === 'XJ')!;
    expect(xj.points.every((pt) => Math.abs(pt.avgPrice - 0.39) < 1e-9)).toBe(true);

    const qh = ds.series.find((s) => s.province.code === 'QH')!;
    const bj = ds.series.find((s) => s.province.code === 'BJ')!;
    const qh400 = qh.points.find((pt) => pt.kwh === 400)!;
    const bj400 = bj.points.find((pt) => pt.kwh === 400)!;
    expect(qh400.avgPrice).toBeGreaterThan(bj400.avgPrice);

    const dsExpanded = buildCurveDataset(
      TARIFF_DATASET.provinces,
      'annual_avg',
      { GD: 'gd-9' },
      computeCurveXMax(2000),
      false,
    );
    expect(dsExpanded.xMax).toBe(2000);
    const gd = dsExpanded.series.find((s) => s.province.code === 'GD')!;
    expect(gd.region.id).toBe('gd-9');
    expect(gd.points[gd.points.length - 1].kwh).toBe(2000);
    for (let i = 1; i < dsExpanded.yTicks.length; i += 1) {
      expect(dsExpanded.yTicks[i] - dsExpanded.yTicks[i - 1]).toBeGreaterThanOrEqual(0.149);
    }
  });

  it('includes every real monthly tier inflection across all 31 provinces, regions, and seasons in sampleKwhs', () => {
    for (const xMax of [1000, 1300, 2000]) {
      const ds = buildCurveDataset(TARIFF_DATASET.provinces, 'annual_avg', {}, xMax, false);
      for (const province of TARIFF_DATASET.provinces) {
        for (const region of province.regions) {
          for (const season of region.seasons) {
            for (const tier of season.tiers) {
              if (tier.upTo === null) {
                continue;
              }
              const monthlyBp = season.period === 'annual' ? tier.upTo / 12 : tier.upTo;
              if (monthlyBp <= xMax + 1e-9) {
                const matched = ds.sampleKwhs.some((k) => Math.abs(k - monthlyBp) < 1e-5);
                expect(matched).toBe(true);
              }
            }
          }
        }
      }
      expect(ds.sampleKwhs.some((k) => Math.abs(k - 250) < 1e-5)).toBe(true);
      expect(ds.sampleKwhs.some((k) => Math.abs(k - 270) < 1e-5)).toBe(true);
      expect(ds.sampleKwhs.some((k) => Math.abs(k - 290) < 1e-5)).toBe(true);
      expect(ds.sampleKwhs.some((k) => Math.abs(k - 390) < 1e-5)).toBe(true);
      expect(ds.sampleKwhs.some((k) => Math.abs(k - 4700 / 12) < 1e-5)).toBe(true);
      expect(ds.sampleKwhs.some((k) => Math.abs(k - 460) < 1e-5)).toBe(true);
    }
  });

  it('captures Tibet summer_jul downward reverse-tier curve and resolves overlapping right callouts', () => {
    const dsSummer = buildCurveDataset(TARIFF_DATASET.provinces, 'summer_jul', {}, 1000, false);
    const xz = dsSummer.series.find((s) => s.province.code === 'XZ')!;
    const p100 = xz.points.find((pt) => pt.kwh === 100)!;
    const p400 = xz.points.find((pt) => pt.kwh === 400)!;
    const p1000 = xz.points.find((pt) => pt.kwh === 1000)!;
    expect(p100.avgPrice).toBeCloseTo(0.49, 6);
    expect(p400.avgPrice).toBeCloseTo(159.25 / 400, 6);
    expect(p1000.avgPrice).toBeLessThan(p400.avgPrice);

    const laidOut = resolveCalloutLayout(
      [
        { provinceCode: 'A', label: 'A', avgPrice: 0.78, rawY: 50, isSelected: false, tone: 'high' },
        { provinceCode: 'B', label: 'B', avgPrice: 0.77, rawY: 54, isSelected: true, tone: 'selected' },
        { provinceCode: 'C', label: 'C', avgPrice: 0.76, rawY: 58, isSelected: false, tone: 'neutral' },
        { provinceCode: 'D', label: 'D', avgPrice: 0.39, rawY: 295, isSelected: false, tone: 'low' },
      ],
      40,
      300,
      19,
    );
    for (let i = 1; i < laidOut.length; i += 1) {
      expect(laidOut[i].y - laidOut[i - 1].y).toBeGreaterThanOrEqual(19 - 1e-6);
    }
    expect(laidOut[0].y).toBeGreaterThanOrEqual(40);
    expect(laidOut[laidOut.length - 1].y).toBeLessThanOrEqual(300);
  });

  it('computes tight organic upper and lower envelopes enclosing all 31 province curves at every sample point', () => {
    for (const mode of ALL_MODES) {
      const ds = buildCurveDataset(TARIFF_DATASET.provinces, mode, {}, 1000, false);
      const env = computeCurveEnvelope(ds);
      expect(env).toHaveLength(ds.sampleKwhs.length);
      for (let i = 0; i < env.length; i += 1) {
        let sawUpper = false;
        let sawLower = false;
        for (const s of ds.series) {
          const p = s.points[i].avgPrice;
          expect(env[i].upperPrice).toBeGreaterThanOrEqual(p - 1e-12);
          expect(env[i].lowerPrice).toBeLessThanOrEqual(p + 1e-12);
          if (Math.abs(p - env[i].upperPrice) < 1e-12) {
            sawUpper = true;
          }
          if (Math.abs(p - env[i].lowerPrice) < 1e-12) {
            sawLower = true;
          }
        }
        expect(sawUpper).toBe(true);
        expect(sawLower).toBe(true);
      }
    }
  });

  it('computes dual-province crossover kWh accurately for Qinghai vs Beijing and Henan vs Shanghai', () => {
    const qh = TARIFF_DATASET.provinces.find((p) => p.code === 'QH')!;
    const bj = TARIFF_DATASET.provinces.find((p) => p.code === 'BJ')!;
    const ha = TARIFF_DATASET.provinces.find((p) => p.code === 'HA')!;
    const sh = TARIFF_DATASET.provinces.find((p) => p.code === 'SH')!;

    const qhBj = computeProvinceCrossovers(qh, undefined, bj, undefined, 'annual_avg', 1000);
    expect(qhBj.length).toBeGreaterThanOrEqual(2);
    expect(qhBj[0].overtakerCode).toBe('QH');
    expect(qhBj[0].overtakenCode).toBe('BJ');
    expect(qhBj[0].kwh).toBeGreaterThanOrEqual(380);
    expect(qhBj[0].kwh).toBeLessThanOrEqual(390);
    expect(qhBj[1].overtakerCode).toBe('BJ');
    expect(qhBj[1].overtakenCode).toBe('QH');
    expect(qhBj[1].kwh).toBeGreaterThanOrEqual(418);
    expect(qhBj[1].kwh).toBeLessThanOrEqual(430);

    const haSh = computeProvinceCrossovers(ha, undefined, sh, undefined, 'annual_avg', 1000);
    expect(haSh.length).toBeGreaterThanOrEqual(1);
    expect(haSh[0].overtakerCode).toBe('HA');
    expect(haSh[0].overtakenCode).toBe('SH');
    expect(haSh[0].kwh).toBeGreaterThanOrEqual(308);
    expect(haSh[0].kwh).toBeLessThanOrEqual(324);
  });
});

describe('URL state serialization and local QR matrix generation', () => {
  it('round-trips valid URL parameters and safely falls back on malformed inputs', () => {
    const provinces = TARIFF_DATASET.provinces;
    const state = {
      provinceCode: 'GD',
      selectedRegions: { GD: 'gd-9', XJ: 'xj-2' },
      monthlyKwh: 400,
      mode: 'summer_jul' as CalculationMode,
      compareCode: 'BJ',
    };
    const qs = serializeUrlState(state, provinces);
    expect(qs).toContain('p=GD');
    expect(qs).toContain('GD%3Agd-9');
    expect(qs).toContain('k=400');
    expect(qs).toContain('m=summer_jul');
    expect(qs).toContain('c=BJ');

    const restored = parseUrlState(qs, provinces);
    expect(restored).toEqual(state);

    const fallback = parseUrlState('?p=INVALID&r=GD:bad,XX:1&k=-99&m=bogus&c=JS', provinces);
    expect(fallback).toEqual({
      provinceCode: 'JS',
      selectedRegions: {},
      monthlyKwh: 300,
      mode: 'annual_avg',
      compareCode: null,
    });

    const clamped = parseUrlState('?p=sh&k=9999&c=SH', provinces);
    expect(clamped.provinceCode).toBe('SH');
    expect(clamped.monthlyKwh).toBe(2000);
    expect(clamped.compareCode).toBeNull();

    const defaultQs = serializeUrlState(
      {
        provinceCode: 'JS',
        selectedRegions: {},
        monthlyKwh: 300,
        mode: 'annual_avg',
        compareCode: null,
      },
      provinces,
    );
    expect(defaultQs).toBe('');
    expect(buildShareUrl(state, provinces, 'https://example.com/app/')).toBe(
      `https://example.com/app/${qs}`,
    );
  });

  it('generates valid ISO-compliant local QR matrices with finder, timing, and v7-v10 alignment patterns', () => {
    const urls = [
      'https://residualblood.github.io/cn-elec-rank/',
      'https://residualblood.github.io/cn-elec-rank/?p=GD&r=GD%3Agd-9&k=400&m=summer_jul&c=BJ',
      'https://residualblood.github.io/cn-elec-rank/?p=GD&r=GD%3Agd-9%2CNM%3Anm-2%2CXJ%3Axj-3&k=400&m=summer_jul&c=BJ',
      `https://residualblood.github.io/cn-elec-rank/?p=GD&r=${'a'.repeat(88)}`,
      `https://residualblood.github.io/cn-elec-rank/?p=GD&r=${'b'.repeat(118)}`,
      `https://residualblood.github.io/cn-elec-rank/?p=GD&r=${'c'.repeat(148)}`,
    ];
    const alignCentersByVersion: Record<number, readonly number[]> = {
      7: [6, 22, 38],
      8: [6, 24, 42],
      9: [6, 26, 46],
      10: [6, 28, 50],
    };
    const seenVersions = new Set<number>();

    for (const url of urls) {
      const qr = generateQrMatrix(url);
      seenVersions.add(qr.version);
      expect(qr.version).toBeGreaterThanOrEqual(2);
      expect(qr.version).toBeLessThanOrEqual(10);
      expect(qr.size).toBe(qr.version * 4 + 17);
      expect(qr.modules).toHaveLength(qr.size);

      const checkFinder = (r0: number, c0: number): void => {
        for (let r = 0; r < 7; r += 1) {
          for (let c = 0; c < 7; c += 1) {
            const border = r === 0 || r === 6 || c === 0 || c === 6;
            const core = r >= 2 && r <= 4 && c >= 2 && c <= 4;
            expect(qr.modules[r0 + r][c0 + c]).toBe(border || core);
          }
        }
      };
      checkFinder(0, 0);
      checkFinder(0, qr.size - 7);
      checkFinder(qr.size - 7, 0);

      for (let i = 8; i < qr.size - 8; i += 1) {
        expect(qr.modules[6][i]).toBe(i % 2 === 0);
        expect(qr.modules[i][6]).toBe(i % 2 === 0);
      }
      expect(qr.modules[qr.size - 8][8]).toBe(true);

      const centers = alignCentersByVersion[qr.version];
      if (centers) {
        const last = centers[centers.length - 1];
        for (const ar of centers) {
          for (const ac of centers) {
            if ((ar === 6 && ac === 6) || (ar === 6 && ac === last) || (ar === last && ac === 6)) {
              continue;
            }
            for (let dr = -2; dr <= 2; dr += 1) {
              for (let dc = -2; dc <= 2; dc += 1) {
                const dist = Math.max(Math.abs(dr), Math.abs(dc));
                expect(qr.modules[ar + dr][ac + dc]).toBe(dist !== 1);
              }
            }
          }
        }
      }

      let dark = 0;
      for (const row of qr.modules) {
        for (const cell of row) {
          if (cell) {
            dark += 1;
          }
        }
      }
      const ratio = dark / (qr.size * qr.size);
      expect(ratio).toBeGreaterThan(0.28);
      expect(ratio).toBeLessThan(0.72);
    }

    expect(seenVersions.has(7)).toBe(true);
    expect(seenVersions.has(8)).toBe(true);
    expect(seenVersions.has(9)).toBe(true);
    expect(seenVersions.has(10)).toBe(true);
  });
});
