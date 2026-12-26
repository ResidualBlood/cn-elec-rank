import {
  buildCurveDataset,
  computeCurveEnvelope,
  computeCurveXMax,
} from './curve-data';
import {
  formatKwh,
  formatPrice,
  formatProvinceCardName,
  formatProvinceWithRegion,
  formatYuan,
  getModeLabel,
  getRegionCardShortLabel,
  getRegionCompactLabel,
  getTierColor,
} from './format';
import { drawQrOnCanvas, generateQrMatrix } from './qr-code';
import type { ShareImage } from './share-image';
import type {
  CalculationMode,
  DynamicInsight,
  RankedProvinceResult,
} from './tariff-calc';
import { DEFAULT_CANONICAL_URL } from './url-state';

export interface ShareCardPayload {
  selected: RankedProvinceResult;
  ranked: readonly RankedProvinceResult[];
  monthlyKwh: number;
  mode: CalculationMode;
  insight: DynamicInsight;
  shareUrl?: string;
}

export function createBillShareImage(payload: ShareCardPayload & { shareUrl: string }): ShareImage {
  const { selected, monthlyKwh, mode, shareUrl } = payload;
  const name = formatProvinceWithRegion(selected.province.province, selected.region);
  return {
    title: '分享我的电费账单',
    subtitle: `${name} · ${getModeLabel(mode)} · ${formatKwh(monthlyKwh)} 度/月`,
    destination: '这份电费账单',
    alt: `${name}电费账单，${formatKwh(monthlyKwh)} 度，¥${formatYuan(selected.monthlyBill)}`,
    fileName: `cn-elec-rank-${selected.province.code.toLowerCase()}-${Math.round(monthlyKwh)}kwh-${mode}.png`,
    url: shareUrl,
    summary: buildTextSummary(payload),
    fontText: collectShareCardText(payload),
    render: () => renderShareCardCanvas(payload),
  };
}

const CARD_WIDTH = 1080;
const CARD_HEIGHT = 1440;
const TIE_EPSILON = 1e-9;
const SANS_FONT =
  '"Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "WenQuanYi Zen Hei", sans-serif';
const SERIF_FONT =
  '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "PingFang SC", "Microsoft YaHei", Georgia, serif';
const MONO_FONT =
  '"JetBrains Mono", "PingFang SC", "Noto Sans SC", ui-monospace, Menlo, Consolas, monospace';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function fitSingleLineText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) {
    return text;
  }
  let clipped = text;
  while (clipped.length > 1 && ctx.measureText(`${clipped}…`).width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return `${clipped}…`;
}

function fitFontSizeForSingleLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  startSize: number,
  minSize: number,
  weight: number,
  family: string = SANS_FONT,
): { size: number; text: string } {
  for (let size = startSize; size >= minSize; size -= 1) {
    ctx.font = `${weight} ${size}px ${family}`;
    if (ctx.measureText(text).width <= maxWidth) {
      return { size, text };
    }
  }
  ctx.font = `${weight} ${minSize}px ${family}`;
  return { size: minSize, text: fitSingleLineText(ctx, text, maxWidth) };
}

function fitPrefixWithFixedSuffix(
  ctx: CanvasRenderingContext2D,
  prefix: string,
  suffix: string,
  maxWidth: number,
): string {
  const full = `${prefix}${suffix}`;
  if (ctx.measureText(full).width <= maxWidth) {
    return full;
  }
  const suffixWidth = ctx.measureText(suffix).width;
  const remainingWidth = Math.max(24, maxWidth - suffixWidth);
  return `${fitSingleLineText(ctx, prefix, remainingWidth)}${suffix}`;
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const rawTokens = text.match(/[0-9A-Za-z.%–-]+|./g) ?? [];
  const tokens: string[] = [];
  const noLineStart = /^[。，、；：！？）》】.,;:!?)]$/;
  for (const tk of rawTokens) {
    if (noLineStart.test(tk) && tokens.length > 0) {
      tokens[tokens.length - 1] += tk;
    } else {
      tokens.push(tk);
    }
  }

  const lines: string[] = [];
  let current = '';

  for (const token of tokens) {
    const candidate = current + token;
    if (ctx.measureText(candidate).width > maxWidth && current.length > 0) {
      lines.push(current.trimEnd());
      current = token.trimStart();
      if (lines.length === maxLines) {
        lines[maxLines - 1] = fitSingleLineText(ctx, lines[maxLines - 1], maxWidth);
        return lines;
      }
    } else {
      current = candidate;
    }
  }
  if (current.length > 0 && lines.length < maxLines) {
    lines.push(current.trimEnd());
  }
  return lines;
}

