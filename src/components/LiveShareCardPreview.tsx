import { useId, useMemo } from 'react';
import {
  buildCurveDataset,
  computeCurveEnvelope,
  computeCurveXMax,
} from '../lib/curve-data';
import {
  formatKwh,
  formatPrice,
  formatProvinceCardName,
  formatYuan,
  getModeLabel,
} from '../lib/format';
import type {
  CalculationMode,
  ProvinceTariff,
  RankedProvinceResult,
} from '../lib/tariff-calc';

interface LiveShareCardPreviewProps {
  provinces: readonly ProvinceTariff[];
  selectedRegions: Readonly<Record<string, string>>;
  selected: RankedProvinceResult;
  topProvince: RankedProvinceResult;
  bottomProvince: RankedProvinceResult;
  monthlyKwh: number;
  mode: CalculationMode;
  onOpenShareCard: () => void;
}

export function LiveShareCardPreview({
  provinces,
  selectedRegions,
  selected,
  topProvince,
  bottomProvince,
  monthlyKwh,
  mode,
  onOpenShareCard,
}: LiveShareCardPreviewProps) {
  const uid = useId().replace(/:/g, '');
  const isAllTied = Math.abs(topProvince.monthlyBill - bottomProvince.monthlyBill) < 1e-9;
  const xMax = computeCurveXMax(monthlyKwh);

  const curveData = useMemo(
    () => buildCurveDataset(provinces, mode, selectedRegions, xMax, true),
    [provinces, mode, selectedRegions, xMax],
  );
  const envelope = useMemo(() => computeCurveEnvelope(curveData), [curveData]);

  const w = 360;
  const h = 118;
  const pad = { left: 8, right: 8, top: 10, bottom: 10 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const mx = (kwh: number): number =>
    pad.left + (Math.max(0, Math.min(curveData.xMax, kwh)) / curveData.xMax) * plotW;

  const my = (price: number): number => {
    const span = Math.max(0.05, curveData.yMax - curveData.yMin);
    const clamped = Math.max(curveData.yMin, Math.min(curveData.yMax, price));
    return pad.top + plotH - ((clamped - curveData.yMin) / span) * plotH;
  };

  const selectedCode = selected.province.code;
  const selectedSeries =
    curveData.series.find((s) => s.province.code === selectedCode) ?? curveData.series[0];
  const selectedPathD = selectedSeries.points
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${mx(pt.kwh).toFixed(1)} ${my(pt.avgPrice).toFixed(1)}`)
    .join(' ');

  const upperRibbonD = useMemo(() => {
    const topPts = envelope.map(
      (pt, idx) => `${idx === 0 ? 'M' : 'L'} ${mx(pt.kwh).toFixed(1)} ${my(pt.upperPrice).toFixed(1)}`,
    );
    const backSel = [...selectedSeries.points]
      .reverse()
      .map((pt) => `L ${mx(pt.kwh).toFixed(1)} ${my(pt.avgPrice).toFixed(1)}`);
    return `${topPts.join(' ')} ${backSel.join(' ')} Z`;
  }, [envelope, selectedSeries, curveData.xMax, curveData.yMin, curveData.yMax]);

  const lowerRibbonD = useMemo(() => {
    const selPts = selectedSeries.points.map(
      (pt, idx) => `${idx === 0 ? 'M' : 'L'} ${mx(pt.kwh).toFixed(1)} ${my(pt.avgPrice).toFixed(1)}`,
    );
    const backLow = [...envelope]
      .reverse()
      .map((pt) => `L ${mx(pt.kwh).toFixed(1)} ${my(pt.lowerPrice).toFixed(1)}`);
    return `${selPts.join(' ')} ${backLow.join(' ')} Z`;
  }, [envelope, selectedSeries, curveData.xMax, curveData.yMin, curveData.yMax]);

  const cx = mx(monthlyKwh);
  const cy = my(selected.avgPrice);

  const provCardName = formatProvinceCardName(selected.province.province, selected.region);
  const topCardName = formatProvinceCardName(topProvince.province.province, topProvince.region);
  const bottomCardName = formatProvinceCardName(
    bottomProvince.province.province,
    bottomProvince.region,
  );
  const diffTop = topProvince.monthlyBill - selected.monthlyBill;
  const diffBottom = selected.monthlyBill - bottomProvince.monthlyBill;

  const cardHeadline = isAllTied
    ? `${provCardName}每月 ${formatKwh(monthlyKwh)} 度电，31 省并列`
    : `${provCardName}每月 ${formatKwh(monthlyKwh)} 度电，排全国第 ${selected.rank} 贵`;

  let compareSummary: string;
  if (isAllTied) {
    compareSummary = `31 省同为 ¥${formatYuan(selected.monthlyBill)}，暂无排名差异`;
  } else if (selected.province.code === topProvince.province.code) {
    compareSummary = `同电量全国最贵 · 比最省的${bottomCardName}多 ¥${formatYuan(diffBottom)}`;
  } else if (selected.province.code === bottomProvince.province.code) {
    compareSummary = `同电量全国最省 · 比最贵的${topCardName}省 ¥${formatYuan(diffTop)}`;
  } else {
    compareSummary = `比最贵的${topCardName}少 ¥${formatYuan(diffTop)} · 比最省的${bottomCardName}多 ¥${formatYuan(diffBottom)}`;
  }

  const activeSegs = selected.breakdown.filter((seg) => seg.kwh > 1e-6);
  let breakdownSummary: string;
  if (monthlyKwh === 0) {
    breakdownSummary = `首档起步价 ${formatPrice(selected.avgPrice)} 元/度 · 尚未产生电费`;
  } else if (selected.province.billingCycle === 'flat') {
    breakdownSummary = `无阶梯一口价 ${formatKwh(monthlyKwh)}° × ${formatPrice(selected.avgPrice)} 元/度`;
  } else if (activeSegs.length <= 3) {
    breakdownSummary = activeSegs
      .map((seg) => `${seg.label} ${formatKwh(seg.kwh)}° (¥${formatYuan(seg.cost)})`)
      .join(' + ');
  } else {
    breakdownSummary = `含 ${activeSegs.length} 个分季阶梯段 · 均价 ${formatPrice(selected.avgPrice)} 元/度`;
  }

  const warmGradId = `mini-warm-${uid}`;
  const coolGradId = `mini-cool-${uid}`;

  return (
    <button
      type="button"
      className="live-card-preview"
      data-testid="live-share-card-preview"
      onClick={onOpenShareCard}
      aria-label={`预览并保存${provCardName}高清分享卡片`}
    >
      <div className="live-card-top-rule" aria-hidden="true" />

      <div className="live-card-header">
        <span className="live-card-brand">中国 31 省电价观察</span>
        <span className="live-card-mode-pill">{getModeLabel(mode)}</span>
      </div>

      <h3 className="live-card-title" data-testid="live-card-title">
        {cardHeadline}
      </h3>

      <div className="live-card-bill tnum" data-testid="live-card-bill">
        <span>¥{formatYuan(selected.monthlyBill)}</span>
        <span className="live-card-bill-unit">/ 月</span>
      </div>

      <div className="live-card-chart-wrap" aria-hidden="true">
        <svg className="live-card-svg" viewBox={`0 0 ${w} ${h}`}>
          <defs>
            <linearGradient id={warmGradId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#F59E42" stopOpacity="0.50" />
              <stop offset="50%" stopColor="#E86343" stopOpacity="0.32" />
              <stop offset="100%" stopColor="#F2A088" stopOpacity="0.10" />
            </linearGradient>
            <linearGradient id={coolGradId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#5C73CC" stopOpacity="0.15" />
              <stop offset="52%" stopColor="#4B63BF" stopOpacity="0.32" />
              <stop offset="100%" stopColor="#3D52A8" stopOpacity="0.46" />
            </linearGradient>
          </defs>

          <path d={upperRibbonD} fill={`url(#${warmGradId})`} />
          <path d={lowerRibbonD} fill={`url(#${coolGradId})`} />

          <g>
            {curveData.series.map((item) => {
              if (item.province.code === selectedCode) {
                return null;
              }
              const d = item.points
                .map(
                  (pt, idx) =>
                    `${idx === 0 ? 'M' : 'L'} ${mx(pt.kwh).toFixed(1)} ${my(pt.avgPrice).toFixed(1)}`,
                )
                .join(' ');
              const isSpecial = item.province.code === 'XZ' || item.province.code === 'XJ';
              const isAbove = item.endAvgPrice > selectedSeries.endAvgPrice + 1e-9;
              return (
                <path
                  key={item.province.code}
                  d={d}
                  fill="none"
                  stroke={isSpecial ? '#1B8E82' : isAbove ? '#D84D30' : '#4D64B8'}
                  strokeWidth={isSpecial ? 1.2 : 0.9}
                  strokeOpacity={isSpecial ? 0.8 : isAbove ? 0.6 : 0.5}
                  strokeLinejoin="round"
                />
              );
            })}
          </g>
          <path
            d={selectedPathD}
            fill="none"
            stroke="#181714"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <line
            x1={cx}
            y1={pad.top - 2}
            x2={cx}
            y2={pad.top + plotH + 2}
            stroke="#181714"
            strokeOpacity="0.45"
            strokeWidth="1"
            strokeDasharray="2.5 2.5"
          />
          <circle
            cx={cx}
            cy={cy}
            r="9"
            fill="none"
            stroke="#181714"
            strokeOpacity="0.24"
            strokeWidth="0.9"
          />
          <circle cx={cx} cy={cy} r="4.2" fill="#FDFBF7" stroke="#181714" strokeWidth="1.8" />
          <circle cx={cx} cy={cy} r="1.7" fill="#C84B31" />
        </svg>
      </div>

      <div className="live-card-summary tnum">
        <p>
          折合每度 <strong>{formatPrice(selected.avgPrice)}</strong> 元 · 边际电价{' '}
          <strong>{formatPrice(selected.marginalPrice)}</strong> 元/度
        </p>
        <p>{compareSummary}</p>
        <p>{breakdownSummary}</p>
      </div>

      <div className="live-card-footer">
        <span>数据核验自 31 省发改委/电网官方文件</span>
        <span className="tnum">2026-12</span>
      </div>
    </button>
  );
}
