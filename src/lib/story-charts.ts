import { computeProvinceCrossovers } from './curve-data';
import { getRegionCompactLabel } from './format';
import { calcProvinceBill, rankProvinces, type ProvinceTariff } from './tariff-calc';

interface ReversalSeriesMeta {
  code: string;
  name: string;
  color: string;
  strokeWidth: number;
  points: Array<{ kwh: number; avgPrice: number; monthlyBill: number }>;
}

interface CrossoverMarker {
  id: string;
  kwh: number;
  avgPrice: number;
  label: string;
  color: string;
  labelDx: number;
  labelDy: number;
}

export interface SubregionBarRow {
  key: string;
  provinceCode: string;
  regionId?: string;
  label: string;
  basePrice: number;
  bill200: number;
  tone: 'warm' | 'ref' | 'cool';
}

export const REVERSAL_MAX_KWH = 600;
export const REVERSAL_CODES = [
  { code: 'HI', color: '#D84D30', strokeWidth: 2.3 },
  { code: 'HA', color: '#E87A3E', strokeWidth: 2.0 },
  { code: 'SH', color: '#1C1B18', strokeWidth: 2.5 },
  { code: 'QH', color: '#C99628', strokeWidth: 2.1 },
  { code: 'BJ', color: '#4B63BF', strokeWidth: 2.0 },
] as const;

export const FLOW_MAX_KWH = 600;

export function buildStoryData(provinces: readonly ProvinceTariff[]) {
  const provincesByCode = new Map(provinces.map((province) => [province.code, province]));
  return {
    provincesByCode,
    reversal: buildReversalData(provinces, provincesByCode),
    flow: buildFlowData(provinces, provincesByCode),
    subregions: buildSubregionData(provincesByCode),
  };
}

