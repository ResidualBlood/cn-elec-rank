import { formatPrice, formatYuan } from './format';
import {
  FLOW_MAX_KWH,
  REVERSAL_MAX_KWH,
  type SubregionBarRow,
  type buildFlowData,
  type buildReversalData,
  type buildStoryData,
  type buildSubregionData,
} from './story-charts';
import type { StoryShareContent } from './story-share-card';
import type { FlowStoryFocus, ReversalStoryFocus, StoryJumpTarget, StoryOrigin } from './story-state';

type ReversalData = ReturnType<typeof buildReversalData>;
type FlowData = ReturnType<typeof buildFlowData>;
type SubregionData = ReturnType<typeof buildSubregionData>;

const ANNUAL_METHOD = '全年每月假定同一用量，按各省计价周期算出月均费；折合均价为月费除以用量。';
const DEFAULT_REGIONS = '多价区省份按默认价区。';
const BASE_TARIFF = '采用居民一户一表基础电价。';

export function buildStoryPreviews(data: ReturnType<typeof buildStoryData>) {
  const { reversal, flow, subregions } = data;
  const tide = subregions.rows.find((row) => row.regionId === 'gd-9')!;
  const shanghai = reversalScene(reversal, 'SH');
  const qinghai = reversalScene(reversal, 'QH');
  const tibet = flowScene(flow, 'XZ');
  const guangdong = subregionScene(subregions, tide);
  return [
    {
      label: '上海',
      finding: [`上海从第 ${reversal.sh200.rank} 贵退到`, `第 ${reversal.sh400.rank} 贵`, ''],
      tone: 'warm',
      target: shanghai.target,
      origin: { chapter: 'story-reversal', selection: { key: 'SH', placement: 'text' } },
    },
    {
      label: '潮汕',
      finding: ['潮汕月费 ', `¥${formatYuan(tide.bill200)}`, '，高于上海'],
      tone: 'ochre',
      target: guangdong.target,
      origin: { chapter: 'story-subregions', selection: { key: tide.key, placement: 'text' } },
    },
    {
      label: '西藏',
      finding: ['西藏丰水期月费 ', `¥${formatYuan(flow.at400.xzBill)}`, ''],
      tone: 'hydro',
      target: tibet.target,
      origin: { chapter: 'story-reverse-tier', selection: { key: 'XZ', placement: 'text' } },
    },
    {
      label: '青海',
      finding: ['青海 ', `¥${formatYuan(reversal.qh400.monthlyBill)}`, '，反超北京'],
      tone: 'cool',
      target: qinghai.target,
      origin: { chapter: 'story-reversal', selection: { key: 'QH', placement: 'text' } },
    },
  ] satisfies {
    label: string;
    finding: [string, string, string];
    tone: string;
    target: StoryJumpTarget;
    origin: StoryOrigin;
  }[];
}

export function reversalScene(data: ReversalData, code: ReversalStoryFocus) {
  const top = code === 'SH';
  const { sh200, sh400, hi400, ha400, qh200, qh400, bj400 } = data;
  const facts = (top ? [sh400, hi400, ha400] : [qh400, bj400]).map((item) => ({
    label: item.province.province,
    value: `¥${formatYuan(item.monthlyBill)}`,
    note: `第 ${item.rank} 贵`,
  }));
  return {
    target: { provinceCode: code, kwh: 400, mode: 'annual_avg' } satisfies StoryJumpTarget,
    title: top ? `400 度时，上海退至第 ${sh400.rank}` : '400 度时，青海反超北京',
    explanation: top
      ? `上海在 200 度时排第 ${sh200.rank}。用量提高后，海南和河南的高档价拉开了月费差距。`
      : `青海在 200 度时排第 ${qh200.rank}，首档为 ${formatPrice(data.qhTier1Price)} 元/度。超过 ${data.qhUpTo1} 度加 ${formatPrice(data.qhAdd2)} 元/度，超过 ${data.qhUpTo2} 度比首档加 ${formatPrice(data.qhAdd3)} 元/度。`,
    conclusion: top
      ? `上海 ¥${formatYuan(sh400.monthlyBill)}，海南 ¥${formatYuan(hi400.monthlyBill)}、河南 ¥${formatYuan(ha400.monthlyBill)} 居前二。`
      : `青海月费 ¥${formatYuan(qh400.monthlyBill)}，北京 ¥${formatYuan(bj400.monthlyBill)}。`,
    method: `${ANNUAL_METHOD}${DEFAULT_REGIONS}`,
    facts,
  };
}

export function isReversalSeriesFocused(code: string, focus: ReversalStoryFocus): boolean {
  return focus === 'SH' ? ['SH', 'HI', 'HA'].includes(code) : ['QH', 'BJ'].includes(code);
}

