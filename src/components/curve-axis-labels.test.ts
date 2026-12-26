import { describe, expect, it } from 'vitest';
import { buildXTicks } from '../lib/curve-data';
import { layoutCurveAxisLabels } from './curve-axis-labels';

describe('curve axis labels', () => {
  it.each([
    [212, 1000, 40],
    [285, 1000, 46],
    [285, 2000, 50],
    [1161, 1000, 46],
  ])('keeps both endpoints and measurable gaps over a %d px plot at %d degrees', (plotWidth, xMax, endWidth) => {
    const ticks = buildXTicks(xMax, plotWidth < 300);
    const labels = layoutCurveAxisLabels(
      ticks,
      (value) => 38 + value / xMax * plotWidth,
      (label) => label.endsWith('度') ? endWidth : label.length * 6,
    );

    expect(labels[0]).toMatchObject({ text: '0', x: 38, align: 'left' });
    expect(labels.at(-1)).toMatchObject({ text: `${xMax} 度`, x: 38 + plotWidth, align: 'right' });
    for (let index = 1; index < labels.length; index += 1) {
      expect(labels[index].left - labels[index - 1].right).toBeGreaterThanOrEqual(8);
    }
  });

  it('drops an interior label near a wide endpoint but keeps it when there is room', () => {
    const ticks = buildXTicks(1000, true);
    const visible = (width: number) => layoutCurveAxisLabels(
      ticks,
      (value) => value / 1000 * width,
      (label) => label.endsWith('度') ? 42 : label.length * 6,
    ).map((label) => label.text);

    expect(visible(212)).toEqual(['0', '200', '400', '600', '1000 度']);
    expect(visible(302)).toEqual(['0', '200', '400', '600', '800', '1000 度']);
  });
});
