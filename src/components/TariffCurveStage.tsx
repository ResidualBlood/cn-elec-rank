import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildCurveDataset,
  computeCurveXMax,
  DEFAULT_X_MAX,
  resolveCalloutLayout,
  type ProvinceCurveSeries,
} from '../lib/curve-data';
import {
  formatKwh,
  formatPrice,
  formatProvinceCardName,
  formatProvinceWithRegion,
  formatYuan,
} from '../lib/format';
import {
  calcProvinceBill,
  type CalculationMode,
  type ProvinceTariff,
  type RankedProvinceResult,
} from '../lib/tariff-calc';

interface TariffCurveStageProps {
  provinces: readonly ProvinceTariff[];
  selectedRegions: Readonly<Record<string, string>>;
  selectedResult: RankedProvinceResult;
  ranked: readonly RankedProvinceResult[];
  monthlyKwh: number;
  mode: CalculationMode;
  onChangeKwh: (kwh: number) => void;
  onSelectProvince: (code: string) => void;
}

interface HoverInfo {
  code: string;
  name: string;
  avgPrice: number;
  monthlyBill: number;
  x: number;
  y: number;
}

export function TariffCurveStage({
  provinces,
  selectedRegions,
  selectedResult,
  ranked,
  monthlyKwh,
  mode,
  onChangeKwh,
  onSelectProvince,
}: TariffCurveStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    pointerId: number;
    pointerType: string;
    startX: number;
    startY: number;
    moved: boolean;
    captured: boolean;
    lockedXMax: number;
    curveCode: string | null;
  }>({
    active: false,
    pointerId: -1,
    pointerType: 'mouse',
    startX: 0,
    startY: 0,
    moved: false,
    captured: false,
    lockedXMax: DEFAULT_X_MAX,
    curveCode: null,
  });

  const [containerWidth, setContainerWidth] = useState<number>(1120);
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) {
      return;
    }
    const updateWidth = (): void => {
      const next = Math.round(node.getBoundingClientRect().width);
      if (next > 0) {
        setContainerWidth(next);
      }
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => updateWidth());
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const isCompact = containerWidth < 680;
  const xMax = isDragging
    ? dragStateRef.current.lockedXMax
    : computeCurveXMax(monthlyKwh);

  const curveData = useMemo(
    () => buildCurveDataset(provinces, mode, selectedRegions, xMax, isCompact),
    [provinces, mode, selectedRegions, xMax, isCompact],
  );

  const svgWidth = Math.max(320, containerWidth);
  const svgHeight = isCompact ? 268 : 400;
  const pad = isCompact
    ? { left: 38, right: 16, top: 44, bottom: 44 }
    : { left: 50, right: 158, top: 40, bottom: 48 };
  const plotW = Math.max(120, svgWidth - pad.left - pad.right);
  const plotH = Math.max(120, svgHeight - pad.top - pad.bottom);

  const xScale = (kwh: number): number =>
    pad.left + (Math.max(0, Math.min(curveData.xMax, kwh)) / curveData.xMax) * plotW;

  const yScale = (price: number): number => {
    const span = Math.max(0.05, curveData.yMax - curveData.yMin);
    const clamped = Math.max(curveData.yMin, Math.min(curveData.yMax, price));
    return pad.top + plotH - ((clamped - curveData.yMin) / span) * plotH;
  };

  const buildPath = (seriesItem: ProvinceCurveSeries): string => {
    return seriesItem.points
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${xScale(pt.kwh).toFixed(1)} ${yScale(pt.avgPrice).toFixed(1)}`)
      .join(' ');
  };

  const selectedCode = selectedResult.province.code;
  const selectedSeries =
    curveData.series.find((item) => item.province.code === selectedCode) ?? curveData.series[0];
  const selectedPathD = buildPath(selectedSeries);

  const currentPriceByCode = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of ranked) {
      map.set(item.province.code, item.avgPrice);
    }
    return map;
  }, [ranked]);

  const selectedCurrentAvg = selectedResult.avgPrice;
  const plotLeft = pad.left;
  const plotRight = pad.left + plotW;
  const plotTop = pad.top;
  const plotBottom = pad.top + plotH;

  const washAboveD = `${selectedPathD} L ${plotRight.toFixed(1)} ${plotTop.toFixed(1)} L ${plotLeft.toFixed(1)} ${plotTop.toFixed(1)} Z`;
  const washBelowD = `${selectedPathD} L ${plotRight.toFixed(1)} ${plotBottom.toFixed(1)} L ${plotLeft.toFixed(1)} ${plotBottom.toFixed(1)} Z`;

  const callouts = useMemo(() => {
    if (isCompact) {
      return [];
    }
    const sortedByEnd = [...curveData.series].sort((a, b) => b.endAvgPrice - a.endAvgPrice);
    const highest = sortedByEnd[0];
    const lowest = sortedByEnd[sortedByEnd.length - 1];
    const tibet = curveData.series.find((s) => s.province.code === 'XZ');
    const beijing = curveData.series.find((s) => s.province.code === 'BJ');
    const picks: ProvinceCurveSeries[] = [];
    const seen = new Set<string>();
    const pushPick = (item: ProvinceCurveSeries | undefined): void => {
      if (!item || seen.has(item.province.code)) {
        return;
      }
      seen.add(item.province.code);
      picks.push(item);
    };

    pushPick(highest);
    pushPick(selectedSeries);
    if (mode === 'summer_jul' && tibet) {
      pushPick(tibet);
    } else if (beijing) {
      pushPick(beijing);
    }
    pushPick(lowest);

    return resolveCalloutLayout(
      picks.map((item) => {
        const isSel = item.province.code === selectedCode;
        const isHigh = item.province.code === highest.province.code;
        const isLow = item.province.code === lowest.province.code;
        const tone = isSel ? 'selected' : isHigh ? 'high' : isLow ? 'low' : 'neutral';
        const shortName = formatProvinceCardName(item.province.province, item.region);
        return {
          provinceCode: item.province.code,
          label: `${shortName} ¥${item.endAvgPrice.toFixed(3)}`,
          avgPrice: item.endAvgPrice,
          rawY: yScale(item.endAvgPrice),
          isSelected: isSel,
          tone,
        };
      }),
      plotTop + 8,
      plotBottom - 4,
      19,
    );
  }, [curveData.series, isCompact, mode, plotBottom, plotTop, selectedCode, selectedSeries]);

  const caliperX = xScale(monthlyKwh);
  const caliperY = yScale(selectedCurrentAvg);
  const pillText = `${formatKwh(monthlyKwh)} 度/月`;
  const pillW = Math.max(88, pillText.length * 9 + 28);
  const pillCenterX = Math.max(
    plotLeft + pillW / 2,
    Math.min(plotRight - pillW / 2, caliperX),
  );

  const clientXToKwh = (clientX: number, lockedXMax: number): number => {
    const svg = svgRef.current;
    if (!svg) {
      return monthlyKwh;
    }
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) {
      return monthlyKwh;
    }
    const localX = ((clientX - rect.left) / rect.width) * svgWidth;
    const ratio = Math.max(0, Math.min(1, (localX - plotLeft) / plotW));
    const step = lockedXMax > DEFAULT_X_MAX ? 10 : 5;
    const raw = Math.round((ratio * lockedXMax) / step) * step;
    return Math.max(0, Math.min(lockedXMax, raw));
  };

  const findNearestSeries = (
    clientX: number,
    clientY: number,
  ): ProvinceCurveSeries | null => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    const localX = ((clientX - rect.left) / rect.width) * svgWidth;
    const localY = ((clientY - rect.top) / rect.height) * svgHeight;
    const ratio = Math.max(0, Math.min(1, (localX - plotLeft) / plotW));
    const kwh = ratio * curveData.xMax;
    let nearest: ProvinceCurveSeries | null = null;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const item of curveData.series) {
      const { avgPrice } = calcProvinceBill(item.province, kwh, mode, item.region.id);
      const distance = Math.abs(yScale(avgPrice) - localY);
      if (distance < nearestDistance) {
        nearest = item;
        nearestDistance = distance;
      }
    }
    return nearest;
  };

  const handlePointerDown = (event: React.PointerEvent<SVGSVGElement>): void => {
    if (event.button !== 0 && event.pointerType === 'mouse') {
      return;
    }
    const target = event.target as Element | null;
    const clickedCurveCode = target?.hasAttribute('data-curve-code')
      ? findNearestSeries(event.clientX, event.clientY)?.province.code ?? null
      : null;
    const lockedXMax = computeCurveXMax(monthlyKwh);
    const isMouse = event.pointerType === 'mouse';
    dragStateRef.current = {
      active: true,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      captured: isMouse,
      lockedXMax,
      curveCode: clickedCurveCode,
    };
    setHoverInfo(null);
    if (isMouse) {
      setIsDragging(true);
      event.currentTarget.setPointerCapture(event.pointerId);
      if (!clickedCurveCode) {
        onChangeKwh(clientXToKwh(event.clientX, lockedXMax));
      }
    }
  };

  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>): void => {
    const drag = dragStateRef.current;
    if (!drag.active || drag.pointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved) {
      if (drag.pointerType !== 'mouse') {
        if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) {
          drag.active = false;
          drag.curveCode = null;
          setIsDragging(false);
          return;
        }
        if (Math.abs(dx) > 5 && Math.abs(dx) >= Math.abs(dy)) {
          drag.moved = true;
          drag.captured = true;
          setIsDragging(true);
          event.currentTarget.setPointerCapture(event.pointerId);
        }
      } else if (Math.abs(dx) >= 4) {
        drag.moved = true;
      }
    }
    if (drag.moved) {
      onChangeKwh(clientXToKwh(event.clientX, drag.lockedXMax));
    }
  };

  const handlePointerCancel = (event: React.PointerEvent<SVGSVGElement>): void => {
    const drag = dragStateRef.current;
    if (!drag.active || drag.pointerId !== event.pointerId) {
      return;
    }
    const { captured, pointerId } = drag;
    drag.active = false;
    drag.moved = false;
    drag.captured = false;
    drag.curveCode = null;
    setIsDragging(false);
    if (captured && event.currentTarget.hasPointerCapture(pointerId)) {
      event.currentTarget.releasePointerCapture(pointerId);
    }
  };

  const handlePointerUp = (event: React.PointerEvent<SVGSVGElement>): void => {
    const drag = dragStateRef.current;
    if (!drag.active || drag.pointerId !== event.pointerId) {
      return;
    }
    const { moved, captured, pointerId, curveCode, lockedXMax } = drag;
    drag.active = false;
    drag.moved = false;
    drag.captured = false;
    drag.curveCode = null;
    setIsDragging(false);
    if (captured && event.currentTarget.hasPointerCapture(pointerId)) {
      event.currentTarget.releasePointerCapture(pointerId);
    }
    if (!moved) {
      if (curveCode) {
        onSelectProvince(curveCode);
      } else {
        onChangeKwh(clientXToKwh(event.clientX, lockedXMax));
      }
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<SVGSVGElement>): void => {
    const step = event.shiftKey ? 25 : 5;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault();
      onChangeKwh(Math.max(0, monthlyKwh - step));
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault();
      onChangeKwh(Math.min(2000, monthlyKwh + step));
    } else if (event.key === 'Home') {
      event.preventDefault();
      onChangeKwh(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      onChangeKwh(curveData.xMax);
    }
  };

  const handleCurveHover = (
    hitItem: ProvinceCurveSeries,
    event: React.MouseEvent<SVGPathElement>,
  ): void => {
    if (isDragging || isCompact) {
      return;
    }
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const rect = container.getBoundingClientRect();
    const item = findNearestSeries(event.clientX, event.clientY) ?? hitItem;
    const res = calcProvinceBill(item.province, monthlyKwh, mode, item.region.id);
    setHoverInfo({
      code: item.province.code,
      name: formatProvinceWithRegion(item.province.province, item.region),
      avgPrice: res.avgPrice,
      monthlyBill: res.monthlyBill,
      x: Math.max(96, Math.min(rect.width - 120, event.clientX - rect.left)),
      y: Math.max(44, event.clientY - rect.top - 14),
    });
  };

  return (
    <div className="curve-stage-wrap" ref={containerRef}>
      {isCompact && (
        <div className="curve-mobile-legend">
          <span className="curve-mobile-legend-item">
            <i className="curve-legend-line curve-legend-line-ink" />
            {formatProvinceCardName(selectedResult.province.province, selectedResult.region)}{' '}
            <strong className="tnum">¥{selectedCurrentAvg.toFixed(3)}/度</strong>
          </span>
          <span className="curve-mobile-legend-range tnum">0° – {curveData.xMax}°</span>
        </div>
      )}

      <div className="curve-svg-shell">
        <svg
          ref={svgRef}
          className={`curve-svg${isDragging ? ' curve-svg-dragging' : ''}`}
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          width={svgWidth}
          height={svgHeight}
          role="slider"
          tabIndex={0}
          aria-label="31 省电价折线游标，拖动或按方向键调整月用电量"
          aria-valuemin={0}
          aria-valuemax={curveData.xMax}
          aria-valuenow={monthlyKwh}
          aria-valuetext={`每月 ${formatKwh(monthlyKwh)} 度`}
          data-testid="tariff-curve-svg"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onKeyDown={handleKeyDown}
          onMouseLeave={() => setHoverInfo(null)}
        >
          <defs>
            <linearGradient id="wash-above-grad" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#C84B31" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#C84B31" stopOpacity="0.01" />
            </linearGradient>
            <linearGradient id="wash-below-grad" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#4A6FA5" stopOpacity="0.01" />
              <stop offset="100%" stopColor="#4A6FA5" stopOpacity="0.13" />
            </linearGradient>
          </defs>

          <g aria-hidden="true">
            {curveData.yTicks.map((tick) => {
              const py = yScale(tick);
              return (
                <g key={tick}>
                  <line
                    x1={plotLeft}
                    y1={py}
                    x2={plotRight}
                    y2={py}
                    stroke="#E5E1D8"
                    strokeWidth="1"
                  />
                  <text
                    x={plotLeft - 8}
                    y={py + 4}
                    textAnchor="end"
                    fill="#6B675E"
                    fontSize={isCompact ? '10' : '11'}
                    className="curve-axis-text"
                  >
                    {tick.toFixed(2)}
                  </text>
                </g>
              );
            })}

            {curveData.xTicks.map((tick) => {
              const px = xScale(tick);
              return (
                <g key={tick}>
                  <line
                    x1={px}
                    y1={plotTop}
                    x2={px}
                    y2={plotBottom}
                    stroke="#E5E1D8"
                    strokeWidth="0.7"
                    strokeDasharray="2 3"
                  />
                  <text
                    x={px}
                    y={plotBottom + 22}
                    textAnchor={
                      tick === 0 ? 'start' : tick === curveData.xMax ? 'end' : 'middle'
                    }
                    fill="#6B675E"
                    fontSize={isCompact ? '10' : '11'}
                    className="curve-axis-text"
                  >
                    {tick}°
                  </text>
                </g>
              );
            })}

            {!isCompact && (
              <text
                x={plotLeft}
                y={plotTop - 14}
                fill="#8A857B"
                fontSize="11"
                className="curve-axis-unit"
              >
                折合均价（元/度）
              </text>
            )}
          </g>

          <path d={washAboveD} fill="url(#wash-above-grad)" pointerEvents="none" />
          <path d={washBelowD} fill="url(#wash-below-grad)" pointerEvents="none" />

          <g>
            {curveData.series.map((item) => {
              if (item.province.code === selectedCode) {
                return null;
              }
              const avgAtCurrent = currentPriceByCode.get(item.province.code) ?? item.endAvgPrice;
              const isAbove = avgAtCurrent > selectedCurrentAvg + 1e-9;
              const isTibet = item.province.code === 'XZ';
              const isHovered = hoverInfo?.code === item.province.code;
              const stroke = isTibet
                ? '#2A8C82'
                : isAbove
                  ? '#C84B31'
                  : '#4A6FA5';
              const strokeOpacity = isHovered
                ? 0.95
                : isTibet
                  ? mode === 'summer_jul'
                    ? 0.78
                    : 0.52
                  : 0.3;
              const strokeWidth = isHovered ? 2.1 : isTibet && mode === 'summer_jul' ? 1.8 : 1.25;
              const d = buildPath(item);

              return (
                <g key={item.province.code}>
                  <path
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeOpacity={strokeOpacity}
                    strokeWidth={strokeWidth}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    pointerEvents="none"
                  />
                  <path
                    d={d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={isCompact ? 8 : 10}
                    data-curve-code={item.province.code}
                    className="curve-hit-path"
                    onMouseMove={(event) => handleCurveHover(item, event)}
                    onMouseLeave={() => setHoverInfo(null)}
                  />
                </g>
              );
            })}
          </g>

          <path
            d={selectedPathD}
            fill="none"
            stroke="#1C1B18"
            strokeWidth={isCompact ? 2.4 : 2.7}
            strokeLinecap="round"
            strokeLinejoin="round"
            pointerEvents="none"
            data-testid="selected-province-curve"
          />

          {callouts.length > 0 && (
            <g pointerEvents="none">
              {callouts.map((item) => {
                const fill =
                  item.tone === 'selected'
                    ? '#1C1B18'
                    : item.tone === 'high'
                      ? '#C84B31'
                      : item.tone === 'low'
                        ? '#2A8C82'
                        : '#6B675E';
                return (
                  <g key={item.provinceCode}>
                    {Math.abs(item.y - item.rawY) > 2 && (
                      <line
                        x1={plotRight + 2}
                        y1={item.rawY}
                        x2={plotRight + 9}
                        y2={item.y}
                        stroke={fill}
                        strokeOpacity="0.45"
                        strokeWidth="1"
                      />
                    )}
                    <text
                      x={plotRight + 12}
                      y={item.y + 4}
                      fill={fill}
                      fontSize="11.5"
                      fontWeight={item.isSelected ? '600' : '400'}
                      className="curve-callout-text"
                    >
                      {item.label}/度
                    </text>
                  </g>
                );
              })}
            </g>
          )}

          <g className="caliper-group" data-testid="caliper-handle" pointerEvents="none">
            <line
              x1={caliperX}
              y1={plotTop - 10}
              x2={caliperX}
              y2={plotBottom}
              stroke="#1C1B18"
              strokeWidth="1.2"
              strokeDasharray="3 3"
            />
            <circle
              cx={caliperX}
              cy={caliperY}
              r={isCompact ? 4.8 : 5.5}
              fill="#C84B31"
              stroke="#F7F5F0"
              strokeWidth="2.2"
            />
            <g transform={`translate(${caliperX}, ${plotBottom})`}>
              <circle cx="0" cy="0" r={isCompact ? 12 : 14} fill="#1C1B18" />
              <text
                x="0"
                y="4"
                textAnchor="middle"
                fill="#FDFBF7"
                fontSize={isCompact ? '10' : '11'}
                className="curve-axis-text"
              >
                ‹ ›
              </text>
            </g>
            <g transform={`translate(${pillCenterX}, ${plotTop - 22})`}>
              <rect
                x={-pillW / 2}
                y="-12"
                width={pillW}
                height="24"
                rx="12"
                fill="#1C1B18"
              />
              <text
                x="0"
                y="4"
                textAnchor="middle"
                fill="#FDFBF7"
                fontSize="11"
                className="curve-axis-text"
                data-testid="caliper-pill-text"
              >
                {pillText}
              </text>
            </g>
          </g>
        </svg>

        {hoverInfo && !isDragging && (
          <div
            className="curve-hover-tooltip"
            style={{ left: `${hoverInfo.x}px`, top: `${hoverInfo.y}px` }}
          >
            <strong>{hoverInfo.name}</strong>
            <span className="tnum">
              {formatPrice(hoverInfo.avgPrice)} 元/度 · ¥{formatYuan(hoverInfo.monthlyBill)}/月
            </span>
          </div>
        )}
      </div>

      <p className="curve-stage-hint">
        左右拖动游标卡尺，观察 31 省在哪个度数反超 · 点击任意折线可切换省份
      </p>
    </div>
  );
}