function buildComparisonRows(
  ranked: readonly RankedProvinceResult[],
  selected: RankedProvinceResult,
): RankedProvinceResult[] {
  const picks: RankedProvinceResult[] = [];
  const seen = new Set<string>();
  const addItem = (item: RankedProvinceResult | undefined): void => {
    if (!item || seen.has(item.province.code)) {
      return;
    }
    seen.add(item.province.code);
    picks.push(item);
  };

  addItem(ranked[0]);
  addItem(ranked[1]);
  addItem(selected);
  addItem(ranked[ranked.length - 2]);
  addItem(ranked[ranked.length - 1]);

  if (picks.length < 5) {
    addItem(ranked[2]);
  }
  if (picks.length < 5) {
    addItem(ranked[ranked.length - 3]);
  }

  return picks.sort((a, b) => {
    if (a.rank !== b.rank) {
      return a.rank - b.rank;
    }
    return a.province.code.localeCompare(b.province.code);
  });
}

export function collectShareCardText(payload: ShareCardPayload): string {
  const { selected, ranked, monthlyKwh, mode, insight } = payload;
  const compRows = buildComparisonRows(ranked, selected);
  const parts: string[] = [
    '中国省电价观察官方文件核验全年均摊月夏季冬季度元最贵省并列全国从到排序折合均价当前边际估算阶梯量与拆解同对比你数据看点不满一户表基础非峰谷家在哪个扫码查一',
    selected.province.province,
    selected.province.area,
    selected.activeSeasonName,
    getModeLabel(mode),
    getRegionCardShortLabel(selected.region),
    formatProvinceCardName(selected.province.province, selected.region),
    formatKwh(monthlyKwh),
    insight.badge,
    insight.headline,
    insight.detail,
  ];
  for (const seg of selected.breakdown) {
    parts.push(seg.label);
  }
  for (const row of compRows) {
    parts.push(formatProvinceCardName(row.province.province, row.region));
  }
  return Array.from(new Set(parts.join(''))).join('');
}

export function buildTextSummary(payload: ShareCardPayload): string {
  const { selected, ranked, monthlyKwh, mode, insight } = payload;
  const top = ranked[0];
  const bottom = ranked[ranked.length - 1];
  const isAllTied = Math.abs(top.monthlyBill - bottom.monthlyBill) < TIE_EPSILON;
  const regionSuffix =
    selected.province.regions.length > 1
      ? `（${getRegionCompactLabel(selected.region)}）`
      : '';
  const compareLine = isAllTied
    ? `同电量全国对比：各省同为 ¥${formatYuan(selected.monthlyBill)}，暂无排名差异`
    : `同电量最贵：${formatProvinceWithRegion(top.province.province, top.region)} ¥${formatYuan(top.monthlyBill)}｜最省：${formatProvinceWithRegion(bottom.province.province, bottom.region)} ¥${formatYuan(bottom.monthlyBill)}`;

  return [
    `【中国 31 省电价观察】`,
    `${selected.province.province}${regionSuffix} · ${getModeLabel(mode)} · 月用电 ${formatKwh(monthlyKwh)} 度`,
    isAllTied
      ? `预计月电费：¥${formatYuan(selected.monthlyBill)}（各省并列第 1，暂无排名差异）`
      : `预计月电费：¥${formatYuan(selected.monthlyBill)}（全国第 ${selected.rank} / 31 省，从贵到省）`,
    `折合均价：${formatPrice(selected.avgPrice)} 元/度 · 估算全年：¥${formatYuan(selected.annualBill)}`,
    compareLine,
    `看点：${insight.headline}`,
    `口径：2026-12 官方文件核验 · 不满 1kV 一户一表基础阶梯价`,
  ].join('\n');
}

