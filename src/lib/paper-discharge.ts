const COPPER = '#b54831';
const OCHRE = '#c7832d';
const COBALT = '#4d5ead';
const INDIGO = '#3e4285';
const PAPER_LIGHT = '#fffdf1';
const TAU = 2 * Math.PI;
const GLOW_STAMP_SIZE = 256;

interface DischargeFibre {
  angle: number;
  radius: number;
  length: number;
  curl: number;
  width: number;
  color: string;
}

export interface PaperCore {
  x: number;
  y: number;
  radius: number;
  heat: number;
  opacity: number;
}

export function makeDischargeFibres(random: () => number): DischargeFibre[] {
  return Array.from({ length: 84 }, (_, i) => {
    const angle = (i + random()) / 84 * TAU;
    const warm = Math.sin(angle + 0.28) < 0;
    return {
      angle, radius: random(), length: 9 + 42 * random(),
      curl: 0.25 + 0.7 * random(), width: 0.8 + 1.55 * random(),
      color: warm ? (i % 3 ? COPPER : OCHRE) : (i % 3 ? COBALT : INDIGO),
    };
  });
}

function drawPaperLight(
  ctx: CanvasRenderingContext2D, radius: number, center: string, rim: string,
): void {
  const ink = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
  ink.addColorStop(0, center);
  ink.addColorStop(0.46, rim);
  ink.addColorStop(1, rim.slice(0, 7) + '00');
  ctx.fillStyle = ink;
  ctx.fillRect(-radius, -radius, 2 * radius, 2 * radius);
}

export function makePaperGlow(): HTMLCanvasElement | null {
  const stamp = document.createElement('canvas');
  stamp.width = stamp.height = GLOW_STAMP_SIZE;
  const ctx = stamp.getContext('2d');
  if (!ctx) return null;
  const middle = GLOW_STAMP_SIZE / 2;
  const ink = ctx.createRadialGradient(middle, middle, 0, middle, middle, middle);
  ink.addColorStop(0, '#fff2dc');
  ink.addColorStop(0.47, '#fff8e7');
  ink.addColorStop(0.84, '#fffdf2');
  ink.addColorStop(0.95, '#fffdf3');
  ink.addColorStop(1, '#fffdf300');
  ctx.fillStyle = ink;
  ctx.fillRect(0, 0, stamp.width, stamp.height);
  return stamp;
}

export function drawPaperGlow(
  ctx: CanvasRenderingContext2D, stamp: HTMLCanvasElement | null, x: number, y: number,
  radius: number, opacity: number, width: number, height: number,
): void {
  if (!stamp) return;
  const left = Math.max(0, x - radius);
  const top = Math.max(0, y - radius);
  const w = Math.min(width, x + radius) - left;
  const h = Math.min(height, y + radius) - top;
  const scale = stamp.width / (radius * 2);
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'low';
  ctx.drawImage(stamp, (left - x + radius) * scale, (top - y + radius) * scale,
    w * scale, h * scale, left, top, w, h);
  ctx.restore();
}

