import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildCurveDataset,
  computeCurveXMax,
  computeProvinceCrossovers,
  DEFAULT_X_MAX,
  resolveCalloutLayout,
  type CurveDataset,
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
import { prefersReducedMotion } from '../lib/useScrollReveal';

interface TariffCurveStageProps {
  provinces: readonly ProvinceTariff[];
  selectedRegions: Readonly<Record<string, string>>;
  selectedResult: RankedProvinceResult;
  compareResult: RankedProvinceResult | null;
  ranked: readonly RankedProvinceResult[];
  monthlyKwh: number;
  mode: CalculationMode;
  onChangeKwh: (kwh: number) => void;
  onSelectProvince: (code: string) => void;
  onDraggingChange?: (dragging: boolean) => void;
}

interface HoverInfo {
  code: string;
  name: string;
  kwh: number;
  avgPrice: number;
  deltaPrice: number;
  monthlyBill: number;
  x: number;
  y: number;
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
  anchorVelocity: number;
  pxPerYuan: number;
  pxPerYuanVelocity: number;
  revealStartTime: number | null;
  revealProgress: number;
  nudgeState: 'pending' | 'active' | 'done' | 'skipped';
  nudgeStartTime: number | null;
  nudgeOffsetKwh: number;
  dialAngle: number;
  pulsePhase: number;
  frameCount: number;
  initialized: boolean;
}

const SPRING_STIFFNESS = 185;
const SPRING_DAMPING = 22;
const REVEAL_DURATION_MS = 1000;
const NUDGE_DURATION_MS = 1200;
const NUDGE_AMPLITUDE_KWH = 30;
const DIAL_TICK_COUNT = 16;
let hasNudgedInMemory = false;
const SANS_FONT =
  '"Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
const MONO_FONT =
  '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

