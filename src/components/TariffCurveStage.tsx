import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  buildCurveDataset,
  computeCurveEnvelope,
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

const DIAL_ANGLES = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];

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
  const uid = useId().replace(/:/g, '');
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
    startedOnKnob: boolean;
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
    startedOnKnob: false,
  });

  const [containerWidth, setContainerWidth] = useState<number>(1440);
  const [viewportHeight, setViewportHeight] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 900,
  );
  const [titleBounds, setTitleBounds] = useState<{ bottom: number; right: number }>({
    bottom: 0,
    right: 0,
  });
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isNearCaliper, setIsNearCaliper] = useState<boolean>(false);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) {
      return;
    }
    const updateLayoutMetrics = (): void => {
      const containerRect = node.getBoundingClientRect();
      const next = Math.round(containerRect.width);
      if (next > 0) {
        setContainerWidth(next);
      }
      if (typeof window !== 'undefined' && window.innerHeight > 0) {
        setViewportHeight(window.innerHeight);
      }
      const headEl = node.parentElement?.querySelector('.hero-editorial-head');
      if (headEl && next >= 1080) {
        const headRect = headEl.getBoundingClientRect();
        const relBottom = Math.max(0, Math.ceil(headRect.bottom - containerRect.top));
        const relRight = Math.max(0, Math.ceil(headRect.right - containerRect.left));
        setTitleBounds((prev) =>
          prev.bottom === relBottom && prev.right === relRight
            ? prev
            : { bottom: relBottom, right: relRight },
        );
      } else {
        setTitleBounds((prev) =>
          prev.bottom === 0 && prev.right === 0 ? prev : { bottom: 0, right: 0 },
        );
      }
    };
    updateLayoutMetrics();
    window.addEventListener('resize', updateLayoutMetrics);
    if (typeof document !== 'undefined' && 'fonts' in document) {
      document.fonts.ready.then(() => updateLayoutMetrics()).catch(() => undefined);
    }
    if (typeof ResizeObserver === 'undefined') {
      return () => window.removeEventListener('resize', updateLayoutMetrics);
    }
    const observer = new ResizeObserver(() => updateLayoutMetrics());
    observer.observe(node);
    const headEl = node.parentElement?.querySelector('.hero-editorial-head');
    if (headEl) {
      observer.observe(headEl);
    }
    return () => {
      window.removeEventListener('resize', updateLayoutMetrics);
      observer.disconnect();
    };
  }, []);

  const isCompact = containerWidth < 680;
  const isWideDesktop = containerWidth >= 1080;
  const xMax = isDragging
    ? dragStateRef.current.lockedXMax
    : computeCurveXMax(monthlyKwh);

  const curveData = useMemo(
    () => buildCurveDataset(provinces, mode, selectedRegions, xMax, isCompact),
    [provinces, mode, selectedRegions, xMax, isCompact],
  );
  const envelope = useMemo(() => computeCurveEnvelope(curveData), [curveData]);

  const svgWidth = Math.max(320, containerWidth);
  const svgHeight = isCompact
    ? 296
    : isWideDesktop
      ? Math.max(500, Math.min(760, Math.round(viewportHeight * 0.6)))
      : 420;

  const basePad = isCompact
    ? { left: 54, right: 24, top: 44, bottom: 42 }
    : isWideDesktop
      ? {
          left: 82,
          right: 202,
          top: containerWidth >= 1560 ? 116 : 108,
          bottom: 46,
        }
      : { left: 76, right: 184, top: 44, bottom: 46 };

  const plotLeft = basePad.left;
  const plotW = Math.max(120, svgWidth - basePad.left - basePad.right);
  const plotRight = plotLeft + plotW;
  const plotBottom = svgHeight - basePad.bottom;

  const fallbackTitleBottom = isWideDesktop ? (containerWidth >= 1560 ? 212 : 194) : 0;
  const fallbackTitleRight = isWideDesktop
    ? Math.min(plotRight - 140, Math.max(660, svgWidth * 0.47))
    : 0;
  const measuredTitleBottom = isWideDesktop
    ? Math.max(fallbackTitleBottom, titleBounds.bottom)
    : 0;
  const measuredTitleRight = isWideDesktop
    ? Math.max(fallbackTitleRight, titleBounds.right)
    : 0;
  const titleClearBottom = isWideDesktop ? measuredTitleBottom + 10 : 0;
  const titleClearRight = isWideDesktop
    ? Math.min(plotRight - 60, measuredTitleRight + 20)
    : 0;

  const plotTop = useMemo(() => {
    if (!isWideDesktop) {
      return basePad.top;
    }
    const safeCurveTop = measuredTitleBottom + 24;
    const span = Math.max(0.05, curveData.yMax - curveData.yMin);
    let maxPriceUnderTitle = Number.NEGATIVE_INFINITY;
    for (const pt of envelope) {
      const px = plotLeft + (Math.max(0, Math.min(curveData.xMax, pt.kwh)) / curveData.xMax) * plotW;
      if (px <= titleClearRight + 12 && pt.upperPrice > maxPriceUnderTitle) {
        maxPriceUnderTitle = pt.upperPrice;
      }
    }
    if (!Number.isFinite(maxPriceUnderTitle)) {
      return basePad.top;
    }
    const ratio = Math.max(0.05, Math.min(1, (maxPriceUnderTitle - curveData.yMin) / span));
    const availableBelowTitle = Math.max(120, plotBottom - safeCurveTop);
    const neededPlotTop = Math.ceil(plotBottom - availableBelowTitle / ratio);
    return Math.max(basePad.top, Math.min(plotBottom - 180, neededPlotTop));
  }, [
    basePad.top,
    curveData.xMax,
    curveData.yMax,
    curveData.yMin,
    envelope,
    isWideDesktop,
    measuredTitleBottom,
    plotBottom,
    plotLeft,
    plotW,
    titleClearRight,
  ]);

  const plotH = Math.max(120, plotBottom - plotTop);

  const xScale = (kwh: number): number =>
    plotLeft + (Math.max(0, Math.min(curveData.xMax, kwh)) / curveData.xMax) * plotW;

  const yScale = (price: number): number => {
    const span = Math.max(0.05, curveData.yMax - curveData.yMin);
    const clamped = Math.max(curveData.yMin, Math.min(curveData.yMax, price));
    return plotTop + plotH - ((clamped - curveData.yMin) / span) * plotH;
  };

  const buildPath = (seriesItem: ProvinceCurveSeries): string =>
    seriesItem.points
      .map(
        (pt, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${xScale(pt.kwh).toFixed(1)} ${yScale(pt.avgPrice).toFixed(1)}`,
      )
      .join(' ');

  const selectedCode = selectedResult.province.code;
  const selectedSeries =
    curveData.series.find((item) => item.province.code === selectedCode) ?? curveData.series[0];
  const pathByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of curveData.series) {
      map.set(item.province.code, buildPath(item));
    }
    return map;
  }, [curveData, svgWidth, svgHeight, plotTop]);
  const selectedPathD = pathByCode.get(selectedSeries.province.code) ?? '';

  const { upperRibbonD, lowerRibbonD, upperEdgeD, lowerEdgeD } = useMemo(() => {
    const upFwd = envelope.map(
      (pt, idx) =>
        `${idx === 0 ? 'M' : 'L'} ${xScale(pt.kwh).toFixed(1)} ${yScale(pt.upperPrice).toFixed(1)}`,
    );
    const lowFwd = envelope.map(
      (pt, idx) =>
        `${idx === 0 ? 'M' : 'L'} ${xScale(pt.kwh).toFixed(1)} ${yScale(pt.lowerPrice).toFixed(1)}`,
    );
    const selFwd = selectedSeries.points.map(
      (pt, idx) =>
        `${idx === 0 ? 'M' : 'L'} ${xScale(pt.kwh).toFixed(1)} ${yScale(pt.avgPrice).toFixed(1)}`,
    );
    const selRev = [...selectedSeries.points]
      .reverse()
      .map((pt) => `L ${xScale(pt.kwh).toFixed(1)} ${yScale(pt.avgPrice).toFixed(1)}`);
    const lowRev = [...envelope]
      .reverse()
      .map((pt) => `L ${xScale(pt.kwh).toFixed(1)} ${yScale(pt.lowerPrice).toFixed(1)}`);

    return {
      upperRibbonD: `${upFwd.join(' ')} ${selRev.join(' ')} Z`,
      lowerRibbonD: `${selFwd.join(' ')} ${lowRev.join(' ')} Z`,
      upperEdgeD: upFwd.join(' '),
      lowerEdgeD: lowFwd.join(' '),
    };
  }, [envelope, selectedSeries, svgWidth, svgHeight, plotTop, curveData.xMax, curveData.yMin, curveData.yMax]);

  const currentPriceByCode = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of ranked) {
      map.set(item.province.code, item.avgPrice);
    }
    return map;
  }, [ranked]);

  const selectedCurrentAvg = selectedResult.avgPrice;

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
      plotTop + 10,
      plotBottom - 4,
      20,
    );
  }, [curveData.series, isCompact, mode, plotBottom, plotTop, selectedCode, selectedSeries, svgHeight]);

  const caliperX = xScale(monthlyKwh);
  const caliperY = yScale(selectedCurrentAvg);
  const knobR = isCompact ? 12.5 : 17;
  const dialOuterR = isCompact ? 18.5 : 28;
  const dialTickInnerR = isCompact ? 16 : 24.5;
  const haloR = isCompact ? 22 : 34;
  const yTickOffsetX = isCompact ? 22 : 42;
  const calloutOffsetX = 46;
  const pillText = `${formatKwh(monthlyKwh)} 度/月`;
  const pillW = Math.max(96, pillText.length * 8.6 + 34);
  const pillH = isCompact ? 24 : 26;
  const pillOffset = isCompact ? 34 : 48;
  const pillBelowY = caliperY + pillOffset;
  const pillAboveY = caliperY - pillOffset;
  const shouldFlipPillAbove = pillBelowY + pillH / 2 > plotBottom - 8;
  const pillY = shouldFlipPillAbove
    ? Math.max(plotTop + pillH / 2 + 4, pillAboveY)
    : pillBelowY;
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

  const isPointOnCaliperKnob = (clientX: number, clientY: number): boolean => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return false;
    }
    const localX = ((clientX - rect.left) / rect.width) * svgWidth;
    const localY = ((clientY - rect.top) / rect.height) * svgHeight;
    return Math.hypot(localX - caliperX, localY - caliperY) <= knobR + 6;
  };

  const handlePointerDown = (event: React.PointerEvent<SVGSVGElement>): void => {
    if (event.button !== 0 && event.pointerType === 'mouse') {
      return;
    }
    const startedOnKnob = isPointOnCaliperKnob(event.clientX, event.clientY);
    const target = event.target as Element | null;
    const clickedCurveCode = startedOnKnob
      ? null
      : target?.hasAttribute('data-curve-code')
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
      startedOnKnob,
    };
    setHoverInfo(null);
    if (isMouse) {
      setIsDragging(true);
      event.currentTarget.setPointerCapture(event.pointerId);
      if (!clickedCurveCode && !startedOnKnob) {
        onChangeKwh(clientXToKwh(event.clientX, lockedXMax));
      }
    }
  };

  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>): void => {
    const drag = dragStateRef.current;
    if (!drag.active || drag.pointerId !== event.pointerId) {
      if (!isCompact && event.pointerType === 'mouse') {
        const rect = svgRef.current?.getBoundingClientRect();
        if (rect && rect.width > 0 && rect.height > 0) {
          const lx = ((event.clientX - rect.left) / rect.width) * svgWidth;
          const ly = ((event.clientY - rect.top) / rect.height) * svgHeight;
          const dist = Math.hypot(lx - caliperX, ly - caliperY);
          setIsNearCaliper(dist <= 36);
        }
      }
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
    drag.startedOnKnob = false;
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
    const { moved, captured, pointerId, curveCode, lockedXMax, startedOnKnob } = drag;
    drag.active = false;
    drag.moved = false;
    drag.captured = false;
    drag.curveCode = null;
    drag.startedOnKnob = false;
    setIsDragging(false);
    if (captured && event.currentTarget.hasPointerCapture(pointerId)) {
      event.currentTarget.releasePointerCapture(pointerId);
    }
    if (!moved) {
      if (startedOnKnob) {
        return;
      }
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

  const warmGradId = `env-warm-${uid}`;
  const coolGradId = `env-cool-${uid}`;
  const warmStippleId = `stipple-warm-${uid}`;
  const coolStippleId = `stipple-cool-${uid}`;
  const revealClipId = `curve-reveal-${uid}`;
  const haloGradId = `caliper-halo-${uid}`;
  const knobShadowId = `caliper-shadow-${uid}`;
  const pillShadowId = `pill-shadow-${uid}`;

  const topAxisY = yScale(curveData.yTicks[curveData.yTicks.length - 1]);
  const firstClearYTick = curveData.yTicks
    .slice()
    .reverse()
    .find((tick) => yScale(tick) >= titleClearBottom);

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
          onMouseLeave={() => {
            setHoverInfo(null);
            setIsNearCaliper(false);
          }}
        >
          <defs>
            <linearGradient id={warmGradId} x1="0" x2="0.08" y1="0" y2="1">
              <stop offset="0%" stopColor="#F59E42" stopOpacity="0.52" />
              <stop offset="48%" stopColor="#E86343" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#F2A088" stopOpacity="0.12" />
            </linearGradient>

            <linearGradient id={coolGradId} x1="0" x2="0.06" y1="0" y2="1">
              <stop offset="0%" stopColor="#5C73CC" stopOpacity="0.16" />
              <stop offset="50%" stopColor="#4B63BF" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#3D52A8" stopOpacity="0.48" />
            </linearGradient>

            <pattern
              id={warmStippleId}
              width="12"
              height="12"
              patternUnits="userSpaceOnUse"
            >
              <circle cx="3" cy="3.5" r="0.85" fill="#D84D30" fillOpacity="0.17" />
              <circle cx="9" cy="8.5" r="0.7" fill="#F59E42" fillOpacity="0.22" />
            </pattern>

            <pattern
              id={coolStippleId}
              width="12"
              height="12"
              patternUnits="userSpaceOnUse"
            >
              <circle cx="3.5" cy="3" r="0.8" fill="#3D52A8" fillOpacity="0.16" />
              <circle cx="9.5" cy="9" r="0.7" fill="#5C73CC" fillOpacity="0.17" />
            </pattern>

            <clipPath id={revealClipId}>
              <rect
                x={plotLeft - 6}
                y={0}
                width={plotW + 14}
                height={svgHeight}
                className="curve-reveal-rect"
              />
            </clipPath>

            <radialGradient id={haloGradId} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#FDFBF7" stopOpacity="0.92" />
              <stop offset="52%" stopColor="#F59E42" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#E86343" stopOpacity="0" />
            </radialGradient>

            <filter id={knobShadowId} x="-50%" y="-50%" width="200%" height="200%">
              <feDropShadow dx="0" dy="3" stdDeviation="4" floodColor="#181714" floodOpacity="0.16" />
            </filter>

            <filter id={pillShadowId} x="-30%" y="-40%" width="160%" height="200%">
              <feDropShadow dx="0" dy="2" stdDeviation="3.5" floodColor="#181714" floodOpacity="0.12" />
            </filter>
          </defs>

          <g aria-hidden="true">
            {curveData.yTicks.map((tick) => {
              const py = yScale(tick);
              const blockedByTitle = isWideDesktop && py < titleClearBottom;
              const lineX1 = blockedByTitle ? titleClearRight : plotLeft;
              return (
                <g key={tick}>
                  <line
                    x1={lineX1}
                    y1={py}
                    x2={plotRight}
                    y2={py}
                    stroke="#DCD6C8"
                    strokeOpacity={blockedByTitle ? '0.55' : '0.68'}
                    strokeWidth="0.9"
                    strokeDasharray={tick === curveData.yTicks[0] ? undefined : '2 4'}
                  />
                  {!blockedByTitle && (
                    <text
                      x={plotLeft - yTickOffsetX}
                      y={py + 4}
                      textAnchor="end"
                      fill="#7A756A"
                      fontSize={isCompact ? '10' : '11'}
                      className="curve-axis-text"
                    >
                      {tick.toFixed(2)}
                    </text>
                  )}
                </g>
              );
            })}

            {curveData.xTicks.map((tick) => {
              const px = xScale(tick);
              const lineY1 =
                isWideDesktop && px < titleClearRight
                  ? Math.max(plotTop, titleClearBottom + 4)
                  : plotTop;
              return (
                <g key={tick}>
                  <line
                    x1={px}
                    y1={lineY1}
                    x2={px}
                    y2={plotBottom}
                    stroke="#DCD6C8"
                    strokeOpacity="0.62"
                    strokeWidth="0.75"
                    strokeDasharray="2 4"
                  />
                  <text
                    x={px}
                    y={plotBottom + 24}
                    textAnchor={
                      tick === 0 ? 'start' : tick === curveData.xMax ? 'end' : 'middle'
                    }
                    fill="#6E695F"
                    fontSize={isCompact ? '10' : '11.5'}
                    className="curve-axis-text"
                  >
                    {tick}°
                  </text>
                </g>
              );
            })}

            {!isCompact && (
              <text
                x={isWideDesktop ? plotRight : plotLeft}
                y={
                  isWideDesktop
                    ? topAxisY - 12
                    : firstClearYTick !== undefined
                      ? plotTop - 14
                      : plotTop - 14
                }
                textAnchor={isWideDesktop ? 'end' : 'start'}
                fill="#8A857B"
                fontSize="11"
                className="curve-axis-unit"
              >
                折合均价（元/度）
              </text>
            )}
          </g>

          <g className="curve-envelopes-layer" pointerEvents="none" clipPath={`url(#${revealClipId})`}>
            <path d={upperRibbonD} fill={`url(#${warmGradId})`} />
            <path d={upperRibbonD} fill={`url(#${warmStippleId})`} />

            <path d={lowerRibbonD} fill={`url(#${coolGradId})`} />
            <path d={lowerRibbonD} fill={`url(#${coolStippleId})`} />

            <path
              d={upperEdgeD}
              fill="none"
              stroke="#E86343"
              strokeOpacity="0.52"
              strokeWidth="1.2"
            />
            <path
              d={lowerEdgeD}
              fill="none"
              stroke="#4B63BF"
              strokeOpacity="0.46"
              strokeWidth="1.15"
            />
          </g>

          <g clipPath={`url(#${revealClipId})`} pointerEvents="none">
            {curveData.series.map((item) => {
              if (item.province.code === selectedCode) {
                return null;
              }
              const avgAtCurrent = currentPriceByCode.get(item.province.code) ?? item.endAvgPrice;
              const diff = avgAtCurrent - selectedCurrentAvg;
              const isAbove = diff > 1e-9;
              const isTibet = item.province.code === 'XZ';
              const isXinjiang = item.province.code === 'XJ';
              const isSpecial = isTibet || isXinjiang;
              const isHovered = hoverInfo?.code === item.province.code;
              const stroke = isSpecial
                ? '#1B8E82'
                : isAbove
                  ? diff > 0.06
                    ? '#D84D30'
                    : '#E06B47'
                  : diff < -0.06
                    ? '#4D64B8'
                    : '#5F74C4';
              const strokeOpacity = isHovered
                ? 0.98
                : isTibet
                  ? mode === 'summer_jul'
                    ? 0.92
                    : 0.78
                  : isXinjiang
                    ? 0.78
                    : isAbove
                      ? diff > 0.08
                        ? 0.7
                        : 0.56
                      : diff < -0.08
                        ? 0.58
                        : 0.46;
              const strokeWidth = isHovered
                ? 2.3
                : isTibet && mode === 'summer_jul'
                  ? 2.0
                  : isSpecial
                    ? 1.5
                    : isAbove
                      ? 1.25
                      : 1.15;
              const d = pathByCode.get(item.province.code) ?? '';

              return (
                <path
                  key={item.province.code}
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeOpacity={strokeOpacity}
                  strokeWidth={strokeWidth}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              );
            })}

            <path
              d={selectedPathD}
              fill="none"
              stroke="#F7F5F0"
              strokeOpacity="0.78"
              strokeWidth={isCompact ? 4.6 : 5.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d={selectedPathD}
              fill="none"
              stroke="#181714"
              strokeWidth={isCompact ? 2.6 : 3.0}
              strokeLinecap="round"
              strokeLinejoin="round"
              data-testid="selected-province-curve"
            />
          </g>

          <g>
            {curveData.series.map((item) => {
              if (item.province.code === selectedCode) {
                return null;
              }
              return (
                <path
                  key={item.province.code}
                  d={pathByCode.get(item.province.code) ?? ''}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={isCompact ? 8 : 10}
                  data-curve-code={item.province.code}
                  className="curve-hit-path"
                  onMouseMove={(event) => handleCurveHover(item, event)}
                  onMouseLeave={() => setHoverInfo(null)}
                />
              );
            })}
          </g>

          {callouts.length > 0 && (
            <g pointerEvents="none">
              {callouts.map((item) => {
                const fill =
                  item.tone === 'selected'
                    ? '#181714'
                    : item.tone === 'high'
                      ? '#C84B31'
                      : item.tone === 'low'
                        ? '#1E8A7E'
                        : '#5E5A51';
                return (
                  <g key={item.provinceCode}>
                    {Math.abs(item.y - item.rawY) > 2 && (
                      <line
                        x1={plotRight + 4}
                        y1={item.rawY}
                        x2={plotRight + calloutOffsetX - 5}
                        y2={item.y}
                        stroke={fill}
                        strokeOpacity="0.4"
                        strokeWidth="1"
                      />
                    )}
                    <text
                      x={plotRight + calloutOffsetX}
                      y={item.y + 4}
                      fill={fill}
                      fontSize="12"
                      fontWeight={item.isSelected ? '700' : '500'}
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
              y1={isWideDesktop && caliperX < titleClearRight ? Math.max(plotTop, titleClearBottom + 4) : plotTop}
              x2={caliperX}
              y2={plotBottom}
              stroke="#181714"
              strokeOpacity="0.58"
              strokeWidth="1.05"
              strokeDasharray="3 3"
            />
            <line
              x1={plotLeft}
              y1={caliperY}
              x2={plotRight}
              y2={caliperY}
              stroke="#181714"
              strokeOpacity="0.22"
              strokeWidth="0.95"
              strokeDasharray="2 4"
            />

            <g
              transform={`translate(${caliperX}, ${caliperY})`}
              className={`caliper-dial-node${isDragging ? ' caliper-dial-node-dragging' : ''}${isDragging || isNearCaliper ? ' caliper-dial-node-active' : ''}`}
            >
              <circle
                cx="0"
                cy="0"
                r={haloR}
                fill={`url(#${haloGradId})`}
                className="caliper-breathe-halo"
              />
              <circle
                cx="0"
                cy="0"
                r={dialOuterR + 2}
                fill="none"
                stroke="#E86343"
                strokeWidth="1.25"
                className="caliper-breathe-ring"
              />
              <g className="caliper-dial-orbit">
                <circle
                  cx="0"
                  cy="0"
                  r={dialOuterR}
                  fill="none"
                  stroke="#181714"
                  strokeOpacity={isDragging ? '0.42' : '0.26'}
                  strokeWidth={isDragging ? '1.2' : '0.95'}
                />
                {DIAL_ANGLES.map((deg) => {
                  const rad = (deg * Math.PI) / 180;
                  const x1 = Math.cos(rad) * dialTickInnerR;
                  const y1 = Math.sin(rad) * dialTickInnerR;
                  const x2 = Math.cos(rad) * dialOuterR;
                  const y2 = Math.sin(rad) * dialOuterR;
                  const isCardinal = deg % 90 === 0;
                  return (
                    <line
                      key={deg}
                      x1={x1.toFixed(1)}
                      y1={y1.toFixed(1)}
                      x2={x2.toFixed(1)}
                      y2={y2.toFixed(1)}
                      stroke={isDragging && isCardinal ? '#C84B31' : '#181714'}
                      strokeOpacity={isCardinal ? '0.52' : '0.26'}
                      strokeWidth={isCardinal ? '1.2' : '0.85'}
                    />
                  );
                })}
              </g>

              <circle
                cx="0"
                cy="0"
                r={knobR}
                fill="#FFFFFF"
                stroke={isDragging ? '#C84B31' : '#181714'}
                strokeWidth={isDragging ? '2.4' : '2.1'}
                filter={`url(#${knobShadowId})`}
              />
              <circle
                cx="0"
                cy="0"
                r={knobR - 3.5}
                fill="none"
                stroke={isDragging ? '#F2A088' : '#E4DFD4'}
                strokeWidth="0.9"
              />
              <circle
                cx="0"
                cy={-knobR}
                r="2.5"
                fill="#C84B31"
              />
              <text
                x="0"
                y="4"
                textAnchor="middle"
                fill={isDragging ? '#C84B31' : '#181714'}
                fontSize={isCompact ? '10.5' : '12'}
                fontWeight="600"
                className="curve-axis-text caliper-arrows-hint"
              >
                ‹ ›
              </text>
            </g>

            <g transform={`translate(${pillCenterX}, ${pillY})`}>
              <rect
                x={-pillW / 2}
                y={-pillH / 2}
                width={pillW}
                height={pillH}
                rx={pillH / 2}
                fill="#FFFFFF"
                stroke="#D4CEC2"
                strokeWidth="1"
                filter={`url(#${pillShadowId})`}
              />
              <circle
                cx={-pillW / 2 + 12}
                cy="0"
                r="2.6"
                fill="#C84B31"
              />
              <text
                x="4"
                y="4"
                textAnchor="middle"
                fill="#181714"
                fontSize={isCompact ? '10.5' : '11.5'}
                fontWeight="600"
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
        左右拖动电表游标，看 31 省在哪个度数反超 · 点击任意折线切换省份
      </p>
    </div>
  );
}