export function buildReversalData(provinces: readonly ProvinceTariff[], provincesByCode: ReadonlyMap<string, ProvinceTariff>) {
  const ranked200 = rankProvinces(provinces, 200, 'annual_avg');
  const ranked400 = rankProvinces(provinces, 400, 'annual_avg');
  const by200 = new Map(ranked200.map((r) => [r.province.code, r]));
  const by400 = new Map(ranked400.map((r) => [r.province.code, r]));

  const sampleKwhs: number[] = [];
  for (let k = 0; k <= REVERSAL_MAX_KWH; k += 10) {
    sampleKwhs.push(k);
  }
  for (const bp of [150, 180, 220, 240, 260, 270, 290, 310, 380, 400, 440, 480]) {
    if (!sampleKwhs.includes(bp)) {
      sampleKwhs.push(bp);
    }
  }
  sampleKwhs.sort((a, b) => a - b);

  let yMin = Number.POSITIVE_INFINITY;
  let yMax = Number.NEGATIVE_INFINITY;

  const series: ReversalSeriesMeta[] = REVERSAL_CODES.map((cfg) => {
    const prov = provincesByCode.get(cfg.code)!;
    const points = sampleKwhs.map((kwh) => {
      const res = calcProvinceBill(prov, kwh, 'annual_avg');
      if (res.avgPrice < yMin) {
        yMin = res.avgPrice;
      }
      if (res.avgPrice > yMax) {
        yMax = res.avgPrice;
      }
      return {
        kwh,
        avgPrice: res.avgPrice,
        monthlyBill: res.monthlyBill,
      };
    });
    return {
      code: cfg.code,
      name: prov.province,
      color: cfg.color,
      strokeWidth: cfg.strokeWidth,
      points,
    };
  });

  const hiCrossSh = computeProvinceCrossovers(
    provincesByCode.get('HI')!,
    undefined,
    provincesByCode.get('SH')!,
    undefined,
    'annual_avg',
    REVERSAL_MAX_KWH,
  ).find((c) => c.overtakerCode === 'HI');
  const haCrossSh = computeProvinceCrossovers(
    provincesByCode.get('HA')!,
    undefined,
    provincesByCode.get('SH')!,
    undefined,
    'annual_avg',
    REVERSAL_MAX_KWH,
  ).find((c) => c.overtakerCode === 'HA');
  const qhCrossBj = computeProvinceCrossovers(
    provincesByCode.get('QH')!,
    undefined,
    provincesByCode.get('BJ')!,
    undefined,
    'annual_avg',
    REVERSAL_MAX_KWH,
  ).find((c) => c.overtakerCode === 'QH');

  const crossovers: CrossoverMarker[] = [];
  if (hiCrossSh) {
    crossovers.push({
      id: 'hi-sh',
      kwh: hiCrossSh.kwh,
      avgPrice: hiCrossSh.avgPrice,
      label: `海南反超上海 · ${hiCrossSh.kwh}°`,
      color: '#C84B31',
      labelDx: -10,
      labelDy: -16,
    });
  }
  if (haCrossSh) {
    crossovers.push({
      id: 'ha-sh',
      kwh: haCrossSh.kwh,
      avgPrice: haCrossSh.avgPrice,
      label: `河南反超 · ${haCrossSh.kwh}°`,
      color: '#D46B2E',
      labelDx: 10,
      labelDy: 16,
    });
  }
  if (qhCrossBj) {
    crossovers.push({
      id: 'qh-bj',
      kwh: qhCrossBj.kwh,
      avgPrice: qhCrossBj.avgPrice,
      label: `青海反超北京 · ${qhCrossBj.kwh}°`,
      color: '#B5821A',
      labelDx: 24,
      labelDy: 28,
    });
  }

  const qhProv = provincesByCode.get('QH')!;
  const qhSeason = qhProv.regions[0].seasons[0];
  const qhTier1 = qhSeason.tiers[0];
  const qhTier2 = qhSeason.tiers[1];
  const qhTier3 = qhSeason.tiers[2];
  const qhUpTo1 = qhTier1.upTo ?? 150;
  const qhUpTo2 = qhTier2.upTo ?? 230;
  const qhAdd2 = Number((qhTier2.price - qhTier1.price).toFixed(4));
  const qhAdd3 = Number((qhTier3.price - qhTier1.price).toFixed(4));

  return {
    sh200: by200.get('SH')!,
    qh200: by200.get('QH')!,
    hi400: by400.get('HI')!,
    ha400: by400.get('HA')!,
    sh400: by400.get('SH')!,
    qh400: by400.get('QH')!,
    bj400: by400.get('BJ')!,
    qhTier1Price: qhTier1.price,
    qhUpTo1,
    qhUpTo2,
    qhAdd2,
    qhAdd3,
    series,
    crossovers,
    yMin: Math.floor((yMin - 0.03) * 20) / 20,
    yMax: Math.ceil((yMax + 0.03) * 20) / 20,
  };
}

export function buildFlowData(provinces: readonly ProvinceTariff[], provincesByCode: ReadonlyMap<string, ProvinceTariff>) {
  const xz = provincesByCode.get('XZ')!;
  const xj = provincesByCode.get('XJ')!;
  const xjBasePrice = xj.regions[0].seasons[0].tiers[0].price;
  const xzSummer = xz.regions[0].seasons.find((s) => s.months.includes(7)) ?? xz.regions[0].seasons[0];
  const xzTier1 = xzSummer.tiers[0].price;
  const xzTier3 = xzSummer.tiers[xzSummer.tiers.length - 1].price;

  const sampleKwhs: number[] = [];
  for (let k = 0; k <= FLOW_MAX_KWH; k += 10) {
    sampleKwhs.push(k);
  }

  const points = sampleKwhs.map((kwh) => getFlowPoint(provinces, provincesByCode, kwh));

  return {
    xjBasePrice,
    xzTier1,
    xzTier3,
    xzTiers: xzSummer.tiers,
    at400: points.find((point) => point.kwh === 400)!,
    minPrice: 0.32,
    maxPrice: Math.max(0.84, ...points.map((point) => point.maxPrice)) + 0.03,
    points,
  };
}

