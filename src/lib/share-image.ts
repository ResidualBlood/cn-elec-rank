import { drawQrOnCanvas, generateQrMatrix } from './qr-code';
import type { CurvePoint } from './curve-data';

export interface ShareImage {
  title: string;
  subtitle: string;
  destination: string;
  alt: string;
  fileName: string;
  url: string;
  summary: string;
  fontText: string;
  render: () => HTMLCanvasElement;
}

export function traceAveragePriceCurve(
  ctx: CanvasRenderingContext2D,
  points: readonly CurvePoint[],
  x: (kwh: number) => number,
  y: (price: number) => number,
): void {
  ctx.beginPath();
  points.forEach(({ kwh, avgPrice }, index) => {
    if (index === 0) ctx.moveTo(x(kwh), y(avgPrice));
    else ctx.lineTo(x(kwh), y(avgPrice));
  });
}

export async function copyShareText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const container = document.querySelector('dialog[open]') ?? document.body;
    const active = document.activeElement;
    const input = document.createElement('textarea');
    input.value = text;
    input.setAttribute('aria-hidden', 'true');
    input.style.cssText = 'position: fixed; inset: 0 auto auto 0; opacity: 0; pointer-events: none;';
    container.append(input);
    input.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      input.remove();
      if (active instanceof HTMLElement) {
        active.focus({ preventScroll: true });
      }
    }
  }
}

export function renderShareQr(url: string): string {
  const matrix = generateQrMatrix(url);
  const quietModules = 4;
  const size = (matrix.size + quietModules * 2) * 5;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('Cannot render share QR');
  }
  drawQrOnCanvas(context, matrix, 0, 0, size, '#161512', '#FFFFFF', quietModules);
  return canvas.toDataURL('image/png');
}
