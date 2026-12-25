import {
  formatKwh,
  formatPrice,
  formatYuan,
  getModeLabel,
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
        const last = lines[maxLines - 1];
        lines[maxLines - 1] = `${last.slice(0, Math.max(0, last.length - 1))}…`;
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
  const regionSuffix =
    selected.province.regions.length > 1
      ? `（${getRegionCompactLabel(selected.region)}）`
      : '';
  return [
    `【中国 31 省居民电费实时排名】`,
    `${selected.province.province}${regionSuffix} · ${getModeLabel(mode)} · 月用电 ${formatKwh(monthlyKwh)} 度`,
    `预计月电费：¥${formatYuan(selected.monthlyBill)}（全国第 ${selected.rank} / 31 省，从贵到省）`,
    `折合均价：${formatPrice(selected.avgPrice)} 元/度 · 估算全年：¥${formatYuan(selected.annualBill)}`,
    `同电量最贵：${top.province.province} ¥${formatYuan(top.monthlyBill)}｜最省：${bottom.province.province} ¥${formatYuan(bottom.monthlyBill)}`,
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

  ctx.fillStyle = '#F6F4EF';
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  ctx.fillStyle = '#E05A2B';
  ctx.fillRect(0, 0, Math.round(CARD_WIDTH * 0.64), 10);
  ctx.fillStyle = '#1F7A72';
  ctx.fillRect(Math.round(CARD_WIDTH * 0.64), 0, CARD_WIDTH - Math.round(CARD_WIDTH * 0.64), 10);

  drawRoundedRect(ctx, padX, 48, 396, 52, 26);
  ctx.fillStyle = '#16202A';
  ctx.fill();

  ctx.font = `700 24px ${FONT_FAMILY}`;
  ctx.fillStyle = '#FFFFFF';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('中国 31 省居民电费实时排名', padX + 26, 74);

  ctx.font = `500 22px ${FONT_FAMILY}`;
  ctx.fillStyle = '#5A6570';
  ctx.textAlign = 'right';
  ctx.fillText('2026-12 官方文件核验', CARD_WIDTH - padX, 74);

  const heroY = 128;
  const heroH = 408;
  drawRoundedRect(ctx, padX, heroY, contentW, heroH, 24);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E3DFD6';
  ctx.lineWidth = 2;
  ctx.stroke();

  const regionText =
    selected.province.regions.length > 1
      ? getRegionCompactLabel(selected.region)
      : selected.region.shortName;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 40px ${FONT_FAMILY}`;
  ctx.fillStyle = '#16202A';
  ctx.fillText(selected.province.province, padX + 36, heroY + 68);

  const provWidth = ctx.measureText(selected.province.province).width;
  ctx.font = `500 23px ${FONT_FAMILY}`;
  ctx.fillStyle = '#5A6570';
  const maxRegionW = 410;
  let clippedRegion = regionText;
  while (ctx.measureText(clippedRegion).width > maxRegionW && clippedRegion.length > 2) {
    clippedRegion = `${clippedRegion.slice(0, -2)}…`;
  }
  ctx.fillText(`· ${clippedRegion}`, padX + 48 + provWidth, heroY + 66);

  const modePillText = `${getModeLabel(mode)} · ${formatKwh(monthlyKwh)} 度/月`;
  ctx.font = `600 22px ${FONT_FAMILY}`;
  const modePillW = ctx.measureText(modePillText).width + 38;
  drawRoundedRect(ctx, CARD_WIDTH - padX - 36 - modePillW, heroY + 34, modePillW, 44, 22);
  ctx.fillStyle = '#EDF1F5';
  ctx.fill();
  ctx.fillStyle = '#16202A';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(modePillText, CARD_WIDTH - padX - 36 - modePillW / 2, heroY + 56);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 42px ${FONT_FAMILY}`;
  ctx.fillStyle = '#E05A2B';
  ctx.fillText('¥', padX + 36, heroY + 186);

  ctx.font = `800 92px ${FONT_FAMILY}`;
  ctx.fillStyle = '#16202A';
  const billText = formatYuan(selected.monthlyBill);
  ctx.fillText(billText, padX + 74, heroY + 188);
  const billW = ctx.measureText(billText).width;

  ctx.font = `500 26px ${FONT_FAMILY}`;
  ctx.fillStyle = '#5A6570';
  ctx.fillText('元 / 月', padX + 86 + billW, heroY + 184);

  const rankBoxW = 286;
  const rankBoxH = 98;
  const rankBoxX = CARD_WIDTH - padX - 36 - rankBoxW;
  const rankBoxY = heroY + 106;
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
  ctx.fillText(`第 ${selected.rank} / 31 省`, rankBoxX + rankBoxW / 2, rankBoxY + 38);

  ctx.font = `500 20px ${FONT_FAMILY}`;
  ctx.fillStyle = '#5A6570';
  ctx.fillText('全国从贵到省排序', rankBoxX + rankBoxW / 2, rankBoxY + 74);

  ctx.strokeStyle = '#E3DFD6';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX + 36, heroY + 234);
  ctx.lineTo(CARD_WIDTH - padX - 36, heroY + 234);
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
    ctx.fillText(metric.label, mx, heroY + 276);
    ctx.font = `700 30px ${FONT_FAMILY}`;
    ctx.fillStyle = '#16202A';
    ctx.fillText(metric.value, mx, heroY + 318);
  });

  const diffFromTop = top.monthlyBill - selected.monthlyBill;
  const diffFromBottom = selected.monthlyBill - bottom.monthlyBill;
  let diffSummary: string;
  if (selected.province.code === top.province.code) {
    diffSummary = `当前电量下全国最贵 · 比最省省（${bottom.province.province}）每月多 ¥${formatYuan(diffFromBottom)}`;
  } else if (selected.province.code === bottom.province.code) {
    diffSummary = `当前电量下全国最省 · 比最贵省（${top.province.province}）每月省 ¥${formatYuan(diffFromTop)}`;
  } else {
    diffSummary = `比最贵省（${top.province.province}）省 ¥${formatYuan(diffFromTop)}/月  ·  比最省省（${bottom.province.province}）贵 ¥${formatYuan(diffFromBottom)}/月`;
  }

  drawRoundedRect(ctx, padX + 36, heroY + 342, contentW - 72, 46, 12);
  ctx.fillStyle = '#EDF1F5';
  ctx.fill();
  ctx.font = `500 21px ${FONT_FAMILY}`;
  ctx.fillStyle = '#16202A';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(diffSummary, CARD_WIDTH / 2, heroY + 365);

  const activeSegments = selected.breakdown.filter((seg) => seg.kwh > 1e-6);
  const visibleSegments = activeSegments.length > 0 ? activeSegments : selected.breakdown.slice(0, 3);
  const cols = visibleSegments.length <= 2 ? 2 : visibleSegments.length <= 4 ? 2 : 3;
  const legendRows = Math.ceil(Math.min(visibleSegments.length, 6) / cols);

  const tierY = 562;
  const tierH = legendRows === 1 ? 186 : 228;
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
  ctx.fillText('阶梯电量与电费拆解', padX + 36, tierY + 48);

  const tierTag = selected.isReverseTierActive
    ? '丰水期倒阶梯 · 用越多单价越低'
    : selected.province.billingCycle === 'flat'
      ? '无阶梯一口价'
      : selected.activeSeasonName;
  ctx.textAlign = 'right';
  ctx.font = `600 21px ${FONT_FAMILY}`;
  ctx.fillStyle = selected.isReverseTierActive ? '#1F7A72' : '#5A6570';
  ctx.fillText(tierTag, CARD_WIDTH - padX - 36, tierY + 46);

  const barX = padX + 36;
  const barY = tierY + 72;
  const barW = contentW - 72;
  const barH = 34;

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

  const cellW = (contentW - 72) / cols;
  visibleSegments.slice(0, 6).forEach((seg, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const sx = padX + 36 + col * cellW;
    const sy = tierY + 144 + row * 40;
    ctx.fillStyle = getTierColor(seg.tierIndex, seg.isReverseTier, seg.isFlat, seg.totalTiers);
    drawRoundedRect(ctx, sx, sy - 14, 14, 14, 4);
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `600 20px ${FONT_FAMILY}`;
    ctx.fillStyle = '#16202A';
    const text = `${seg.label} ${formatKwh(seg.kwh)}° × ${formatPrice(seg.price)} = ¥${formatYuan(seg.cost)}`;
    ctx.fillText(text, sx + 22, sy);
  });

  const compY = tierY + tierH + 26;
  const compH = 356;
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
  ctx.fillText(`同电量全国对比（${formatKwh(monthlyKwh)} 度）`, padX + 36, compY + 48);

  ctx.textAlign = 'right';
  ctx.font = `500 20px ${FONT_FAMILY}`;
  ctx.fillStyle = '#5A6570';
  ctx.fillText('最贵 2 省 vs 你 vs 最省 2 省', CARD_WIDTH - padX - 36, compY + 46);

  const compRows = buildComparisonRows(ranked, selected);
  const maxBill = Math.max(top.monthlyBill, 1);
  const rowStartY = compY + 84;
  const rowStep = 50;

  compRows.forEach((row, index) => {
    const ry = rowStartY + index * rowStep;
    const isMe = row.province.code === selected.province.code;

    if (isMe) {
      drawRoundedRect(ctx, padX + 22, ry - 14, contentW - 44, 42, 10);
      ctx.fillStyle = '#FDF0EB';
      ctx.fill();
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `700 22px ${FONT_FAMILY}`;
    ctx.fillStyle = isMe ? '#E05A2B' : '#5A6570';
    ctx.fillText(`#${row.rank}`, padX + 38, ry + 7);

    const rowLabel = isMe ? `${row.province.province}（你）` : row.province.province;
    ctx.font = `${isMe ? '700' : '600'} 23px ${FONT_FAMILY}`;
    ctx.fillStyle = '#16202A';
    ctx.fillText(rowLabel, padX + 106, ry + 7);

    const trackX = padX + 278;
    const trackW = 468;
    const trackH = 18;
    drawRoundedRect(ctx, trackX, ry - 2, trackW, trackH, 9);
    ctx.fillStyle = '#EDF1F5';
    ctx.fill();

    const ratio = row.monthlyBill > 0 ? Math.max(0.04, row.monthlyBill / maxBill) : 0;
    if (ratio > 0) {
      drawRoundedRect(ctx, trackX, ry - 2, Math.round(trackW * ratio), trackH, 9);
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
    ctx.fillText(`¥${formatYuan(row.monthlyBill)}`, CARD_WIDTH - padX - 38, ry + 7);
  });

  const insY = compY + compH + 26;
  const insH = 160;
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
  ctx.fillText(`数据看点 · ${insight.badge}`, padX + 34, insY + 38);

  ctx.font = `700 25px ${FONT_FAMILY}`;
  ctx.fillStyle = '#16202A';
  const headlineLines = wrapTextLines(ctx, insight.headline, contentW - 68, 1);
  ctx.fillText(headlineLines[0] ?? insight.headline, padX + 34, insY + 74);

  ctx.font = `400 20px ${FONT_FAMILY}`;
  ctx.fillStyle = '#4A5560';
  const detailLines = wrapTextLines(ctx, insight.detail, contentW - 68, 2);
  detailLines.forEach((line, idx) => {
    ctx.fillText(line, padX + 34, insY + 108 + idx * 28);
  });

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `500 20px ${FONT_FAMILY}`;
  ctx.fillStyle = '#5A6570';
  ctx.fillText('数据核验自 31 省发改委/电网官方文件 · 2026-12', padX, 1394);

  ctx.textAlign = 'right';
  ctx.fillText('不满 1kV 一户一表基础阶梯价（非峰谷）', CARD_WIDTH - padX, 1394);

  return canvas;
}
