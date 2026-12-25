import type { CalculationMode, RegionTariff } from './tariff-calc';

const REGION_COMPACT_LABELS: Record<string, string> = {
  'he-1': '全省标准',
  'he-2': '未开征附加地区（如廊坊）',
  'nm-1': '蒙西电网',
  'nm-2': '蒙东·赤峰通辽',
  'nm-3': '蒙东·呼伦贝尔',
  'nm-4': '蒙东·兴安',
  'gd-1': '广州/东莞/韶关',
  'gd-2': '梅州',
  'gd-3': '佛山/江门/清远',
  'gd-4': '珠海/湛江',
  'gd-5': '中山/茂名/河源',
  'gd-6': '惠州',
  'gd-7': '阳江',
  'gd-8': '深圳',
  'gd-9': '潮汕/揭阳/肇庆/云浮等',
  'sn-1': '陕西电网',
  'sn-2': '榆林电网',
  'xj-1': '全疆（除克拉玛依）',
  'xj-2': '克拉玛依（市区）',
  'xj-3': '克拉玛依（独山子区）',
};

export function formatYuan(value: number): string {
  return value.toFixed(2);
}

export function formatSignedYuan(value: number): string {
  const abs = Math.abs(value).toFixed(2);
  if (Math.abs(value) < 0.005) {
    return '0.00';
  }
  return value > 0 ? `+${abs}` : `-${abs}`;
}

export function formatPrice(price: number): string {
  const fixed = price.toFixed(4).replace(/0+$/, '');
  const parts = fixed.split('.');
  if (parts.length === 1) {
    return `${parts[0]}.00`;
  }
  if (parts[1].length < 2) {
    return `${parts[0]}.${parts[1].padEnd(2, '0')}`;
  }
  return fixed;
}

export function formatKwh(kwh: number): string {
  if (Math.abs(kwh - Math.round(kwh)) < 1e-6) {
    return String(Math.round(kwh));
  }
  return Number(kwh.toFixed(1)).toString();
}

const REGION_CARD_SHORT_LABELS: Record<string, string> = {
  'he-1': '标准',
  'he-2': '减1.5分',
  'nm-1': '蒙西',
  'nm-2': '赤峰通辽',
  'nm-3': '呼伦贝尔',
  'nm-4': '兴安',
  'gd-1': '广州等',
  'gd-2': '梅州',
  'gd-3': '佛山等',
  'gd-4': '珠海等',
  'gd-5': '中山等',
  'gd-6': '惠州',
  'gd-7': '阳江',
  'gd-8': '深圳',
  'gd-9': '潮汕等',
  'sn-1': '陕西电网',
  'sn-2': '榆林',
  'xj-1': '全疆',
  'xj-2': '克拉玛依',
  'xj-3': '独山子',
};

export interface ParsedKwhInput {
  draft: string;
  kwh: number;
}

export function clampKwh(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(2000, Math.round(value)));
}

export function parseKwhInput(raw: string): ParsedKwhInput {
  let sanitized = '';
  let dotSeen = false;
  for (const ch of raw) {
    if (ch >= '0' && ch <= '9') {
      sanitized += ch;
    } else if (ch === '.' && !dotSeen) {
      dotSeen = true;
      sanitized += ch;
    }
  }

  if (sanitized === '') {
    return { draft: '', kwh: 0 };
  }

  if (sanitized === '.') {
    return { draft: '0.', kwh: 0 };
  }

  let normalized = sanitized.replace(/^0+(?=\d)/, '');
  if (normalized.startsWith('.')) {
    normalized = `0${normalized}`;
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) {
    return { draft: '', kwh: 0 };
  }

  if (parsed > 2000) {
    return { draft: '2000', kwh: 2000 };
  }

  return {
    draft: normalized,
    kwh: clampKwh(parsed),
  };
}

export function getRegionCompactLabel(region: RegionTariff): string {
  return REGION_COMPACT_LABELS[region.id] ?? region.shortName.replace(/[、，,]+$/, '');
}

export function getRegionCardShortLabel(region: RegionTariff): string {
  return (
    REGION_CARD_SHORT_LABELS[region.id] ??
    region.shortName
      .replace(/[（(][^）)]*[）)]/g, '')
      .replace(/[、，,]+$/, '')
  );
}

export function formatProvinceWithRegion(provinceName: string, region: RegionTariff): string {
  if (!region.isDefault) {
    const label = getRegionCompactLabel(region).replace(/[（(]/g, '').replace(/[）)]/g, '');
    return `${provinceName}（${label}）`;
  }
  return provinceName;
}

export function formatProvinceCardName(provinceName: string, region: RegionTariff): string {
  if (!region.isDefault) {
    return `${provinceName}·${getRegionCardShortLabel(region)}`;
  }
  return provinceName;
}

export function getModeLabel(mode: CalculationMode): string {
  switch (mode) {
    case 'annual_avg':
      return '全年均摊';
    case 'summer_jul':
      return '7 月夏季';
    case 'winter_jan':
      return '1 月冬季';
  }
}

export function getModeShortLabel(mode: CalculationMode): string {
  switch (mode) {
    case 'annual_avg':
      return '全年均摊月电费';
    case 'summer_jul':
      return '7 月夏季单月';
    case 'winter_jan':
      return '1 月冬季单月';
  }
}

export function getTierColor(tierIndex: number, isReverseTier: boolean, isFlat: boolean, totalTiers: number): string {
  if (isFlat) {
    return '#2A8C82';
  }
  if (isReverseTier) {
    const reversePalette = ['#2A8C82', '#3DA196', '#5EB8AE'];
    return reversePalette[Math.min(tierIndex, reversePalette.length - 1)];
  }
  if (totalTiers === 4) {
    const fourPalette = ['#42A69B', '#2A8C82', '#D99B26', '#C84B31'];
    return fourPalette[Math.min(tierIndex, fourPalette.length - 1)];
  }
  const palette = ['#2A8C82', '#D99B26', '#C84B31'];
  return palette[Math.min(tierIndex, palette.length - 1)];
}

export function formatMonthsList(months: readonly number[]): string {
  if (months.length === 12) {
    return '1–12 月';
  }
  const sorted = [...months].sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] === prev + 1) {
      prev = sorted[i];
    } else {
      ranges.push(start === prev ? `${start}月` : `${start}–${prev}月`);
      start = sorted[i];
      prev = sorted[i];
    }
  }
  ranges.push(start === prev ? `${start}月` : `${start}–${prev}月`);
  return ranges.join('、');
}
