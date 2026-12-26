import { useMemo, type CSSProperties } from 'react';
import { formatYuan } from '../lib/format';
import type { RankedProvinceResult } from '../lib/tariff-calc';

interface ProvinceBillDistributionProps {
  ranked: readonly RankedProvinceResult[];
  reference: RankedProvinceResult;
  referenceLabel: string;
  preview: RankedProvinceResult | undefined;
}

function buildBillDistribution(ranked: readonly RankedProvinceResult[]) {
  const bills = new Map<string, string[]>();
  for (const item of ranked) {
    const key = formatYuan(item.monthlyBill);
    const codes = bills.get(key) ?? [];
    codes.push(item.province.code);
    bills.set(key, codes);
  }
  const points = Array.from(bills, ([bill, codes]) => ({ bill, codes, value: Number(bill) }))
    .sort((a, b) => a.value - b.value);
  const low = points[0].value;
  const high = points[points.length - 1].value;
  const laneEnds: number[] = [];
  const pointsByCode = new Map<string, { x: number; lane: number }>();
  const plotted = points.map((point) => {
    const x = high === low ? 50 : (point.value - low) / (high - low) * 100;
    const freeLane = laneEnds.findIndex(end => x - end >= 2.8);
    const lane = freeLane < 0 ? laneEnds.length : freeLane;
    laneEnds[lane] = x;
    for (const code of point.codes) {
      pointsByCode.set(code, { x, lane });
    }
    return { ...point, x, lane };
  });
  return { plotted, pointsByCode, low, high, laneCount: laneEnds.length };
}

export function ProvinceBillDistribution({
  ranked,
  reference,
  referenceLabel,
  preview,
}: ProvinceBillDistributionProps) {
  const distribution = useMemo(() => buildBillDistribution(ranked), [ranked]);
  const { plotted, pointsByCode, low, high, laneCount } = distribution;
  const markers = [
    { item: reference, kind: 'current' },
    { item: preview, kind: 'preview' },
  ] as const;

  return (
    <figure className="picker-distribution" data-testid="picker-distribution" aria-label="31 省月费分布">
      <figcaption className="picker-distribution-caption">
        <strong>31 省月费分布</strong>
        <span className="picker-legend">
          <span><i data-kind="current" aria-hidden="true" />{referenceLabel} <b>{reference.province.province}</b></span>
          {preview && <span><i data-kind="preview" aria-hidden="true" />试算 <b>{preview.province.province}</b></span>}
        </span>
      </figcaption>
      <div className="picker-plot" aria-hidden="true" style={{ '--picker-dot-depth': Math.max(laneCount * 9, 18) + 'px' } as CSSProperties}>
        <div className="picker-plot-scale">
          {plotted.map(({ bill, codes, x, lane }) => (
            <span
              key={bill}
              className="picker-bill-dot"
              data-bill={bill}
              data-bill-provinces={codes.join(' ')}
              data-tied={codes.length > 1}
              style={{ left: x + '%', bottom: 4 + lane * 9 }}
              title={`${bill} 元 · ${codes.length} 省`}
            />
          ))}
          {markers.map(({ item, kind }) => {
            const point = item && pointsByCode.get(item.province.code);
            return item && point && (
              <span
                key={kind}
                className="picker-marker"
                data-marker={kind}
                data-province={item.province.code}
                style={{ left: point.x + '%', '--picker-marker-base': 4 + point.lane * 9 + 'px' } as CSSProperties}
              ><i /></span>
            );
          })}
        </div>
      </div>
      {low === high ? (
        <div className="picker-axis picker-axis-tied"><span>{formatYuan(low)} 元（{ranked.length} 省同额）</span></div>
      ) : (
        <div className="picker-axis"><span>{formatYuan(low)} 元</span><span>{formatYuan(high)} 元</span></div>
      )}
    </figure>
  );
}