function drawPaperFolds(ctx: CanvasRenderingContext2D, radius: number, tension: number, opacity: number): void {
  ctx.save();
  ctx.rotate(-0.27);
  for (const direction of [0, 1]) {
    ctx.rotate(direction * 1.28);
    ctx.strokeStyle = direction ? COBALT : COPPER;
    ctx.lineWidth = direction ? 0.72 : 0.95;
    for (let line = -8; line <= 8; line++) {
      const y = line * radius / 8.5;
      ctx.globalAlpha = (1 - Math.abs(line) / 9) * (0.19 + 0.22 * tension) * opacity;
      ctx.beginPath();
      for (let sample = 0; sample <= 20; sample++) {
        const x = (sample - 10) * radius / 10;
        const falloff = Math.max(0, 1 - Math.hypot(x, y) / radius);
        const twist = falloff * falloff * (1.35 + tension);
        const shrink = 1 - 0.59 * falloff * tension;
        const px = (x * Math.cos(twist) - y * Math.sin(twist)) * shrink;
        const py = (x * Math.sin(twist) + y * Math.cos(twist)) * shrink;
        if (sample === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function drawPaperCore(ctx: CanvasRenderingContext2D, { radius, heat, opacity }: PaperCore): void {
  const colour = (cool: number[], warm: number[]): string =>
    '#' + cool.map((channel, i) => Math.round(channel + (warm[i] - channel) * heat).toString(16).padStart(2, '0')).join('');
  const mantle = colour([87, 111, 181], [236, 158, 60]);
  const rim = colour([70, 86, 158], [187, 72, 37]);
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.rotate(-0.32);
  ctx.scale(1.07, 0.92);
  drawPaperLight(ctx, radius * 2.6, PAPER_LIGHT, mantle + '8e');
  const core = ctx.createRadialGradient(-radius * 0.18, -radius * 0.27, 0, 0, 0, radius);
  core.addColorStop(0, PAPER_LIGHT);
  core.addColorStop(0.5, mantle);
  core.addColorStop(0.87, rim + '9c');
  core.addColorStop(1, rim + '00');
  ctx.fillStyle = core;
  ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
  ctx.strokeStyle = PAPER_LIGHT;
  ctx.lineWidth = Math.max(0.9, radius * 0.077);
  ctx.beginPath();
  ctx.moveTo(-radius * 0.41, radius * 0.42);
  ctx.lineTo(radius * 0.11, -radius * 0.03);
  ctx.lineTo(-radius * 0.12, -radius * 0.06);
  ctx.lineTo(radius * 0.43, -radius * 0.49);
  ctx.stroke();
  ctx.restore();
}

function drawFibre(
  ctx: CanvasRenderingContext2D, fibre: DischargeFibre, angle: number, radius: number,
  length: number, bend: number, radial: boolean,
): void {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const x = cos * radius;
  const y = sin * radius * 0.84;
  const tx = radial ? cos : -sin;
  const ty = radial ? sin : cos;
  ctx.strokeStyle = fibre.color;
  ctx.lineWidth = fibre.width;
  ctx.beginPath();
  ctx.moveTo(x - tx * length * 0.55, y - ty * length * 0.55);
  ctx.quadraticCurveTo(x + ty * bend, y - tx * bend, x + tx * length * 0.45, y + ty * length * 0.45);
  ctx.stroke();
}

export function drawPaperCharge(
  ctx: CanvasRenderingContext2D, fibres: readonly DischargeFibre[], x: number, y: number,
  scale: number, charge: number, now: number, recoil = 0, opacity = 1,
): PaperCore {
  const tension = Math.pow(charge, 0.66);
  const compression = 1 - recoil * 0.75;
  const reach = (66 + 205 * tension) * compression;
  const light = 0.8 + 0.2 * Math.sin(now * (0.008 + tension * 0.008));
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.globalAlpha = (0.52 + 0.21 * tension) * opacity;
  drawPaperLight(ctx, 75 + 172 * tension, '#d79f7a8c', '#8e719439');
  ctx.globalAlpha = (0.54 + 0.36 * recoil) * opacity;
  drawPaperLight(ctx, (30 + 56 * tension) * compression, PAPER_LIGHT, '#eec89088');
  drawPaperFolds(ctx, 39 + reach * 0.65, tension + recoil * 0.45, opacity);
  const twist = now * 0.00185 + charge * 4 + recoil * 2;
  for (const fibre of fibres) {
    const distance = (0.2 + fibre.radius * 0.8) * reach;
    const angle = fibre.angle + twist - fibre.radius * (2.8 + tension);
    ctx.globalAlpha = ((0.08 + 0.65 * tension) * light * (0.45 + fibre.curl * 0.55) + recoil * 0.13) * opacity;
    drawFibre(ctx, fibre, angle, distance, fibre.length * (0.28 + tension * 0.8) * compression, fibre.curl * 7, false);
  }
  ctx.restore();
  return {
    x, y, radius: scale * (8 + 22 * tension) * (1 - recoil * 0.52),
    heat: Math.min(1, charge * 0.97 + recoil), opacity: 0.96 * opacity,
  };
}

function drawWavefront(ctx: CanvasRenderingContext2D, radius: number, strength: number): void {
  const tint = ctx.createLinearGradient(-radius * 0.34, -radius * 0.75, radius * 0.52, radius * 0.87);
  tint.addColorStop(0, '#a84530');
  tint.addColorStop(0.35, '#e19346');
  tint.addColorStop(0.66, '#aa6287');
  tint.addColorStop(1, COBALT);
  for (const [offset, width, colour, opacity] of [
    [-9, 1.2, tint, 0.72], [-3, 6, PAPER_LIGHT, 0.78], [-1, 1.5, tint, 0.83],
    [4, 2.6, '#fff8dc', 0.92], [10, 1.15, tint, 0.77], [19, 0.9, tint, 0.35],
  ] as const) {
    const r = radius + offset;
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.globalAlpha = strength * opacity;
    ctx.beginPath();
    ctx.ellipse(radius * 0.006, -radius * 0.003, r, r * 0.986, 0.11, 0, TAU);
    ctx.stroke();
  }
}

export function drawPaperDischarge(
  ctx: CanvasRenderingContext2D, fibres: readonly DischargeFibre[], x: number, y: number,
  scale: number, waveRadius: number, energy: number, progress: number,
): PaperCore {
  const fade = Math.pow(1 - progress, 1.25);
  const travelled = 1 - Math.pow(1 - progress, 2.75);
  const radius = waveRadius / scale;
  const spray = 43 + travelled * (640 + 390 * energy);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.globalAlpha = Math.min(1, fade * 1.12);
  drawPaperLight(ctx, 65 + 158 * travelled, PAPER_LIGHT, '#f5cf9d70');
  drawWavefront(ctx, radius, Math.pow(1 - progress, 0.78));
  for (const fibre of fibres) {
    const distance = 18 + (0.08 + fibre.radius * 0.92) * spray;
    const angle = fibre.angle + fibre.curl * (0.11 + progress * 0.27);
    const length = fibre.length * (0.51 + travelled * 1.55);
    ctx.globalAlpha = Math.min(1, fade * (0.59 + fibre.curl * 0.53));
    drawFibre(ctx, fibre, angle, distance, length, fibre.curl * (5 + progress * 4), true);
  }
  ctx.restore();
  return { x, y, radius: scale * (16 + 31 * travelled), heat: 1, opacity: fade };
}
