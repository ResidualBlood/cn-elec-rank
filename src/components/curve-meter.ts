const DIAL_TICK_COUNT = 16;

interface MeterGeometry {
  knobR: number;
  dialOuterR: number;
  dialTickInnerR: number;
  isCompact: boolean;
}

export function drawMeter(
  ctx: CanvasRenderingContext2D,
  geo: MeterGeometry,
  angle: number,
  breathe: number,
  held: boolean,
  active: boolean,
): void {
  const radius = geo.knobR;
  const ring = geo.dialOuterR;

  if (!held) {
    ctx.beginPath();
    ctx.arc(0, 0, ring + 2 + breathe * 4.5, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(177, 92, 44, ${(0.40 - breathe * 0.20).toFixed(3)})`;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  ctx.save();
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.arc(0, 0, ring, 0, Math.PI * 2);
  ctx.strokeStyle = active ? 'rgba(24, 23, 20, 0.52)' : 'rgba(24, 23, 20, 0.34)';
  ctx.lineWidth = active ? 1.2 : 0.95;
  ctx.stroke();
  for (let i = 0; i < DIAL_TICK_COUNT; i += 1) {
    const rad = (i * Math.PI * 2) / DIAL_TICK_COUNT;
    const cardinal = i % 4 === 0;
    const inner = geo.dialTickInnerR - (cardinal ? 1.8 : 0);
    const x = Math.cos(rad);
    const y = Math.sin(rad);
    ctx.beginPath();
    ctx.moveTo(x * inner, y * inner);
    ctx.lineTo(x * ring, y * ring);
    ctx.strokeStyle = held && cardinal ? '#9D422B'
      : cardinal ? 'rgba(24, 23, 20, 0.64)' : 'rgba(24, 23, 20, 0.38)';
    ctx.lineWidth = cardinal ? 1.3 : 0.85;
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  ctx.shadowColor = 'rgba(55, 35, 23, 0.34)';
  ctx.shadowBlur = geo.isCompact ? 7 : 11;
  ctx.shadowOffsetY = 3;
  const face = ctx.createLinearGradient(0, -radius, 0, radius);
  face.addColorStop(0, held ? '#F9D39F' : '#FFFFFF');
  face.addColorStop(0.52, held ? '#F8E5C9' : '#FDF8EF');
  face.addColorStop(1, held ? '#B7C8E7' : '#D9CBB9');
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fillStyle = face;
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = held ? '#944024' : '#181714';
  ctx.lineWidth = held ? 2.3 : 1.9;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, radius - 3.4, 0, Math.PI * 2);
  ctx.strokeStyle = held ? '#FFF6E5' : '#FFFFFF';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  const arrowWidth = radius * 0.31;
  const arrowHeight = radius * 0.25;
  const arrowGap = radius * 0.18;
  ctx.strokeStyle = held ? '#69331D' : '#25211D';
  ctx.lineWidth = geo.isCompact ? 1.8 : 2.15;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-arrowGap, -arrowHeight);
  ctx.lineTo(-arrowGap - arrowWidth, 0);
  ctx.lineTo(-arrowGap, arrowHeight);
  ctx.moveTo(arrowGap, -arrowHeight);
  ctx.lineTo(arrowGap + arrowWidth, 0);
  ctx.lineTo(arrowGap, arrowHeight);
  ctx.stroke();

  ctx.strokeStyle = held ? '#AD4826' : '#A95A3C';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(0, -radius - 1);
  ctx.lineTo(0, -radius + 4);
  ctx.stroke();
}

export function drawMeterCue(
  ctx: CanvasRenderingContext2D,
  ringRadius: number,
  opacity: number,
  font: string,
): void {
  if (opacity <= 0) {
    return;
  }
  const radius = ringRadius + 24;
  const edge = Math.PI * 0.18;
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.beginPath();
  ctx.arc(0, 0, radius - 7, Math.PI / 2 - edge, Math.PI / 2 + edge);
  ctx.strokeStyle = 'rgba(139, 82, 47, 0.70)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.font = `600 12px ${font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3.2;
  ctx.strokeStyle = '#F9F6F0';
  ctx.fillStyle = '#654630';
  for (const [index, glyph] of [...'左右拖动'].entries()) {
    const angle = (index - 1.5) * 13 / radius;
    ctx.save();
    ctx.translate(Math.sin(angle) * radius, Math.cos(angle) * radius);
    ctx.rotate(-angle);
    ctx.strokeText(glyph, 0, 0);
    ctx.fillText(glyph, 0, 0);
    ctx.restore();
  }
  ctx.restore();
}
