import {
  formatKwh,
  formatPrice,
  formatProvinceCardName,
} from './format';

export type BillingCycle = 'annual' | 'monthly' | 'seasonal_monthly' | 'flat';

export type CalculationMode = 'annual_avg' | 'summer_jul' | 'winter_jan';

export interface Tier {
  label: string;
  upTo: number | null;
  price: number;
}

export interface SeasonTariff {
  seasonName: string;
  months: number[];
  period: 'annual' | 'monthly' | 'flat';
  tiers: Tier[];
  isReverseTier: boolean;
}

export interface RegionTariff {
  id: string;
  regionName: string;
  shortName: string;
  isDefault: boolean;
  seasons: SeasonTariff[];
}

export interface OfficialSource {
  title: string;
  issuer: string;
  docNumber: string;
  url: string;
  sourceTier: string;
  quote: string;
}

export interface ProvinceTariff {
  code: string;
  province: string;
  area: string;
  billingCycle: BillingCycle;
  billingCycleNote: string;
  voltageLevel: string;
  tags: string[];
  regions: RegionTariff[];
  touPolicy: string;
  multiPersonRule: string;
  effectiveDate: string;
  latestConfirmedDate: string;
  officialSources: OfficialSource[];
  yearbookPerCapita2023: number;
  yearbookSeries: Record<string, number>;
}

export interface TariffDataset {
  schemaVersion: string;
  verifiedAt: string;
  coverage: string;
  yearbookSource: {
    title: string;
    table: string;
    unit: string;
    url: string;
    national2023: number;
    nationalSeries: Record<string, number>;
  };
  provinces: ProvinceTariff[];
}

export interface YearbookDataset {
  sourceTitle: string;
  sourceEditor: string;
  sourcePublisher: string;
  sourceYear: number;
  sourceUrl: string;
  tableId: string;
  tableTitle: string;
  unit: string;
  national: Record<string, number>;
  provinces: Array<{
    province: string;
    rawNameInTable: string;
    values: Record<string, number>;
  }>;
}

export interface TieredBillSegment {
  label: string;
  tierIndex: number;
  upTo: number | null;
  price: number;
  kwh: number;
  cost: number;
}

export interface TieredBillResult {
  totalCost: number;
  avgPrice: number;
  marginalPrice: number;
  segments: TieredBillSegment[];
}

export interface BreakdownItem {
  key: string;
  label: string;
  seasonName: string;
  tierIndex: number;
  totalTiers: number;
  price: number;
  kwh: number;
  cost: number;
  isReverseTier: boolean;
  isFlat: boolean;
}

export interface ProvinceBillResult {
  province: ProvinceTariff;
  region: RegionTariff;
  mode: CalculationMode;
  monthlyKwh: number;
  monthlyBill: number;
  annualBill: number;
  avgPrice: number;
  marginalPrice: number;
  breakdown: BreakdownItem[];
  activeSeasonName: string;
  isReverseTierActive: boolean;
  isAnnualProrated: boolean;
}

export interface RankedProvinceResult extends ProvinceBillResult {
  rank: number;
}

export interface InsightAction {
  label: string;
  kwh?: number;
  mode?: CalculationMode;
  provinceCode?: string;
  regionId?: string;
}

export interface DynamicInsight {
  id: string;
  badge: string;
  headline: string;
  detail: string;
  action?: InsightAction;
}

const TIE_EPSILON = 1e-9;