export function renderShareCardCanvas(payload: ShareCardPayload): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  const { selected, ranked, monthlyKwh, mode, insight } = payload;
  const padX = 64;
  const contentW = CARD_WIDTH - padX * 2;
  const top = ranked[0];
  const bottom = ranked[ranked.length - 1];
  const isAllTied = Math.abs(top.monthlyBill - bottom.monthlyBill) < TIE_EPSILON;

  const activeSegments = selected.breakdown.filter((seg) => seg.kwh > 1e-6);
  const visibleSegments = activeSegments.length > 0 ? activeSegments : selected.breakdown.slice(0, 3);
  const cols = 2;
  const legendRows = Math.ceil(Math.min(visibleSegments.length, 6) / cols);
  const isCompact = legendRows >= 3;

  ctx.fillStyle = '#FAF8F4';
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  const spectrumGrad = ctx.createLinearGradient(0, 0, CARD_WIDTH, 0);
  spectrumGrad.addColorStop(0, '#F59E42');
  spectrumGrad.addColorStop(0.4, '#E86343');
  spectrumGrad.addColorStop(0.56, '#C84B31');
  spectrumGrad.addColorStop(0.78, '#5C73CC');
  spectrumGrad.addColorStop(1, '#3D52A8');
  ctx.fillStyle = spectrumGrad;
  ctx.fillRect(0, 0, CARD_WIDTH, 8);

  const headerY = 46;
  ctx.beginPath();
  ctx.arc(padX + 7, headerY, 6, 0, Math.PI * 2);
  ctx.fillStyle = '#C84B31';
  ctx.fill();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `700 24px ${SERIF_FONT}`;
  ctx.fillStyle = '#1C1B18';
  ctx.fillText('中国 31 省电价观察', padX + 24, headerY);

  ctx.textAlign = 'right';
  ctx.font = `500 20px ${SANS_FONT}`;
  ctx.fillStyle = '#6B675E';
  ctx.fillText('2026-12 官方文件核验', CARD_WIDTH - padX, headerY);

  ctx.strokeStyle = '#E5E1D8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, 76);
  ctx.lineTo(CARD_WIDTH - padX, 76);
  ctx.stroke();

  const heroY = 98;
  const cardProvinceName = formatProvinceCardName(selected.province.province, selected.region);
  const regionSub =
    selected.province.regions.length > 1
      ? `省内价区 · ${getRegionCardShortLabel(selected.region)}`
      : `${selected.province.area} · ${selected.activeSeasonName}`;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `500 20px ${SANS_FONT}`;
  ctx.fillStyle = '#6B675E';
  ctx.fillText(regionSub, padX, heroY + 18);

  const modePillText = `${getModeLabel(mode)} · ${formatKwh(monthlyKwh)} 度/月`;
  ctx.font = `600 20px ${SANS_FONT}`;
  const modePillW = ctx.measureText(modePillText).width + 36;
  drawRoundedRect(ctx, CARD_WIDTH - padX - modePillW, heroY, modePillW, 38, 19);
  ctx.fillStyle = '#EFECE4';
  ctx.fill();
  ctx.strokeStyle = '#DED9CE';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#1C1B18';
  ctx.fillText(modePillText, CARD_WIDTH - padX - modePillW / 2, heroY + 19);

  const heroHeadline = isAllTied
    ? `${cardProvinceName}每月 ${formatKwh(monthlyKwh)} 度电，31 省并列`
    : `${cardProvinceName}每月 ${formatKwh(monthlyKwh)} 度电，排全国第 ${selected.rank} 贵`;
  const fittedHeroTitle = fitFontSizeForSingleLine(ctx, heroHeadline, contentW, 40, 28, 700, SERIF_FONT);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 ${fittedHeroTitle.size}px ${SERIF_FONT}`;
  ctx.fillStyle = '#1C1B18';
  ctx.fillText(fittedHeroTitle.text, padX, heroY + 86);

  const priceY = heroY + 178;
  ctx.font = `700 42px ${SERIF_FONT}`;
  ctx.fillStyle = '#C84B31';
  ctx.fillText('¥', padX, priceY - 4);

  const billText = formatYuan(selected.monthlyBill);
  ctx.font = `700 84px ${SERIF_FONT}`;
  ctx.fillStyle = '#C84B31';
  ctx.fillText(billText, padX + 36, priceY);
  const billW = ctx.measureText(billText).width;

  ctx.font = `500 25px ${SANS_FONT}`;
  ctx.fillStyle = '#6B675E';
  ctx.fillText('元 / 月', padX + 48 + billW, priceY - 4);

  const stampW = 248;
  const stampH = 82;
  const stampX = CARD_WIDTH - padX - stampW;
  const stampY = heroY + 104;
  drawRoundedRect(ctx, stampX, stampY, stampW, stampH, 12);
  ctx.fillStyle = '#FDF4F1';
  ctx.fill();
  ctx.strokeStyle = '#C84B31';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 30px ${SERIF_FONT}`;
  ctx.fillStyle = '#C84B31';
  ctx.fillText(
    isAllTied ? '31 省并列' : `第 ${selected.rank} / 31 省`,
    stampX + stampW / 2,
    stampY + 31,
  );
  ctx.font = `500 18px ${SANS_FONT}`;
  ctx.fillStyle = '#6B675E';
  ctx.fillText(
    isAllTied ? '各省同额暂无差异' : '全国从贵到省排序',
    stampX + stampW / 2,
    stampY + 61,
  );

  const metricsY = heroY + 216;
  ctx.strokeStyle = '#E5E1D8';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padX, metricsY - 14);
  ctx.lineTo(CARD_WIDTH - padX, metricsY - 14);
  ctx.stroke();

  const metrics = [
    { label: '折合均价', value: `${formatPrice(selected.avgPrice)} 元/度` },
    { label: '当前边际电价', value: `${formatPrice(selected.marginalPrice)} 元/度` },
    { label: '估算全年电费', value: `¥${formatYuan(selected.annualBill)}` },
  ];
  const metricColW = contentW / 3;
  metrics.forEach((m, idx) => {
    const mx = padX + idx * metricColW;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `500 18px ${SANS_FONT}`;
    ctx.fillStyle = '#6B675E';
    ctx.fillText(m.label, mx, metricsY + 10);
    ctx.font = `600 25px ${MONO_FONT}`;
    ctx.fillStyle = '#1C1B18';
    ctx.fillText(m.value, mx, metricsY + 42);
  });

  const gap = isCompact ? 15 : 18;
  const curvePanelY = metricsY + 58;
  const curvePanelH = isCompact ? 202 : 216;

  ctx.strokeStyle = '#E5E1D8';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padX, curvePanelY);
  ctx.lineTo(CARD_WIDTH - padX, curvePanelY);
  ctx.moveTo(padX, curvePanelY + curvePanelH);
  ctx.lineTo(CARD_WIDTH - padX, curvePanelY + curvePanelH);
  ctx.stroke();

  const provinces = ranked.map((r) => r.province);
  const regionsMap: Record<string, string> = {};
  for (const r of ranked) {
    regionsMap[r.province.code] = r.region.id;
  }
  const xMax = computeCurveXMax(monthlyKwh);
  const curveData = buildCurveDataset(provinces, mode, regionsMap, xMax, true);
  const envelope = computeCurveEnvelope(curveData);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `600 20px ${SANS_FONT}`;
  ctx.fillStyle = '#1C1B18';
  ctx.fillText(`31 省折合均价曲线（0°–${curveData.xMax}°）`, padX + 4, curvePanelY + 32);

  ctx.textAlign = 'right';
  ctx.font = `500 18px ${MONO_FONT}`;
  ctx.fillStyle = '#6B675E';
  ctx.fillText(
    `${cardProvinceName} ${formatPrice(selected.avgPrice)} 元/度`,
    CARD_WIDTH - padX - 4,
    curvePanelY + 32,
  );

  const plotLeft = padX + 54;
  const plotRight = CARD_WIDTH - padX - 8;
  const plotTop = curvePanelY + 50;
  const plotBottom = curvePanelY + curvePanelH - 36;
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;

  const cxScale = (kwh: number): number =>
    plotLeft + (Math.max(0, Math.min(curveData.xMax, kwh)) / curveData.xMax) * plotW;
  const cyScale = (price: number): number => {
    const span = Math.max(0.05, curveData.yMax - curveData.yMin);
    const clamped = Math.max(curveData.yMin, Math.min(curveData.yMax, price));
    return plotTop + plotH - ((clamped - curveData.yMin) / span) * plotH;
  };

  curveData.yTicks.forEach((tick, idx) => {
    const py = cyScale(tick);
    ctx.save();
    if (idx > 0) {
      ctx.setLineDash([3, 4]);
    }
    ctx.strokeStyle = '#E4DFD4';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotLeft, py);
    ctx.lineTo(plotRight, py);
    ctx.stroke();
    ctx.restore();

    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = `400 16px ${MONO_FONT}`;
    ctx.fillStyle = '#868278';
    ctx.fillText(tick.toFixed(2), plotLeft - 10, py);
  });

  curveData.xTicks.forEach((tick, idx) => {
    const px = cxScale(tick);
    ctx.textAlign = idx === 0 ? 'left' : idx === curveData.xTicks.length - 1 ? 'right' : 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `400 16px ${MONO_FONT}`;
    ctx.fillStyle = '#868278';
    ctx.fillText(`${tick}°`, px, plotBottom + 24);
  });

  const currentAvgMap = new Map(ranked.map((r) => [r.province.code, r.avgPrice]));
  const selectedSeries =
    curveData.series.find((s) => s.province.code === selected.province.code) ?? curveData.series[0];

  const drawStippleDots = (color: string, seedOffset: number): void => {
    ctx.fillStyle = color;
    let s = seedOffset;
    const stepX = 11;
    const stepY = 9;
    for (let x = plotLeft; x <= plotRight; x += stepX) {
      for (let y = plotTop; y <= plotBottom; y += stepY) {
        s = (s * 1664525 + 1013904223) >>> 0;
        const jx = ((s & 255) / 255 - 0.5) * 8;
        const jy = (((s >>> 8) & 255) / 255 - 0.5) * 7;
        const r = 0.7 + (((s >>> 16) & 255) / 255) * 0.85;
        ctx.fillRect(x + jx, y + jy, r, r);
      }
    }
  };

  ctx.save();
  ctx.beginPath();
  envelope.forEach((pt, idx) => {
    const px = cxScale(pt.kwh);
    const py = cyScale(pt.upperPrice);
    if (idx === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  });
  for (let i = selectedSeries.points.length - 1; i >= 0; i -= 1) {
    const pt = selectedSeries.points[i];
    ctx.lineTo(cxScale(pt.kwh), cyScale(pt.avgPrice));
  }
  ctx.closePath();
  const aboveGrad = ctx.createLinearGradient(0, plotTop, 0, plotBottom);
  aboveGrad.addColorStop(0, 'rgba(245, 158, 66, 0.52)');
  aboveGrad.addColorStop(0.48, 'rgba(232, 99, 67, 0.34)');
  aboveGrad.addColorStop(1, 'rgba(242, 160, 136, 0.12)');
  ctx.fillStyle = aboveGrad;
  ctx.fill();
  ctx.clip();
  drawStippleDots('rgba(216, 77, 48, 0.16)', 137);
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  selectedSeries.points.forEach((pt, idx) => {
    const px = cxScale(pt.kwh);
    const py = cyScale(pt.avgPrice);
    if (idx === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  });
  for (let i = envelope.length - 1; i >= 0; i -= 1) {
    const pt = envelope[i];
    ctx.lineTo(cxScale(pt.kwh), cyScale(pt.lowerPrice));
  }
  ctx.closePath();
  const belowGrad = ctx.createLinearGradient(0, plotTop, 0, plotBottom);
  belowGrad.addColorStop(0, 'rgba(92, 115, 204, 0.16)');
  belowGrad.addColorStop(0.5, 'rgba(75, 99, 191, 0.34)');
  belowGrad.addColorStop(1, 'rgba(61, 82, 168, 0.48)');
  ctx.fillStyle = belowGrad;
  ctx.fill();
  ctx.clip();
  drawStippleDots('rgba(61, 82, 168, 0.15)', 293);
  ctx.restore();

  curveData.series.forEach((seriesItem) => {
    if (seriesItem.province.code === selected.province.code) {
      return;
    }
    const avgNow = currentAvgMap.get(seriesItem.province.code) ?? seriesItem.endAvgPrice;
    const isTibet = seriesItem.province.code === 'XZ';
    const isXinjiang = seriesItem.province.code === 'XJ';
    const isSpecial = isTibet || isXinjiang;
    const isAbove = avgNow > selected.avgPrice + 1e-9;
    ctx.beginPath();
    seriesItem.points.forEach((pt, idx) => {
      const px = cxScale(pt.kwh);
      const py = cyScale(pt.avgPrice);
      if (idx === 0) {
        ctx.moveTo(px, py);
      } else {
        ctx.lineTo(px, py);
      }
    });
    ctx.strokeStyle = isSpecial
      ? 'rgba(27, 142, 130, 0.84)'
      : isAbove
        ? 'rgba(216, 77, 48, 0.64)'
        : 'rgba(77, 100, 184, 0.54)';
    ctx.lineWidth = isTibet && mode === 'summer_jul' ? 2.4 : isSpecial ? 1.85 : 1.5;
    ctx.lineJoin = 'round';
    ctx.stroke();
  });

  ctx.beginPath();
  selectedSeries.points.forEach((pt, idx) => {
    const px = cxScale(pt.kwh);
    const py = cyScale(pt.avgPrice);
    if (idx === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  });
  ctx.strokeStyle = '#181714';
  ctx.lineWidth = 3.4;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();

  const calX = cxScale(monthlyKwh);
  const calY = cyScale(selected.avgPrice);
  ctx.save();
  ctx.strokeStyle = 'rgba(24, 23, 20, 0.34)';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(plotLeft, calY);
  ctx.lineTo(plotRight, calY);
  ctx.stroke();

  ctx.setLineDash([5, 4]);
  ctx.strokeStyle = 'rgba(24, 23, 20, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(calX, plotTop - 4);
  ctx.lineTo(calX, plotBottom + 2);
  ctx.stroke();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(calX, calY, 15, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(24, 23, 20, 0.25)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(calX, calY, 8.5, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#181714';
  ctx.lineWidth = 2.6;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(calX, calY, 3, 0, Math.PI * 2);
  ctx.fillStyle = '#C84B31';
  ctx.fill();

  const tierY = curvePanelY + curvePanelH + gap;
  const rowStepLegend = isCompact ? 30 : 34;
  const tierH = 98 + legendRows * rowStepLegend + 14;
  drawRoundedRect(ctx, padX, tierY, contentW, tierH, 16);
  ctx.fillStyle = '#FDFBF7';
  ctx.fill();
  ctx.strokeStyle = '#E5E1D8';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 22px ${SERIF_FONT}`;
  ctx.fillStyle = '#1C1B18';
  ctx.fillText('阶梯电量与电费拆解', padX + 28, tierY + 38);

  const tierTag = selected.isReverseTierActive
    ? mode === 'summer_jul'
      ? '丰水期倒阶梯 · 用越多单价越低'
      : '含丰水期倒阶梯'
    : selected.province.billingCycle === 'flat'
      ? '无阶梯一口价'
      : selected.activeSeasonName;
  ctx.textAlign = 'right';
  ctx.font = `600 18px ${SANS_FONT}`;
  ctx.fillStyle = selected.isReverseTierActive ? '#2A8C82' : '#6B675E';
  ctx.fillText(tierTag, CARD_WIDTH - padX - 28, tierY + 37);

  const barX = padX + 28;
  const barY = tierY + 56;
  const barW = contentW - 56;
  const barH = 22;

  ctx.save();
  drawRoundedRect(ctx, barX, barY, barW, barH, 8);
  ctx.clip();
  ctx.fillStyle = '#ECE8DF';
  ctx.fillRect(barX, barY, barW, barH);

  if (monthlyKwh > 0 && activeSegments.length > 0) {
    let cursorX = barX;
    activeSegments.forEach((seg, idx) => {
      const segW =
        idx === activeSegments.length - 1
          ? barX + barW - cursorX
          : Math.max(4, Math.round((seg.kwh / monthlyKwh) * barW));
      ctx.fillStyle = getTierColor(seg.tierIndex, seg.isReverseTier, seg.isFlat, seg.totalTiers);
      ctx.fillRect(cursorX, barY, segW, barH);
      cursorX += segW;
    });
  }
  ctx.restore();

  const innerW = contentW - 56;
  const colGap = 20;
  const cellW = (innerW - colGap) / cols;
  const maxLegendTextW = cellW - 22;
  visibleSegments.slice(0, 6).forEach((seg, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const sx = padX + 28 + col * (cellW + colGap);
    const sy = tierY + 106 + row * rowStepLegend;
    ctx.fillStyle = getTierColor(seg.tierIndex, seg.isReverseTier, seg.isFlat, seg.totalTiers);
    drawRoundedRect(ctx, sx, sy - 13, 12, 12, 3);
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const rawText = `${seg.label} ${formatKwh(seg.kwh)}° × ${formatPrice(seg.price)} = ¥${formatYuan(seg.cost)}`;
    const fittedLegend = fitFontSizeForSingleLine(ctx, rawText, maxLegendTextW, 18, 14, 500, SANS_FONT);
    ctx.font = `500 ${fittedLegend.size}px ${SANS_FONT}`;
    ctx.fillStyle = '#1C1B18';
    ctx.fillText(fittedLegend.text, sx + 20, sy);
  });

  const compY = tierY + tierH + gap;
  const compRowStep = isCompact ? 40 : 42;
  const compH = 64 + 5 * compRowStep + 12;
  drawRoundedRect(ctx, padX, compY, contentW, compH, 16);
  ctx.fillStyle = '#FDFBF7';
  ctx.fill();
  ctx.strokeStyle = '#E5E1D8';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 22px ${SERIF_FONT}`;
  ctx.fillStyle = '#1C1B18';
  ctx.fillText(`同电量全国对比（${formatKwh(monthlyKwh)} 度）`, padX + 28, compY + 38);

  ctx.textAlign = 'right';
  ctx.font = `500 18px ${SANS_FONT}`;
  ctx.fillStyle = '#6B675E';
  ctx.fillText(
    isAllTied ? '31 省电费均为 ¥0.00' : '部分名次',
    CARD_WIDTH - padX - 28,
    compY + 37,
  );

  const compRows = buildComparisonRows(ranked, selected);
  const maxBill = Math.max(top.monthlyBill, 1);
  const rowStartY = compY + 64;

  compRows.forEach((row, index) => {
    const ry = rowStartY + index * compRowStep;
    const isMe = row.province.code === selected.province.code;

    if (isMe) {
      drawRoundedRect(ctx, padX + 18, ry - 15, contentW - 36, 36, 8);
      ctx.fillStyle = '#FDF2EE';
      ctx.fill();
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `600 20px ${MONO_FONT}`;
    ctx.fillStyle = isMe ? '#C84B31' : '#6B675E';
    ctx.fillText(`#${row.rank}`, padX + 30, ry + 3);

    const baseName = formatProvinceCardName(row.province.province, row.region);
    const suffix = isMe ? '（你）' : '';
    ctx.font = `${isMe ? '700' : '500'} 20px ${SANS_FONT}`;
    ctx.fillStyle = '#1C1B18';
    const fittedRowLabel = fitPrefixWithFixedSuffix(ctx, baseName, suffix, 256);
    ctx.fillText(fittedRowLabel, padX + 86, ry + 3);

    const trackX = padX + 354;
    const trackW = 408;
    const trackH = 12;
    drawRoundedRect(ctx, trackX, ry - 3, trackW, trackH, 6);
    ctx.fillStyle = '#ECE8DF';
    ctx.fill();

    const ratio = row.monthlyBill > 0 ? Math.max(0.04, row.monthlyBill / maxBill) : 0;
    if (ratio > 0) {
      drawRoundedRect(ctx, trackX, ry - 3, Math.round(trackW * ratio), trackH, 6);
      ctx.fillStyle = isMe
        ? '#C84B31'
        : row.rank >= 30
          ? '#2A8C82'
          : '#9A958A';
      ctx.fill();
    }

    ctx.textAlign = 'right';
    ctx.font = `700 22px ${MONO_FONT}`;
    ctx.fillStyle = isMe ? '#C84B31' : '#1C1B18';
    ctx.fillText(`¥${formatYuan(row.monthlyBill)}`, CARD_WIDTH - padX - 28, ry + 3);
  });

  const insY = compY + compH + gap;
  const qrMatrix = generateQrMatrix(payload.shareUrl ?? DEFAULT_CANONICAL_URL);
  const qrQuiet = 4;
  const maxAvailInsH = Math.max(186, 1364 - insY - 12);
  const maxQrBox = Math.min(200, maxAvailInsH - 34);
  const preferredQrBox = (qrMatrix.size + qrQuiet * 2) * 4;
  const qrBoxSize = Math.min(maxQrBox, Math.max(168, preferredQrBox));
  const qrPanelW = Math.max(194, qrBoxSize + 24);
  const qrGap = 16;
  const insH = Math.min(maxAvailInsH, qrBoxSize + 34);
  const insW = contentW - qrPanelW - qrGap;

  drawRoundedRect(ctx, padX, insY, insW, insH, 12);
  ctx.fillStyle = '#F3EFE6';
  ctx.fill();

  drawRoundedRect(ctx, padX, insY, 6, insH, 3);
  ctx.fillStyle = '#C84B31';
  ctx.fill();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `600 18px ${SANS_FONT}`;
  ctx.fillStyle = '#C84B31';
  ctx.fillText(`数据看点 · ${insight.badge}`, padX + 24, insY + 34);

  const fittedHeadline = fitFontSizeForSingleLine(
    ctx,
    insight.headline,
    insW - 44,
    21,
    16,
    700,
    SERIF_FONT,
  );
  ctx.font = `700 ${fittedHeadline.size}px ${SERIF_FONT}`;
  ctx.fillStyle = '#1C1B18';
  ctx.fillText(fittedHeadline.text, padX + 24, insY + 68);

  ctx.font = `400 17px ${SANS_FONT}`;
  ctx.fillStyle = '#534F47';
  const detailLines = wrapTextLines(ctx, insight.detail, insW - 44, 3);
  detailLines.forEach((line, idx) => {
    ctx.fillText(line, padX + 24, insY + 100 + idx * 26);
  });

  const qrPanelX = padX + insW + qrGap;
  drawRoundedRect(ctx, qrPanelX, insY, qrPanelW, insH, 12);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E2DDD3';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const qrX = Math.round(qrPanelX + (qrPanelW - qrBoxSize) * 0.5);
  const qrY = Math.round(insY + 8);
  drawQrOnCanvas(ctx, qrMatrix, qrX, qrY, qrBoxSize, '#1C1B18', '#FFFFFF', qrQuiet);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `500 12.5px ${SANS_FONT}`;
  ctx.fillStyle = '#5E5A51';
  ctx.fillText('你家在哪个省？扫码查一查', qrPanelX + qrPanelW * 0.5, insY + insH - 10);

  ctx.strokeStyle = '#E5E1D8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, 1370);
  ctx.lineTo(CARD_WIDTH - padX, 1370);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `500 18px ${SANS_FONT}`;
  ctx.fillStyle = '#6B675E';
  ctx.fillText('数据核验自 31 省发改委/电网官方文件 · 2026-12', padX, 1404);

  ctx.textAlign = 'right';
  ctx.fillText('不满 1kV 一户一表基础阶梯价（非峰谷）', CARD_WIDTH - padX, 1404);

  return canvas;
}
