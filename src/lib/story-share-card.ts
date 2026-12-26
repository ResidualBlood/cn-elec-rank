import { formatKwh, formatPrice, formatYuan, getModeLabel } from './format';
import { drawQrOnCanvas, generateQrMatrix } from './qr-code';
import type { ShareImage } from './share-image';
import type { StoryChapterId, StoryJumpTarget } from './story-state';

type CurvePoint = { kwh: number; price: number };

export interface StoryCurve {
  label: string;
  color: string;
  points: readonly CurvePoint[];
  priceAtFocus: number;
  muted?: boolean;
  focused?: boolean;
}

interface StoryCurveChart {
  kind: 'curve';
  maxKwh: number;
  minPrice: number;
  maxPrice: number;
  focusKwh: number;
  curves: readonly StoryCurve[];
  crossovers?: readonly (CurvePoint & { color: string })[];
  shaded?: boolean;
}

interface StoryBar {
  label: string;
  basePrice: number;
  bill200: number;
  tone: 'warm' | 'ref' | 'cool';
  selected: boolean;
}

interface StoryBarChart {
  kind: 'bars';
  rows: readonly StoryBar[];
  maxBill: number;
  referenceBill: number;
}

export interface StoryShareContent {
  chapter: StoryChapterId;
  subject: string;
  headline: string;
  conclusion: string;
  method: string;
  url: string;
  target: StoryJumpTarget;
  chart: StoryCurveChart | StoryBarChart;
}

const SANS = '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
const SERIF = '"Noto Serif SC", "Songti SC", "Microsoft YaHei", serif';
const INK = '#24211C';
const MUTED = '#635D52';
const PAPER = '#FAF7EF';
const RULE = '#DCD4C6';
const ACCENT = '#A8442E';
const SOURCE = '数据来源 · 各省发改委与电网官方居民电价文件';
const BAR_COLORS = { warm: '#C25437', ref: '#3E3B35', cool: '#426387' };

function writeParagraph(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
): number {
  let line = '';
  for (const char of value) {
    if (line && ctx.measureText(line + char).width > maxWidth) {
      ctx.fillText(line, x, y);
      y += lineHeight;
      line = '';
    }
    line += char;
  }
  ctx.fillText(line, x, y);
  return y;
}