export function calcTieredBill(tiers: readonly Tier[], kwh: number): TieredBillResult {
  if (!Number.isFinite(kwh) || kwh < 0) {
    throw new RangeError(`Invalid kwh: ${kwh}`);
  }
  if (tiers.length === 0) {
    throw new RangeError('tiers must not be empty');
  }

  let prevCap = 0;
  let remaining = kwh;
  let totalCost = 0;
  let marginalPrice = tiers[0].price;
  const segments: TieredBillSegment[] = [];

  for (let i = 0; i < tiers.length; i += 1) {
    const tier = tiers[i];
    let used: number;
    if (tier.upTo === null) {
      used = remaining;
    } else {
      const cap = tier.upTo - prevCap;
      if (cap <= 0) {
        throw new RangeError(`Non-positive tier cap at index ${i}: ${tier.upTo} <= ${prevCap}`);
      }
      used = Math.min(remaining, cap);
      prevCap = tier.upTo;
    }

    const cost = used * tier.price;
    totalCost += cost;
    remaining = Math.max(0, remaining - used);
    if (used > 0) {
      marginalPrice = tier.price;
    }

    segments.push({
      label: tier.label,
      tierIndex: i,
      upTo: tier.upTo,
      price: tier.price,
      kwh: used,
      cost,
    });
  }

  const avgPrice = kwh > 0 ? totalCost / kwh : tiers[0].price;

  return {
    totalCost,
    avgPrice,
    marginalPrice,
    segments,
  };
}

export function resolveRegion(province: ProvinceTariff, regionId?: string): RegionTariff {
  if (regionId) {
    const matched = province.regions.find((item) => item.id === regionId);
    if (matched) {
      return matched;
    }
  }
  return province.regions.find((item) => item.isDefault) ?? province.regions[0];
}

function findSeasonForMonth(seasons: readonly SeasonTariff[], month: number): SeasonTariff {
  const found = seasons.find((season) => season.months.includes(month));
  if (!found) {
    throw new RangeError(`No season covers month ${month}`);
  }
  return found;
}

function seasonsShareIdenticalPrices(seasons: readonly SeasonTariff[]): boolean {
  if (seasons.length <= 1) {
    return true;
  }
  const base = seasons[0];
  if (base.isReverseTier) {
    return false;
  }
  for (let i = 1; i < seasons.length; i += 1) {
    const current = seasons[i];
    if (current.isReverseTier || current.tiers.length !== base.tiers.length) {
      return false;
    }
    for (let t = 0; t < base.tiers.length; t += 1) {
      if (Math.abs(current.tiers[t].price - base.tiers[t].price) > TIE_EPSILON) {
        return false;
      }
    }
  }
  return true;
}

function computeAnnualTotalForRegion(
  province: ProvinceTariff,
  region: RegionTariff,
  monthlyKwh: number,
): number {
  if (province.billingCycle === 'flat') {
    const season = region.seasons[0];
    return calcTieredBill(season.tiers, monthlyKwh).totalCost * 12;
  }
  if (province.billingCycle === 'annual') {
    const season = region.seasons[0];
    return calcTieredBill(season.tiers, monthlyKwh * 12).totalCost;
  }
  let annualTotal = 0;
  for (let month = 1; month <= 12; month += 1) {
    const season = findSeasonForMonth(region.seasons, month);
    annualTotal += calcTieredBill(season.tiers, monthlyKwh).totalCost;
  }
  return annualTotal;
}

