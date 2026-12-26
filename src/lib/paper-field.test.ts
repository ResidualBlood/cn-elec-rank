import { describe, expect, it } from 'vitest';
import { PaperField } from './paper-field';

describe('PaperField physics and directional lighting', () => {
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

  it('injects a concave dimple on pointer move with top-left shadow and bottom-right highlight', () => {
    const field = new PaperField(1920, 935);
    field.pointerMove(400, 300);
    field.pointerMove(460, 300);
    field.step(1 / 60);

    const centerSample = field.sampleGradient(460, 300);
    expect(centerSample.h).toBeLessThan(-0.04);

    const topLeftSample = field.sampleGradient(432, 272);
    const bottomRightSample = field.sampleGradient(488, 328);
    expect(topLeftSample.gx + topLeftSample.gy).toBeLessThan(-0.01);
    expect(bottomRightSample.gx + bottomRightSample.gy).toBeGreaterThan(0.01);

    const pixels = new Uint8ClampedArray(field.cols * field.rows * 4);
    const stats = field.renderLightingToPixels(pixels);
    expect(stats.shadowPixels).toBeGreaterThan(10);
    expect(stats.highlightPixels).toBeGreaterThan(10);
    expect(stats.maxShadowAlpha).toBeGreaterThanOrEqual(0.08);
    expect(stats.maxShadowAlpha).toBeLessThanOrEqual(0.24);
    expect(stats.maxHighlightAlpha).toBeGreaterThanOrEqual(0.18);
    expect(stats.maxHighlightAlpha).toBeLessThanOrEqual(0.46);

    const tlCol = Math.round((432 / 1920) * (field.cols - 1));
    const tlRow = Math.round((272 / 935) * (field.rows - 1));
    const tlOffset = (tlRow * field.cols + tlCol) * 4;
    expect(pixels[tlOffset + 3]).toBeGreaterThan(12);
    expect(pixels[tlOffset]).toBeLessThan(120);

    const brCol = Math.round((488 / 1920) * (field.cols - 1));
    const brRow = Math.round((328 / 935) * (field.rows - 1));
    const brOffset = (brRow * field.cols + brCol) * 4;
    expect(pixels[brOffset + 3]).toBeGreaterThan(25);
    expect(pixels[brOffset]).toBeGreaterThan(220);
  });

  it('maintains a softer steady hover dimple around 30-35% of move peak', () => {
    const hoverField = new PaperField(1920, 935);
    hoverField.pointerMove(640, 360);
    for (let i = 0; i < 90; i += 1) {
      hoverField.step(1 / 60);
    }
    const hoverDepth = Math.abs(hoverField.sampleGradient(640, 360).h);
    const hoverPixels = new Uint8ClampedArray(hoverField.cols * hoverField.rows * 4);
    const hoverStats = hoverField.renderLightingToPixels(hoverPixels);

    const moveField = new PaperField(1920, 935);
    let movePeak = 0;
    for (let i = 0; i < 6; i += 1) {
      moveField.pointerMove(430 + i * 42, 360);
      moveField.step(1 / 60);
      movePeak = Math.max(movePeak, moveField.getMetrics().maxAbsH);
    }

    const ratio = hoverDepth / movePeak;
    expect(ratio).toBeGreaterThan(0.25);
    expect(ratio).toBeLessThan(0.42);
    expect(hoverStats.maxShadowAlpha).toBeGreaterThanOrEqual(0.04);
    expect(hoverStats.maxShadowAlpha).toBeLessThanOrEqual(0.08);
  });

  it('propagates a stronger expanding concentric ripple on pointerDown and fades within ~1.4s', () => {
    const field = new PaperField(1920, 935);
    const cx = 720;
    const cy = 420;
    field.pointerDown(cx, cy);
    field.pointerLeave();

    field.step(1 / 60);
    const clickPixels = new Uint8ClampedArray(field.cols * field.rows * 4);
    const clickStats = field.renderLightingToPixels(clickPixels);
    expect(clickStats.maxShadowAlpha).toBeGreaterThanOrEqual(0.15);
    expect(clickStats.maxHighlightAlpha).toBeGreaterThanOrEqual(0.3);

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