export function getFlowPoint(
  provinces: readonly ProvinceTariff[],
  provincesByCode: ReadonlyMap<string, ProvinceTariff>,
  kwh: number,
) {
  let maxPrice = Number.NEGATIVE_INFINITY;
  let maxProvName = '';
  let maxBill = 0;
  let sumPrice = 0;
  for (const province of provinces) {
    const result = calcProvinceBill(province, kwh, 'summer_jul');
    sumPrice += result.avgPrice;
    if (result.avgPrice > maxPrice) {
      maxPrice = result.avgPrice;
      maxProvName = province.province;
      maxBill = result.monthlyBill;
    }
  }
  const xzRes = calcProvinceBill(provincesByCode.get('XZ')!, kwh, 'summer_jul');
  const xjRes = calcProvinceBill(provincesByCode.get('XJ')!, kwh, 'summer_jul');
  return {
    kwh,
    maxPrice,
    maxProvName,
    maxBill,
    meanPrice: sumPrice / provinces.length,
    xzPrice: xzRes.avgPrice,
    xzBill: xzRes.monthlyBill,
    xjPrice: xjRes.avgPrice,
    xjBill: xjRes.monthlyBill,
  };
}

export function buildSubregionData(provincesByCode: ReadonlyMap<string, ProvinceTariff>) {
  const gd = provincesByCode.get('GD')!;
  const sh = provincesByCode.get('SH')!;
  const nm = provincesByCode.get('NM')!;

  const gd1 = gd.regions.find((r) => r.id === 'gd-1')!;
  const gd8 = gd.regions.find((r) => r.id === 'gd-8')!;
  const gd9 = gd.regions.find((r) => r.id === 'gd-9')!;
  const shRes = calcProvinceBill(sh, 200, 'annual_avg');
  const nm1 = nm.regions.find((r) => r.id === 'nm-1')!;
  const nm4 = nm.regions.find((r) => r.id === 'nm-4')!;

  const pickSpecs: Array<{
    code: 'GD' | 'SH' | 'NM';
    regionId?: string;
  }> = [
    { code: 'GD', regionId: 'gd-9' },
    { code: 'GD', regionId: 'gd-8' },
    { code: 'GD', regionId: 'gd-7' },
    { code: 'GD', regionId: 'gd-6' },
    { code: 'SH' },
    { code: 'GD', regionId: 'gd-1' },
    { code: 'NM', regionId: 'nm-4' },
    { code: 'NM', regionId: 'nm-2' },
    { code: 'NM', regionId: 'nm-1' },
  ];

  const rows: SubregionBarRow[] = pickSpecs.map((spec) => {
    const prov = provincesByCode.get(spec.code)!;
    const res = calcProvinceBill(prov, 200, 'annual_avg', spec.regionId);
    const basePrice = res.region.seasons[0].tiers[0].price;
    const label =
      spec.code === 'SH'
        ? '上海 · 全市基准线'
        : `${prov.province} · ${getRegionCompactLabel(res.region)}`;
    const tone: SubregionBarRow['tone'] =
      spec.code === 'SH'
        ? 'ref'
        : res.monthlyBill > shRes.monthlyBill + 1e-6
          ? 'warm'
          : 'cool';
    return {
      key: `${spec.code}-${res.region.id}`,
      provinceCode: spec.code,
      regionId: spec.regionId,
      label,
      basePrice,
      bill200: res.monthlyBill,
      tone,
    };
  });

  const maxBill = Math.max(...rows.map((r) => r.bill200), 1);

  return {
    gd1Price: gd1.seasons[0].tiers[0].price,
    gd8Price: gd8.seasons[0].tiers[0].price,
    gd9Price: gd9.seasons[0].tiers[0].price,
    gd9Bill200: calcProvinceBill(gd, 200, 'annual_avg', 'gd-9').monthlyBill,
    shPrice: sh.regions[0].seasons[0].tiers[0].price,
    shBill200: shRes.monthlyBill,
    nm1Price: nm1.seasons[0].tiers[0].price,
    nm4Price: nm4.seasons[0].tiers[0].price,
    rows,
    maxBill,
  };
}