export function calcProvinceBill(
  province: ProvinceTariff,
  monthlyKwh: number,
  mode: CalculationMode,
  regionId?: string,
): ProvinceBillResult {
  if (!Number.isFinite(monthlyKwh) || monthlyKwh < 0) {
    throw new RangeError(`Invalid monthlyKwh: ${monthlyKwh}`);
  }

  const region = resolveRegion(province, regionId);
  const annualBill = computeAnnualTotalForRegion(province, region, monthlyKwh);

  if (province.billingCycle === 'flat') {
    const season = region.seasons[0];
    const res = calcTieredBill(season.tiers, monthlyKwh);
    return {
      province,
      region,
      mode,
      monthlyKwh,
      monthlyBill: res.totalCost,
      annualBill,
      avgPrice: res.avgPrice,
      marginalPrice: res.marginalPrice,
      breakdown: res.segments.map((seg) => ({
        key: `${season.seasonName}-${seg.tierIndex}`,
        label: seg.label,
        seasonName: season.seasonName,
        tierIndex: seg.tierIndex,
        totalTiers: season.tiers.length,
        price: seg.price,
        kwh: seg.kwh,
        cost: seg.cost,
        isReverseTier: false,
        isFlat: true,
      })),
      activeSeasonName: season.seasonName,
      isReverseTierActive: false,
      isAnnualProrated: false,
    };
  }

  if (province.billingCycle === 'annual') {
    const season = region.seasons[0];
    const annualRes = calcTieredBill(season.tiers, monthlyKwh * 12);
    const monthlyBill = annualRes.totalCost / 12;
    const avgPrice = monthlyKwh > 0 ? monthlyBill / monthlyKwh : season.tiers[0].price;

    return {
      province,
      region,
      mode,
      monthlyKwh,
      monthlyBill,
      annualBill: annualRes.totalCost,
      avgPrice,
      marginalPrice: annualRes.marginalPrice,
      breakdown: annualRes.segments.map((seg) => ({
        key: `${season.seasonName}-${seg.tierIndex}`,
        label: seg.label,
        seasonName: season.seasonName,
        tierIndex: seg.tierIndex,
        totalTiers: season.tiers.length,
        price: seg.price,
        kwh: seg.kwh / 12,
        cost: seg.cost / 12,
        isReverseTier: season.isReverseTier,
        isFlat: false,
      })),
      activeSeasonName: season.seasonName,
      isReverseTierActive: season.isReverseTier,
      isAnnualProrated: mode !== 'annual_avg',
    };
  }

  if (mode === 'summer_jul' || mode === 'winter_jan') {
    const targetMonth = mode === 'summer_jul' ? 7 : 1;
    const season = findSeasonForMonth(region.seasons, targetMonth);
    const res = calcTieredBill(season.tiers, monthlyKwh);

    return {
      province,
      region,
      mode,
      monthlyKwh,
      monthlyBill: res.totalCost,
      annualBill,
      avgPrice: res.avgPrice,
      marginalPrice: res.marginalPrice,
      breakdown: res.segments.map((seg) => ({
        key: `${season.seasonName}-${seg.tierIndex}`,
        label: seg.label,
        seasonName: season.seasonName,
        tierIndex: seg.tierIndex,
        totalTiers: season.tiers.length,
        price: seg.price,
        kwh: seg.kwh,
        cost: seg.cost,
        isReverseTier: season.isReverseTier,
        isFlat: false,
      })),
      activeSeasonName: season.seasonName,
      isReverseTierActive: season.isReverseTier,
      isAnnualProrated: false,
    };
  }

  if (region.seasons.length === 1) {
    const season = region.seasons[0];
    const res = calcTieredBill(season.tiers, monthlyKwh);
    return {
      province,
      region,
      mode,
      monthlyKwh,
      monthlyBill: res.totalCost,
      annualBill,
      avgPrice: res.avgPrice,
      marginalPrice: res.marginalPrice,
      breakdown: res.segments.map((seg) => ({
        key: `${season.seasonName}-${seg.tierIndex}`,
        label: seg.label,
        seasonName: season.seasonName,
        tierIndex: seg.tierIndex,
        totalTiers: season.tiers.length,
        price: seg.price,
        kwh: seg.kwh,
        cost: seg.cost,
        isReverseTier: season.isReverseTier,
        isFlat: false,
      })),
      activeSeasonName: season.seasonName,
      isReverseTierActive: season.isReverseTier,
      isAnnualProrated: false,
    };
  }

  let annualCostSum = 0;
  let marginalSum = 0;
  const seasonResults = region.seasons.map((season) => {
    const res = calcTieredBill(season.tiers, monthlyKwh);
    const monthCount = season.months.length;
    annualCostSum += res.totalCost * monthCount;
    marginalSum += res.marginalPrice * monthCount;
    return { season, res, monthCount };
  });

  const monthlyBill = annualCostSum / 12;
  const avgPrice =
    monthlyKwh > 0
      ? monthlyBill / monthlyKwh
      : seasonResults.reduce((acc, item) => acc + item.season.tiers[0].price * item.monthCount, 0) / 12;
  const marginalPrice = marginalSum / 12;

  let breakdown: BreakdownItem[];
  if (seasonsShareIdenticalPrices(region.seasons)) {
    const baseTiers = region.seasons[0].tiers;
    breakdown = baseTiers.map((tier, tierIndex) => {
      let kwhSum = 0;
      let costSum = 0;
      for (const item of seasonResults) {
        kwhSum += item.res.segments[tierIndex].kwh * item.monthCount;
        costSum += item.res.segments[tierIndex].cost * item.monthCount;
      }
      return {
        key: `merged-${tierIndex}`,
        label: tier.label,
        seasonName: '全年分季均摊',
        tierIndex,
        totalTiers: baseTiers.length,
        price: tier.price,
        kwh: kwhSum / 12,
        cost: costSum / 12,
        isReverseTier: false,
        isFlat: false,
      };
    });
  } else {
    breakdown = [];
    for (const item of seasonResults) {
      const weight = item.monthCount / 12;
      for (const seg of item.res.segments) {
        breakdown.push({
          key: `${item.season.seasonName}-${seg.tierIndex}`,
          label: `${item.season.seasonName}·${seg.label}`,
          seasonName: item.season.seasonName,
          tierIndex: seg.tierIndex,
          totalTiers: item.season.tiers.length,
          price: seg.price,
          kwh: seg.kwh * weight,
          cost: seg.cost * weight,
          isReverseTier: item.season.isReverseTier,
          isFlat: false,
        });
      }
    }
  }

  return {
    province,
    region,
    mode,
    monthlyKwh,
    monthlyBill,
    annualBill: annualCostSum,
    avgPrice,
    marginalPrice,
    breakdown,
    activeSeasonName: region.seasons.map((s) => s.seasonName).join(' + '),
    isReverseTierActive: region.seasons.some((s) => s.isReverseTier),
    isAnnualProrated: false,
  };
}

