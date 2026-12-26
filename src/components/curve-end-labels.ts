import {
  resolveCalloutLayout,
  type CurveDataset,
  type ProvinceCurveSeries,
  type RightCalloutItem,
} from '../lib/curve-data';
import { formatProvinceCardName } from '../lib/format';
import type { CalculationMode } from '../lib/tariff-calc';

interface EndLabel {
  provinceCode: string;
  label: string;
  avgPrice: number;
  tone: RightCalloutItem['tone'];
  compared: boolean;
}

export interface CurveEndLabelHit {
  provinceCode: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface EndLabelGeometry {
  width: number;
  plotTop: number;
  plotBottom: number;
  plotRight: number;
  dialOuterR: number;
  isCompact: boolean;
  isWideDesktop: boolean;
}

export function buildCurveEndLabels(
  dataset: CurveDataset,
  mode: CalculationMode,
  selectedCode: string,
  compareCode: string | undefined,
  compact: boolean,
): EndLabel[] {
  const { series } = dataset;
  const byCode = new Map(series.map((item) => [item.province.code, item]));
  let highest = series[0];
  let lowest = series[0];
  for (const item of series) {
    if (item.endAvgPrice > highest.endAvgPrice) {
      highest = item;
    }
    if (item.endAvgPrice <= lowest.endAvgPrice) {
      lowest = item;
    }
  }

  const picks = new Map<string, EndLabel>();
  const add = (item: ProvinceCurveSeries | undefined, tone: EndLabel['tone']): void => {
    if (!item || picks.has(item.province.code)) {
      return;
    }
    const province = item.province.province;
    picks.set(item.province.code, {
      provinceCode: item.province.code,
      label: compact ? province : `${formatProvinceCardName(province, item.region)}  ${item.endAvgPrice.toFixed(3)}`,
      avgPrice: item.endAvgPrice,
      tone,
      compared: compareCode === item.province.code,
    });
  };
  add(byCode.get(selectedCode), 'selected');
  add(compareCode ? byCode.get(compareCode) : undefined, 'neutral');
  add(highest, 'high');
  add(lowest, 'low');
  if (!compact) {
    add(byCode.get(mode === 'summer_jul' ? 'XZ' : 'BJ'), 'neutral');
  }
  return [...picks.values()];
}

export function drawCurveEndLabels(
  ctx: CanvasRenderingContext2D,
  geo: EndLabelGeometry,
  labels: readonly EndLabel[],
  xMax: number,
  endY: (label: EndLabel) => number,
  horizonY: number,
  opacity: number,
  font: string,
  hoveredCode: string | null,
): CurveEndLabelHit[] {
  if (opacity <= 0) return [];
  const hits: CurveEndLabelHit[] = [];
  const callouts = resolveCalloutLayout(
    labels.map((item) => ({
      ...item,
      rawY: endY(item),
      isSelected: item.tone === 'selected',
    })),
    geo.plotTop + 6,
    geo.plotBottom - 6,
    geo.isCompact ? 19 : 22,
  );
  const textX = geo.plotRight + geo.dialOuterR + (geo.isCompact ? 8 : 12);
  const textWidth = geo.width - textX - (geo.isWideDesktop ? 52 : 7);
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  if (!geo.isCompact) {
    ctx.globalAlpha = opacity;
    ctx.font = `500 12px ${font}`;
    ctx.fillStyle = '#676157';
    ctx.fillText(`${xMax} 度时 · 元/度`, textX, geo.plotTop - 15, textWidth);
  }
  for (const item of callouts) {
    const compared = labels.some((label) => label.provinceCode === item.provinceCode && label.compared);
    const fill = item.isSelected ? '#181714'
      : compared ? '#0E7368'
        : item.tone === 'high' ? '#A63D28'
          : item.tone === 'low' ? '#146D68'
            : item.rawY < horizonY ? '#A84830' : '#3E53A6';
    ctx.beginPath();
    ctx.strokeStyle = fill;
    ctx.globalAlpha = opacity * (item.isSelected ? 0.7 : 0.46);
    ctx.lineWidth = item.isSelected ? 1.1 : 0.9;
    ctx.arc(geo.plotRight, item.rawY, item.isSelected ? 2.5 : 1.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(geo.plotRight + 3, item.rawY);
    ctx.lineTo(textX - 6, item.y);
    ctx.stroke();

    ctx.globalAlpha = opacity;
    ctx.font = `${item.isSelected || compared ? 700 : 500} ${geo.isCompact ? 12 : 11.5}px ${font}`;
    const badge = geo.isCompact && item.isSelected;
    const lineWidth = textWidth - (badge ? 5 : 0);
    const width = Math.min(ctx.measureText(item.label).width, lineWidth);
    if (badge || item.provinceCode === hoveredCode) {
      ctx.fillStyle = badge ? '#292520' : '#eee2cc';
      ctx.fillRect(textX - 4, item.y - 8.5, width + 8, 17);
    }
    ctx.fillStyle = badge ? '#FDFBF7' : fill;
    ctx.fillText(item.label, textX, item.y, lineWidth);
    hits.push({
      provinceCode: item.provinceCode, left: textX - 4, right: textX + width + 4,
      top: item.y - 9, bottom: item.y + 9,
    });
  }
  ctx.restore();
  return hits;
}
