import {
  calcProvinceBill,
  resolveRegion,
  type CalculationMode,
  type ProvinceTariff,
  type RegionTariff,
} from './tariff-calc';

export interface CurvePoint {
  kwh: number;
  avgPrice: number;
  monthlyBill: number;
}

export interface ProvinceCurveSeries {
  province: ProvinceTariff;
  region: RegionTariff;
  points: CurvePoint[];
  endAvgPrice: number;
}

export interface CurveDataset {
  xMax: number;
  yMin: number;
  yMax: number;
  yTicks: number[];
  xTicks: number[];
  sampleKwhs: number[];
  series: ProvinceCurveSeries[];
}

export interface RightCalloutItem {
  provinceCode: string;
  label: string;
  avgPrice: number;
  rawY: number;
  y: number;
  isSelected: boolean;
  tone: 'selected' | 'high' | 'low' | 'neutral';
}

export const DEFAULT_X_MAX = 1000;

export function computeCurveXMax(monthlyKwh: number): number {
  if (!Number.isFinite(monthlyKwh) || monthlyKwh <= DEFAULT_X_MAX) {
    return DEFAULT_X_MAX;
  }
  return Math.min(2000, Math.ceil(monthlyKwh / 100) * 100);
}

export function extractMonthlyBreakpoints(
  provinces: readonly ProvinceTariff[],
  xMax: number,
): number[] {
  const raw: number[] = [];
  for (const province of provinces) {
    for (const region of province.regions) {
      for (const season of region.seasons) {
        for (const tier of season.tiers) {
          if (tier.upTo === null) {
            continue;
          }
          const monthlyBp = season.period === 'annual' ? tier.upTo / 12 : tier.upTo;
          if (monthlyBp >= 0 && monthlyBp <= xMax + 1e-9) {
            raw.push(Math.min(xMax, monthlyBp));
          }
        }
      }
    }
  }
  return raw;
}

export function buildSampleKwhs(
  xMax: number,
  provinces: readonly ProvinceTariff[] = [],
): number[] {
  const candidates: number[] = [];
  const step = xMax <= DEFAULT_X_MAX ? 20 : 40;
  for (let k = 0; k <= xMax; k += step) {
    candidates.push(k);
  }
  candidates.push(xMax);
  for (const bp of extractMonthlyBreakpoints(provinces, xMax)) {
    candidates.push(bp);
  }
  candidates.sort((a, b) => a - b);

  const deduped: number[] = [];
  for (const val of candidates) {
    if (deduped.length === 0 || val - deduped[deduped.length - 1] > 1e-6) {
      deduped.push(val);
    }
  }
  return deduped;
}

export function buildXTicks(xMax: number, compact: boolean): number[] {
  if (xMax <= DEFAULT_X_MAX) {
    return compact
      ? [0, 200, 400, 600, 800, 1000]
      : [0, 150, 240, 300, 400, 600, 800, 1000];
  }
  if (compact) {
    const mid = Math.round(xMax / 2 / 100) * 100;
    return [0, mid, xMax];
  }
  const quarter = Math.round(xMax / 4 / 50) * 50;
  const ticks = [0, quarter, quarter * 2, quarter * 3, xMax];
  return Array.from(new Set(ticks)).sort((a, b) => a - b);
}

export function buildYTicks(yMin: number, yMax: number, step: number): number[] {
  const ticks: number[] = [];
  const count = Math.round((yMax - yMin) / step);
  for (let i = 0; i <= count; i += 1) {
    ticks.push(Number((yMin + i * step).toFixed(2)));
  }
  return ticks;
}

export function buildCurveDataset(
  provinces: readonly ProvinceTariff[],
  mode: CalculationMode,
  selectedRegions: Readonly<Record<string, string>> = {},
  xMaxInput: number = DEFAULT_X_MAX,
  compactXTicks = false,
): CurveDataset {
  const xMax = Math.max(DEFAULT_X_MAX, Math.min(2000, Math.round(xMaxInput)));
  const sampleKwhs = buildSampleKwhs(xMax, provinces);
  let minAvg = Number.POSITIVE_INFINITY;
  let maxAvg = Number.NEGATIVE_INFINITY;

  const series: ProvinceCurveSeries[] = provinces.map((province) => {
    const regionId = selectedRegions[province.code];
    const region = resolveRegion(province, regionId);
    const points: CurvePoint[] = sampleKwhs.map((kwh) => {
      const res = calcProvinceBill(province, kwh, mode, region.id);
      if (res.avgPrice < minAvg) {
        minAvg = res.avgPrice;
      }
      if (res.avgPrice > maxAvg) {
        maxAvg = res.avgPrice;
      }
      return {
        kwh,
        avgPrice: res.avgPrice,
        monthlyBill: res.monthlyBill,
      };
    });
    return {
      province,
      region,
      points,
      endAvgPrice: points[points.length - 1].avgPrice,
    };
  });

  const yMin = Math.max(0.2, Math.floor((minAvg - 0.04) * 10) / 10);
  const neededSpan = maxAvg + 0.03 - yMin;
  const yStep = neededSpan <= 0.6 ? 0.15 : 0.2;
  const intervals = Math.max(3, Math.ceil(neededSpan / yStep));
  const yMax = Number((yMin + intervals * yStep).toFixed(2));

  return {
    xMax,
    yMin,
    yMax,
    yTicks: buildYTicks(yMin, yMax, yStep),
    xTicks: buildXTicks(xMax, compactXTicks),
    sampleKwhs,
    series,
  };
}