export function rankProvinces(
  provinces: readonly ProvinceTariff[],
  monthlyKwh: number,
  mode: CalculationMode,
  selectedRegions: Readonly<Record<string, string>> = {},
): RankedProvinceResult[] {
  const results = provinces.map((province) =>
    calcProvinceBill(province, monthlyKwh, mode, selectedRegions[province.code]),
  );

  results.sort((a, b) => {
    const diff = b.monthlyBill - a.monthlyBill;
    if (Math.abs(diff) < TIE_EPSILON) {
      return a.province.code.localeCompare(b.province.code);
    }
    return diff;
  });

  const ranked: RankedProvinceResult[] = [];
  for (let i = 0; i < results.length; i += 1) {
    const current = results[i];
    const rank =
      i > 0 && Math.abs(current.monthlyBill - results[i - 1].monthlyBill) < TIE_EPSILON
        ? ranked[i - 1].rank
        : i + 1;
    ranked.push({
      ...current,
      rank,
    });
  }

  return ranked;
}

export function calcThreePersonReferenceKwh(yearbookPerCapita2023: number): number {
  const rawMonthly = (yearbookPerCapita2023 * 3) / 12;
  return Math.round(rawMonthly / 5) * 5;
}

export function computeDynamicInsights(
  provinces: readonly ProvinceTariff[],
  ranked: readonly RankedProvinceResult[],
  selectedProvinceCode: string,
  monthlyKwh: number,
  mode: CalculationMode,
  selectedRegions: Readonly<Record<string, string>> = {},
): DynamicInsight[] {
  const byCode = new Map(provinces.map((p) => [p.code, p]));
  const tibet = byCode.get('XZ');
  const guangdong = byCode.get('GD');
  const shanghai = byCode.get('SH');
  const hainan = byCode.get('HI');
  const henan = byCode.get('HA');
  const qinghai = byCode.get('QH');
  const beijing = byCode.get('BJ');
  const xinjiang = byCode.get('XJ');

  const candidates: DynamicInsight[] = [];

  if (mode === 'summer_jul' && tibet) {
    const xzNow = calcProvinceBill(tibet, monthlyKwh, 'summer_jul');
    const xz400 = calcProvinceBill(tibet, 400, 'summer_jul');
    const detailText =
      monthlyKwh < 100
        ? `丰水期（5–10 月）100 度以内按 0.49 元/度计费，超 100 度降价至 0.4165 元、超 200 度低至 0.343 元；当前 ${formatKwh(monthlyKwh)} 度仍处一档（0.49 元/度），超过 100 度后开始降价。`
        : `丰水期（5–10 月）超 100 度降价至 0.4165 元、超 200 度低至 0.343 元；当前 ${formatKwh(monthlyKwh)} 度折合均价 ${xzNow.avgPrice.toFixed(4)} 元/度。`;
    candidates.push({
      id: 'tibet-reverse-live',
      badge: '丰水期倒阶梯',
      headline: `西藏 7 月越用越便宜：400 度仅 ${xz400.monthlyBill.toFixed(2)} 元`,
      detail: detailText,
      action:
        monthlyKwh !== 400 || selectedProvinceCode !== 'XZ'
          ? { label: '体验西藏 400 度', kwh: 400, mode: 'summer_jul', provinceCode: 'XZ' }
          : undefined,
    });
  } else if (tibet) {
    const xzJul400 = calcProvinceBill(tibet, 400, 'summer_jul');
    candidates.push({
      id: 'tibet-reverse-jump',
      badge: '丰水期倒阶梯',
      headline: `全国唯一「倒阶梯」：西藏 7 月 400 度仅 ${xzJul400.monthlyBill.toFixed(2)} 元`,
      detail: `西藏 5–10 月丰水期水电充沛，用电越多单价越低（0.49 → 0.4165 → 0.343 元/度），400 度单月几乎追平新疆一口价。`,
      action: { label: '切看 7 月 400 度', kwh: 400, mode: 'summer_jul', provinceCode: 'XZ' },
    });
  }

  if (monthlyKwh <= 240 && shanghai && hainan && henan) {
    const rank200 = rankProvinces(provinces, 200, 'annual_avg', selectedRegions);
    const rank400 = rankProvinces(provinces, 400, 'annual_avg', selectedRegions);
    const sh200 = rank200.find((r) => r.province.code === 'SH');
    const sh400 = rank400.find((r) => r.province.code === 'SH');
    const top400 = rank400[0];
    const second400 = rank400[1];
    if (sh200 && sh200.rank === 1 && sh400 && sh400.rank > 1 && top400 && second400) {
      const top400Name = formatProvinceCardName(top400.province.province, top400.region);
      const second400Name = formatProvinceCardName(second400.province.province, second400.region);
      candidates.push({
        id: 'low-kwh-reversal',
        badge: '高电量反超',
        headline: `200 度上海第 ${sh200.rank}，升到 400 度却跌至第 ${sh400.rank}`,
        detail: `上海一档宽至 260 度/月；一旦月用 400 度，${top400Name}（${top400.monthlyBill.toFixed(2)} 元）与${second400Name}（${second400.monthlyBill.toFixed(2)} 元）反超上海（${sh400.monthlyBill.toFixed(2)} 元）。`,
        action: { label: '拖到 400 度看看', kwh: 400, mode: 'annual_avg' },
      });
    }
  } else if (monthlyKwh >= 350 && qinghai && beijing && shanghai) {
    const qh400 = calcProvinceBill(qinghai, 400, 'annual_avg');
    const bj400 = calcProvinceBill(beijing, 400, 'annual_avg');
    const shNow = ranked.find((r) => r.province.code === 'SH');
    const topNow = ranked[0];
    const topNowName = topNow
      ? formatProvinceCardName(topNow.province.province, topNow.region)
      : '海南';
    candidates.push({
      id: 'high-kwh-qinghai-beijing',
      badge: '阶梯档宽反差',
      headline: `400 度青海（${qh400.monthlyBill.toFixed(2)} 元）反超北京（${bj400.monthlyBill.toFixed(2)} 元）`,
      detail: `青海首档仅 0.3771 元但 230 度即进三档；而北京一二档宽至 400 度。当前电量下 ${topNowName} 居第 ${topNow?.rank ?? 1}，上海排第 ${shNow?.rank ?? 7}。`,
      action:
        monthlyKwh !== 400 || mode !== 'annual_avg'
          ? { label: '切至 400 度全年均摊', kwh: 400, mode: 'annual_avg', provinceCode: 'QH' }
          : { label: '切回 200 度对比', kwh: 200, mode: 'annual_avg', provinceCode: 'SH' },
    });
  }

  if (guangdong && shanghai) {
    const gd9 = guangdong.regions.find((r) => r.id === 'gd-9');
    if (gd9) {
      const gd9Bill200 = calcProvinceBill(guangdong, 200, 'annual_avg', 'gd-9');
      const shBill200 = calcProvinceBill(shanghai, 200, 'annual_avg');
      const isAlreadyGd9 = selectedProvinceCode === 'GD' && selectedRegions.GD === 'gd-9';
      candidates.push({
        id: 'gd-9-regions',
        badge: '省内 9 价区',
        headline: `广东潮汕/揭阳等 200 度达 ${gd9Bill200.monthlyBill.toFixed(2)} 元，超上海登顶`,
        detail: `广东按地市分 9 个价区，首档跨度 0.5889–0.6789 元/度；切换汕头/潮州/揭阳/肇庆/云浮档后，200 度比上海（${shBill200.monthlyBill.toFixed(2)} 元）还贵 ${(gd9Bill200.monthlyBill - shBill200.monthlyBill).toFixed(2)} 元。`,
        action: !isAlreadyGd9
          ? {
              label: '切换广东潮汕档',
              kwh: 200,
              mode: 'annual_avg',
              provinceCode: 'GD',
              regionId: 'gd-9',
            }
          : undefined,
      });
    }
  }

  if (xinjiang && ranked.length > 0) {
    const top = ranked[0];
    const xj = ranked.find((r) => r.province.code === 'XJ');
    if (xj && monthlyKwh > 0 && top.monthlyBill - xj.monthlyBill > 1e-6) {
      const diff = top.monthlyBill - xj.monthlyBill;
      const topName = formatProvinceCardName(top.province.province, top.region);
      const xjName = formatProvinceCardName(xj.province.province, xj.region);
      candidates.push({
        id: 'xinjiang-flat',
        badge: '无阶梯一口价',
        headline: `${xjName} ${formatPrice(xj.avgPrice)} 元/度无阶梯，本月比${topName}省 ${diff.toFixed(2)} 元`,
        detail: `全国唯一不设阶梯加价的省份，无论用多少度均按固定单价计费（全疆 0.39 元/度，克拉玛依独山子低至 0.37 元/度），电量越高优势越明显。`,
        action:
          selectedProvinceCode !== 'XJ'
            ? { label: '查看新疆一口价', provinceCode: 'XJ' }
            : undefined,
      });
    }
  }

  if (selectedProvinceCode === 'XJ' || monthlyKwh >= 500) {
    const xjInsight = candidates.find((c) => c.id === 'xinjiang-flat');
    if (xjInsight) {
      const others = candidates.filter((c) => c.id !== 'xinjiang-flat');
      return [xjInsight, ...others].slice(0, 2);
    }
  }

  if (monthlyKwh === 300 && mode === 'annual_avg') {
    const orderedIds = ['gd-9-regions', 'tibet-reverse-jump'];
    const picked = orderedIds
      .map((id) => candidates.find((c) => c.id === id))
      .filter((c): c is DynamicInsight => Boolean(c));
    if (picked.length === 2) {
      return picked;
    }
  }

  return candidates.slice(0, 2);
}
