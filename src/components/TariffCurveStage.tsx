import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  buildCurveDataset,
  computeCurveXMax,
  computeProvinceCrossovers,
  DEFAULT_X_MAX,
  type CurveDataset,
  type ProvinceCurveSeries,
} from '../lib/curve-data';
import {
  CURVE_REVEAL_MS,
  FOCUS_REVEAL_DELAY_MS,
  FOCUS_REVEAL_MS,
  INTRO_REPLAY_END_MS,
  type CurveIntro,
} from '../lib/curve-intro';
import { curvePointerIntent } from '../lib/curve-pointer';
import {
  formatKwh,
  formatPrice,
  formatProvinceWithRegion,
  formatYuan,
  getModeLabel,
} from '../lib/format';
import { isPaperPressEvent, reserveCurvePress } from '../lib/paper-press';
import {
  calcProvinceBill,
  type CalculationMode,
  type ProvinceTariff,
  type RankedProvinceResult,
} from '../lib/tariff-calc';
import { prefersReducedMotion } from '../lib/useScrollReveal';
import { layoutCurveAxisLabels } from './curve-axis-labels';
import { buildCurveEndLabels, drawCurveEndLabels, type CurveEndLabelHit } from './curve-end-labels';
import { drawMeter, drawMeterCue } from './curve-meter';

interface TariffCurveStageProps {
  intro: CurveIntro;
  demo: boolean;
  provinces: readonly ProvinceTariff[];
  selectedRegions: Readonly<Record<string, string>>;
  selectedResult: RankedProvinceResult;
  compareResult: RankedProvinceResult | null;
  monthlyKwh: number;
  compactTitle: boolean;
  mode: CalculationMode;
  onChangeKwh: (kwh: number) => void;
  onSelectProvince: (code: string) => void;
  onDraggingChange?: (dragging: boolean) => void;
}

interface HoverPoint {
  name: string;
  kwh: number;
  avgPrice: number;
  deltaPrice: number;
  x: number;
  y: number;
  below: boolean;
}

interface HoverInfo {
  code: string;
  point: HoverPoint | null;
}

interface LayoutGeometry {
  width: number;
  height: number;
  isCompact: boolean;
  isWideDesktop: boolean;
  plotLeft: number;
  plotRight: number;
  plotW: number;
  plotTop: number;
  plotBottom: number;
  safeTop: number;
  safeBottom: number;
  horizonY: number;
  titleClearBottom: number;
  titleClearRight: number;
  knobR: number;
  dialOuterR: number;
  dialTickInnerR: number;
  haloR: number;
}

interface CurveAnimState {
  sampleKwhs: number[];
  prices: Map<string, Float64Array>;
  velocities: Map<string, Float64Array>;
  anchorPrice: number;
  horizonY: number;
  pxPerYuan: number;
  pxPerYuanVelocity: number;
  revealStartTime: number | null;
  revealProgress: number;
  dialAngle: number;
  pulsePhase: number;
  frameCount: number;
  initialized: boolean;
}

const SPRING_STIFFNESS = 185;
const SPRING_DAMPING = 22;
const SANS_FONT =
  '"Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
const MONO_FONT =
  '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