function drawStoryCurves(ctx: CanvasRenderingContext2D, chart: StoryCurveChart): void {
  const left = 157;
  const right = 956;
  const top = 516;
  const bottom = 804;
  const x = (kwh: number): number => left + (kwh / chart.maxKwh) * (right - left);
  const y = (price: number): number =>
    bottom - ((price - chart.minPrice) / (chart.maxPrice - chart.minPrice)) * (bottom - top);

  ctx.fillStyle = MUTED;
  ctx.font = `500 25px ${SANS}`;
  ctx.fillText('折合均价（元/度）', 100, 478);
  ctx.textAlign = 'right';
  for (const tick of [0.4, 0.5, 0.6, 0.7, 0.8]) {
    if (tick < chart.minPrice || tick > chart.maxPrice) {
      continue;
    }
    ctx.strokeStyle = RULE;
    ctx.beginPath();
    ctx.moveTo(left, y(tick));
    ctx.lineTo(right, y(tick));
    ctx.stroke();
    ctx.fillText(tick.toFixed(2), left - 12, y(tick) + 8);
  }
  ctx.textAlign = 'center';
  for (let kwh = 0; kwh <= chart.maxKwh; kwh += 100) {
    ctx.fillText(String(kwh), x(kwh), bottom + 38);
  }
  ctx.textAlign = 'right';
  ctx.fillText('月用电量（度）', right + 22, bottom + 74);
  ctx.textAlign = 'left';

  if (chart.shaded) {
    const areas = ['#F3D1B8', '#CCE3DC'];
    areas.forEach((color, index) => {
      const upper = chart.curves[index].points;
      const lower = chart.curves[index + 1].points;
      ctx.beginPath();
      ctx.moveTo(x(upper[0].kwh), y(upper[0].price));
      upper.forEach((point) => ctx.lineTo(x(point.kwh), y(point.price)));
      for (let i = lower.length - 1; i >= 0; i -= 1) {
        ctx.lineTo(x(lower[i].kwh), y(lower[i].price));
      }
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    });
  }

  const focusX = x(chart.focusKwh);
  ctx.strokeStyle = MUTED;
  ctx.setLineDash([7, 8]);
  ctx.beginPath();
  ctx.moveTo(focusX, top);
  ctx.lineTo(focusX, bottom);
  ctx.stroke();
  ctx.setLineDash([]);

  for (const [index, curve] of chart.curves.entries()) {
    ctx.beginPath();
    curve.points.forEach((point, pointIndex) => {
      if (pointIndex === 0) {
        ctx.moveTo(x(point.kwh), y(point.price));
      } else {
        ctx.lineTo(x(point.kwh), y(point.price));
      }
    });
    ctx.strokeStyle = curve.color;
    ctx.globalAlpha = curve.muted ? 0.33 : 1;
    ctx.lineWidth = curve.muted ? 3 : 4.5;
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.fillStyle = curve.color;
    ctx.beginPath();
    ctx.arc(focusX, y(curve.priceAtFocus), curve.focused ? 10 : 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    const legendX = 100 + (index % 3) * 302;
    const legendY = 921 + Math.floor(index / 3) * 41;
    ctx.fillStyle = curve.color;
    ctx.fillRect(legendX, legendY - 15, 20, 5);
    ctx.fillStyle = INK;
    ctx.font = `600 23px ${SANS}`;
    ctx.fillText(`${curve.label} ${formatPrice(curve.priceAtFocus)}`, legendX + 32, legendY);
  }

  for (const point of chart.crossovers ?? []) {
    ctx.fillStyle = PAPER;
    ctx.strokeStyle = point.color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x(point.kwh), y(point.price), 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

function drawStoryBars(ctx: CanvasRenderingContext2D, chart: StoryBarChart): void {
  const barX = 547;
  const barWidth = 266;
  const firstY = 523;
  const rowGap = 50;
  ctx.font = `500 25px ${SANS}`;
  ctx.fillStyle = MUTED;
  ctx.fillText('200 度月电费（元）', 100, 478);
  ctx.textAlign = 'right';
  ctx.fillText('首档价（元/度）', 976, 478);
  ctx.textAlign = 'left';

  for (const [index, row] of chart.rows.entries()) {
    const rowY = firstY + index * rowGap;
    const width = (row.bill200 / chart.maxBill) * barWidth;
    if (row.selected) {
      ctx.fillStyle = '#F3E2CB';
      ctx.fillRect(88, rowY - 34, 904, 46);
    }
    ctx.fillStyle = INK;
    ctx.font = `${row.selected ? 700 : 500} 24px ${SANS}`;
    ctx.fillText(row.label, 100, rowY, barX - 232);
    ctx.fillStyle = BAR_COLORS[row.tone];
    ctx.fillRect(barX, rowY - 17, width, 10);
    ctx.font = `600 24px ${SANS}`;
    ctx.textAlign = 'right';
    ctx.fillText(formatYuan(row.bill200), barX - 14, rowY);
    ctx.fillStyle = MUTED;
    ctx.fillText(formatPrice(row.basePrice), 976, rowY);
    ctx.textAlign = 'left';
  }

  const referenceX = barX + (chart.referenceBill / chart.maxBill) * barWidth;
  ctx.strokeStyle = MUTED;
  ctx.setLineDash([5, 6]);
  ctx.beginPath();
  ctx.moveTo(referenceX, firstY - 32);
  ctx.lineTo(referenceX, firstY + rowGap * (chart.rows.length - 1) + 4);
  ctx.stroke();
  ctx.setLineDash([]);
}

function renderStoryShareCanvas(content: StoryShareContent): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1440;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Cannot render story share image');
  }

  const wash = ctx.createLinearGradient(0, 0, 1000, 1440);
  wash.addColorStop(0, '#F8F0E2');
  wash.addColorStop(0.54, PAPER);
  wash.addColorStop(1, '#F0F0E7');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, 1080, 1440);
  ctx.strokeStyle = RULE;
  ctx.lineWidth = 2;
  ctx.strokeRect(37, 37, 1006, 1366);
  ctx.fillStyle = ACCENT;
  ctx.fillRect(72, 81, 30, 5);
  ctx.font = `600 27px ${SANS}`;
  ctx.fillText(`31 省电价观察  /  ${content.subject}`, 116, 95);

  ctx.fillStyle = INK;
  ctx.font = `700 65px ${SERIF}`;
  writeParagraph(ctx, content.headline, 72, 186, 936, 76);
  ctx.fillStyle = MUTED;
  ctx.font = `600 33px ${SANS}`;
  writeParagraph(ctx, content.conclusion, 72, 329, 936, 46);

  ctx.fillStyle = '#FDFBF5';
  ctx.fillRect(72, 415, 936, 581);
  ctx.strokeStyle = RULE;
  ctx.strokeRect(72, 415, 936, 581);
  ctx.lineWidth = 1.5;
  if (content.chart.kind === 'curve') {
    drawStoryCurves(ctx, content.chart);
  } else {
    drawStoryBars(ctx, content.chart);
  }

  ctx.font = `700 27px ${SERIF}`;
  ctx.fillStyle = INK;
  ctx.fillText('计算口径', 72, 1064);
  ctx.font = `400 25px ${SANS}`;
  ctx.fillStyle = MUTED;
  writeParagraph(ctx, content.method, 72, 1109, 664, 40);
  ctx.font = `500 24px ${SANS}`;
  ctx.fillText(SOURCE, 72, 1304);

  const qr = generateQrMatrix(content.url);
  drawQrOnCanvas(ctx, qr, 786, 1043, 222, '#181612', '#FFFFFF', 4);
  ctx.textAlign = 'center';
  ctx.fillText('扫码回到本图', 897, 1304);
  return canvas;
}

export function createStoryShareImage(content: StoryShareContent): ShareImage {
  const summary = [content.headline, content.conclusion, content.method, SOURCE].join('\n');
  const chartLabels = content.chart.kind === 'curve'
    ? content.chart.curves.map((curve) => curve.label).join(' ')
    : content.chart.rows.map((row) => row.label).join(' ');
  return {
    title: '分享这张故事图',
    subtitle: `${content.subject} · ${getModeLabel(content.target.mode)} · ${formatKwh(content.target.kwh)} 度/月`,
    destination: '这张故事图',
    alt: `${content.headline}。 ${content.conclusion}`,
    fileName: `cn-elec-rank-${content.chapter}.png`,
    url: content.url,
    summary,
    fontText: `${summary} ${chartLabels} 31 省电价观察 计算口径 扫码回到本图 折合均价 元/度 月用电量 首档价`,
    render: () => renderStoryShareCanvas(content),
  };
}