export function reversalShareContent(data: ReversalData, focus: ReversalStoryFocus, url: string): StoryShareContent {
  const details = reversalScene(data, focus);
  const at400 = details.target.kwh;
  return {
    chapter: 'story-reversal',
    subject: '阶梯反转',
    headline: details.title,
    conclusion: details.conclusion,
    method: `${details.method}${BASE_TARIFF}`,
    url,
    target: details.target,
    chart: {
      kind: 'curve',
      minPrice: data.yMin,
      maxPrice: data.yMax,
      maxKwh: REVERSAL_MAX_KWH,
      focusKwh: at400,
      curves: data.series.map((series) => ({
        label: series.name,
        color: series.color,
        points: series.points.map((point) => ({ kwh: point.kwh, price: point.avgPrice })),
        priceAtFocus: series.points.find((point) => point.kwh === at400)!.avgPrice,
        muted: !isReversalSeriesFocused(series.code, focus),
        focused: series.code === focus,
      })),
      crossovers: data.crossovers.map((point) => ({ kwh: point.kwh, price: point.avgPrice, color: point.color })),
    },
  };
}

export function flowScene(data: FlowData, code: FlowStoryFocus) {
  const tibet = code === 'XZ';
  const { at400, xzTiers } = data;
  const tiers = xzTiers.map((tier) => formatPrice(tier.price)).join(' → ');
  return {
    target: { provinceCode: code, kwh: at400.kwh, mode: 'summer_jul' } satisfies StoryJumpTarget,
    title: tibet ? '西藏 7 月，越用电均价越低' : '新疆一口价，折合均价不变',
    explanation: tibet
      ? `丰水期各档单价为 ${tiers} 元/度，只对落在该档的电量计价。`
      : `默认全疆价区按 ${formatPrice(data.xjBasePrice)} 元/度计算，多少度都套用同一个单价。`,
    conclusion: `7 月用电 400 度，西藏 ¥${formatYuan(at400.xzBill)}，新疆 ¥${formatYuan(at400.xjBill)}。`,
    method: `分季省份按 7 月档价，年累计省折算月均。${DEFAULT_REGIONS}全国均值为各省折合均价的算术平均。`,
    facts: [
      { label: '西藏 400 度', value: `¥${formatYuan(at400.xzBill)}` },
      { label: '新疆 400 度', value: `¥${formatYuan(at400.xjBill)}` },
      { label: '西藏末档', value: `${formatPrice(data.xzTier3)} 元/度` },
    ],
  };
}

export function flowShareContent(data: FlowData, focus: FlowStoryFocus, url: string): StoryShareContent {
  const details = flowScene(data, focus);
  const specs = [
    { label: '全国最高', color: '#BD422B', price: 'maxPrice' },
    { label: '31 省均值', color: '#746D60', price: 'meanPrice' },
    { label: '西藏', color: '#14786E', price: 'xzPrice' },
    { label: '新疆', color: '#4258A7', price: 'xjPrice' },
  ] as const;
  return {
    chapter: 'story-reverse-tier',
    subject: '倒阶梯与一口价',
    headline: details.title,
    conclusion: details.conclusion,
    method: `${details.method}${BASE_TARIFF}`,
    url,
    target: details.target,
    chart: {
      kind: 'curve',
      minPrice: data.minPrice,
      maxPrice: data.maxPrice,
      maxKwh: FLOW_MAX_KWH,
      focusKwh: details.target.kwh,
      shaded: true,
      curves: specs.map(({ label, color, price }) => ({
        label,
        color,
        points: data.points.map((point) => ({ kwh: point.kwh, price: point[price] })),
        priceAtFocus: data.at400[price],
        focused: (focus === 'XZ' && price === 'xzPrice') || (focus === 'XJ' && price === 'xjPrice'),
      })),
    },
  };
}

export function subregionScene(data: SubregionData, row: SubregionBarRow) {
  const { shBill200 } = data;
  const difference = row.bill200 - shBill200;
  const reference = row.tone === 'ref';
  const differenceText = row.tone === 'warm'
    ? `比上海多 ¥${formatYuan(difference)}`
    : `比上海少 ¥${formatYuan(-difference)}`;
  return {
    target: {
      provinceCode: row.provinceCode,
      regionId: row.regionId,
      kwh: 200,
      mode: 'annual_avg',
    } satisfies StoryJumpTarget,
    title: row.label,
    explanation: reference
      ? '图中上海全市使用同一电价，以其 200 度月均电费作参照。'
      : `同用 200 度，${row.label}月均电费${differenceText}。`,
    conclusion: reference
      ? `200 度月费 ¥${formatYuan(shBill200)}，为图中各价区的比较基准。`
      : `200 度月费 ¥${formatYuan(row.bill200)}，${differenceText}。`,
    method: '按图示价区和每月 200 度全年均摊。首档是该片区的第一档单价，条长表示月费。',
    facts: [
      { label: '本图所选月费', value: `¥${formatYuan(row.bill200)}` },
      { label: '首档单价', value: `${formatPrice(row.basePrice)} 元/度` },
      ...(!reference ? [{ label: '上海月费', value: `¥${formatYuan(shBill200)}` }] : []),
    ],
  };
}

export function subregionShareContent(data: SubregionData, row: SubregionBarRow, url: string): StoryShareContent {
  const details = subregionScene(data, row);
  return {
    chapter: 'story-subregions',
    subject: '省内多价区',
    headline: details.title,
    conclusion: details.conclusion,
    method: `${details.method}${BASE_TARIFF}`,
    url,
    target: details.target,
    chart: {
      kind: 'bars',
      rows: data.rows.map((item) => ({ ...item, selected: item.key === row.key })),
      maxBill: data.maxBill,
      referenceBill: data.shBill200,
    },
  };
}
