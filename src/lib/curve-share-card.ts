import { buildCurveDataset, computeCurveXMax, type CurveDataset } from './curve-data';
import { formatKwh, formatPrice, formatProvinceWithRegion, formatYuan, getModeLabel } from './format';
import { drawQrOnCanvas, generateQrMatrix } from './qr-code';
import { traceAveragePriceCurve, type ShareImage } from './share-image';
import { rankProvinces, type ProvinceTariff, type RankedProvinceResult } from './tariff-calc';
import { buildShareUrl, type UrlAppState } from './url-state';

const SANS = '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
const SERIF = '"Noto Serif SC", "Songti SC", "Microsoft YaHei", serif';
const INK = '#24211C';
const MUTED = '#635D52';
const PAPER = '#FAF7EF';
const RULE = '#DCD4C6';
const ACCENT = '#A8442E';
const COMPARE = '#286D65';
const HIGHER = '#C36952';
const LOWER = '#566BB1';
const EQUAL = '#A39681';
const SOURCE = '来源：各省发改委及电网官方居民电价文件';
const METHOD = '不满 1kV 一户一表基础阶梯价（非峰谷）';

interface CurveSharePlot {
  data: CurveDataset;
  ranked: readonly RankedProvinceResult[];
  selected: RankedProvinceResult;
  compare: RankedProvinceResult | undefined;
  monthlyKwh: number;
}