function revealFraction(elapsed: number, duration: number): number {
  const progress = Math.max(0, Math.min(1, elapsed / duration));
  return progress * progress * (3 - 2 * progress);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createStipplePattern(
  ctx: CanvasRenderingContext2D,
  colors: readonly string[],
  seed: number,
): CanvasPattern | null {
  const tile = document.createElement('canvas');
  const size = 56;
  tile.width = size;
  tile.height = size;
  const tctx = tile.getContext('2d');
  if (!tctx) {
    return null;
  }
  const rand = mulberry32(seed);
  for (let i = 0; i < 92; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.55 + rand() * 0.72;
    tctx.fillStyle = colors[i % colors.length];
    tctx.globalAlpha = 0.14 + rand() * 0.14;
    tctx.beginPath();
    tctx.arc(x, y, r, 0, Math.PI * 2);
    tctx.fill();
  }
  tctx.globalAlpha = 1;
  return ctx.createPattern(tile, 'repeat');
}

function createMeterLight(): HTMLCanvasElement | null {
  const tile = document.createElement('canvas');
  tile.width = 192;
  tile.height = 160;
  const ctx = tile.getContext('2d');
  if (!ctx) {
    return null;
  }

  const rand = mulberry32(83971);
  const pixels = ctx.createImageData(tile.width, tile.height);
  for (let y = 0; y < tile.height; y += 1) {
    const v = 2 * y / (tile.height - 1) - 1;
    for (let x = 0; x < tile.width; x += 1) {
      const u = 2 * x / (tile.width - 1) - 1;
      const edge = Math.sqrt(Math.max(0, 1 - u * u) * Math.max(0, 1 - v * v));
      const amber = Math.max(0, 1 - ((u + 0.18) / 1.01) ** 2 - ((v + 0.30 + u * 0.14) / 0.68) ** 2);
      const rose = Math.max(0, 1 - ((u - 0.29) / 0.59) ** 2 - ((v + 0.06) / 0.71) ** 2);
      const indigo = Math.max(0, 1 - ((u - 0.13) / 1.02) ** 2 - ((v - 0.32 + u * 0.21) / 0.73) ** 2);
      const warm = amber ** 1.38 + rose ** 2 * 0.36;
      const cool = indigo ** 1.38;
      const density = warm + cool;
      if (density === 0) {
        continue;
      }
      const grain = 0.73 + rand() * 0.52;
      const at = (y * tile.width + x) * 4;
      pixels.data[at] = (245 * warm + 105 * cool) / density;
      pixels.data[at + 1] = (147 * warm + 122 * cool) / density;
      pixels.data[at + 2] = (69 * warm + 214 * cool) / density;
      pixels.data[at + 3] = 255 * Math.min(0.69, density * edge * grain * 0.70);
    }
  }
  ctx.putImageData(pixels, 0, 0);
  return tile;
}

function samplePriceAtKwh(
  values: Float64Array,
  sampleKwhs: readonly number[],
  kwh: number,
): number {
  const n = sampleKwhs.length;
  if (n === 0 || values.length === 0) {
    return 0.5;
  }
  if (kwh <= sampleKwhs[0]) {
    return values[0];
  }
  if (kwh >= sampleKwhs[n - 1]) {
    return values[n - 1];
  }
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (sampleKwhs[mid] <= kwh) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const span = sampleKwhs[hi] - sampleKwhs[lo];
  if (span <= 1e-9) {
    return values[lo];
  }
  const frac = (kwh - sampleKwhs[lo]) / span;
  return values[lo] + (values[hi] - values[lo]) * frac;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function findDrawnCrossover(
  xs: Float64Array,
  primary: Float64Array,
  compare: Float64Array,
  targetX: number,
): { x: number; y: number } | null {
  let closest: { x: number; y: number } | null = null;
  for (let i = 1; i < xs.length; i += 1) {
    const span = xs[i] - xs[i - 1];
    if (targetX < xs[i - 1] - span || targetX > xs[i] + span) {
      continue;
    }
    const from = primary[i - 1] - compare[i - 1];
    const to = primary[i] - compare[i];
    if (from * to > 0 || from === to) {
      continue;
    }
    const fraction = from / (from - to);
    const x = xs[i - 1] + span * fraction;
    if (!closest || Math.abs(x - targetX) < Math.abs(closest.x - targetX)) {
      closest = { x, y: primary[i - 1] + (primary[i] - primary[i - 1]) * fraction };
    }
  }
  return closest;
}

function drawPolylinePulse(
  ctx: CanvasRenderingContext2D,
  xs: Float64Array,
  ys: Float64Array,
  progress: number,
  tailLength: number,
  strokeColor: string,
  headColor: string,
  width: number,
): void {
  const n = xs.length;
  if (n < 2) {
    return;
  }
  let totalLen = 0;
  const cumLen = new Float64Array(n);
  for (let i = 1; i < n; i += 1) {
    totalLen += Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
    cumLen[i] = totalLen;
  }
  if (totalLen <= 1) {
    return;
  }
  const headDist = progress * totalLen;
  const tailDist = Math.max(0, headDist - tailLength);

  const pointAt = (dist: number): [number, number] => {
    const clamped = Math.max(0, Math.min(totalLen, dist));
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cumLen[mid] <= clamped) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    const seg = cumLen[hi] - cumLen[lo];
    const t = seg <= 1e-6 ? 0 : (clamped - cumLen[lo]) / seg;
    return [xs[lo] + (xs[hi] - xs[lo]) * t, ys[lo] + (ys[hi] - ys[lo]) * t];
  };

  const [tx, ty] = pointAt(tailDist);
  const [hx, hy] = pointAt(headDist);
  if (
    !Number.isFinite(tx) ||
    !Number.isFinite(ty) ||
    !Number.isFinite(hx) ||
    !Number.isFinite(hy)
  ) {
    return;
  }
  const grad = ctx.createLinearGradient(tx, ty, hx, hy);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0)');
  grad.addColorStop(0.55, strokeColor);
  grad.addColorStop(1, headColor);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(tx, ty);
  for (let i = 1; i < n; i += 1) {
    if (cumLen[i] > tailDist && cumLen[i] < headDist) {
      ctx.lineTo(xs[i], ys[i]);
    }
  }
  ctx.lineTo(hx, hy);
  ctx.strokeStyle = grad;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();

  const glow = ctx.createRadialGradient(hx, hy, 0, hx, hy, width * 2.8);
  glow.addColorStop(0, headColor);
  glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(hx, hy, width * 2.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function syncAnimGrid(
  anim: CurveAnimState,
  cd: CurveDataset,
  selectedAvgPrice: number,
  reduced: boolean,
): void {
  const nextKwhs = cd.sampleKwhs;
  const sameGrid =
    anim.initialized &&
    anim.sampleKwhs.length === nextKwhs.length &&
    anim.sampleKwhs.every((v, idx) => Math.abs(v - nextKwhs[idx]) < 1e-6);

  if (!anim.initialized) {
    anim.sampleKwhs = [...nextKwhs];
    anim.prices.clear();
    anim.velocities.clear();
    for (const s of cd.series) {
      const arr = new Float64Array(nextKwhs.length);
      for (let i = 0; i < nextKwhs.length; i += 1) {
        arr[i] = s.points[i].avgPrice;
      }
      anim.prices.set(s.province.code, arr);
      anim.velocities.set(s.province.code, new Float64Array(nextKwhs.length));
    }
    anim.anchorPrice = selectedAvgPrice;
    anim.revealStartTime = null;
    anim.revealProgress = reduced ? 1 : 0;
    anim.initialized = true;
    return;
  }

  if (!sameGrid) {
    const oldKwhs = anim.sampleKwhs;
    for (const s of cd.series) {
      const oldArr = anim.prices.get(s.province.code);
      const resampled = new Float64Array(nextKwhs.length);
      for (let i = 0; i < nextKwhs.length; i += 1) {
        const val = oldArr
          ? samplePriceAtKwh(oldArr, oldKwhs, nextKwhs[i])
          : s.points[i].avgPrice;
        resampled[i] = Number.isFinite(val) ? val : s.points[i].avgPrice;
      }
      anim.prices.set(s.province.code, resampled);
      anim.velocities.set(s.province.code, new Float64Array(nextKwhs.length));
    }
    anim.sampleKwhs = [...nextKwhs];
  }
}

export function TariffCurveStage({
  intro,
  demo,
  provinces,
  selectedRegions,
  selectedResult,
  compareResult,
  monthlyKwh,
  compactTitle,
  mode,
  onChangeKwh,
  onSelectProvince,
  onDraggingChange,
}: TariffCurveStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const readingRef = useRef<HTMLDivElement | null>(null);
  const endLabelHits = useRef<CurveEndLabelHit[]>([]);
  const endTickHit = useRef<{ left: number; right: number; baseline: number } | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    pointerId: number;
    pointerType: string;
    startX: number;
    startY: number;
    plotClientLeft: number;
    plotClientWidth: number;
    grabOffset: number;
    moved: boolean;
    captured: boolean;
    lockedXMax: number;
    curveCode: string | null;
    startedOnKnob: boolean;
    startedOnLabel: boolean;
    startedOnEndTick: boolean;
  }>({
    active: false,
    pointerId: -1,
    pointerType: 'mouse',
    startX: 0,
    startY: 0,
    plotClientLeft: 0,
    plotClientWidth: 1,
    grabOffset: 0,
    moved: false,
    captured: false,
    lockedXMax: DEFAULT_X_MAX,
    curveCode: null,
    startedOnKnob: false,
    startedOnLabel: false,
    startedOnEndTick: false,
  });

  const [containerWidth, setContainerWidth] = useState(() =>
    typeof document === 'undefined' ? 1440 : Math.min(2200, document.documentElement.clientWidth),
  );
  const [viewportHeight, setViewportHeight] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 900,
  );
  const [isWideDesktop, setIsWideDesktop] = useState(() =>
    typeof window === 'undefined' || window.innerWidth >= 1080,
  );
  const [titleBounds, setTitleBounds] = useState<{ bottom: number; right: number }>({
    bottom: 0,
    right: 0,
  });
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const hoveredCodeRef = useRef<string | null>(null);
  const isNearCaliperRef = useRef<boolean>(false);
  const isDraggingRef = useRef<boolean>(false);

  const animRef = useRef<CurveAnimState>({
    sampleKwhs: [],
    prices: new Map(),
    velocities: new Map(),
    anchorPrice: selectedResult.avgPrice,
    horizonY: 0,
    pxPerYuan: 520,
    pxPerYuanVelocity: 0,
    revealStartTime: null,
    revealProgress: 0,
    dialAngle: 0,
    pulsePhase: 0,
    frameCount: 0,
    initialized: false,
  });

  const patternsRef = useRef<{
    warm: CanvasPattern | null;
    cool: CanvasPattern | null;
  }>({ warm: null, cool: null });

  const renderOnceRef = useRef<(() => void) | null>(null);
  const measureLayoutRef = useRef<((fullTitle?: boolean) => void) | null>(null);

  useLayoutEffect(() => {
    const node = containerRef.current;
    if (!node) {
      return;
    }
    const headEl = node.parentElement?.querySelector<HTMLElement>('.hero-editorial-head');
    const measureLayout = (fullTitle = false): void => {
      const containerRect = node.getBoundingClientRect();
      const next = Math.round(containerRect.width);
      if (next > 0) {
        setContainerWidth(next);
      }
      if (typeof window !== 'undefined' && window.innerHeight > 0) {
        setViewportHeight(window.innerHeight);
      }
      const wideDesktop = window.innerWidth >= 1080;
      setIsWideDesktop(wideDesktop);
      if (headEl && wideDesktop) {
        const headRect = headEl.getBoundingClientRect();
        const lines = Array.from(headEl.querySelectorAll<HTMLElement>('.hero-title-line'), (line) => {
          if (fullTitle) {
            return {
              bottom: headRect.top - containerRect.top + line.offsetTop + line.offsetHeight,
              right: headRect.left - containerRect.left + line.offsetLeft + line.offsetWidth,
            };
          }
          const rect = line.getBoundingClientRect();
          return { bottom: rect.bottom - containerRect.top, right: rect.right - containerRect.left };
        });
        const relBottom = Math.ceil(Math.max(...lines.map((line) => line.bottom)));
        const relRight = Math.ceil(Math.max(...lines.map((line) => line.right)));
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
    const updateLayoutMetrics = (): void => measureLayout();
    measureLayoutRef.current = measureLayout;
    updateLayoutMetrics();
    window.addEventListener('resize', updateLayoutMetrics);
    headEl?.addEventListener('transitionend', updateLayoutMetrics);
    headEl?.addEventListener('transitioncancel', updateLayoutMetrics);
    if (typeof document !== 'undefined' && 'fonts' in document) {
      document.fonts.ready.then(() => updateLayoutMetrics()).catch(() => undefined);
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateLayoutMetrics);
    observer?.observe(node);
    if (headEl) {
      observer?.observe(headEl);
    }
    return () => {
      measureLayoutRef.current = null;
      window.removeEventListener('resize', updateLayoutMetrics);
      headEl?.removeEventListener('transitionend', updateLayoutMetrics);
      headEl?.removeEventListener('transitioncancel', updateLayoutMetrics);
      observer?.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    if (!compactTitle || prefersReducedMotion()) {
      measureLayoutRef.current?.(!compactTitle);
    }
  }, [compactTitle]);

  const isCompact = containerWidth < 680;
  const xMax = isDragging
    ? dragStateRef.current.lockedXMax
    : computeCurveXMax(monthlyKwh);

  const curveData = useMemo(
    () => buildCurveDataset(provinces, mode, selectedRegions, xMax, isCompact),
    [provinces, mode, selectedRegions, xMax, isCompact],
  );

  const geometry = useMemo<LayoutGeometry>(() => {
    const width = containerWidth;
    const height = isCompact
      ? Math.max(308, Math.min(372, Math.round(viewportHeight * 0.416)))
      : isWideDesktop
        ? Math.max(510, Math.min(810, Math.round(viewportHeight * 0.655)))
        : 374;

    const pad = isCompact
      ? { left: 38, right: 70, top: 15, bottom: 52 }
      : isWideDesktop
        ? {
            left: width >= 1560 ? 76 : 64,
            right: width >= 1560 ? 218 : 200,
            top: 137,
            bottom: 54,
          }
        : { left: 58, right: 162, top: 22, bottom: 53 };

    const plotLeft = pad.left;
    const plotW = Math.max(1, width - pad.left - pad.right);
    const plotRight = plotLeft + plotW;
    const plotBottom = height - pad.bottom;

    const titleClearBottom = isWideDesktop ? (titleBounds.bottom || height * 0.42) + 13 : 0;
    const titleClearRight = isWideDesktop ? (titleBounds.right || width * 0.49) + 20 : 0;
    const safeTop = pad.top;
    const safeBottom = plotBottom - 9;
    const horizonY = Math.round(isWideDesktop
      ? height * 0.615 + Math.min(14, Math.max(0, (width - 1450) * 0.035))
      : (safeTop + safeBottom) * 0.55);

    return {
      width,
      height,
      isCompact,
      isWideDesktop,
      plotLeft,
      plotRight,
      plotW,
      plotTop: pad.top,
      plotBottom,
      safeTop,
      safeBottom,
      horizonY,
      titleClearBottom,
      titleClearRight,
      knobR: isCompact ? 14 : 19,
      dialOuterR: isCompact ? 21 : 30,
      dialTickInnerR: isCompact ? 18 : 26,
      haloR: isCompact ? 50 : 92,
    };
  }, [containerWidth, isCompact, isWideDesktop, titleBounds.bottom, titleBounds.right, viewportHeight]);

  const compareProvince = compareResult?.province;
  const compareRegionId = compareResult?.region.id;
  const endLabels = useMemo(
    () => buildCurveEndLabels(curveData, mode, selectedResult.province.code, compareProvince?.code, isCompact),
    [curveData, mode, selectedResult.province.code, compareProvince?.code, isCompact],
  );
  const compareCrossovers = useMemo(() => {
    if (!compareProvince || compareProvince.code === selectedResult.province.code) {
      return [];
    }
    return computeProvinceCrossovers(
      selectedResult.province,
      selectedResult.region.id,
      compareProvince,
      compareRegionId,
      mode,
      curveData.xMax,
    );
  }, [compareProvince, compareRegionId, curveData.xMax, mode, selectedResult.province, selectedResult.region.id]);

  const latestRef = useRef({
    curveData,
    geometry,
    compactTitle,
    demo,
    endLabels,
    monthlyKwh,
    mode,
    selectedResult,
    compareResult,
    compareCrossovers,
  });
  latestRef.current = {
    curveData,
    geometry,
    compactTitle,
    demo,
    endLabels,
    monthlyKwh,
    mode,
    selectedResult,
    compareResult,
    compareCrossovers,
  };

  useEffect(() => {
    if (prefersReducedMotion()) {
      renderOnceRef.current?.();
    }
  }, [
    monthlyKwh,
    selectedResult.avgPrice,
    selectedResult.province.code,
    selectedResult.region.id,
    compareResult?.province.code,
    compareResult?.region.id,
    mode,
    curveData,
    geometry,
    compactTitle,
    isDragging,
    hoverInfo,
  ]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    if (!patternsRef.current.warm) {
      patternsRef.current.warm = createStipplePattern(
        ctx,
        ['#D84D30', '#F59E42', '#E86343'],
        104729,
      );
    }
    if (!patternsRef.current.cool) {
      patternsRef.current.cool = createStipplePattern(
        ctx,
        ['#3D52A8', '#5C73CC', '#2A9D8F'],
        224737,
      );
    }

    const meterLight = createMeterLight();
    let rafId: number | null = null;
    let lastTime = performance.now();
    let reduced = prefersReducedMotion();
    const initialRect = canvas.getBoundingClientRect();
    let inViewport = initialRect.bottom > 0 && initialRect.top < window.innerHeight;
    let axisLayout: {
      ticks: readonly number[];
      left: number;
      width: number;
      font: string;
      labels: ReturnType<typeof layoutCurveAxisLabels>;
    } | null = null;

    const stepAndDraw = (now: number, dt: number): void => {
      const {
        curveData: cd,
        geometry: geo,
        compactTitle: titleCompact,
        demo: showingDemo,
        endLabels: labels,
        monthlyKwh: baseKwh,
        mode: curMode,
        selectedResult: sel,
        compareResult: cmp,
        compareCrossovers: crossovers,
      } = latestRef.current;
      const anim = animRef.current;
      syncAnimGrid(anim, cd, sel.avgPrice, reduced);
      const selectedCode = sel.province.code;
      const compareCode = cmp && cmp.province.code !== selectedCode ? cmp.province.code : null;
      const dpr = Math.min(2, window.devicePixelRatio || 1);

      const targetCanvasW = Math.round(geo.width * dpr);
      const targetCanvasH = Math.round(geo.height * dpr);
      const resized = canvas.width !== targetCanvasW || canvas.height !== targetCanvasH;
      if (resized) {
        canvas.width = targetCanvasW;
        canvas.height = targetCanvasH;
      }

      const dragging = isDraggingRef.current;
      const settledTitle = titleCompact && geo.isWideDesktop && geo.titleClearBottom < geo.plotTop + 28;
      const targetHorizon = geo.horizonY - (settledTitle ? geo.height * 0.095 : 0);
      if (resized || !anim.frameCount || (reduced && !dragging)) {
        anim.horizonY = targetHorizon;
      } else if (!dragging) {
        const remaining = targetHorizon - anim.horizonY;
        anim.horizonY = Math.abs(remaining) < 0.1
          ? targetHorizon
          : anim.horizonY + remaining * (1 - Math.exp(-11 * dt));
      }
      const horizonY = anim.horizonY;

      const elapsed = anim.revealStartTime === null ? 0 : Math.max(0, performance.now() - anim.revealStartTime);
      const revealing = !reduced && intro.isPlaying();
      anim.revealProgress = revealing ? revealFraction(elapsed, CURVE_REVEAL_MS) : 1;
      const focusReveal = revealing ? revealFraction(elapsed - FOCUS_REVEAL_DELAY_MS, FOCUS_REVEAL_MS) : 1;

      const kwh = Math.max(0, Math.min(cd.xMax, baseKwh));

      const nSamples = cd.sampleKwhs.length;
      let globalMinPrice = Number.POSITIVE_INFINITY;
      let globalMaxPrice = Number.NEGATIVE_INFINITY;
      let titleMaxPrice = Number.NEGATIVE_INFINITY;
      const constrainTitle = geo.titleClearBottom > geo.safeTop;
      const titleKwh = Math.max(0, ((geo.titleClearRight - geo.plotLeft) / geo.plotW) * cd.xMax);

      for (const s of cd.series) {
        const arr = anim.prices.get(s.province.code);
        const vel = anim.velocities.get(s.province.code);
        if (!arr || !vel || arr.length !== nSamples) {
          continue;
        }
        for (let i = 0; i < nSamples; i += 1) {
          const target = s.points[i].avgPrice;
          if (reduced || dt <= 0) {
            arr[i] = target;
            vel[i] = 0;
          } else {
            const diff = target - arr[i];
            if (Math.abs(diff) < 1e-5 && Math.abs(vel[i]) < 1e-5) {
              arr[i] = target;
              vel[i] = 0;
            } else {
              const acc = diff * SPRING_STIFFNESS - vel[i] * SPRING_DAMPING;
              vel[i] += acc * dt;
              arr[i] += vel[i] * dt;
            }
          }
          if (arr[i] < globalMinPrice) {
            globalMinPrice = arr[i];
          }
          if (arr[i] > globalMaxPrice) {
            globalMaxPrice = arr[i];
          }
          if (constrainTitle && cd.sampleKwhs[i] <= titleKwh && arr[i] > titleMaxPrice) {
            titleMaxPrice = arr[i];
          }
        }
        if (constrainTitle) {
          titleMaxPrice = Math.max(titleMaxPrice, samplePriceAtKwh(arr, cd.sampleKwhs, titleKwh));
        }
      }

      const selAnimArr = anim.prices.get(selectedCode);
      anim.anchorPrice = selAnimArr && !showingDemo
        ? samplePriceAtKwh(selAnimArr, cd.sampleKwhs, kwh)
        : sel.avgPrice;

      const availAbove = horizonY - geo.safeTop;
      const availBelow = geo.safeBottom - horizonY;
      const maxAbove = Math.max(0.08, globalMaxPrice - anim.anchorPrice);
      const maxBelow = Math.max(0.08, anim.anchorPrice - globalMinPrice);
      const maxCap = geo.isCompact ? 650 : 1350;
      const titleScale = constrainTitle && titleMaxPrice > anim.anchorPrice
        ? (horizonY - geo.titleClearBottom) / (titleMaxPrice - anim.anchorPrice)
        : Number.POSITIVE_INFINITY;
      const strictMaxScale = Math.min(availAbove / maxAbove, availBelow / maxBelow, maxCap, titleScale);

      if (reduced || dt <= 0 || !anim.frameCount) {
        anim.pxPerYuan = strictMaxScale;
        anim.pxPerYuanVelocity = 0;
      } else {
        const sDiff = strictMaxScale - anim.pxPerYuan;
        const sAcc = sDiff * 150 - anim.pxPerYuanVelocity * 20;
        anim.pxPerYuanVelocity += sAcc * dt;
        anim.pxPerYuan += anim.pxPerYuanVelocity * dt;
        if (anim.pxPerYuan > strictMaxScale) {
          anim.pxPerYuan = strictMaxScale;
          anim.pxPerYuanVelocity = 0;
        }
      }
      const pxPerYuan = Math.min(anim.pxPerYuan, strictMaxScale);

      if (!reduced && dt > 0) {
        anim.dialAngle = (anim.dialAngle + dt * (isDraggingRef.current ? 0.55 : 0.22)) % (Math.PI * 2);
        anim.pulsePhase = (anim.pulsePhase + dt * 0.2) % 1;
      }

      const xScale = (u: number): number =>
        geo.plotLeft + (Math.max(0, Math.min(cd.xMax, u)) / cd.xMax) * geo.plotW;
      const yScale = (price: number): number =>
        horizonY - (price - anim.anchorPrice) * pxPerYuan;

      const sampleXs = new Float64Array(nSamples);
      for (let i = 0; i < nSamples; i += 1) {
        sampleXs[i] = xScale(cd.sampleKwhs[i]);
      }

      const upperYs = new Float64Array(nSamples);
      const lowerYs = new Float64Array(nSamples);
      upperYs.fill(Number.POSITIVE_INFINITY);
      lowerYs.fill(Number.NEGATIVE_INFINITY);

      const ysByCode = new Map<string, Float64Array>();
      for (const s of cd.series) {
        const arr = anim.prices.get(s.province.code);
        if (!arr) {
          continue;
        }
        const ys = new Float64Array(nSamples);
        for (let i = 0; i < nSamples; i += 1) {
          const py = yScale(arr[i]);
          ys[i] = py;
          if (py < upperYs[i]) {
            upperYs[i] = py;
          }
          if (py > lowerYs[i]) {
            lowerYs[i] = py;
          }
        }
        ysByCode.set(s.province.code, ys);
      }

      const caliperX = xScale(kwh);
      const caliperY = horizonY;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, geo.width, geo.height);

      const breathe = reduced ? 0.5 : 0.5 + 0.5 * Math.sin(now * 0.0022);
      const held = dragging || (dragStateRef.current.active && dragStateRef.current.startedOnKnob);
      const activeCaliper = held || showingDemo || isNearCaliperRef.current;

      ctx.save();
      const yTickStep = 0.1;
      const minTick = Math.floor(globalMinPrice * 10) / 10;
      const maxTick = Math.ceil(globalMaxPrice * 10) / 10;
      for (let t = minTick; t <= maxTick + 1e-6; t += yTickStep) {
        const py = yScale(t);
        if (py < geo.safeTop - 10 || py > geo.plotBottom - 8) {
          continue;
        }
        const blockedByTitle = geo.isWideDesktop && py < geo.titleClearBottom;
        const lineX1 = blockedByTitle ? geo.titleClearRight : geo.plotLeft;
        ctx.beginPath();
        ctx.setLineDash([2, 4]);
        ctx.strokeStyle = 'rgba(210, 203, 189, 0.52)';
        ctx.lineWidth = 0.85;
        ctx.moveTo(lineX1, py);
        ctx.lineTo(geo.plotRight, py);
        ctx.stroke();

        if (!blockedByTitle && Math.abs(py - horizonY) > 14) {
          ctx.setLineDash([]);
          ctx.font = `400 ${geo.isCompact ? 10 : 11}px ${MONO_FONT}`;
          ctx.fillStyle = '#827C70';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(t.toFixed(2), geo.plotLeft - (geo.isCompact ? 10 : 16), py);
        }
      }

      for (const tick of cd.xTicks) {
        const px = xScale(tick);
        const lineY1 =
          geo.isWideDesktop && px < geo.titleClearRight
            ? Math.max(geo.plotTop, geo.titleClearBottom + 4)
            : geo.plotTop;
        ctx.beginPath();
        ctx.setLineDash([2, 4]);
        ctx.strokeStyle = 'rgba(210, 203, 189, 0.56)';
        ctx.lineWidth = 0.75;
        ctx.moveTo(px, lineY1);
        ctx.lineTo(px, geo.plotBottom);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      const axisFont = `400 ${geo.isCompact ? 10 : 11.5}px ${MONO_FONT}`;
      ctx.font = axisFont;
      ctx.fillStyle = '#6E695F';
      ctx.textBaseline = 'alphabetic';
      if (axisLayout?.ticks !== cd.xTicks || axisLayout.left !== geo.plotLeft || axisLayout.width !== geo.plotW || axisLayout.font !== axisFont) {
        axisLayout = {
          ticks: cd.xTicks,
          left: geo.plotLeft,
          width: geo.plotW,
          font: axisFont,
          labels: layoutCurveAxisLabels(cd.xTicks, xScale, (text) => ctx.measureText(text).width),
        };
      }
      const axisBaseline = geo.plotBottom + 40;
      for (const label of axisLayout.labels) {
        ctx.textAlign = label.align;
        ctx.fillText(label.text, label.x, axisBaseline);
      }
      const terminal = axisLayout.labels.at(-1);
      endTickHit.current = terminal ? { left: terminal.left, right: terminal.right, baseline: axisBaseline } : null;

      ctx.restore();

      const clipReveal = (fraction = anim.revealProgress): void => {
        if (fraction < 1) {
          const left = geo.plotLeft - 6;
          ctx.beginPath();
          ctx.rect(left, 0, (geo.plotW + 12) * fraction, geo.height);
          ctx.clip();
        }
      };

      ctx.save();
      clipReveal();

      const traceEnvelopePath = (): void => {
        ctx.beginPath();
        for (let i = 0; i < nSamples; i += 1) {
          if (i === 0) {
            ctx.moveTo(sampleXs[i], upperYs[i]);
          } else {
            ctx.lineTo(sampleXs[i], upperYs[i]);
          }
        }
        for (let i = nSamples - 1; i >= 0; i -= 1) {
          ctx.lineTo(sampleXs[i], lowerYs[i]);
        }
        ctx.closePath();
      };

      const envTop = Math.min(...upperYs);
      const envBottom = Math.max(...lowerYs);

      ctx.save();
      traceEnvelopePath();
      ctx.clip();
      ctx.beginPath();
      ctx.rect(geo.plotLeft - 4, 0, geo.plotW + 8, horizonY);
      ctx.clip();
      const warmGrad = ctx.createLinearGradient(0, Math.min(envTop, horizonY - 20), 0, horizonY);
      warmGrad.addColorStop(0, 'rgba(245, 158, 66, 0.41)');
      warmGrad.addColorStop(0.45, 'rgba(232, 99, 67, 0.26)');
      warmGrad.addColorStop(1, 'rgba(242, 160, 136, 0.11)');
      ctx.fillStyle = warmGrad;
      ctx.fillRect(geo.plotLeft - 4, Math.min(envTop, horizonY), geo.plotW + 8, Math.max(0, horizonY - envTop));
      if (patternsRef.current.warm) {
        ctx.globalAlpha = 0.64;
        ctx.fillStyle = patternsRef.current.warm;
        ctx.fillRect(geo.plotLeft - 4, Math.min(envTop, horizonY), geo.plotW + 8, Math.max(0, horizonY - envTop));
      }
      ctx.restore();

      ctx.save();
      traceEnvelopePath();
      ctx.clip();
      ctx.beginPath();
      ctx.rect(geo.plotLeft - 4, horizonY, geo.plotW + 8, geo.height - horizonY);
      ctx.clip();
      const coolGrad = ctx.createLinearGradient(
        0,
        horizonY,
        0,
        Math.max(envBottom, horizonY + 20),
      );
      coolGrad.addColorStop(0, 'rgba(92, 115, 204, 0.13)');
      coolGrad.addColorStop(0.5, 'rgba(75, 99, 191, 0.25)');
      coolGrad.addColorStop(1, 'rgba(61, 82, 168, 0.39)');
      ctx.fillStyle = coolGrad;
      ctx.fillRect(geo.plotLeft - 4, horizonY, geo.plotW + 8, Math.max(0, envBottom - horizonY));
      if (patternsRef.current.cool) {
        ctx.globalAlpha = 0.64;
        ctx.fillStyle = patternsRef.current.cool;
        ctx.fillRect(geo.plotLeft - 4, horizonY, geo.plotW + 8, Math.max(0, envBottom - horizonY));
      }
      ctx.restore();

      ctx.restore();

      if (meterLight) {
        const radius = geo.haloR * (0.96 + breathe * 0.05 + (held ? 0.14 : 0));
        const centerX = Math.max(radius * 0.74, Math.min(geo.width - radius * 0.74, caliperX));
        const radiusX = Math.min(radius, centerX - 3, geo.width - centerX - 3);
        const radiusY = radius * meterLight.height / meterLight.width;
        ctx.save();
        ctx.globalAlpha = held ? 1 : (0.50 + anim.revealProgress * 0.48) * (0.83 + breathe * 0.10);
        ctx.drawImage(meterLight, centerX - radiusX, caliperY - radiusY, radiusX * 2, radiusY * 2);
        ctx.restore();
      }

      ctx.save();
      clipReveal();

      const drawEnvelopeEdge = (ys: Float64Array, aboveColor: string, belowColor: string): void => {
        ctx.save();
        ctx.beginPath();
        ctx.rect(geo.plotLeft - 4, 0, geo.plotW + 8, horizonY);
        ctx.clip();
        ctx.beginPath();
        for (let i = 0; i < nSamples; i += 1) {
          if (i === 0) {
            ctx.moveTo(sampleXs[i], ys[i]);
          } else {
            ctx.lineTo(sampleXs[i], ys[i]);
          }
        }
        ctx.strokeStyle = aboveColor;
        ctx.lineWidth = 1.25;
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.restore();

        ctx.save();
        ctx.beginPath();
        ctx.rect(geo.plotLeft - 4, horizonY, geo.plotW + 8, geo.height - horizonY);
        ctx.clip();
        ctx.beginPath();
        for (let i = 0; i < nSamples; i += 1) {
          if (i === 0) {
            ctx.moveTo(sampleXs[i], ys[i]);
          } else {
            ctx.lineTo(sampleXs[i], ys[i]);
          }
        }
        ctx.strokeStyle = belowColor;
        ctx.lineWidth = 1.2;
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.restore();
      };

      drawEnvelopeEdge(upperYs, 'rgba(232, 99, 67, 0.56)', 'rgba(75, 99, 191, 0.44)');
      drawEnvelopeEdge(lowerYs, 'rgba(232, 99, 67, 0.44)', 'rgba(61, 82, 168, 0.39)');

      const hoveredCode = showingDemo || held || dragStateRef.current.active ? null : hoveredCodeRef.current;
      const provincePaths = Array.from({ length: 4 }, () => new Path2D());
      for (const series of cd.series) {
        const code = series.province.code;
        const ys = ysByCode.get(code);
        if (!ys || code === selectedCode || code === compareCode) {
          continue;
        }
        const group = code === hoveredCode ? 3 : code === 'XZ' ? 2 : code === 'XJ' ? 1 : 0;
        const path = provincePaths[group];
        path.moveTo(sampleXs[0], ys[0]);
        for (let i = 1; i < nSamples; i += 1) {
          path.lineTo(sampleXs[i], ys[i]);
        }
      }

      for (const above of [true, false]) {
        ctx.save();
        ctx.beginPath();
        const top = above ? 0 : horizonY;
        ctx.rect(geo.plotLeft - 4, top, geo.plotW + 8, (above ? horizonY : geo.height) - top);
        ctx.clip();
        const colors = above
          ? ['#D85134', '#BA712F', '#BD6235', '#A83824']
          : ['#4B63BF', '#1B8E82', '#1B8E82', '#35499C'];
        const widths = [1.05, 1.25, curMode === 'summer_jul' ? 1.9 : 1.25, 2.25];
        const alphas = [above ? 0.48 : 0.42, 0.66, curMode === 'summer_jul' ? 0.85 : 0.66, 0.96];
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        for (let i = 0; i < provincePaths.length; i += 1) {
          ctx.strokeStyle = colors[i];
          ctx.lineWidth = widths[i];
          ctx.globalAlpha = alphas[i];
          ctx.stroke(provincePaths[i]);
        }
        ctx.restore();
      }

      if (compareCode) {
        const cmpYs = ysByCode.get(compareCode);
        if (cmpYs) {
          ctx.save();
          ctx.beginPath();
          for (let i = 0; i < nSamples; i += 1) {
            if (i === 0) {
              ctx.moveTo(sampleXs[i], cmpYs[i]);
            } else {
              ctx.lineTo(sampleXs[i], cmpYs[i]);
            }
          }
          ctx.strokeStyle = 'rgba(247, 245, 240, 0.88)';
          ctx.lineWidth = geo.isCompact ? 4.4 : 5.0;
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          ctx.stroke();

          const cmpStroke =
            cmp && cmp.avgPrice > sel.avgPrice + 1e-6 ? '#C84B31' : '#0E8A7D';
          ctx.setLineDash([7, 4]);
          ctx.strokeStyle = cmpStroke;
          ctx.lineWidth = geo.isCompact ? 2.4 : 2.8;
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        }
      }

      const selYs = ysByCode.get(selectedCode);
      if (selYs) {
        ctx.save();
        clipReveal(focusReveal);
        ctx.beginPath();
        ctx.moveTo(sampleXs[0], selYs[0]);
        for (let i = 1; i < nSamples; i += 1) {
          if (showingDemo && sampleXs[i - 1] < caliperX && caliperX < sampleXs[i]) {
            ctx.lineTo(caliperX, caliperY);
          }
          ctx.lineTo(sampleXs[i], selYs[i]);
        }
        ctx.strokeStyle = 'rgba(247, 245, 240, 0.84)';
        ctx.lineWidth = geo.isCompact ? 4.8 : 5.4;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();

        ctx.strokeStyle = '#181714';
        ctx.lineWidth = geo.isCompact ? 2.6 : 3.0;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();

        if (!reduced && !held && focusReveal === 1) {
          drawPolylinePulse(
            ctx,
            sampleXs,
            selYs,
            anim.pulsePhase,
            geo.isCompact ? 42 : 68,
            'rgba(245, 158, 66, 0.58)',
            'rgba(255, 246, 232, 0.94)',
            2.4,
          );
        }
        ctx.restore();
      }

      ctx.restore();

      const compareYs = compareCode ? ysByCode.get(compareCode) : undefined;
      if (cmp && selYs && compareYs) {
        ctx.save();
        const visibleCrossovers = crossovers
          .filter((cross) => cross.kwh <= cd.xMax)
          .sort((a, b) => a.kwh - b.kwh);
        const placedBoxes: Array<{ x: number; y: number; w: number; h: number }> = [];
        const overlapsExisting = (x: number, y: number, w: number, h: number): boolean =>
          placedBoxes.some(
            (b) =>
              x < b.x + b.w + 6 &&
              x + w + 6 > b.x &&
              y < b.y + b.h + 5 &&
              y + h + 5 > b.y,
          );

        for (let idx = 0; idx < visibleCrossovers.length; idx += 1) {
          const cross = visibleCrossovers[idx];
          const point = findDrawnCrossover(sampleXs, selYs, compareYs, xScale(cross.kwh));
          if (!point) {
            continue;
          }
          const { x: cx, y: cy } = point;
          const overtaker =
            cross.overtakerCode === selectedCode
              ? sel.province.province
              : cmp.province.province;
          const overtaken =
            cross.overtakenCode === selectedCode
              ? sel.province.province
              : cmp.province.province;

          ctx.beginPath();
          ctx.arc(cx, cy, 8, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(14, 138, 125, 0.16)';
          ctx.fill();

          ctx.beginPath();
          ctx.arc(cx, cy, 4.2, 0, Math.PI * 2);
          ctx.fillStyle = '#FDFBF7';
          ctx.fill();
          ctx.strokeStyle = '#0E8A7D';
          ctx.lineWidth = 2.2;
          ctx.stroke();

          if (!geo.isCompact) {
            const tag = `${overtaker}在 ${cross.kwh}° 反超${overtaken}`;
            ctx.font = `600 11px ${SANS_FONT}`;
            const tagW = Math.ceil(ctx.measureText(tag).width + 16);
            const tagH = 22;
            const clampX = (rawX: number): number =>
              Math.max(geo.plotLeft + 4, Math.min(geo.plotRight - tagW - 4, rawX));
            const clampY = (rawY: number): number =>
              Math.max(geo.safeTop, Math.min(geo.plotBottom - tagH - 6, rawY));

            const candidates: Array<{ x: number; y: number }> =
              idx % 2 === 0
                ? [
                    { x: clampX(cx - tagW * 0.5), y: clampY(cy - 34) },
                    { x: clampX(cx - tagW * 0.5), y: clampY(cy + 14) },
                    { x: clampX(cx - tagW - 10), y: clampY(cy - 34) },
                    { x: clampX(cx + 10), y: clampY(cy + 14) },
                    { x: clampX(cx - tagW * 0.5), y: clampY(cy - 62) },
                    { x: clampX(cx - tagW * 0.5), y: clampY(cy + 42) },
                  ]
                : [
                    { x: clampX(cx - tagW * 0.5), y: clampY(cy + 14) },
                    { x: clampX(cx - tagW * 0.5), y: clampY(cy - 34) },
                    { x: clampX(cx + 10), y: clampY(cy + 14) },
                    { x: clampX(cx - tagW - 10), y: clampY(cy - 34) },
                    { x: clampX(cx - tagW * 0.5), y: clampY(cy + 42) },
                    { x: clampX(cx - tagW * 0.5), y: clampY(cy - 62) },
                  ];

            const chosen = candidates.find(({ x, y }) =>
              (x >= geo.titleClearRight || y >= geo.titleClearBottom) &&
              (caliperX < x - geo.dialOuterR || caliperX > x + tagW + geo.dialOuterR ||
                caliperY < y - geo.dialOuterR || caliperY > y + tagH + geo.dialOuterR) &&
              !overlapsExisting(x, y, tagW, tagH),
            );
            if (!chosen) {
              continue;
            }
            placedBoxes.push({ x: chosen.x, y: chosen.y, w: tagW, h: tagH });

            const anchorX = Math.max(chosen.x + 8, Math.min(chosen.x + tagW - 8, cx));
            const anchorY = chosen.y > cy ? chosen.y : chosen.y + tagH;
            ctx.beginPath();
            ctx.strokeStyle = 'rgba(14, 138, 125, 0.45)';
            ctx.lineWidth = 1;
            ctx.moveTo(cx, cy);
            ctx.lineTo(anchorX, anchorY);
            ctx.stroke();

            drawRoundedRectPath(ctx, chosen.x, chosen.y, tagW, tagH, 11);
            ctx.fillStyle = 'rgba(253, 251, 247, 0.96)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(14, 138, 125, 0.48)';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = '#0E7368';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(tag, chosen.x + tagW * 0.5, chosen.y + tagH * 0.5 + 0.5);
          }
        }

        ctx.restore();
      }

      ctx.save();
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(24, 23, 20, 0.42)';
      ctx.lineWidth = 1.05;
      ctx.moveTo(geo.plotLeft, horizonY);
      ctx.lineTo(geo.plotRight, horizonY);
      ctx.stroke();

      ctx.restore();

      const hoveredPrices = hoveredCode ? anim.prices.get(hoveredCode) : null;
      if (hoveredPrices) {
        const y = yScale(samplePriceAtKwh(hoveredPrices, cd.sampleKwhs, kwh));
        ctx.save();
        ctx.beginPath();
        ctx.arc(caliperX, y, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = '#FDFBF7';
        ctx.fill();
        ctx.strokeStyle = '#A86835';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }

      endLabelHits.current = drawCurveEndLabels(
        ctx,
        geo,
        labels,
        cd.xMax,
        (label) => ysByCode.get(label.provinceCode)?.[nSamples - 1] ?? yScale(label.avgPrice),
        horizonY,
        revealFraction(focusReveal - 0.55, 0.45),
        SANS_FONT,
        hoveredCode,
      );

      ctx.save();
      const vLineTop =
        geo.isWideDesktop && caliperX < geo.titleClearRight
          ? Math.max(geo.plotTop, geo.titleClearBottom + 4)
          : geo.plotTop;
      ctx.beginPath();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(24, 23, 20, 0.52)';
      ctx.lineWidth = 1.05;
      ctx.moveTo(caliperX, vLineTop);
      ctx.lineTo(caliperX, geo.plotBottom + 3);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.translate(caliperX, caliperY);

      drawMeter(ctx, geo, anim.dialAngle, breathe, held, activeCaliper);
      if (intro.canGuide()) {
        const cue = revealFraction(elapsed, 400) * (1 - revealFraction(elapsed - INTRO_REPLAY_END_MS + 650, 650));
        drawMeterCue(ctx, geo.dialOuterR, cue, SANS_FONT);
      }
      ctx.restore();

      const usageText = showingDemo || (held && kwh > 0)
        ? `${formatKwh(kwh)} 度 · ¥${formatYuan(sel.monthlyBill)} · 第 ${sel.rank} 贵`
        : `${formatKwh(kwh)} 度`;
      ctx.save();
      ctx.font = `600 ${geo.isCompact ? 12 : 14}px ${SANS_FONT}`;
      const usageWidth = Math.max(61, Math.ceil(ctx.measureText(usageText).width + 18));
      const usageX = Math.max(usageWidth * 0.5 + 5, Math.min(geo.width - usageWidth * 0.5 - 5, caliperX));
      const usageY = geo.plotBottom + 13;
      drawRoundedRectPath(ctx, usageX - usageWidth * 0.5, usageY - 11, usageWidth, 22, 11);
      ctx.fillStyle = '#FDFBF7';
      ctx.fill();
      ctx.strokeStyle = dragging ? '#C84B31' : '#B9AB98';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = dragging ? '#A53824' : '#24211C';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(usageText, usageX, usageY + 0.5);
      ctx.restore();

      anim.frameCount += 1;
      canvas.dataset.frameCount = String(anim.frameCount);
      canvas.dataset.kwh = String(Math.round(kwh));
      canvas.dataset.baseKwh = String(baseKwh);
      canvas.dataset.anchorPrice = anim.anchorPrice.toFixed(4);
      canvas.dataset.horizonY = horizonY.toFixed(1);
      canvas.dataset.caliperX = caliperX.toFixed(1);
      canvas.dataset.plotWidth = String(geo.plotW);
      canvas.dataset.plotLeft = String(geo.plotLeft);
      canvas.dataset.pxPerYuan = pxPerYuan.toFixed(1);
      canvas.dataset.selectedCode = selectedCode;
      canvas.dataset.compareCode = compareCode ?? '';
      canvas.dataset.revealProgress = anim.revealProgress.toFixed(3);
      canvas.dataset.focusReveal = focusReveal.toFixed(3);
      if (anim.revealStartTime === null) {
        anim.revealStartTime = performance.now();
        intro.markVisible(anim.revealStartTime);
      }
    };

    renderOnceRef.current = () => {
      if (inViewport && !document.hidden) {
        stepAndDraw(performance.now(), 0);
      }
    };

    const tick = (now: number): void => {
      rafId = null;
      if (reduced || document.hidden || !inViewport) {
        canvas.dataset.paused = 'true';
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
      lastTime = now;
      try {
        intro.advance(performance.now(), flushSync);
        stepAndDraw(now, dt);
      } finally {
        if (!reduced && !document.hidden && inViewport && rafId === null) {
          rafId = window.requestAnimationFrame(tick);
        }
      }
    };

    const startLoop = (): void => {
      if (reduced || document.hidden || !inViewport || rafId !== null) {
        return;
      }
      canvas.dataset.paused = 'false';
      lastTime = performance.now();
      rafId = window.requestAnimationFrame(tick);
    };

    const stopLoop = (): void => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      canvas.dataset.paused = 'true';
    };

    const handleVisibility = (): void => {
      if (document.hidden) {
        stopLoop();
      } else if (reduced) {
        renderOnceRef.current?.();
      } else {
        startLoop();
      }
    };

    const observer =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver((entries) => {
            inViewport = entries.some((entry) => entry.isIntersecting && entry.intersectionRatio > 0);
            if (inViewport && reduced) {
              renderOnceRef.current?.();
            } else if (inViewport && !document.hidden) {
              startLoop();
            } else {
              stopLoop();
              intro.leaveViewport();
            }
          })
        : null;
    observer?.observe(canvas);

    const mql =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    const handleMotionChange = (): void => {
      reduced = prefersReducedMotion();
      if (reduced) {
        stopLoop();
        renderOnceRef.current?.();
      } else if (inViewport) {
        startLoop();
      }
    };

    const handleFontsChange = (): void => {
      axisLayout = null;
      if (reduced) {
        renderOnceRef.current?.();
      }
    };
    if (reduced) {
      renderOnceRef.current();
    } else {
      startLoop();
    }

    document.addEventListener('visibilitychange', handleVisibility);
    document.fonts?.addEventListener('loadingdone', handleFontsChange);
    mql?.addEventListener?.('change', handleMotionChange);

    return () => {
      stopLoop();
      observer?.disconnect();
      renderOnceRef.current = null;
      document.removeEventListener('visibilitychange', handleVisibility);
      document.fonts?.removeEventListener('loadingdone', handleFontsChange);
      mql?.removeEventListener?.('change', handleMotionChange);
    };
  }, [intro]);

  const setDraggingState = useCallback((next: boolean): void => {
    isDraggingRef.current = next;
    setIsDragging(next);
    onDraggingChange?.(next);
  }, [onDraggingChange]);

  const clientXToKwh = (clientX: number): number => {
    const { plotClientLeft, plotClientWidth, lockedXMax } = dragStateRef.current;
    const ratio = Math.max(0, Math.min(1, (clientX - plotClientLeft) / plotClientWidth));
    const step = lockedXMax > DEFAULT_X_MAX ? 10 : 5;
    const raw = Math.round((ratio * lockedXMax) / step) * step;
    return Math.max(0, Math.min(lockedXMax, raw));
  };

  const getCurrentYScale = (): ((price: number) => number) => {
    const anim = animRef.current;
    return (price: number) => anim.horizonY - (price - anim.anchorPrice) * anim.pxPerYuan;
  };

  const findEndLabel = (clientX: number, clientY: number, rect: DOMRect): CurveEndLabelHit | undefined => {
    const x = ((clientX - rect.left) / rect.width) * geometry.width;
    const y = ((clientY - rect.top) / rect.height) * geometry.height;
    return endLabelHits.current.find(label => x >= label.left && x <= label.right && y >= label.top && y <= label.bottom);
  };

  const updateHover = useCallback((next: HoverInfo | null): void => {
    const code = next?.code ?? null;
    const changed = hoveredCodeRef.current !== code;
    hoveredCodeRef.current = code;
    setHoverInfo(previous => previous?.code === next?.code && !previous?.point && !next?.point ? previous : next);
    if (changed && prefersReducedMotion()) renderOnceRef.current?.();
  }, []);

  const findNearestSeries = (
    clientX: number,
    clientY: number,
    maxDistance: number,
  ): { series: ProvinceCurveSeries; kwh: number; avgPrice: number; distance: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return null;
    }
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    const localX = ((clientX - rect.left) / rect.width) * geometry.width;
    const localY = ((clientY - rect.top) / rect.height) * geometry.height;
    const anim = animRef.current;
    const revealedRight = geometry.plotLeft + geometry.plotW * anim.revealProgress;
    if (localX < geometry.plotLeft - 8 || localX > revealedRight + 8) {
      return null;
    }
    const ratio = Math.max(0, Math.min(1, (localX - geometry.plotLeft) / geometry.plotW));
    const kwh = ratio * curveData.xMax;
    const yScale = getCurrentYScale();
    let nearest: ProvinceCurveSeries | null = null;
    let nearestPrice = 0;
    let nearestDistance = Number.POSITIVE_INFINITY;

    for (const item of curveData.series) {
      const animArr = anim.prices.get(item.province.code);
      const price = animArr
        ? samplePriceAtKwh(animArr, curveData.sampleKwhs, kwh)
        : calcProvinceBill(item.province, kwh, mode, item.region.id).avgPrice;
      const distance = Math.abs(yScale(price) - localY);
      if (distance < nearestDistance) {
        nearest = item;
        nearestPrice = price;
        nearestDistance = distance;
      }
    }

    if (!nearest || nearestDistance > maxDistance) {
      return null;
    }
    return {
      series: nearest,
      kwh,
      avgPrice: nearestPrice,
      distance: nearestDistance,
    };
  };

  const isPointOnCaliperKnob = (clientX: number, clientY: number): boolean => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return false;
    }
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return false;
    }
    const localX = ((clientX - rect.left) / rect.width) * geometry.width;
    const localY = ((clientY - rect.top) / rect.height) * geometry.height;
    const caliperX =
      geometry.plotLeft +
      (Math.max(0, Math.min(curveData.xMax, monthlyKwh)) / curveData.xMax) * geometry.plotW;
    return Math.hypot(localX - caliperX, localY - animRef.current.horizonY) <= geometry.dialOuterR + 4;
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!event.isPrimary || dragStateRef.current.active || (event.button !== 0 && event.pointerType === 'mouse')) {
      return;
    }
    const startedOnKnob = isPointOnCaliperKnob(event.clientX, event.clientY);
    const rect = event.currentTarget.getBoundingClientRect();
    const label = startedOnKnob ? undefined : findEndLabel(event.clientX, event.clientY, rect);
    const endTick = endTickHit.current;
    const localX = (event.clientX - rect.left) * geometry.width / rect.width;
    const localY = (event.clientY - rect.top) * geometry.height / rect.height;
    const startedOnEndTick = !startedOnKnob && !label && !!endTick &&
      localX >= endTick.left - 2 && localX <= endTick.right + 2 &&
      localY >= endTick.baseline - 11 && localY <= endTick.baseline + 4;
    if (startedOnKnob || label || startedOnEndTick) reserveCurvePress(event.nativeEvent);
    const hit = startedOnKnob || label || startedOnEndTick
      ? null
      : findNearestSeries(event.clientX, event.clientY, isCompact ? 16 : 14);
    const clickedCurveCode = label?.provinceCode ?? hit?.series.province.code ?? null;
    const lockedXMax = curveData.xMax;
    const isMouse = event.pointerType === 'mouse';
    const clientScale = rect.width / geometry.width;
    const plotClientLeft = rect.left + geometry.plotLeft * clientScale;
    const plotClientWidth = geometry.plotW * clientScale;
    const caliperX = plotClientLeft + (monthlyKwh / lockedXMax) * plotClientWidth;
    const grabOffset = startedOnKnob ? event.clientX - caliperX : 0;

    dragStateRef.current = {
      active: true,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      plotClientLeft,
      plotClientWidth,
      grabOffset,
      moved: false,
      captured: isMouse,
      lockedXMax,
      curveCode: clickedCurveCode,
      startedOnKnob,
      startedOnLabel: Boolean(label),
      startedOnEndTick,
    };
    updateHover(null);
    if (isMouse) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (prefersReducedMotion()) {
      renderOnceRef.current?.();
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    if (isPaperPressEvent(event.nativeEvent)) return;
    const drag = dragStateRef.current;
    if (!drag.active || drag.pointerId !== event.pointerId) {
      if (!demo && event.pointerType === 'mouse' && event.buttons === 0) {
        const canvas = canvasRef.current;
        if (!canvas) {
          return;
        }
        const rect = canvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) {
          return;
        }
        const label = findEndLabel(event.clientX, event.clientY, rect);
        if (label) {
          isNearCaliperRef.current = false;
          updateHover({ code: label.provinceCode, point: null });
          return;
        }
        if (isCompact) {
          updateHover(null);
          return;
        }
        const lx = ((event.clientX - rect.left) / rect.width) * geometry.width;
        const ly = ((event.clientY - rect.top) / rect.height) * geometry.height;
        const caliperX =
          geometry.plotLeft +
          (Math.max(0, Math.min(curveData.xMax, monthlyKwh)) / curveData.xMax) * geometry.plotW;
        const nearKnob = Math.hypot(lx - caliperX, ly - animRef.current.horizonY) <= geometry.dialOuterR + 4;
        isNearCaliperRef.current = nearKnob;

        if (nearKnob) {
          updateHover(null);
          return;
        }

        const hit = findNearestSeries(event.clientX, event.clientY, 14);
        if (!hit) {
          updateHover(null);
          return;
        }

        const snappedKwh = Math.round(hit.kwh / 5) * 5;
        const res = calcProvinceBill(hit.series.province, snappedKwh, mode, hit.series.region.id);
        const atSameUsage = calcProvinceBill(selectedResult.province, snappedKwh, mode, selectedResult.region.id);
        const x = event.clientX - rect.left;
        const y = event.clientY - rect.top;
        const readingBottom = (readingRef.current?.getBoundingClientRect().bottom ?? rect.top) - rect.top;
        const titleBottom = lx < geometry.titleClearRight ? geometry.titleClearBottom : 0;
        const clearTop = Math.max(readingBottom, titleBottom);
        const below = y - 80 < clearTop;
        const right = geometry.plotRight * rect.width / geometry.width;
        updateHover({
          code: hit.series.province.code,
          point: {
            name: formatProvinceWithRegion(hit.series.province.province, hit.series.region),
            kwh: snappedKwh,
            avgPrice: res.avgPrice,
            deltaPrice: res.avgPrice - atSameUsage.avgPrice,
            x: Math.max(180, Math.min(right - 180, below ? x - 106 : x)),
            y: below ? Math.max(y + 16, clearTop + 12) : y - 14,
            below,
          },
        });
      }
      return;
    }

    if (!drag.moved) {
      const intent = curvePointerIntent(event.clientX - drag.startX, event.clientY - drag.startY, drag.pointerType);
      if (intent === 'cancelled' || (drag.startedOnLabel && intent === 'dragging')) {
        handlePointerCancel(event);
        return;
      }
      if (intent === 'waiting') {
        return;
      }
      drag.moved = true;
      if (!drag.captured) {
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.captured = true;
      }
    }
    const next = clientXToKwh(event.clientX - drag.grabOffset);
    if (next !== monthlyKwh) {
      if (!isDraggingRef.current) {
        setDraggingState(true);
      }
      onChangeKwh(next);
    }
  };

  const finishPointer = useCallback((id: number, canvas: HTMLCanvasElement): void => {
    const drag = dragStateRef.current;
    if (!drag.active || drag.pointerId !== id) {
      return;
    }
    const { captured, pointerId } = drag;
    drag.active = false;
    drag.moved = false;
    drag.captured = false;
    drag.curveCode = null;
    drag.startedOnKnob = false;
    drag.startedOnLabel = false;
    drag.startedOnEndTick = false;
    if (isDraggingRef.current) {
      setDraggingState(false);
    }
    if (captured && canvas.hasPointerCapture(pointerId)) {
      canvas.releasePointerCapture(pointerId);
    }
    intro.stop();
    if (prefersReducedMotion()) {
      renderOnceRef.current?.();
    }
  }, [intro, setDraggingState]);

  useEffect(() => {
    const listening = new AbortController();
    const options = { passive: true, signal: listening.signal };
    const cancelDrag = (): void => {
      updateHover(null);
      const canvas = canvasRef.current;
      if (canvas) finishPointer(dragStateRef.current.pointerId, canvas);
    };
    window.addEventListener('blur', cancelDrag, options);
    window.addEventListener('pagehide', cancelDrag, options);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) cancelDrag();
    }, options);
    return () => listening.abort();
  }, [finishPointer, updateHover]);

  const handlePointerCancel = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    finishPointer(event.pointerId, event.currentTarget);
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    const drag = dragStateRef.current;
    if (!drag.active || drag.pointerId !== event.pointerId) {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      handlePointerCancel(event);
      return;
    }
    const { moved, curveCode, startedOnKnob, startedOnEndTick, lockedXMax, grabOffset } = drag;
    if (moved && isDraggingRef.current) {
      onChangeKwh(clientXToKwh(event.clientX - grabOffset));
    }
    handlePointerCancel(event);
    if (!moved) {
      if (startedOnKnob || isPaperPressEvent(event.nativeEvent)) {
        return;
      }
      if (curveCode) {
        onSelectProvince(curveCode);
      } else {
        onChangeKwh(startedOnEndTick ? lockedXMax : clientXToKwh(event.clientX));
      }
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLCanvasElement>): void => {
    updateHover(null);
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

  const selectedName = formatProvinceWithRegion(selectedResult.province.province, selectedResult.region);
  const priceLabel = monthlyKwh === 0 ? '首档参考价' : '当前折合均价';
  const price = selectedResult.avgPrice.toFixed(3);
  const compareName = compareResult && formatProvinceWithRegion(compareResult.province.province, compareResult.region);
  const monthDiff = compareResult ? selectedResult.monthlyBill - compareResult.monthlyBill : 0;
  const selectedEndPrice = curveData.series.find((series) => series.province.code === selectedResult.province.code)?.endAvgPrice;
  const hover = !demo && !isDragging ? hoverInfo : null;
  const hoverCode = hover?.code;
  const preview = useMemo(() => {
    const series = hoverCode ? curveData.series.find(item => item.province.code === hoverCode) : null;
    if (!series) return null;
    return {
      name: formatProvinceWithRegion(series.province.province, series.region),
      price: calcProvinceBill(series.province, monthlyKwh, mode, series.region.id).avgPrice.toFixed(3),
    };
  }, [curveData, hoverCode, mode, monthlyKwh]);
  const hoverPoint = hover?.point;
  const caption = preview ? `试算${monthlyKwh === 0 ? '首档参考价' : '折合均价'}` : priceLabel;
  const compareSubject = preview && compareResult
    ? `${selectedResult.province.province}较${compareResult.province.province}`
    : '所选省';
  const equalBillLabel = preview && compareResult
    ? `${selectedResult.province.province}与${compareResult.province.province}同量月费相同`
    : '同量月费相同';

  return (
    <div className="curve-stage-wrap" ref={containerRef}>
      <div className="curve-current-reading" data-testid="curve-current-reading" ref={readingRef}>
        <div className="curve-current-main">
          <span className="curve-current-context">
            {getModeLabel(mode)} · {demo ? <span className="curve-demo-label">用电演示</span> : '月用电量'}
          </span>
          <span className="curve-current-caption">{caption}</span>
          <span className="curve-current-usage">
            <strong className="tnum">{formatKwh(monthlyKwh)}</strong> 度
            <span className="curve-current-province">{preview ? `预览 · ${preview.name}` : selectedName}</span>
          </span>
          <span className="curve-current-price">
            <strong className="tnum">{preview?.price ?? price}</strong> 元/度
          </span>
        </div>
        {compareResult && (
          <div className="curve-current-compare" data-testid="curve-current-compare">
            <span>{compareName} <span className="tnum">{compareResult.avgPrice.toFixed(3)}</span> 元/度</span>
            <span>
              {Math.abs(monthDiff) < 0.005
                ? equalBillLabel
                : `${compareSubject}月费${monthDiff > 0 ? '多' : '少'} ${formatYuan(Math.abs(monthDiff))} 元`}
            </span>
          </div>
        )}
      </div>

      <div className="curve-canvas-shell">
        <canvas
          ref={canvasRef}
          className={`curve-canvas${isDragging ? ' curve-canvas-dragging' : ''}${hover ? ' curve-canvas-hovering' : ''}`}
          style={{ height: `${geometry.height}px` }}
          role="slider"
          tabIndex={0}
          aria-label="31 省电价折线游标，拖动或按方向键调整月用电量"
          aria-valuemin={0}
          aria-valuemax={curveData.xMax}
          aria-valuenow={monthlyKwh}
          aria-valuetext={`${selectedName}每月 ${formatKwh(monthlyKwh)} 度，${priceLabel} ${price} 元/度`}
          aria-describedby="curve-stage-hint"
          data-testid="tariff-curve-canvas"
          data-selected-code={selectedResult.province.code}
          data-compare-code={compareResult?.province.code ?? ''}
          data-selected-end-price={selectedEndPrice?.toFixed(3)}
          data-demo={demo}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onLostPointerCapture={handlePointerCancel}
          onKeyDown={handleKeyDown}
          onPointerLeave={() => {
            isNearCaliperRef.current = false;
            updateHover(null);
          }}
        />

        {hoverPoint && (
          <div
            className={`curve-hover-tooltip${hoverPoint.below ? ' curve-hover-tooltip-below' : ''}`}
            data-testid="curve-hover-tooltip"
            style={{ left: `${hoverPoint.x}px`, top: `${hoverPoint.y}px` }}
          >
            <strong>
              {hoverPoint.name} · <span className="tnum">{hoverPoint.kwh} 度</span>
            </strong>
            <span className="tnum">
              {formatPrice(hoverPoint.avgPrice)} 元/度 · 同量较{selectedResult.province.province}{' '}
              <em
                className={
                  hoverPoint.deltaPrice > 1e-4
                    ? 'tooltip-delta-warm'
                    : hoverPoint.deltaPrice < -1e-4
                      ? 'tooltip-delta-cool'
                      : 'tooltip-delta-flat'
                }
              >
                {hoverPoint.deltaPrice > 1e-4
                  ? `+${hoverPoint.deltaPrice.toFixed(3)}`
                  : hoverPoint.deltaPrice < -1e-4
                    ? hoverPoint.deltaPrice.toFixed(3)
                    : '0.000'} 元/度
              </em>
            </span>
          </div>
        )}
      </div>

      <p className="curve-stage-hint" id="curve-stage-hint">
        拖电表调电量，点折线换省。暖线较贵，冷线较省。
      </p>
    </div>
  );
}
