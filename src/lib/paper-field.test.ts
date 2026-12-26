import { describe, expect, it } from 'vitest';
import {
  PaperField,
  computeFieldDrawRect,
  mergeDirtyRects,
} from './paper-field';

const PAPER_R = 247;
const PAPER_G = 245;
const PAPER_B = 240;

function luminance(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function measureCompositedLuminanceDelta(pixels: Uint8ClampedArray): {
  minDelta: number;
  maxDelta: number;
} {
  const baseLum = luminance(PAPER_R, PAPER_G, PAPER_B);
  let minDelta = 0;
  let maxDelta = 0;

  for (let i = 0; i < pixels.length; i += 4) {
    const a = pixels[i + 3] / 255;
    if (a <= 0) {
      continue;
    }
    const r = pixels[i] * a + PAPER_R * (1 - a);
    const g = pixels[i + 1] * a + PAPER_G * (1 - a);
    const b = pixels[i + 2] * a + PAPER_B * (1 - a);
    const delta = luminance(r, g, b) - baseLum;
    if (delta < minDelta) {
      minDelta = delta;
    }
    if (delta > maxDelta) {
      maxDelta = delta;
    }
  }

  return { minDelta, maxDelta };
}

describe('PaperField physics, directional lighting, and dirty-rect alignment', () => {
  it('sizes grid within cell cap across desktop, ultrawide, and mobile viewports', () => {
    const desktop = new PaperField(1920, 935);
    expect(desktop.cols * desktop.rows).toBeLessThanOrEqual(22000);
    expect(desktop.cellPx).toBeGreaterThanOrEqual(10);
    expect(desktop.cellPx).toBeLessThanOrEqual(14);

    const ultrawide = new PaperField(3360, 1301);
    expect(ultrawide.cols * ultrawide.rows).toBeLessThanOrEqual(22000);
    expect(ultrawide.cols).toBeGreaterThanOrEqual(200);

    const mobile = new PaperField(390, 844);
    expect(mobile.cols * mobile.rows).toBeLessThanOrEqual(22000);
    expect(mobile.cols).toBeGreaterThanOrEqual(24);
    expect(desktop.isActive()).toBe(false);
  });

  it('injects a concave dimple on pointer move with balanced top-left shadow and bright bottom-right highlight on #F7F5F0', () => {
    const field = new PaperField(1920, 935);
    for (let i = 0; i <= 11; i += 1) {
      field.pointerMove(600 + i * 18, 420);
      field.step(1 / 60);
    }

    const centerSample = field.sampleGradient(798, 420);
    expect(centerSample.h).toBeLessThan(-0.04);

    const topLeftSample = field.sampleGradient(745, 382);
    const bottomRightSample = field.sampleGradient(824, 446);
    expect(topLeftSample.gx + topLeftSample.gy).toBeLessThan(-0.02);
    expect(bottomRightSample.gx + bottomRightSample.gy).toBeGreaterThan(0.02);

    const pixels = new Uint8ClampedArray(field.cols * field.rows * 4);
    const stats = field.renderLightingToPixels(pixels);
    expect(stats.shadowPixels).toBeGreaterThan(10);
    expect(stats.highlightPixels).toBeGreaterThan(10);
    expect(stats.maxShadowAlpha).toBeGreaterThanOrEqual(0.045);
    expect(stats.maxShadowAlpha).toBeLessThanOrEqual(0.145);
    expect(stats.maxHighlightAlpha).toBeGreaterThanOrEqual(0.55);
    expect(stats.maxHighlightAlpha).toBeLessThanOrEqual(0.94);

    const { minDelta, maxDelta } = measureCompositedLuminanceDelta(pixels);
    expect(minDelta).toBeLessThanOrEqual(-14);
    expect(minDelta).toBeGreaterThanOrEqual(-22);
    expect(maxDelta).toBeGreaterThanOrEqual(5.0);

    const tlCol = Math.round((745 / 1920) * (field.cols - 1));
    const tlRow = Math.round((382 / 935) * (field.rows - 1));
    const tlOffset = (tlRow * field.cols + tlCol) * 4;
    expect(pixels[tlOffset + 3]).toBeGreaterThan(8);
    expect(pixels[tlOffset]).toBeLessThan(120);

    const brCol = Math.round((824 / 1920) * (field.cols - 1));
    const brRow = Math.round((446 / 935) * (field.rows - 1));
    const brOffset = (brRow * field.cols + brCol) * 4;
    expect(pixels[brOffset + 3]).toBeGreaterThan(100);
    expect(pixels[brOffset]).toBe(255);
    expect(pixels[brOffset + 1]).toBe(255);
    expect(pixels[brOffset + 2]).toBe(253);
  });

  it('maintains a softer steady hover dimple around 30-35% of move peak with visible highlight and shadow on #F7F5F0', () => {
    const hoverField = new PaperField(1920, 935);
    hoverField.pointerMove(640, 360);
    for (let i = 0; i < 120; i += 1) {
      hoverField.step(1 / 60);
    }
    const hoverDepth = Math.abs(hoverField.sampleGradient(640, 360).h);
    const hoverPixels = new Uint8ClampedArray(hoverField.cols * hoverField.rows * 4);
    const hoverStats = hoverField.renderLightingToPixels(hoverPixels);
    const hoverLum = measureCompositedLuminanceDelta(hoverPixels);

    const moveField = new PaperField(1920, 935);
    let movePeak = 0;
    for (let i = 0; i < 6; i += 1) {
      moveField.pointerMove(430 + i * 42, 360);
      moveField.step(1 / 60);
      movePeak = Math.max(movePeak, moveField.getMetrics().maxAbsH);
    }

    const ratio = hoverDepth / movePeak;
    expect(ratio).toBeGreaterThan(0.25);
    expect(ratio).toBeLessThan(0.45);
    expect(hoverStats.maxShadowAlpha).toBeGreaterThanOrEqual(0.02);
    expect(hoverStats.maxShadowAlpha).toBeLessThanOrEqual(0.065);
    expect(hoverLum.minDelta).toBeLessThanOrEqual(-7.0);
    expect(hoverLum.minDelta).toBeGreaterThanOrEqual(-11.0);
    expect(hoverLum.maxDelta).toBeGreaterThanOrEqual(2.2);
  });

  it('propagates a stronger expanding concentric ripple on pointerDown with >= +6.0 highlight and fades within ~1.4s', () => {
    const field = new PaperField(1920, 935);
    const cx = 720;
    const cy = 420;
    field.pointerDown(cx, cy);
    field.pointerLeave();

    field.step(1 / 60);
    const clickPixels = new Uint8ClampedArray(field.cols * field.rows * 4);
    const clickStats = field.renderLightingToPixels(clickPixels);
    const clickLum = measureCompositedLuminanceDelta(clickPixels);

    expect(clickStats.maxShadowAlpha).toBeGreaterThanOrEqual(0.085);
    expect(clickStats.maxHighlightAlpha).toBeGreaterThanOrEqual(0.75);
    expect(clickLum.maxDelta).toBeGreaterThanOrEqual(6.0);
    expect(clickLum.minDelta).toBeLessThanOrEqual(-18.0);

    let peakRingDisplacement = 0;
    for (let i = 0; i < 45; i += 1) {
      field.step(1 / 60);
      const ringHeight = Math.abs(field.sampleGradient(cx + 150, cy).h);
      if (ringHeight > peakRingDisplacement) {
        peakRingDisplacement = ringHeight;
      }
    }
    expect(peakRingDisplacement).toBeGreaterThan(0.002);

    for (let i = 0; i < 65; i += 1) {
      field.step(1 / 60);
    }
    expect(field.getMetrics().maxAbsH).toBeLessThan(0.005);
  });

  it('produces tight padded dirtyRect enclosing all non-zero pixels and exact pixel-center draw alignment', () => {
    const width = 3360;
    const height = 1301;
    const field = new PaperField(width, height);
    const pixels = new Uint8ClampedArray(field.cols * field.rows * 4);

    const idleStats = field.renderLightingToPixels(pixels);
    expect(idleStats.dirtyRect).toBeNull();

    field.pointerMove(width * 0.25, height * 0.5);
    for (let i = 0; i < 60; i += 1) {
      field.step(1 / 60);
    }
    const stats = field.renderLightingToPixels(pixels);
    expect(stats.dirtyRect).not.toBeNull();
    const rect = stats.dirtyRect!;

    const dirtyCells = (rect.maxCol - rect.minCol + 1) * (rect.maxRow - rect.minRow + 1);
    expect(dirtyCells).toBeLessThan(field.cols * field.rows * 0.25);

    for (let y = 0; y < field.rows; y += 1) {
      for (let x = 0; x < field.cols; x += 1) {
        const a = pixels[(y * field.cols + x) * 4 + 3];
        if (a > 0) {
          expect(x).toBeGreaterThanOrEqual(rect.minCol);
          expect(x).toBeLessThanOrEqual(rect.maxCol);
          expect(y).toBeGreaterThanOrEqual(rect.minRow);
          expect(y).toBeLessThanOrEqual(rect.maxRow);
        }
      }
    }

    const drawRect = computeFieldDrawRect(rect, field.cols, field.rows, width, height);
    for (const testCol of [rect.minCol, Math.round((rect.minCol + rect.maxCol) * 0.5), rect.maxCol]) {
      const texelCenter = testCol + 0.5;
      const mappedX = drawRect.dx + ((texelCenter - drawRect.sx) / drawRect.sw) * drawRect.dw;
      const expectedX = (testCol / (field.cols - 1)) * width;
      expect(Math.abs(mappedX - expectedX)).toBeLessThan(1e-6);
    }

    const merged = mergeDirtyRects(
      rect,
      { minCol: 0, maxCol: 5, minRow: 0, maxRow: 5 },
      field.cols,
      field.rows,
      1,
    );
    expect(merged).not.toBeNull();
    expect(merged!.minCol).toBe(0);
    expect(merged!.maxCol).toBe(Math.min(field.cols - 1, rect.maxCol + 1));
  });

  it('stays unconditionally finite and bounded under extreme dt and high-speed sweeps', () => {
    const field = new PaperField(1920, 935);
    for (let i = 0; i < 40; i += 1) {
      field.pointerMove((i * 197) % 1920, (i * 113) % 935);
      if (i % 5 === 0) {
        field.pointerDown((i * 197) % 1920, (i * 113) % 935);
      }
      field.step(i % 2 === 0 ? 0.5 : 0.033);
    }

    field.step(Number.NaN);
    field.step(Number.POSITIVE_INFINITY);
    field.step(-1);

    const metrics = field.getMetrics();
    expect(Number.isFinite(metrics.maxAbsH)).toBe(true);
    expect(Number.isFinite(metrics.maxAbsV)).toBe(true);
    expect(metrics.maxAbsH).toBeLessThanOrEqual(2.5);
    expect(metrics.maxAbsV).toBeLessThanOrEqual(2.5);
  });

  it('auto-sleeps after pointer leave and resets cleanly to zero', () => {
    const field = new PaperField(1920, 935);
    field.pointerMove(500, 320);
    field.pointerMove(580, 320);
    field.pointerLeave();

    expect(field.isActive()).toBe(true);

    for (let i = 0; i < 180; i += 1) {
      field.step(1 / 60);
    }

    expect(field.isActive()).toBe(false);
    expect(field.getMetrics().maxAbsH).toBe(0);
    expect(field.getMetrics().maxAbsV).toBe(0);

    field.pointerDown(500, 320);
    expect(field.isActive()).toBe(true);
    field.reset();
    expect(field.isActive()).toBe(false);
    expect(field.sampleGradient(500, 320)).toEqual({ gx: 0, gy: 0, h: 0 });
  });
});