function easeOutExpo(t: number): number {
  if (t >= 1) {
    return 1;
  }
  return 1 - Math.pow(2, -10 * t);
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
    anim.anchorVelocity = 0;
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
  provinces,
  selectedRegions,
  selectedResult,
  compareResult,
  ranked,
  monthlyKwh,
  mode,
  onChangeKwh,
  onSelectProvince,
  onDraggingChange,
}: TariffCurveStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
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

  const hoveredCodeRef = useRef<string | null>(null);
  const isNearCaliperRef = useRef<boolean>(false);
  const isDraggingRef = useRef<boolean>(false);

  const animRef = useRef<CurveAnimState>({
    sampleKwhs: [],
    prices: new Map(),
    velocities: new Map(),
    anchorPrice: selectedResult.avgPrice,
    anchorVelocity: 0,
    pxPerYuan: 520,
    pxPerYuanVelocity: 0,
    revealStartTime: null,
    revealProgress: 0,
    nudgeState: 'pending',
    nudgeStartTime: null,
    nudgeOffsetKwh: 0,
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

  const geometry = useMemo<LayoutGeometry>(() => {
    const width = Math.max(320, containerWidth);
    const height = isCompact
      ? 312
      : isWideDesktop
        ? Math.max(540, Math.min(760, Math.round(viewportHeight * 0.62)))
        : 436;

    const pad = isCompact
      ? { left: 54, right: 20, top: 38, bottom: 44 }
      : isWideDesktop
        ? {
            left: 84,
            right: width >= 1560 ? 248 : 236,
            top: width >= 1560 ? 112 : 98,
            bottom: 48,
          }
        : { left: 74, right: 214, top: 44, bottom: 48 };

    const plotLeft = pad.left;
    const plotW = Math.max(120, width - pad.left - pad.right);
    const plotRight = plotLeft + plotW;
    const plotBottom = height - pad.bottom;

    const fallbackTitleBottom = isWideDesktop ? (width >= 1560 ? 204 : 178) : 0;
    const fallbackTitleRight = isWideDesktop
      ? Math.min(plotRight - 140, Math.max(640, width * 0.46))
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

    const safeTop = isWideDesktop
      ? Math.max(pad.top, measuredTitleBottom + 24)
      : pad.top;
    const safeBottom = plotBottom - 28;
    const minBand = isCompact ? 62 : 76;
    const desiredHorizon = isCompact
      ? Math.round((safeTop + safeBottom) * 0.5)
      : Math.round(Math.max(height * 0.54, safeTop + (safeBottom - safeTop) * 0.48));
    const horizonY = Math.max(
      safeTop + minBand,
      Math.min(safeBottom - minBand, desiredHorizon),
    );
    const plotTop = isWideDesktop ? Math.max(46, Math.min(safeTop - 16, pad.top)) : pad.top;

    return {
      width,
      height,
      isCompact,
      isWideDesktop,
      plotLeft,
      plotRight,
      plotW,
      plotTop,
      plotBottom,
      safeTop,
      safeBottom,
      horizonY,
      titleClearBottom,
      titleClearRight,
      knobR: isCompact ? 13 : 17.5,
      dialOuterR: isCompact ? 20 : 29,
      dialTickInnerR: isCompact ? 17 : 25,
      haloR: isCompact ? 26 : 38,
    };
  }, [containerWidth, isCompact, isWideDesktop, titleBounds.bottom, titleBounds.right, viewportHeight]);

  const compareCrossovers = useMemo(() => {
    if (!compareResult || compareResult.province.code === selectedResult.province.code) {
      return [];
    }
    return computeProvinceCrossovers(
      selectedResult.province,
      selectedResult.region.id,
      compareResult.province,
      compareResult.region.id,
      mode,
      curveData.xMax,
    );
  }, [compareResult, curveData.xMax, mode, selectedResult.province, selectedResult.region.id]);

  const latestRef = useRef({
    curveData,
    geometry,
    monthlyKwh,
    mode,
    selectedResult,
    compareResult,
    compareCrossovers,
    ranked,
  });
  latestRef.current = {
    curveData,
    geometry,
    monthlyKwh,
    mode,
    selectedResult,
    compareResult,
    compareCrossovers,
    ranked,
  };

  useEffect(() => {
    const anim = animRef.current;
    const reduced = prefersReducedMotion();
    syncAnimGrid(anim, curveData, selectedResult.avgPrice, reduced);

    if (reduced) {
      for (const s of curveData.series) {
        const arr = anim.prices.get(s.province.code);
        const vel = anim.velocities.get(s.province.code);
        if (arr && vel) {
          for (let i = 0; i < curveData.sampleKwhs.length; i += 1) {
            arr[i] = s.points[i].avgPrice;
            vel[i] = 0;
          }
        }
      }
      anim.anchorPrice = selectedResult.avgPrice;
      anim.anchorVelocity = 0;
      anim.revealProgress = 1;
      renderOnceRef.current?.();
    }
  }, [curveData, selectedResult.avgPrice]);

  useEffect(() => {
    if (prefersReducedMotion()) {
      renderOnceRef.current?.();
    }
  }, [
    monthlyKwh,
    selectedResult.province.code,
    selectedResult.region.id,
    compareResult?.province.code,
    compareResult?.region.id,
    mode,
    geometry,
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

    let rafId: number | null = null;
    let lastTime = performance.now();
    let reduced = prefersReducedMotion();
    let inViewport = true;

    if (reduced) {
      animRef.current.nudgeState = 'skipped';
      animRef.current.nudgeOffsetKwh = 0;
    } else if (hasNudgedInMemory) {
      animRef.current.nudgeState = 'done';
      animRef.current.nudgeOffsetKwh = 0;
    }

    const cancelNudge = (): void => {
      const anim = animRef.current;
      if (anim.nudgeState === 'pending' || anim.nudgeState === 'active') {
        anim.nudgeState = 'done';
        anim.nudgeOffsetKwh = 0;
        hasNudgedInMemory = true;
      }
    };

    const stepAndDraw = (now: number, dt: number): void => {
      const {
        curveData: cd,
        geometry: geo,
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
      if (canvas.width !== targetCanvasW || canvas.height !== targetCanvasH) {
        canvas.width = targetCanvasW;
        canvas.height = targetCanvasH;
      }

      if (reduced) {
        anim.revealProgress = 1;
        anim.nudgeState = 'skipped';
        anim.nudgeOffsetKwh = 0;
      } else {
        if (anim.revealStartTime === null) {
          anim.revealStartTime = now;
        }
        const elapsed = Math.max(0, now - anim.revealStartTime);
        anim.revealProgress = easeOutExpo(Math.min(1, elapsed / REVEAL_DURATION_MS));

        if (anim.revealProgress >= 0.995 && anim.nudgeState === 'pending') {
          anim.nudgeState = 'active';
          anim.nudgeStartTime = now;
          hasNudgedInMemory = true;
        }
        if (anim.nudgeState === 'active' && anim.nudgeStartTime !== null) {
          const nElapsed = Math.max(0, now - anim.nudgeStartTime);
          if (nElapsed >= NUDGE_DURATION_MS) {
            anim.nudgeState = 'done';
            anim.nudgeOffsetKwh = 0;
          } else {
            const p = nElapsed / NUDGE_DURATION_MS;
            const direction = baseKwh + NUDGE_AMPLITUDE_KWH <= cd.xMax ? 1 : -1;
            anim.nudgeOffsetKwh = direction * Math.sin(p * Math.PI) * NUDGE_AMPLITUDE_KWH;
          }
        }
      }

      const kwh = Math.max(0, Math.min(cd.xMax, baseKwh + anim.nudgeOffsetKwh));

      const nSamples = cd.sampleKwhs.length;
      let globalMinPrice = Number.POSITIVE_INFINITY;
      let globalMaxPrice = Number.NEGATIVE_INFINITY;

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
        }
      }

      const selAnimArr = anim.prices.get(selectedCode);
      const targetAnchorPrice = selAnimArr
        ? samplePriceAtKwh(selAnimArr, cd.sampleKwhs, kwh)
        : sel.avgPrice;

      if (reduced || dt <= 0 || isDraggingRef.current) {
        anim.anchorPrice = targetAnchorPrice;
        anim.anchorVelocity = 0;
      } else {
        const anchorDiff = targetAnchorPrice - anim.anchorPrice;
        if (Math.abs(anchorDiff) < 1e-5 && Math.abs(anim.anchorVelocity) < 1e-5) {
          anim.anchorPrice = targetAnchorPrice;
          anim.anchorVelocity = 0;
        } else {
          const acc = anchorDiff * SPRING_STIFFNESS - anim.anchorVelocity * SPRING_DAMPING;
          anim.anchorVelocity += acc * dt;
          anim.anchorPrice += anim.anchorVelocity * dt;
        }
      }

      const availAbove = Math.max(56, geo.horizonY - geo.safeTop);
      const availBelow = Math.max(56, geo.safeBottom - geo.horizonY);
      const maxAbove = Math.max(0.08, globalMaxPrice - anim.anchorPrice);
      const maxBelow = Math.max(0.08, anim.anchorPrice - globalMinPrice);
      const maxCap = geo.isCompact ? 560 : 960;
      const strictMaxScale = Math.min(availAbove / maxAbove, availBelow / maxBelow, maxCap);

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
        geo.horizonY - (price - anim.anchorPrice) * pxPerYuan;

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
      const caliperY = geo.horizonY;
      const revealRightX = geo.plotLeft + (geo.plotW + 14) * anim.revealProgress;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, geo.width, geo.height);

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

        if (!blockedByTitle && Math.abs(py - geo.horizonY) > 14) {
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

        ctx.setLineDash([]);
        ctx.font = `400 ${geo.isCompact ? 10 : 11.5}px ${MONO_FONT}`;
        ctx.fillStyle = '#6E695F';
        ctx.textAlign = tick === 0 ? 'left' : tick === cd.xMax ? 'right' : 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(`${tick}°`, px, geo.plotBottom + 22);
      }

      if (!geo.isCompact) {
        ctx.setLineDash([]);
        ctx.font = `500 11px ${SANS_FONT}`;
        ctx.fillStyle = '#878175';
        ctx.textAlign = geo.isWideDesktop ? 'right' : 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(
          '折合均价（元/度 · 相对选中省水平基准）',
          geo.isWideDesktop ? geo.plotRight : geo.plotLeft,
          Math.max(24, geo.plotTop - 10),
        );
      }
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.rect(geo.plotLeft - 6, 0, Math.max(0, revealRightX - (geo.plotLeft - 6)), geo.height);
      ctx.clip();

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
      ctx.rect(geo.plotLeft - 4, 0, geo.plotW + 8, geo.horizonY);
      ctx.clip();
      const warmGrad = ctx.createLinearGradient(0, Math.min(envTop, geo.horizonY - 20), 0, geo.horizonY);
      warmGrad.addColorStop(0, 'rgba(245, 158, 66, 0.56)');
      warmGrad.addColorStop(0.45, 'rgba(232, 99, 67, 0.36)');
      warmGrad.addColorStop(1, 'rgba(242, 160, 136, 0.11)');
      ctx.fillStyle = warmGrad;
      ctx.fillRect(geo.plotLeft - 4, 0, geo.plotW + 8, geo.horizonY);
      if (patternsRef.current.warm) {
        ctx.fillStyle = patternsRef.current.warm;
        ctx.fillRect(geo.plotLeft - 4, 0, geo.plotW + 8, geo.horizonY);
      }
      ctx.restore();

      ctx.save();
      traceEnvelopePath();
      ctx.clip();
      ctx.beginPath();
      ctx.rect(geo.plotLeft - 4, geo.horizonY, geo.plotW + 8, geo.height - geo.horizonY);
      ctx.clip();
      const coolGrad = ctx.createLinearGradient(
        0,
        geo.horizonY,
        0,
        Math.max(envBottom, geo.horizonY + 20),
      );
      coolGrad.addColorStop(0, 'rgba(92, 115, 204, 0.13)');
      coolGrad.addColorStop(0.5, 'rgba(75, 99, 191, 0.34)');
      coolGrad.addColorStop(1, 'rgba(61, 82, 168, 0.52)');
      ctx.fillStyle = coolGrad;
      ctx.fillRect(geo.plotLeft - 4, geo.horizonY, geo.plotW + 8, geo.height - geo.horizonY);
      if (patternsRef.current.cool) {
        ctx.fillStyle = patternsRef.current.cool;
        ctx.fillRect(geo.plotLeft - 4, geo.horizonY, geo.plotW + 8, geo.height - geo.horizonY);
      }
      ctx.restore();

      const drawEnvelopeEdge = (ys: Float64Array, aboveColor: string, belowColor: string): void => {
        ctx.save();
        ctx.beginPath();
        ctx.rect(geo.plotLeft - 4, 0, geo.plotW + 8, geo.horizonY);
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
        ctx.rect(geo.plotLeft - 4, geo.horizonY, geo.plotW + 8, geo.height - geo.horizonY);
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
      drawEnvelopeEdge(lowerYs, 'rgba(232, 99, 67, 0.44)', 'rgba(61, 82, 168, 0.52)');

      const hoveredCode = hoveredCodeRef.current;

      const drawProvinceCurvesClipped = (aboveHorizon: boolean): void => {
        ctx.save();
        ctx.beginPath();
        if (aboveHorizon) {
          ctx.rect(geo.plotLeft - 4, 0, geo.plotW + 8, geo.horizonY);
        } else {
          ctx.rect(geo.plotLeft - 4, geo.horizonY, geo.plotW + 8, geo.height - geo.horizonY);
        }
        ctx.clip();

        for (const s of cd.series) {
          const code = s.province.code;
          if (code === selectedCode) {
            continue;
          }
          const ys = ysByCode.get(code);
          if (!ys) {
            continue;
          }
          const isTibet = code === 'XZ';
          const isXinjiang = code === 'XJ';
          const isSpecial = isTibet || isXinjiang;
          const isHovered = hoveredCode === code;

          ctx.beginPath();
          for (let i = 0; i < nSamples; i += 1) {
            if (i === 0) {
              ctx.moveTo(sampleXs[i], ys[i]);
            } else {
              ctx.lineTo(sampleXs[i], ys[i]);
            }
          }

          if (isHovered) {
            ctx.strokeStyle = isSpecial
              ? '#147A70'
              : aboveHorizon
                ? '#C84B31'
                : '#35499C';
            ctx.lineWidth = 2.5;
            ctx.globalAlpha = 0.96;
          } else if (isSpecial) {
            ctx.strokeStyle = aboveHorizon ? '#C96A2A' : '#1B8E82';
            ctx.lineWidth = isTibet && curMode === 'summer_jul' ? 2.1 : 1.55;
            ctx.globalAlpha = isTibet && curMode === 'summer_jul' ? 0.92 : 0.8;
          } else {
            ctx.strokeStyle = aboveHorizon ? '#D85134' : '#4B63BF';
            ctx.lineWidth = aboveHorizon ? 1.2 : 1.15;
            ctx.globalAlpha = aboveHorizon ? 0.56 : 0.48;
          }
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        ctx.restore();
      };

      drawProvinceCurvesClipped(true);
      drawProvinceCurvesClipped(false);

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
        ctx.beginPath();
        for (let i = 0; i < nSamples; i += 1) {
          if (i === 0) {
            ctx.moveTo(sampleXs[i], selYs[i]);
          } else {
            ctx.lineTo(sampleXs[i], selYs[i]);
          }
        }
        ctx.strokeStyle = 'rgba(247, 245, 240, 0.84)';
        ctx.lineWidth = geo.isCompact ? 4.8 : 5.4;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();

        ctx.beginPath();
        for (let i = 0; i < nSamples; i += 1) {
          if (i === 0) {
            ctx.moveTo(sampleXs[i], selYs[i]);
          } else {
            ctx.lineTo(sampleXs[i], selYs[i]);
          }
        }
        ctx.strokeStyle = '#181714';
        ctx.lineWidth = geo.isCompact ? 2.6 : 3.0;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();

        if (!reduced && anim.revealProgress > 0.92) {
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
          const xzYs = ysByCode.get('XZ');
          if (xzYs && selectedCode !== 'XZ') {
            drawPolylinePulse(
              ctx,
              sampleXs,
              xzYs,
              (anim.pulsePhase + 0.37) % 1,
              geo.isCompact ? 30 : 48,
              'rgba(42, 157, 143, 0.48)',
              'rgba(220, 250, 246, 0.86)',
              1.7,
            );
          }
          const xjYs = ysByCode.get('XJ');
          if (xjYs && selectedCode !== 'XJ') {
            drawPolylinePulse(
              ctx,
              sampleXs,
              xjYs,
              (anim.pulsePhase + 0.68) % 1,
              geo.isCompact ? 30 : 48,
              'rgba(91, 115, 200, 0.44)',
              'rgba(232, 238, 255, 0.82)',
              1.6,
            );
          }
        }
      }

      ctx.restore();

      if (compareCode && cmp) {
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
          const cx = xScale(cross.kwh);
          const cy = yScale(cross.avgPrice);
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

            const chosen =
              candidates.find((c) => !overlapsExisting(c.x, c.y, tagW, tagH)) ?? candidates[0];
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

        if (!geo.isCompact) {
          const billDiff = sel.monthlyBill - cmp.monthlyBill;
          const annualDiff = sel.annualBill - cmp.annualBill;
          const absM = Math.abs(billDiff);
          const absY = Math.abs(annualDiff);
          const cmpName = formatProvinceCardName(cmp.province.province, cmp.region);
          const selName = formatProvinceCardName(sel.province.province, sel.region);
          const pkText =
            absM < 0.005
              ? `PK ${cmpName}：当前同价（¥${formatYuan(sel.monthlyBill)}/月）`
              : `PK ${cmpName}：${selName}${billDiff > 0 ? '贵' : '省'} ¥${formatYuan(absM)}/月 · 年差 ¥${formatYuan(absY)}`;
          ctx.font = `600 11.5px ${SANS_FONT}`;
          const pkW = ctx.measureText(pkText).width + 20;
          const pkH = 25;
          const pkX = Math.max(geo.titleClearRight + 12, geo.plotRight - pkW);
          const pkY = Math.max(20, geo.plotTop - 32);
          drawRoundedRectPath(ctx, pkX, pkY, pkW, pkH, 12.5);
          ctx.fillStyle = 'rgba(253, 251, 247, 0.94)';
          ctx.fill();
          ctx.strokeStyle = billDiff > 0 ? 'rgba(200, 75, 49, 0.42)' : 'rgba(14, 138, 125, 0.44)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = billDiff > 0 ? '#C84B31' : '#0E7368';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(pkText, pkX + pkW * 0.5, pkY + pkH * 0.5 + 0.5);
        }
        ctx.restore();
      }

      ctx.save();
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(24, 23, 20, 0.42)';
      ctx.lineWidth = 1.05;
      ctx.moveTo(geo.plotLeft, geo.horizonY);
      ctx.lineTo(geo.plotRight, geo.horizonY);
      ctx.stroke();

      const benchBadgeW = geo.isCompact ? 46 : 62;
      const benchBadgeH = 20;
      const benchBadgeX = Math.max(4, geo.plotLeft - benchBadgeW - (geo.isCompact ? 6 : 10));
      const benchBadgeY = geo.horizonY - benchBadgeH * 0.5;
      drawRoundedRectPath(ctx, benchBadgeX, benchBadgeY, benchBadgeW, benchBadgeH, 10);
      ctx.fillStyle = '#1C1B18';
      ctx.fill();
      ctx.font = `600 ${geo.isCompact ? 9.5 : 10.5}px ${MONO_FONT}`;
      ctx.fillStyle = '#FDFBF7';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`¥${anim.anchorPrice.toFixed(2)}`, benchBadgeX + benchBadgeW * 0.5, geo.horizonY + 0.5);
      ctx.restore();

      if (!geo.isCompact) {
        const sortedEnd = [...cd.series].sort((a, b) => {
          const aArr = anim.prices.get(a.province.code);
          const bArr = anim.prices.get(b.province.code);
          const aEnd = aArr ? aArr[aArr.length - 1] : a.endAvgPrice;
          const bEnd = bArr ? bArr[bArr.length - 1] : b.endAvgPrice;
          return bEnd - aEnd;
        });
        const highest = sortedEnd[0];
        const lowest = sortedEnd[sortedEnd.length - 1];
        const selectedSeries =
          cd.series.find((item) => item.province.code === selectedCode) ?? cd.series[0];
        const tibet = cd.series.find((item) => item.province.code === 'XZ');
        const beijing = cd.series.find((item) => item.province.code === 'BJ');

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
        if (compareCode) {
          const cmpSeries = cd.series.find((item) => item.province.code === compareCode);
          pushPick(cmpSeries);
        }
        if (curMode === 'summer_jul' && tibet) {
          pushPick(tibet);
        } else if (beijing) {
          pushPick(beijing);
        }
        pushPick(lowest);

        const callouts = resolveCalloutLayout(
          picks.map((item) => {
            const arr = anim.prices.get(item.province.code);
            const endPrice = arr ? arr[arr.length - 1] : item.endAvgPrice;
            const delta = endPrice - anim.anchorPrice;
            const isSel = item.province.code === selectedCode;
            const isHigh = item.province.code === highest.province.code;
            const isLow = item.province.code === lowest.province.code;
            const shortName = formatProvinceCardName(item.province.province, item.region);
            const deltaStr =
              Math.abs(delta) < 0.005
                ? '0.00'
                : `${delta > 0 ? '+' : ''}${delta.toFixed(2)}`;
            const label = isSel
              ? `${shortName} ¥${endPrice.toFixed(3)}/度`
              : `${shortName} ¥${endPrice.toFixed(3)}/度 (${deltaStr})`;
            return {
              provinceCode: item.province.code,
              label,
              avgPrice: endPrice,
              rawY: yScale(endPrice),
              isSelected: isSel,
              tone: isSel ? 'selected' : isHigh ? 'high' : isLow ? 'low' : 'neutral',
            };
          }),
          Math.max(24, geo.plotTop + 6),
          geo.plotBottom - 4,
          22,
        );

        const nearRightEdge = caliperX > geo.plotRight - 72;
        const baseCalloutX = geo.plotRight + (nearRightEdge ? 38 : 22);

        ctx.save();
        for (const item of callouts) {
          const fill =
            item.tone === 'selected'
              ? '#181714'
              : item.tone === 'high'
                ? '#C84B31'
                : item.tone === 'low'
                  ? '#1B8E82'
                  : item.avgPrice >= anim.anchorPrice
                    ? '#A84830'
                    : '#3E53A6';
          const avoidKnob =
            nearRightEdge && Math.abs(item.y - geo.horizonY) < geo.dialOuterR + 14;
          const textX = avoidKnob ? Math.min(geo.width - 170, baseCalloutX + 12) : baseCalloutX;

          ctx.beginPath();
          ctx.strokeStyle = fill;
          ctx.globalAlpha = 0.38;
          ctx.lineWidth = 1;
          ctx.moveTo(geo.plotRight + 4, item.rawY);
          ctx.lineTo(textX - 6, item.y);
          ctx.stroke();

          ctx.globalAlpha = 1;
          ctx.font = `${item.isSelected ? 700 : 500} 11.5px ${SANS_FONT}`;
          ctx.fillStyle = fill;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(item.label, textX, item.y);
        }
        ctx.restore();
      }

      const breathe = reduced ? 0.5 : 0.5 + 0.5 * Math.sin(now * 0.0022);
      const activeCaliper = isDraggingRef.current || isNearCaliperRef.current;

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
      ctx.lineTo(caliperX, geo.plotBottom);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.translate(caliperX, caliperY);

      const haloRadius = geo.haloR * (0.94 + breathe * 0.14);
      const upperHalo = ctx.createRadialGradient(0, -4, 4, 0, -4, haloRadius);
      upperHalo.addColorStop(0, 'rgba(245, 158, 66, 0.24)');
      upperHalo.addColorStop(0.55, 'rgba(232, 99, 67, 0.12)');
      upperHalo.addColorStop(1, 'rgba(232, 99, 67, 0)');
      ctx.save();
      ctx.beginPath();
      ctx.rect(-haloRadius - 4, -haloRadius - 4, (haloRadius + 4) * 2, haloRadius + 4);
      ctx.clip();
      ctx.fillStyle = upperHalo;
      ctx.beginPath();
      ctx.arc(0, 0, haloRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      const lowerHalo = ctx.createRadialGradient(0, 4, 4, 0, 4, haloRadius);
      lowerHalo.addColorStop(0, 'rgba(92, 115, 204, 0.24)');
      lowerHalo.addColorStop(0.55, 'rgba(42, 157, 143, 0.11)');
      lowerHalo.addColorStop(1, 'rgba(61, 82, 168, 0)');
      ctx.save();
      ctx.beginPath();
      ctx.rect(-haloRadius - 4, 0, (haloRadius + 4) * 2, haloRadius + 4);
      ctx.clip();
      ctx.fillStyle = lowerHalo;
      ctx.beginPath();
      ctx.arc(0, 0, haloRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (!isDraggingRef.current) {
        const ringR = geo.dialOuterR + 2 + breathe * 4.5;
        ctx.beginPath();
        ctx.arc(0, 0, ringR, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(232, 99, 67, ${(0.34 - breathe * 0.22).toFixed(3)})`;
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }

      ctx.save();
      ctx.rotate(anim.dialAngle);
      ctx.beginPath();
      ctx.arc(0, 0, geo.dialOuterR, 0, Math.PI * 2);
      ctx.strokeStyle = activeCaliper
        ? 'rgba(24, 23, 20, 0.42)'
        : 'rgba(24, 23, 20, 0.24)';
      ctx.lineWidth = activeCaliper ? 1.15 : 0.95;
      ctx.stroke();

      for (let i = 0; i < DIAL_TICK_COUNT; i += 1) {
        const rad = (i * Math.PI * 2) / DIAL_TICK_COUNT;
        const isCardinal = i % 4 === 0;
        const inner = isCardinal ? geo.dialTickInnerR - 1.8 : geo.dialTickInnerR;
        ctx.beginPath();
        ctx.moveTo(Math.cos(rad) * inner, Math.sin(rad) * inner);
        ctx.lineTo(Math.cos(rad) * geo.dialOuterR, Math.sin(rad) * geo.dialOuterR);
        ctx.strokeStyle =
          isDraggingRef.current && isCardinal
            ? '#C84B31'
            : isCardinal
              ? 'rgba(24, 23, 20, 0.56)'
              : 'rgba(24, 23, 20, 0.26)';
        ctx.lineWidth = isCardinal ? 1.25 : 0.85;
        ctx.stroke();
      }
      ctx.restore();

      ctx.save();
      ctx.shadowColor = 'rgba(24, 23, 20, 0.18)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 3;
      ctx.beginPath();
      ctx.arc(0, 0, geo.knobR, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(0, 0, geo.knobR, 0, Math.PI * 2);
      ctx.strokeStyle = isDraggingRef.current ? '#C84B31' : '#181714';
      ctx.lineWidth = isDraggingRef.current ? 2.4 : 2.1;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, geo.knobR - 3.6, 0, Math.PI * 2);
      ctx.strokeStyle = isDraggingRef.current ? '#F2A088' : '#E4DFD4';
      ctx.lineWidth = 0.9;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, -geo.knobR, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = '#C84B31';
      ctx.fill();

      ctx.font = `600 ${geo.isCompact ? 10.5 : 12.5}px ${MONO_FONT}`;
      ctx.fillStyle = isDraggingRef.current ? '#C84B31' : '#181714';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('‹ ›', 0, 0.5);
      ctx.restore();

      const pillText = `${formatKwh(kwh)} 度/月`;
      ctx.save();
      ctx.font = `600 ${geo.isCompact ? 10.5 : 11.5}px ${MONO_FONT}`;
      const pillTextW = ctx.measureText(pillText).width;
      const pillW = Math.max(96, Math.ceil(pillTextW + 34));
      const pillH = geo.isCompact ? 24 : 27;
      const pillOffset = geo.isCompact ? 34 : 48;
      const pillBelowY = caliperY + pillOffset;
      const pillAboveY = caliperY - pillOffset;
      const shouldFlipAbove = pillBelowY + pillH * 0.5 > geo.plotBottom - 8;
      const pillY = shouldFlipAbove
        ? Math.max(geo.plotTop + pillH * 0.5 + 4, pillAboveY)
        : pillBelowY;
      const pillCenterX = Math.max(
        geo.plotLeft + pillW * 0.5,
        Math.min(geo.plotRight - pillW * 0.5, caliperX),
      );

      ctx.save();
      ctx.shadowColor = 'rgba(24, 23, 20, 0.13)';
      ctx.shadowBlur = 9;
      ctx.shadowOffsetY = 2;
      drawRoundedRectPath(
        ctx,
        pillCenterX - pillW * 0.5,
        pillY - pillH * 0.5,
        pillW,
        pillH,
        pillH * 0.5,
      );
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.restore();

      drawRoundedRectPath(
        ctx,
        pillCenterX - pillW * 0.5,
        pillY - pillH * 0.5,
        pillW,
        pillH,
        pillH * 0.5,
      );
      ctx.strokeStyle = '#D4CEC2';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(pillCenterX - pillW * 0.5 + 12, pillY, 2.7, 0, Math.PI * 2);
      ctx.fillStyle = '#C84B31';
      ctx.fill();

      ctx.fillStyle = '#181714';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pillText, pillCenterX + 4, pillY + 0.5);

      if (!geo.isCompact && !shouldFlipAbove && pillY + pillH * 0.5 + 22 < geo.plotBottom - 2) {
        const microLabel = '左右拖动电表游标 · 停在你家的月用电量';
        ctx.font = `400 10.5px ${SANS_FONT}`;
        const labelW = ctx.measureText(microLabel).width;
        const captionW = labelW + 14;
        const captionH = 17;
        const captionX = Math.max(
          geo.plotLeft + captionW * 0.5,
          Math.min(geo.plotRight - captionW * 0.5, pillCenterX),
        );
        const captionY = pillY + pillH * 0.5 + 15;
        drawRoundedRectPath(
          ctx,
          captionX - captionW * 0.5,
          captionY - captionH * 0.5,
          captionW,
          captionH,
          8.5,
        );
        ctx.fillStyle = 'rgba(247, 245, 240, 0.88)';
        ctx.fill();
        ctx.fillStyle = isDraggingRef.current
          ? 'rgba(118, 113, 102, 0.48)'
          : 'rgba(96, 91, 82, 0.86)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(microLabel, captionX, captionY + 0.5);
      }
      ctx.restore();

      anim.frameCount += 1;
      canvas.dataset.frameCount = String(anim.frameCount);
      canvas.dataset.kwh = String(Math.round(kwh));
      canvas.dataset.baseKwh = String(baseKwh);
      canvas.dataset.anchorPrice = anim.anchorPrice.toFixed(4);
      canvas.dataset.horizonY = String(geo.horizonY);
      canvas.dataset.caliperX = caliperX.toFixed(1);
      canvas.dataset.pxPerYuan = pxPerYuan.toFixed(1);
      canvas.dataset.selectedCode = selectedCode;
      canvas.dataset.compareCode = compareCode ?? '';
      canvas.dataset.nudgeState = anim.nudgeState;
    };

    renderOnceRef.current = () => {
      stepAndDraw(performance.now(), 0);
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
      } else if (!reduced && inViewport) {
        startLoop();
      }
    };

    const observer =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver((entries) => {
            inViewport = entries.some((entry) => entry.isIntersecting);
            if (inViewport && !document.hidden && !reduced) {
              startLoop();
            } else {
              stopLoop();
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
        animRef.current.nudgeState = 'skipped';
        animRef.current.nudgeOffsetKwh = 0;
        stopLoop();
        stepAndDraw(performance.now(), 0);
      } else if (inViewport) {
        startLoop();
      }
    };

    stepAndDraw(performance.now(), 0);
    if (!reduced) {
      startLoop();
    }

    window.addEventListener('pointerdown', cancelNudge, { passive: true });
    window.addEventListener('keydown', cancelNudge, { passive: true });
    window.addEventListener('scroll', cancelNudge, { passive: true });
    document.addEventListener('visibilitychange', handleVisibility);
    mql?.addEventListener?.('change', handleMotionChange);

    return () => {
      stopLoop();
      observer?.disconnect();
      renderOnceRef.current = null;
      window.removeEventListener('pointerdown', cancelNudge);
      window.removeEventListener('keydown', cancelNudge);
      window.removeEventListener('scroll', cancelNudge);
      document.removeEventListener('visibilitychange', handleVisibility);
      mql?.removeEventListener?.('change', handleMotionChange);
    };
  }, []);

  const setDraggingState = (next: boolean): void => {
    isDraggingRef.current = next;
    setIsDragging(next);
    onDraggingChange?.(next);
  };

  const clientXToKwh = (clientX: number, lockedXMax: number): number => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return monthlyKwh;
    }
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0) {
      return monthlyKwh;
    }
    const localX = ((clientX - rect.left) / rect.width) * geometry.width;
    const ratio = Math.max(0, Math.min(1, (localX - geometry.plotLeft) / geometry.plotW));
    const step = lockedXMax > DEFAULT_X_MAX ? 10 : 5;
    const raw = Math.round((ratio * lockedXMax) / step) * step;
    return Math.max(0, Math.min(lockedXMax, raw));
  };

  const getCurrentYScale = (): ((price: number) => number) => {
    const anim = animRef.current;
    return (price: number) => geometry.horizonY - (price - anim.anchorPrice) * anim.pxPerYuan;
  };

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
    if (localX < geometry.plotLeft - 8 || localX > geometry.plotRight + 8) {
      return null;
    }
    const ratio = Math.max(0, Math.min(1, (localX - geometry.plotLeft) / geometry.plotW));
    const kwh = ratio * curveData.xMax;
    const yScale = getCurrentYScale();
    const anim = animRef.current;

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
    return Math.hypot(localX - caliperX, localY - geometry.horizonY) <= geometry.knobR + 7;
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    if (event.button !== 0 && event.pointerType === 'mouse') {
      return;
    }
    const startedOnKnob = isPointOnCaliperKnob(event.clientX, event.clientY);
    const hit = startedOnKnob
      ? null
      : findNearestSeries(event.clientX, event.clientY, isCompact ? 16 : 14);
    const clickedCurveCode = hit ? hit.series.province.code : null;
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
    hoveredCodeRef.current = null;
    if (isMouse) {
      setDraggingState(true);
      event.currentTarget.setPointerCapture(event.pointerId);
      if (!clickedCurveCode && !startedOnKnob) {
        onChangeKwh(clientXToKwh(event.clientX, lockedXMax));
      }
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    const drag = dragStateRef.current;
    if (!drag.active || drag.pointerId !== event.pointerId) {
      if (!isCompact && event.pointerType === 'mouse') {
        const canvas = canvasRef.current;
        const container = containerRef.current;
        if (!canvas || !container) {
          return;
        }
        const rect = canvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) {
          return;
        }
        const lx = ((event.clientX - rect.left) / rect.width) * geometry.width;
        const ly = ((event.clientY - rect.top) / rect.height) * geometry.height;
        const caliperX =
          geometry.plotLeft +
          (Math.max(0, Math.min(curveData.xMax, monthlyKwh)) / curveData.xMax) * geometry.plotW;
        const nearKnob = Math.hypot(lx - caliperX, ly - geometry.horizonY) <= 38;
        isNearCaliperRef.current = nearKnob;

        if (nearKnob) {
          hoveredCodeRef.current = null;
          setHoverInfo(null);
          return;
        }

        const hit = findNearestSeries(event.clientX, event.clientY, 14);
        if (!hit) {
          hoveredCodeRef.current = null;
          setHoverInfo(null);
          return;
        }

        hoveredCodeRef.current = hit.series.province.code;
        const snappedKwh = Math.round(hit.kwh / 5) * 5;
        const res = calcProvinceBill(hit.series.province, snappedKwh, mode, hit.series.region.id);
        const containerRect = container.getBoundingClientRect();
        setHoverInfo({
          code: hit.series.province.code,
          name: formatProvinceWithRegion(hit.series.province.province, hit.series.region),
          kwh: snappedKwh,
          avgPrice: res.avgPrice,
          deltaPrice: res.avgPrice - animRef.current.anchorPrice,
          monthlyBill: res.monthlyBill,
          x: Math.max(108, Math.min(containerRect.width - 130, event.clientX - containerRect.left)),
          y: Math.max(48, event.clientY - containerRect.top - 14),
        });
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
          setDraggingState(false);
          return;
        }
        if (Math.abs(dx) > 5 && Math.abs(dx) >= Math.abs(dy)) {
          drag.moved = true;
          drag.captured = true;
          setDraggingState(true);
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

  const handlePointerCancel = (event: React.PointerEvent<HTMLCanvasElement>): void => {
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
    setDraggingState(false);
    if (captured && event.currentTarget.hasPointerCapture(pointerId)) {
      event.currentTarget.releasePointerCapture(pointerId);
    }
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLCanvasElement>): void => {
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
    setDraggingState(false);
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

  const handleKeyDown = (event: React.KeyboardEvent<HTMLCanvasElement>): void => {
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

  return (
    <div className="curve-stage-wrap" ref={containerRef}>
      {isCompact && (
        <div className="curve-mobile-legend">
          <span className="curve-mobile-legend-item">
            <i className="curve-legend-line curve-legend-line-ink" />
            {formatProvinceCardName(selectedResult.province.province, selectedResult.region)}{' '}
            <strong className="tnum">¥{selectedResult.avgPrice.toFixed(3)}/度</strong>
          </span>
          <span className="curve-mobile-legend-range tnum">0° – {curveData.xMax}°</span>
        </div>
      )}

      <div className="curve-canvas-shell">
        <canvas
          ref={canvasRef}
          className={`curve-canvas${isDragging ? ' curve-canvas-dragging' : ''}${hoverInfo ? ' curve-canvas-hovering' : ''}`}
          style={{ width: `${geometry.width}px`, height: `${geometry.height}px` }}
          role="slider"
          tabIndex={0}
          aria-label="31 省电价折线游标，拖动或按方向键调整月用电量"
          aria-valuemin={0}
          aria-valuemax={curveData.xMax}
          aria-valuenow={monthlyKwh}
          aria-valuetext={`每月 ${formatKwh(monthlyKwh)} 度`}
          data-testid="tariff-curve-canvas"
          data-selected-code={selectedResult.province.code}
          data-compare-code={compareResult?.province.code ?? ''}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onKeyDown={handleKeyDown}
          onPointerLeave={() => {
            hoveredCodeRef.current = null;
            isNearCaliperRef.current = false;
            setHoverInfo(null);
          }}
        />

        {hoverInfo && !isDragging && (
          <div
            className="curve-hover-tooltip"
            data-testid="curve-hover-tooltip"
            style={{ left: `${hoverInfo.x}px`, top: `${hoverInfo.y}px` }}
          >
            <strong>
              {hoverInfo.name} · <span className="tnum">{hoverInfo.kwh}°</span>
            </strong>
            <span className="tnum">
              {formatPrice(hoverInfo.avgPrice)} 元/度 ·{' '}
              <em
                className={
                  hoverInfo.deltaPrice > 1e-4
                    ? 'tooltip-delta-warm'
                    : hoverInfo.deltaPrice < -1e-4
                      ? 'tooltip-delta-cool'
                      : 'tooltip-delta-flat'
                }
              >
                {hoverInfo.deltaPrice > 1e-4
                  ? `+${hoverInfo.deltaPrice.toFixed(3)}`
                  : hoverInfo.deltaPrice < -1e-4
                    ? hoverInfo.deltaPrice.toFixed(3)
                    : '0.000'}{' '}
                相对基准
              </em>
            </span>
          </div>
        )}
      </div>

      <p className="curve-stage-hint">
        {isCompact
          ? '左右拖动电表游标看 31 省随基准起伏 · 点击折线切换省份'
          : '水平黑线锁定当前省单价基准 · 高于基准暖金珊瑚、低于基准清澈钴蓝 · 点击任意折线切换省份'}
      </p>
    </div>
  );
}