function drawCurveSharePlot(ctx: CanvasRenderingContext2D, { data, ranked, selected, compare, monthlyKwh }: CurveSharePlot): void {
  const left = 156;
  const right = 966;
  const top = 465;
  const bottom = 923;
  const x = (kwh: number): number => left + kwh / data.xMax * (right - left);
  const y = (price: number): number => bottom - (price - data.yMin) / (data.yMax - data.yMin) * (bottom - top);
  const focusX = x(monthlyKwh);
  const rankByCode = new Map(ranked.map(({ province, rank }) => [province.code, rank]));

  ctx.fillStyle = '#FDFBF5';
  ctx.fillRect(72, 376, 936, 641);
  ctx.strokeStyle = RULE;
  ctx.strokeRect(72, 376, 936, 641);
  ctx.fillStyle = MUTED;
  ctx.font = `500 28px ${SANS}`;
  ctx.fillText('折合均价（元/度）', 100, 422);
  ctx.font = `500 24px ${SANS}`;
  ctx.fillText('0 度处为首档参考价', 100, 996);
  ctx.font = `500 28px ${SANS}`;
  ctx.textAlign = 'right';
  ctx.fillText('月用电量（度）', right, 996);
  ctx.font = `500 25px ${SANS}`;

  for (const tick of data.yTicks) {
    ctx.strokeStyle = RULE;
    ctx.beginPath();
    ctx.moveTo(left, y(tick));
    ctx.lineTo(right, y(tick));
    ctx.stroke();
    ctx.fillText(tick.toFixed(2), left - 12, y(tick) + 8);
  }
  ctx.textAlign = 'center';
  for (const tick of data.xTicks) {
    ctx.fillText(String(tick), x(tick), bottom + 36);
  }
  ctx.textAlign = 'left';

  ctx.save();
  ctx.beginPath();
  ctx.rect(left - 1, top, right - left + 2, bottom - top + 1);
  ctx.clip();
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.globalAlpha = 0.52;
  for (const series of data.series) {
    const code = series.province.code;
    if (code === selected.province.code || code === compare?.province.code) continue;
    const rank = rankByCode.get(code) ?? selected.rank;
    ctx.strokeStyle = rank === selected.rank ? EQUAL : rank < selected.rank ? HIGHER : LOWER;
    traceAveragePriceCurve(ctx, series.points, x, y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 3;
  ctx.setLineDash([6, 8]);
  ctx.beginPath();
  ctx.moveTo(focusX, top);
  ctx.lineTo(focusX, bottom);
  ctx.stroke();
  ctx.setLineDash([]);

  const highlights = compare ? [compare, selected] : [selected];
  for (const result of highlights) {
    const series = data.series.find(item => item.province.code === result.province.code)!;
    ctx.strokeStyle = result === selected ? INK : COMPARE;
    ctx.lineWidth = result === selected ? 5 : 8;
    ctx.setLineDash(result === selected ? [] : [15, 10]);
    traceAveragePriceCurve(ctx, series.points, x, y);
    ctx.stroke();
  }
  ctx.restore();

  for (const result of highlights) {
    ctx.beginPath();
    ctx.arc(focusX, y(result.avgPrice), result === selected ? 7 : 14, 0, Math.PI * 2);
    ctx.lineWidth = 4;
    ctx.fillStyle = PAPER;
    ctx.strokeStyle = result === selected ? INK : COMPARE;
    ctx.fill();
    ctx.stroke();
  }
  const marker = `${formatKwh(monthlyKwh)} 度`;
  ctx.font = `700 27px ${SANS}`;
  const markerWidth = ctx.measureText(marker).width + 26;
  const labelX = Math.min(right - markerWidth, Math.max(left, focusX - markerWidth / 2));
  ctx.fillStyle = ACCENT;
  ctx.fillRect(labelX, top - 13, markerWidth, 43);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(marker, labelX + 13, top + 17);
}

function chartName(result: RankedProvinceResult): string {
  return formatProvinceWithRegion(result.province.province, result.region);
}

function chartValue(result: RankedProvinceResult, kwh: number): string {
  const priceLabel = kwh === 0 ? '首档价' : '折合均价';
  return `${priceLabel} ${formatPrice(result.avgPrice)} 元/度 · ¥${formatYuan(result.monthlyBill)}/月`;
}

function drawCurveShareCanvas(plot: CurveSharePlot, caption: string, conclusion: string, url: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1440;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Cannot render curve share chart');

  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, 1080, 1440);
  ctx.strokeStyle = RULE;
  ctx.lineWidth = 2;
  ctx.strokeRect(37, 37, 1006, 1366);
  ctx.fillStyle = ACCENT;
  ctx.fillRect(72, 81, 30, 5);
  ctx.font = `600 28px ${SANS}`;
  ctx.fillText('中国 31 省电价观察', 116, 95);
  ctx.fillStyle = INK;
  ctx.font = `700 80px ${SERIF}`;
  ctx.fillText('31 省电价折线', 72, 208);
  ctx.fillStyle = MUTED;
  ctx.font = `500 34px ${SANS}`;
  ctx.fillText(caption, 76, 274);
  ctx.fillStyle = INK;
  ctx.font = `700 40px ${SERIF}`;
  ctx.fillText(conclusion, 74, 342, 934);

  drawCurveSharePlot(ctx, plot);
  const entries = plot.compare ? [plot.selected, plot.compare] : [plot.selected];
  entries.forEach((result, index) => {
    const rowY = 1081 + index * 98;
    ctx.fillStyle = index === 0 ? INK : COMPARE;
    ctx.fillRect(73, rowY - 12, 30, 6);
    ctx.font = `700 34px ${SANS}`;
    ctx.fillText(chartName(result), 116, rowY, 594);
    ctx.fillStyle = MUTED;
    ctx.font = `500 27px ${SANS}`;
    ctx.fillText(chartValue(result, plot.monthlyKwh), 116, rowY + 37, 594);
  });

  if (plot.monthlyKwh > 0) {
    ctx.font = `500 24px ${SANS}`;
    ctx.fillStyle = HIGHER;
    ctx.fillRect(73, 1254, 20, 5);
    ctx.fillStyle = LOWER;
    ctx.fillRect(253, 1254, 20, 5);
    ctx.fillStyle = EQUAL;
    ctx.fillRect(433, 1254, 20, 5);
    ctx.fillStyle = MUTED;
    ctx.fillText('同量较贵', 104, 1263);
    ctx.fillText('同量较省', 284, 1263);
    ctx.fillText('同量并列', 464, 1263);
  }

  const qr = generateQrMatrix(url);
  drawQrOnCanvas(ctx, qr, 773, 1042, 235, INK, '#FFFFFF', 4);
  ctx.font = `500 25px ${SANS}`;
  ctx.textAlign = 'center';
  ctx.fillStyle = MUTED;
  ctx.fillText('扫码回到折线图', 890, 1312);
  ctx.textAlign = 'left';
  ctx.font = `500 23px ${SANS}`;
  ctx.fillText(METHOD, 72, 1324);
  ctx.fillText(SOURCE, 72, 1366);
  return canvas;
}

export function createCurveShareImage(provinces: readonly ProvinceTariff[], snapshot: UrlAppState): ShareImage {
  const { provinceCode, selectedRegions, monthlyKwh, mode, compareCode } = snapshot;
  const ranked = rankProvinces(provinces, monthlyKwh, mode, selectedRegions);
  const selected = ranked.find(result => result.province.code === provinceCode) ?? ranked[0];
  const compare = ranked.find(result => result.province.code === compareCode && result !== selected);
  const kwh = formatKwh(monthlyKwh);
  const caption = `${getModeLabel(mode)} · ${kwh} 度/月`;
  const rankLabel = ranked.filter(result => result.rank === selected.rank).length > 1 ? '并列第' : '第';
  const conclusion = monthlyKwh === 0
    ? '同用 0 度，31 省同为 ¥0.00'
    : `同用 ${kwh} 度，${selected.province.province}排${rankLabel} ${selected.rank} 贵`;
  const details = [selected, ...(compare ? [compare] : [])].map(result => `${chartName(result)} · ${chartValue(result, monthlyKwh)}`);
  const url = `${buildShareUrl(snapshot, provinces)}#curve`;
  const alt = [caption, conclusion, ...details].join('。');
  const summary = ['31 省电价折线', caption, conclusion, ...details, METHOD, SOURCE].join('\n');
  return {
    title: '分享折线图',
    subtitle: `${chartName(selected)} · ${caption}`,
    destination: '折线图',
    alt,
    fileName: 'cn-elec-rank-curve.png',
    url,
    summary,
    fontText: `${summary} 中国 扫码回到折线图 月用电量 0 度处为首档参考价 同量较贵 同量较省 同量并列`,
    render: () => drawCurveShareCanvas({
      data: buildCurveDataset(provinces, mode, selectedRegions, computeCurveXMax(monthlyKwh), true),
      ranked, selected, compare, monthlyKwh,
    }, caption, conclusion, url),
  };
}
