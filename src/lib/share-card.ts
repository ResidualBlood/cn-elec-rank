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
import type {
  CalculationMode,
  DynamicInsight,
  RankedProvinceResult,
} from './tariff-calc';

export interface ShareCardPayload {
  selected: RankedProvinceResult;
  ranked: readonly RankedProvinceResult[];
  monthlyKwh: number;
  mode: CalculationMode;
  insight: DynamicInsight;
}

const CARD_WIDTH = 1080;
const CARD_HEIGHT = 1440;
const TIE_EPSILON = 1e-9;
const FONT_FAMILY =
  '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", "WenQuanYi Zen Hei", sans-serif';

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
): { size: number; text: string } {
  for (let size = startSize; size >= minSize; size -= 1) {
    ctx.font = `${weight} ${size}px ${FONT_FAMILY}`;
    if (ctx.measureText(text).width <= maxWidth) {
      return { size, text };
    }
  }
  ctx.font = `${weight} ${minSize}px ${FONT_FAMILY}`;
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
  const tokens = text.match(/[0-9A-Za-z.%–-]+|./g) ?? [];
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
    `【中国 31 省居民电费实时排名】`,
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
  const gap = isCompact ? 22 : legendRows === 2 ? 26 : 30;
  const heroY = isCompact ? 116 : legendRows === 2 ? 122 : 128;
  const heroH = isCompact ? 392 : legendRows === 2 ? 402 : 408;

  ctx.fillStyle = '#F6F4EF';
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  ctx.fillStyle = '#E05A2B';
  ctx.fillRect(0, 0, Math.round(CARD_WIDTH * 0.64), 10);
  ctx.fillStyle = '#1F7A72';
  ctx.fillRect(Math.round(CARD_WIDTH * 0.64), 0, CARD_WIDTH - Math.round(CARD_WIDTH * 0.64), 10);

  const headerY = isCompact ? 42 : 48;
  drawRoundedRect(ctx, padX, headerY, 396, 50, 25);
  ctx.fillStyle = '#16202A';
  ctx.fill();

  ctx.font = `700 24px ${FONT_FAMILY}`;
  ctx.fillStyle = '#FFFFFF';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('中国 31 省居民电费实时排名', padX + 26, headerY + 25);

  ctx.font = `500 22px ${FONT_FAMILY}`;
  ctx.fillStyle = '#5A6570';
  ctx.textAlign = 'right';
  ctx.fillText('2026-12 官方文件核验', CARD_WIDTH - padX, headerY + 25);

  drawRoundedRect(ctx, padX, heroY, contentW, heroH, 24);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E3DFD6';
  ctx.lineWidth = 2;
  ctx.stroke();

  const regionText =
    selected.province.regions.length > 1
      ? getRegionCardShortLabel(selected.region)
      : selected.region.shortName;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 40px ${FONT_FAMILY}`;
  ctx.fillStyle = '#16202A';
  ctx.fillText(selected.province.province, padX + 36, heroY + 66);

  const provWidth = ctx.measureText(selected.province.province).width;
  const modePillText = `${getModeLabel(mode)} · ${formatKwh(monthlyKwh)} 度/月`;
  ctx.font = `600 22px ${FONT_FAMILY}`;
  const modePillW = ctx.measureText(modePillText).width + 38;
  const maxRegionW = Math.max(120, contentW - 72 - provWidth - modePillW - 36);

  ctx.font = `500 23px ${FONT_FAMILY}`;
  ctx.fillStyle = '#5A6570';
  const clippedRegion = fitSingleLineText(ctx, `· ${regionText}`, maxRegionW);
  ctx.fillText(clippedRegion, padX + 46 + provWidth, heroY + 64);

  drawRoundedRect(ctx, CARD_WIDTH - padX - 36 - modePillW, heroY + 32, modePillW, 44, 22);
  ctx.fillStyle = '#EDF1F5';
  ctx.fill();
  ctx.font = `600 22px ${FONT_FAMILY}`;
  ctx.fillStyle = '#16202A';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(modePillText, CARD_WIDTH - padX - 36 - modePillW / 2, heroY + 54);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 42px ${FONT_FAMILY}`;
  ctx.fillStyle = '#E05A2B';
  ctx.fillText('¥', padX + 36, heroY + 180);

  ctx.font = `800 90px ${FONT_FAMILY}`;
  ctx.fillStyle = '#16202A';
  const billText = formatYuan(selected.monthlyBill);
  ctx.fillText(billText, padX + 74, heroY + 182);
  const billW = ctx.measureText(billText).width;

  ctx.font = `500 26px ${FONT_FAMILY}`;
  ctx.fillStyle = '#5A6570';
  ctx.fillText('元 / 月', padX + 86 + billW, heroY + 178);

  const rankBoxW = 286;
  const rankBoxH = 96;
  const rankBoxX = CARD_WIDTH - padX - 36 - rankBoxW;
  const rankBoxY = heroY + 102;
  drawRoundedRect(ctx, rankBoxX, rankBoxY, rankBoxW, rankBoxH, 18);
  ctx.fillStyle = '#FDF0EB';
  ctx.fill();
  ctx.strokeStyle = '#E05A2B';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 34px ${FONT_FAMILY}`;
  ctx.fillStyle = '#E05A2B';
  ctx.fillText(`第 ${selected.rank} / 31 省`, rankBoxX + rankBoxW / 2, rankBoxY + 36);

  ctx.font = `500 20px ${FONT_FAMILY}`;
  ctx.fillStyle = '#5A6570';
  ctx.fillText(
    isAllTied ? '各省同额暂无差异' : '全国从贵到省排序',
    rankBoxX + rankBoxW / 2,
    rankBoxY + 72,
  );

  const dividerY = heroY + 224;
  ctx.strokeStyle = '#E3DFD6';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX + 36, dividerY);
  ctx.lineTo(CARD_WIDTH - padX - 36, dividerY);
  ctx.stroke();

  const metrics = [
    { label: '折合均价', value: `${formatPrice(selected.avgPrice)} 元/度` },
    { label: '当前边际电价', value: `${formatPrice(selected.marginalPrice)} 元/度` },
    { label: '估算全年电费', value: `¥${formatYuan(selected.annualBill)}` },
  ];
  const colW = (contentW - 72) / 3;
  metrics.forEach((metric, index) => {
    const mx = padX + 36 + index * colW;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `500 21px ${FONT_FAMILY}`;
    ctx.fillStyle = '#5A6570';
    ctx.fillText(metric.label, mx, dividerY + 40);
    ctx.font = `700 30px ${FONT_FAMILY}`;
    ctx.fillStyle = '#16202A';
    ctx.fillText(metric.value, mx, dividerY + 82);
  });

  const diffFromTop = top.monthlyBill - selected.monthlyBill;
  const diffFromBottom = selected.monthlyBill - bottom.monthlyBill;
  const topLabel = formatProvinceCardName(top.province.province, top.region);
  const bottomLabel = formatProvinceCardName(bottom.province.province, bottom.region);
  let diffSummary: string;
  if (isAllTied) {
    diffSummary = `各省同为 ¥${formatYuan(selected.monthlyBill)}，暂无排名差异`;
  } else if (selected.province.code === top.province.code) {
    diffSummary = `当前电量下全国最贵 · 比最省省（${bottomLabel}）每月多 ¥${formatYuan(diffFromBottom)}`;
  } else if (selected.province.code === bottom.province.code) {
    diffSummary = `当前电量下全国最省 · 比最贵省（${topLabel}）每月省 ¥${formatYuan(diffFromTop)}`;
  } else {
    diffSummary = `比最贵省（${topLabel}）省 ¥${formatYuan(diffFromTop)}/月 · 比最省省（${bottomLabel}）贵 ¥${formatYuan(diffFromBottom)}/月`;
  }

  const diffPillY = heroY + heroH - 64;
  drawRoundedRect(ctx, padX + 36, diffPillY, contentW - 72, 44, 12);
  ctx.fillStyle = '#EDF1F5';
  ctx.fill();
  const fittedDiff = fitFontSizeForSingleLine(ctx, diffSummary, contentW - 100, 20, 15, 500);
  ctx.font = `500 ${fittedDiff.size}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#16202A';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(fittedDiff.text, CARD_WIDTH / 2, diffPillY + 22);

  const tierY = heroY + heroH + gap;
  const rowStepLegend = isCompact ? 34 : 38;
  const tierH = 128 + legendRows * rowStepLegend + 18;
  drawRoundedRect(ctx, padX, tierY, contentW, tierH, 24);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E3DFD6';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 26px ${FONT_FAMILY}`;
  ctx.fillStyle = '#16202A';
  ctx.fillText('阶梯电量与电费拆解', padX + 36, tierY + 46);

  const tierTag = selected.isReverseTierActive
    ? mode === 'summer_jul'
      ? '丰水期倒阶梯 · 用越多单价越低'
      : '含丰水期倒阶梯'
    : selected.province.billingCycle === 'flat'
      ? '无阶梯一口价'
      : selected.activeSeasonName;
  ctx.textAlign = 'right';
  ctx.font = `600 21px ${FONT_FAMILY}`;
  ctx.fillStyle = selected.isReverseTierActive ? '#1F7A72' : '#5A6570';
  ctx.fillText(tierTag, CARD_WIDTH - padX - 36, tierY + 44);

  const barX = padX + 36;
  const barY = tierY + 68;
  const barW = contentW - 72;
  const barH = 32;

  ctx.save();
  drawRoundedRect(ctx, barX, barY, barW, barH, 10);
  ctx.clip();
  ctx.fillStyle = '#EDF1F5';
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

  const innerW = contentW - 72;
  const colGap = 20;
  const cellW = (innerW - colGap) / cols;
  const maxLegendTextW = cellW - 22;
  visibleSegments.slice(0, 6).forEach((seg, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const sx = padX + 36 + col * (cellW + colGap);
    const sy = tierY + 136 + row * rowStepLegend;
    ctx.fillStyle = getTierColor(seg.tierIndex, seg.isReverseTier, seg.isFlat, seg.totalTiers);
    drawRoundedRect(ctx, sx, sy - 14, 14, 14, 4);
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const rawText = `${seg.label} ${formatKwh(seg.kwh)}° × ${formatPrice(seg.price)} = ¥${formatYuan(seg.cost)}`;
    const fittedLegend = fitFontSizeForSingleLine(ctx, rawText, maxLegendTextW, 19, 16, 600);
    ctx.font = `600 ${fittedLegend.size}px ${FONT_FAMILY}`;
    ctx.fillStyle = '#16202A';
    ctx.fillText(fittedLegend.text, sx + 22, sy);
  });

  const compY = tierY + tierH + gap;
  const compRowStep = isCompact ? 46 : 50;
  const compH = 82 + 5 * compRowStep + 18;
  drawRoundedRect(ctx, padX, compY, contentW, compH, 24);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E3DFD6';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 26px ${FONT_FAMILY}`;
  ctx.fillStyle = '#16202A';
  ctx.fillText(`同电量全国对比（${formatKwh(monthlyKwh)} 度）`, padX + 36, compY + 46);

  ctx.textAlign = 'right';
  ctx.font = `500 20px ${FONT_FAMILY}`;
  ctx.fillStyle = '#5A6570';
  ctx.fillText(
    isAllTied ? '各省电费均为 ¥0.00' : '最贵 2 省 vs 你 vs 最省 2 省',
    CARD_WIDTH - padX - 36,
    compY + 44,
  );

  const compRows = buildComparisonRows(ranked, selected);
  const maxBill = Math.max(top.monthlyBill, 1);
  const rowStartY = compY + 80;

  compRows.forEach((row, index) => {
    const ry = rowStartY + index * compRowStep;
    const isMe = row.province.code === selected.province.code;

    if (isMe) {
      drawRoundedRect(ctx, padX + 22, ry - 14, contentW - 44, 40, 10);
      ctx.fillStyle = '#FDF0EB';
      ctx.fill();
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `700 22px ${FONT_FAMILY}`;
    ctx.fillStyle = isMe ? '#E05A2B' : '#5A6570';
    ctx.fillText(`#${row.rank}`, padX + 36, ry + 6);

    const baseName = formatProvinceCardName(row.province.province, row.region);
    const suffix = isMe ? '（你）' : '';
    ctx.font = `${isMe ? '700' : '600'} 20px ${FONT_FAMILY}`;
    ctx.fillStyle = '#16202A';
    const fittedRowLabel = fitPrefixWithFixedSuffix(ctx, baseName, suffix, 246);
    ctx.fillText(fittedRowLabel, padX + 94, ry + 6);

    const trackX = padX + 348;
    const trackW = 400;
    const trackH = 18;
    drawRoundedRect(ctx, trackX, ry - 3, trackW, trackH, 9);
    ctx.fillStyle = '#EDF1F5';
    ctx.fill();

    const ratio = row.monthlyBill > 0 ? Math.max(0.04, row.monthlyBill / maxBill) : 0;
    if (ratio > 0) {
      drawRoundedRect(ctx, trackX, ry - 3, Math.round(trackW * ratio), trackH, 9);
      ctx.fillStyle = isMe
        ? '#E05A2B'
        : row.rank >= 30
          ? '#1F7A72'
          : '#8A98A8';
      ctx.fill();
    }

    ctx.textAlign = 'right';
    ctx.font = `700 24px ${FONT_FAMILY}`;
    ctx.fillStyle = isMe ? '#E05A2B' : '#16202A';
    ctx.fillText(`¥${formatYuan(row.monthlyBill)}`, CARD_WIDTH - padX - 36, ry + 6);
  });

  const insY = compY + compH + gap;
  const insH = isCompact ? 148 : 156;
  drawRoundedRect(ctx, padX, insY, contentW, insH, 20);
  ctx.fillStyle = '#FDF0EB';
  ctx.fill();
  ctx.strokeStyle = '#F2C6B5';
  ctx.lineWidth = 2;
  ctx.stroke();

  drawRoundedRect(ctx, padX, insY, 10, insH, 5);
  ctx.fillStyle = '#E05A2B';
  ctx.fill();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 20px ${FONT_FAMILY}`;
  ctx.fillStyle = '#E05A2B';
  ctx.fillText(`数据看点 · ${insight.badge}`, padX + 34, insY + 36);

  const fittedHeadline = fitFontSizeForSingleLine(ctx, insight.headline, contentW - 68, 24, 18, 700);
  ctx.font = `700 ${fittedHeadline.size}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#16202A';
  ctx.fillText(fittedHeadline.text, padX + 34, insY + 72);

  ctx.font = `400 20px ${FONT_FAMILY}`;
  ctx.fillStyle = '#4A5560';
  const detailLines = wrapTextLines(ctx, insight.detail, contentW - 68, 2);
  detailLines.forEach((line, idx) => {
    ctx.fillText(line, padX + 34, insY + 105 + idx * 27);
  });

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `500 20px ${FONT_FAMILY}`;
  ctx.fillStyle = '#5A6570';
  ctx.fillText('数据核验自 31 省发改委/电网官方文件 · 2026-12', padX, 1396);

  ctx.textAlign = 'right';
  ctx.fillText('不满 1kV 一户一表基础阶梯价（非峰谷）', CARD_WIDTH - padX, 1396);

  return canvas;
}