export interface CurveEnvelopePoint {
  kwh: number;
  upperPrice: number;
  lowerPrice: number;
}

export function computeCurveEnvelope(dataset: CurveDataset): CurveEnvelopePoint[] {
  return dataset.sampleKwhs.map((kwh, idx) => {
    let upperPrice = Number.NEGATIVE_INFINITY;
    let lowerPrice = Number.POSITIVE_INFINITY;
    for (const item of dataset.series) {
      const price = item.points[idx].avgPrice;
      if (price > upperPrice) {
        upperPrice = price;
      }
      if (price < lowerPrice) {
        lowerPrice = price;
      }
    }
    return {
      kwh,
      upperPrice,
      lowerPrice,
    };
  });
}

export function resolveCalloutLayout(
  candidates: readonly Omit<RightCalloutItem, 'y'>[],
  minY: number,
  maxY: number,
  minGap: number,
): RightCalloutItem[] {
  if (candidates.length === 0) {
    return [];
  }
  const sorted: RightCalloutItem[] = [...candidates]
    .sort((a, b) => a.rawY - b.rawY)
    .map((item) => ({
      ...item,
      y: Math.max(minY, Math.min(maxY, item.rawY)),
    }));

  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].y - sorted[i - 1].y < minGap) {
      sorted[i].y = sorted[i - 1].y + minGap;
    }
  }

  const lastIdx = sorted.length - 1;
  if (sorted[lastIdx].y > maxY) {
    sorted[lastIdx].y = maxY;
    for (let i = lastIdx - 1; i >= 0; i -= 1) {
      if (sorted[i + 1].y - sorted[i].y < minGap) {
        sorted[i].y = Math.max(minY, sorted[i + 1].y - minGap);
      }
    }
  }

  return sorted;
}

export interface ProvinceCrossoverPoint {
  kwh: number;
  avgPrice: number;
  overtakerCode: string;
  overtakenCode: string;
}

export function computeProvinceCrossovers(
  provA: ProvinceTariff,
  regionAId: string | undefined,
  provB: ProvinceTariff,
  regionBId: string | undefined,
  mode: CalculationMode,
  xMax: number = DEFAULT_X_MAX,
): ProvinceCrossoverPoint[] {
  if (provA.code === provB.code) {
    return [];
  }
  const gridSet = new Set<number>();
  const step = xMax <= 1000 ? 5 : 10;
  for (let k = 0; k <= xMax; k += step) {
    gridSet.add(k);
  }
  gridSet.add(xMax);
  for (const bp of extractMonthlyBreakpoints([provA, provB], xMax)) {
    gridSet.add(bp);
  }
  const grid = Array.from(gridSet).sort((a, b) => a - b);

  const diffAt = (kwh: number): number =>
    calcProvinceBill(provA, kwh, mode, regionAId).avgPrice -
    calcProvinceBill(provB, kwh, mode, regionBId).avgPrice;

  const eps = 1e-7;
  const crossings: ProvinceCrossoverPoint[] = [];
  let prevK = grid[0];
  let prevDiff = diffAt(prevK);

  for (let i = 1; i < grid.length; i += 1) {
    const curK = grid[i];
    const curDiff = diffAt(curK);
    const crossedUp = prevDiff < -eps && curDiff > eps;
    const crossedDown = prevDiff > eps && curDiff < -eps;
    if (crossedUp || crossedDown) {
      let lo = prevK;
      let hi = curK;
      for (let iter = 0; iter < 18; iter += 1) {
        const mid = (lo + hi) * 0.5;
        const mDiff = diffAt(mid);
        if ((crossedUp && mDiff < 0) || (crossedDown && mDiff > 0)) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      const crossKwh = Math.round((lo + hi) * 0.5);
      if (crossKwh > 0 && crossings.every((c) => Math.abs(c.kwh - crossKwh) >= 6)) {
        crossings.push({
          kwh: crossKwh,
          avgPrice: calcProvinceBill(provA, crossKwh, mode, regionAId).avgPrice,
          overtakerCode: crossedUp ? provA.code : provB.code,
          overtakenCode: crossedUp ? provB.code : provA.code,
        });
      }
    }
    if (Math.abs(curDiff) > eps) {
      prevK = curK;
      prevDiff = curDiff;
    }
  }

  return crossings;
}
