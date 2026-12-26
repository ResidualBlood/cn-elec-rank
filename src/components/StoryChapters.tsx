import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { resolveCalloutLayout } from '../lib/curve-data';
import { formatKwh, formatPrice, formatYuan } from '../lib/format';
import type { ShareImage } from '../lib/share-image';
import {
  buildFlowData,
  buildReversalData,
  buildSubregionData,
  getFlowPoint,
  FLOW_MAX_KWH,
  REVERSAL_CODES,
  REVERSAL_MAX_KWH,
  type SubregionBarRow,
} from '../lib/story-charts';
import {
  flowScene,
  flowShareContent,
  isReversalSeriesFocused,
  reversalScene,
  reversalShareContent,
  subregionScene,
  subregionShareContent,
} from '../lib/story-scenes';
import { createStoryShareImage } from '../lib/story-share-card';
import {
  storyScenarioState,
  type FlowStoryFocus,
  type ReversalStoryFocus,
  type StoryChapterId,
  type StoryJumpTarget,
  type StoryOrigin,
  type StorySelection,
} from '../lib/story-state';
import { calcProvinceBill, resolveRegion, type ProvinceTariff } from '../lib/tariff-calc';
import { buildShareUrl, parseUrlState } from '../lib/url-state';
import { prefersReducedMotion, useScrollReveal } from '../lib/useScrollReveal';
import { StoryDetail, useStoryDisclosure } from './StoryDetail';
import './story-interactions.css';

interface StoryChaptersProps {
  provinces: readonly ProvinceTariff[];
  returnOrigin: StoryOrigin | null;
  onViewBill: (target: StoryJumpTarget, trigger: HTMLButtonElement, origin: StoryOrigin) => void;
  onShare: (card: ShareImage) => void;
}

interface FlowParticle {
  t: number;
  speed: number;
  offset: number;
  radius: number;
  alpha: number;
  stream: 'warm' | 'hydro' | 'flat';
}

const SANS_FONT =
  '"Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
const MONO_FONT =
  '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function easeOutExpo(t: number): number {
  if (t >= 1) {
    return 1;
  }
  return 1 - Math.pow(2, -10 * t);
}

function createFlowParticles(): FlowParticle[] {
  const rand = mulberry32(704002026);
  const particles: FlowParticle[] = [];
  for (let i = 0; i < 165; i += 1) {
    const stream: FlowParticle['stream'] =
      i < 72 ? 'warm' : i < 138 ? 'hydro' : 'flat';
    particles.push({
      t: rand(),
      speed: (stream === 'hydro' ? 0.095 : stream === 'warm' ? 0.068 : 0.052) + rand() * 0.045,
      offset: (rand() - 0.5) * (stream === 'flat' ? 12 : 44),
      radius: 0.9 + rand() * 1.9,
      alpha: 0.24 + rand() * 0.52,
      stream,
    });
  }
  return particles;
}

export function StoryChapters({ provinces, returnOrigin, onViewBill, onShare }: StoryChaptersProps) {
  const act1Ref = useRef<HTMLDivElement | null>(null);
  const act2Ref = useRef<HTMLDivElement | null>(null);
  const act3Ref = useRef<HTMLDivElement | null>(null);
  const act1Revealed = useScrollReveal(act1Ref);
  const act2Revealed = useScrollReveal(act2Ref);
  const act3Revealed = useScrollReveal(act3Ref);

  const [act1HoverKwh, setAct1HoverKwh] = useState<number | null>(null);
  const [act2HoverKwh, setAct2HoverKwh] = useState<number | null>(null);
  const flowCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const flowWrapRef = useRef<HTMLDivElement | null>(null);
  const flowRedrawRef = useRef<(() => void) | null>(null);

  const provincesByCode = useMemo(() => {
    const map = new Map<string, ProvinceTariff>();
    for (const p of provinces) {
      map.set(p.code, p);
    }
    return map;
  }, [provinces]);

  const act1Data = useMemo(
    () => buildReversalData(provinces, provincesByCode),
    [provinces, provincesByCode],
  );

  const act2Data = useMemo(
    () => buildFlowData(provinces, provincesByCode),
    [provinces, provincesByCode],
  );

  const act3Data = useMemo(
    () => buildSubregionData(provincesByCode),
    [provincesByCode],
  );

  const [landing] = useState(() => ({
    hash: window.location.hash,
    state: parseUrlState(window.location.search, provinces),
  }));
  const initialReversal = landing.hash === '#story-reversal'
    && landing.state.mode === 'annual_avg' && landing.state.monthlyKwh === 400
    && (landing.state.provinceCode === 'SH' || landing.state.provinceCode === 'QH')
    ? landing.state.provinceCode : null;
  const initialFlow = landing.hash === '#story-reverse-tier'
    && landing.state.mode === 'summer_jul' && landing.state.monthlyKwh === 400
    && (landing.state.provinceCode === 'XZ' || landing.state.provinceCode === 'XJ')
    ? landing.state.provinceCode : null;
  const initialBar = landing.hash === '#story-subregions'
    && landing.state.mode === 'annual_avg' && landing.state.monthlyKwh === 200
    ? act3Data.rows.find((row) => {
        if (row.provinceCode !== landing.state.provinceCode) {
          return false;
        }
        const region = resolveRegion(provincesByCode.get(row.provinceCode)!, landing.state.selectedRegions[row.provinceCode]);
        return row.key === `${row.provinceCode}-${region.id}`;
      })
    : undefined;

  const reversal = useStoryDisclosure<ReversalStoryFocus>(initialReversal);
  const flow = useStoryDisclosure<FlowStoryFocus>(initialFlow);
  const bars = useStoryDisclosure(initialBar?.key ?? null, 'chart');
  const { restore: restoreReversal } = reversal;
  const { restore: restoreFlow } = flow;
  const { restore: restoreBar } = bars;
  useLayoutEffect(() => {
    if (returnOrigin?.chapter === 'story-reversal') {
      restoreReversal(returnOrigin.selection);
    } else if (returnOrigin?.chapter === 'story-reverse-tier') {
      restoreFlow(returnOrigin.selection);
    } else if (returnOrigin?.chapter === 'story-subregions') {
      restoreBar(returnOrigin.selection);
    }
  }, [returnOrigin, restoreReversal, restoreFlow, restoreBar]);
  const act1Focus = reversal.selection?.key ?? null;
  const act2Focus = flow.selection?.key ?? null;
  const act3Focus = bars.selection?.key ?? null;
  const act1ReadKwh = act1Focus ? 400 : act1HoverKwh;
  const act2ReadKwh = act2Focus ? act2Data.at400.kwh : (act2HoverKwh ?? act2Data.at400.kwh);
  const flowFocusRef = useRef({ kwh: act2ReadKwh, code: act2Focus });
  flowFocusRef.current = { kwh: act2ReadKwh, code: act2Focus };

  useEffect(() => {
    if (prefersReducedMotion()) {
      flowRedrawRef.current?.();
    }
  }, [act2Focus, act2ReadKwh]);

  const storyShareUrl = (chapter: StoryChapterId, target: StoryJumpTarget): string =>
    `${buildShareUrl(storyScenarioState(target), provinces)}#${chapter}`;

  useEffect(() => {
    const canvas = flowCanvasRef.current;
    const wrap = flowWrapRef.current;
    if (!canvas || !wrap) {
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    const particles = createFlowParticles();
    let width = Math.max(320, Math.round(wrap.getBoundingClientRect().width));
    let height = canvas.clientHeight;
    let dpr = Math.min(2, window.devicePixelRatio || 1);
    let rafId: number | null = null;
    let lastTime = performance.now();
    let frameCount = 0;
    let reduced = prefersReducedMotion();
    let inViewport = false;
    let revealStartTime: number | null = null;
    let revealProgress = reduced ? 1 : 0;

    const pts = act2Data.points;
    const minP = act2Data.minPrice;
    const maxP = act2Data.maxPrice;

    const sampleFlow = (t: number) => {
      const clamped = Math.max(0, Math.min(1, t));
      const idxFloat = clamped * (pts.length - 1);
      const lo = Math.floor(idxFloat);
      const hi = Math.min(pts.length - 1, lo + 1);
      const f = idxFloat - lo;
      const a = pts[lo];
      const b = pts[hi];
      return {
        maxPrice: a.maxPrice + (b.maxPrice - a.maxPrice) * f,
        meanPrice: a.meanPrice + (b.meanPrice - a.meanPrice) * f,
        xzPrice: a.xzPrice + (b.xzPrice - a.xzPrice) * f,
        xjPrice: a.xjPrice + (b.xjPrice - a.xjPrice) * f,
      };
    };

    const resize = (): void => {
      const rect = wrap.getBoundingClientRect();
      width = Math.max(320, Math.round(rect.width));
      height = canvas.clientHeight;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      if (reduced) {
        drawFrame(performance.now(), 0);
      }
    };

    const drawFrame = (now: number, dt: number): void => {
      const sec = now * 0.001;
      const compact = width < 680;
      const padL = compact ? 42 : Math.max(56, Math.min(140, width * 0.065));
      const padR = compact ? 20 : Math.max(56, Math.min(140, width * 0.065));
      const padT = 32;
      const padB = 42;
      const plotW = Math.max(120, width - padL - padR);
      const plotH = Math.max(120, height - padT - padB);

      const xOf = (kwh: number): number => padL + (kwh / FLOW_MAX_KWH) * plotW;
      const yOf = (price: number): number =>
        padT + plotH - ((price - minP) / (maxP - minP)) * plotH;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      if (reduced) {
        revealProgress = 1;
      } else if (inViewport) {
        if (revealStartTime === null) {
          revealStartTime = now;
        }
        revealProgress = easeOutExpo(Math.min(1, Math.max(0, (now - revealStartTime) / 1000)));
      }

      const ticks = [0.35, 0.45, 0.55, 0.65, 0.75];
      ctx.save();
      for (const tick of ticks) {
        if (tick < minP || tick > maxP) {
          continue;
        }
        const py = yOf(tick);
        ctx.beginPath();
        ctx.setLineDash([2, 5]);
        ctx.strokeStyle = 'rgba(206, 198, 184, 0.48)';
        ctx.lineWidth = 0.8;
        ctx.moveTo(padL, py);
        ctx.lineTo(padL + plotW, py);
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.font = `400 ${compact ? 10 : 11}px ${MONO_FONT}`;
        ctx.fillStyle = '#857F73';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(tick.toFixed(2), padL - 10, py);
      }

      for (const bp of [100, 200, 400]) {
        const px = xOf(bp);
        ctx.beginPath();
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = bp === 400 ? 'rgba(200, 75, 49, 0.34)' : 'rgba(27, 142, 130, 0.36)';
        ctx.lineWidth = 0.9;
        ctx.moveTo(px, padT);
        ctx.lineTo(px, padT + plotH);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      for (const xTick of [0, 100, 200, 300, 400, 500, 600]) {
        const px = xOf(xTick);
        ctx.font = `400 ${compact ? 10 : 11}px ${MONO_FONT}`;
        ctx.fillStyle = '#756F64';
        ctx.textAlign = xTick === 0 ? 'left' : xTick === 600 ? 'right' : 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(`${xTick}°`, px, padT + plotH + 22);
      }
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.rect(padL - 4, 0, Math.max(0, (plotW + 10) * revealProgress), height);
      ctx.clip();

      ctx.beginPath();
      pts.forEach((pt, idx) => {
        const px = xOf(pt.kwh);
        const py = yOf(pt.maxPrice);
        if (idx === 0) {
          ctx.moveTo(px, py);
        } else {
          ctx.lineTo(px, py);
        }
      });
      for (let i = pts.length - 1; i >= 0; i -= 1) {
        ctx.lineTo(xOf(pts[i].kwh), yOf(pts[i].meanPrice));
      }
      ctx.closePath();
      const warmGrad = ctx.createLinearGradient(0, padT, 0, padT + plotH * 0.68);
      warmGrad.addColorStop(0, 'rgba(245, 158, 66, 0.44)');
      warmGrad.addColorStop(0.55, 'rgba(232, 99, 67, 0.28)');
      warmGrad.addColorStop(1, 'rgba(232, 99, 67, 0.06)');
      ctx.fillStyle = warmGrad;
      ctx.fill();

      ctx.beginPath();
      pts.forEach((pt, idx) => {
        const px = xOf(pt.kwh);
        const py = yOf(pt.meanPrice);
        if (idx === 0) {
          ctx.moveTo(px, py);
        } else {
          ctx.lineTo(px, py);
        }
      });
      for (let i = pts.length - 1; i >= 0; i -= 1) {
        ctx.lineTo(xOf(pts[i].kwh), yOf(pts[i].xzPrice));
      }
      ctx.closePath();
      const hydroGrad = ctx.createLinearGradient(0, padT + plotH * 0.36, 0, padT + plotH);
      hydroGrad.addColorStop(0, 'rgba(92, 115, 204, 0.08)');
      hydroGrad.addColorStop(0.5, 'rgba(42, 157, 143, 0.28)');
      hydroGrad.addColorStop(1, 'rgba(27, 142, 130, 0.46)');
      ctx.fillStyle = hydroGrad;
      ctx.fill();
      ctx.restore();

      for (const p of particles) {
        if (!reduced && dt > 0) {
          p.t = (p.t + p.speed * dt) % 1;
        }
        const s = sampleFlow(p.t);
        const px = padL + p.t * plotW;
        let py: number;
        let color: string;
        if (p.stream === 'warm') {
          const base = yOf(s.maxPrice) + (yOf(s.meanPrice) - yOf(s.maxPrice)) * (0.2 + ((p.offset + 22) / 44) * 0.72);
          py = base + Math.sin(sec * 1.4 + p.t * 10 + p.offset) * 3.5;
          color = p.offset > 0 ? '#E86343' : '#F59E42';
        } else if (p.stream === 'hydro') {
          const base = yOf(s.xzPrice) - Math.abs(p.offset) * 0.55;
          py = base + Math.cos(sec * 1.6 + p.t * 12 + p.offset) * 3.2;
          color = p.offset > 0 ? '#1B8E82' : '#4B63BF';
        } else {
          py = yOf(s.xjPrice) + p.offset * 0.45 + Math.sin(sec * 0.9 + p.t * 8) * 1.6;
          color = '#5B73C8';
        }

        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(px, py, p.radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      const drawContour = (
        getter: (pt: (typeof pts)[number]) => number,
        color: string,
        lineW: number,
        dash: number[] = [],
      ): void => {
        ctx.save();
        ctx.setLineDash(dash);
        ctx.beginPath();
        pts.forEach((pt, idx) => {
          const px = xOf(pt.kwh);
          const py = yOf(getter(pt));
          if (idx === 0) {
            ctx.moveTo(px, py);
          } else {
            ctx.lineTo(px, py);
          }
        });
        ctx.strokeStyle = color;
        ctx.lineWidth = lineW;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.restore();
      };

      drawContour((pt) => pt.maxPrice, '#D84D30', 2.2);
      drawContour((pt) => pt.meanPrice, 'rgba(130, 122, 110, 0.75)', 1.35, [4, 4]);
      drawContour((pt) => pt.xjPrice, '#4B63BF', 2.0, [6, 3]);
      drawContour((pt) => pt.xzPrice, '#158075', 2.8);
      ctx.restore();

      if (!compact) {
        const last = pts[pts.length - 1];
        ctx.font = `600 11.5px ${SANS_FONT}`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = '#C84B31';
        ctx.fillText(`全国最高 (${last.maxProvName}) ¥${last.maxPrice.toFixed(3)}`, padL + plotW, yOf(last.maxPrice) - 7);

        ctx.fillStyle = '#6E695F';
        ctx.fillText(`31 省均值 ¥${last.meanPrice.toFixed(3)}`, padL + plotW, yOf(last.meanPrice) - 6);

        ctx.textBaseline = 'top';
        ctx.fillStyle = '#158075';
        ctx.fillText(`西藏 7 月倒阶梯 ¥${last.xzPrice.toFixed(3)}`, padL + plotW, yOf(last.xzPrice) + 8);

        ctx.textBaseline = 'bottom';
        ctx.fillStyle = '#3E53A6';
        ctx.fillText(`新疆一口价 ¥${last.xjPrice.toFixed(2)}`, padL + plotW - 140, yOf(last.xjPrice) - 6);
      }

      const { kwh: focusKwh, code: focusCode } = flowFocusRef.current;
      const hx = xOf(focusKwh);
      const hs = sampleFlow(focusKwh / FLOW_MAX_KWH);
      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(24, 23, 20, 0.56)';
      ctx.lineWidth = 1.1;
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      const dots = [
        { y: yOf(hs.maxPrice), color: '#D84D30', focused: false },
        { y: yOf(hs.meanPrice), color: '#7A7469', focused: false },
        { y: yOf(hs.xjPrice), color: '#4B63BF', focused: focusCode === 'XJ' },
        { y: yOf(hs.xzPrice), color: '#158075', focused: focusCode === 'XZ' },
      ];
      for (const d of dots) {
        ctx.beginPath();
        ctx.arc(hx, d.y, d.focused ? 8 : 4.5, 0, Math.PI * 2);
        ctx.fillStyle = '#FDFBF7';
        ctx.fill();
        ctx.strokeStyle = d.color;
        ctx.lineWidth = d.focused ? 3 : 2;
        ctx.stroke();
      }
      ctx.restore();

      frameCount += 1;
      canvas.dataset.frameCount = String(frameCount);
      canvas.dataset.revealProgress = revealProgress.toFixed(2);
    };

    const tick = (now: number): void => {
      if (reduced || document.hidden || !inViewport) {
        rafId = null;
        canvas.dataset.paused = 'true';
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
      lastTime = now;
      drawFrame(now, dt);
      rafId = window.requestAnimationFrame(tick);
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

    const mql =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    const handleMotionChange = (): void => {
      reduced = prefersReducedMotion();
      if (reduced) {
        revealProgress = 1;
        stopLoop();
        drawFrame(performance.now(), 0);
      } else if (inViewport) {
        startLoop();
      }
    };

    resize();
    flowRedrawRef.current = () => drawFrame(performance.now(), 0);
    const rect0 = canvas.getBoundingClientRect();
    inViewport = rect0.top < window.innerHeight && rect0.bottom > 0;
    if (reduced) {
      revealProgress = 1;
    }
    drawFrame(performance.now(), 0);
    if (!reduced && inViewport) {
      startLoop();
    } else {
      canvas.dataset.paused = 'true';
    }

    const visObserver =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              inViewport = entries.some((entry) => entry.isIntersecting);
              if (inViewport) {
                if (reduced) {
                  revealProgress = 1;
                  drawFrame(performance.now(), 0);
                } else if (!document.hidden) {
                  startLoop();
                }
              } else {
                stopLoop();
              }
            },
            { threshold: 0.02 },
          )
        : null;
    visObserver?.observe(canvas);

    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize()) : null;
    observer?.observe(wrap);
    window.addEventListener('resize', resize, { passive: true });
    document.addEventListener('visibilitychange', handleVisibility);
    mql?.addEventListener?.('change', handleMotionChange);

    return () => {
      stopLoop();
      flowRedrawRef.current = null;
      visObserver?.disconnect();
      observer?.disconnect();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', handleVisibility);
      mql?.removeEventListener?.('change', handleMotionChange);
    };
  }, [act2Data]);

  const act1SvgW = 640;
  const act1SvgH = 350;
  const act1Pad = { left: 48, right: 64, top: 28, bottom: 38 };
  const act1PlotW = act1SvgW - act1Pad.left - act1Pad.right;
  const act1PlotH = act1SvgH - act1Pad.top - act1Pad.bottom;
  const act1X = (kwh: number): number =>
    act1Pad.left + (kwh / REVERSAL_MAX_KWH) * act1PlotW;
  const act1Y = (price: number): number =>
    act1Pad.top +
    act1PlotH -
    ((price - act1Data.yMin) / Math.max(0.05, act1Data.yMax - act1Data.yMin)) * act1PlotH;

  const act1EndLabels = useMemo(() => {
    const raw = act1Data.series.map((s) => {
      const lastPt = s.points[s.points.length - 1];
      return {
        provinceCode: s.code,
        label: s.name,
        avgPrice: lastPt.avgPrice,
        rawY: act1Y(lastPt.avgPrice),
        isSelected: false,
        tone: 'neutral' as const,
      };
    });
    const laidOut = resolveCalloutLayout(raw, act1Pad.top + 12, act1Pad.top + act1PlotH - 8, 27);
    return new Map(laidOut.map((item) => [item.provinceCode, item.y]));
  }, [act1Data]);

  const act1HoverSnapshot = useMemo(() => {
    if (act1ReadKwh === null) {
      return null;
    }
    return REVERSAL_CODES.map((cfg) => {
      const prov = provincesByCode.get(cfg.code)!;
      const res = calcProvinceBill(prov, act1ReadKwh, 'annual_avg');
      return {
        code: cfg.code,
        name: prov.province,
        color: cfg.color,
        avgPrice: res.avgPrice,
        monthlyBill: res.monthlyBill,
      };
    }).sort((a, b) => b.avgPrice - a.avgPrice);
  }, [act1ReadKwh, provincesByCode]);

  const act2HoverSnapshot = useMemo(
    () => act2ReadKwh === act2Data.at400.kwh ? act2Data.at400 : getFlowPoint(provinces, provincesByCode, act2ReadKwh),
    [act2Data, act2ReadKwh, provinces, provincesByCode],
  );

  const reversalDetails = (focus: ReversalStoryFocus) => {
    const scene = reversalScene(act1Data, focus);
    return (
      <StoryDetail
        {...scene}
        id={reversal.id}
        onClose={reversal.close}
        onViewBill={(trigger) => onViewBill(scene.target, trigger, {
          chapter: 'story-reversal', selection: { key: focus, placement: 'text' },
        })}
      />
    );
  };

  const subregionDetails = (row: SubregionBarRow, placement: StorySelection['placement']) => {
    const scene = subregionScene(act3Data, row);
    return (
      <StoryDetail
        {...scene}
        id={bars.id}
        onClose={bars.close}
        onViewBill={(trigger) => onViewBill(scene.target, trigger, {
          chapter: 'story-subregions', selection: { key: row.key, placement },
        })}
      />
    );
  };

  const flowDetails = act2Focus ? flowScene(act2Data, act2Focus) : null;
  const focusedBar = act3Data.rows.find((row) => row.key === act3Focus);
  const guangdongBar = act3Data.rows.find((row) => row.regionId === 'gd-9')!;
  const shanghaiBar = act3Data.rows.find((row) => row.provinceCode === 'SH')!;
  const innerMongoliaBar = act3Data.rows.find((row) => row.regionId === 'nm-4')!;

  return (
    <div className="story-chapters-band" aria-label="电价机制深度观察三幕长文">
      <section
        id="story-reversal"
        className="story-act-section"
        aria-label="幕一：400度大反转"
        tabIndex={-1}
        onKeyDown={reversal.onKeyDown}
      >
        <div
          ref={act1Ref}
          className={`editorial-container story-split-grid scroll-reveal-group${act1Revealed ? ' scroll-reveal-visible' : ''}`}
        >
          <div className="story-text-col scroll-reveal-item">
            <p className="editorial-kicker">01 · 阶梯反转 · 全年均摊</p>
            <h2 className="story-serif-heading">
              从 200 度到 400 度，全国电费榜发生两次大反转
            </h2>
            <div className="story-prose">
              <p>
                每月 <span className="editorial-num tnum">200</span> 度时，上海以{' '}
                <span className="editorial-num tnum">¥{formatYuan(act1Data.sh200.monthlyBill)}</span>{' '}
                排全国第 <span className="editorial-num tnum">{act1Data.sh200.rank}</span>，青海以{' '}
                <span className="editorial-num tnum">¥{formatYuan(act1Data.qh200.monthlyBill)}</span>{' '}
                垫底第 <span className="editorial-num tnum">{act1Data.qh200.rank}</span>。
              </p>
              <p>
                进入中高用电区后，海南与河南因更窄的第一档和陡峭的二三档接连登顶，到{' '}
                <span className="editorial-num tnum">400</span> 度时{' '}
                <button
                  type="button"
                  className="story-inline-trigger"
                  data-testid="story-jump-sh-400"
                  {...reversal.trigger('SH')}
                >
                  上海退至第 {act1Data.sh400.rank}（¥{formatYuan(act1Data.sh400.monthlyBill)}）
                </button>
                ，海南（<span className="editorial-num tnum">¥{formatYuan(act1Data.hi400.monthlyBill)}</span>）与河南（
                <span className="editorial-num tnum">¥{formatYuan(act1Data.ha400.monthlyBill)}</span>）包揽前二。
              </p>
              {act1Focus === 'SH' && reversalDetails('SH')}
              <p>
                低价阵营同样洗牌：青海第一档仅{' '}
                <span className="editorial-num tnum">{act1Data.qhUpTo1}</span> 度（
                <span className="editorial-num tnum">{formatPrice(act1Data.qhTier1Price)}</span>{' '}
                元/度），超过 <span className="editorial-num tnum">{act1Data.qhUpTo1}</span> 度加价{' '}
                <span className="editorial-num tnum">{formatPrice(act1Data.qhAdd2)}</span> 元、超过{' '}
                <span className="editorial-num tnum">{act1Data.qhUpTo2}</span> 度比首档加价{' '}
                <span className="editorial-num tnum">{formatPrice(act1Data.qhAdd3)}</span> 元，到 400 度时{' '}
                <button
                  type="button"
                  className="story-inline-trigger"
                  data-testid="story-jump-qh-400"
                  {...reversal.trigger('QH')}
                >
                  青海反而比北京贵（¥{formatYuan(act1Data.qh400.monthlyBill)} vs ¥{formatYuan(act1Data.bj400.monthlyBill)}）
                </button>
                。
              </p>
              {act1Focus === 'QH' && reversalDetails('QH')}
            </div>
          </div>

          <div className="story-visual-col scroll-reveal-item scroll-reveal-delay">
            <div
              className={`story-chart-wrap story-chart-sweep${act1Revealed ? ' story-chart-sweep-revealed' : ''}`}
              data-testid="story-act1-chart"
              data-story-focus={act1Focus ?? undefined}
            >
              <svg
                viewBox={`0 0 ${act1SvgW} ${act1SvgH}`}
                className="story-reversal-svg"
                role="img"
                aria-label="海南、河南、上海、青海、北京 0 至 600 度折合均价反转折线图"
                onMouseMove={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  if (rect.width <= 0 || act1Focus) {
                    return;
                  }
                  const lx = ((event.clientX - rect.left) / rect.width) * act1SvgW;
                  const ratio = Math.max(0, Math.min(1, (lx - act1Pad.left) / act1PlotW));
                  setAct1HoverKwh(Math.round((ratio * REVERSAL_MAX_KWH) / 5) * 5);
                }}
                onMouseLeave={() => setAct1HoverKwh(null)}
              >

                {[0.4, 0.5, 0.6, 0.7, 0.8].map((tick) => {
                  if (tick < act1Data.yMin || tick > act1Data.yMax) {
                    return null;
                  }
                  const py = act1Y(tick);
                  return (
                    <g key={tick}>
                      <line
                        x1={act1Pad.left}
                        y1={py}
                        x2={act1Pad.left + act1PlotW}
                        y2={py}
                        stroke="#D8D2C4"
                        strokeOpacity="0.6"
                        strokeWidth="0.85"
                        strokeDasharray="2 4"
                      />
                      <text
                        x={act1Pad.left - 8}
                        y={py + 4}
                        textAnchor="end"
                        fill="#827C70"
                        fontSize="10.5"
                        className="curve-axis-text"
                      >
                        {tick.toFixed(2)}
                      </text>
                    </g>
                  );
                })}

                {[0, 150, 200, 300, 400, 500, 600].map((tick) => {
                  const px = act1X(tick);
                  const isFocus = tick === 200 || tick === 400;
                  return (
                    <g key={tick} className={tick % 200 !== 0 ? 'story-axis-minor' : undefined}>
                      <line
                        x1={px}
                        y1={act1Pad.top}
                        x2={px}
                        y2={act1Pad.top + act1PlotH}
                        stroke={isFocus ? '#C84B31' : '#D8D2C4'}
                        strokeOpacity={isFocus ? '0.32' : '0.45'}
                        strokeWidth={isFocus ? '1' : '0.75'}
                        strokeDasharray="2 4"
                      />
                      <text
                        x={px}
                        y={act1Pad.top + act1PlotH + 22}
                        textAnchor={tick === 0 ? 'start' : tick === 600 ? 'end' : 'middle'}
                        fill={isFocus ? '#C84B31' : '#756F64'}
                        fontSize="10.5"
                        fontWeight={isFocus ? '600' : '400'}
                        className="curve-axis-text"
                      >
                        {tick}°
                      </text>
                    </g>
                  );
                })}

                <g>
                  <rect
                    x={act1X(290)}
                    y={act1Pad.top}
                    width={act1X(420) - act1X(290)}
                    height={act1PlotH}
                    fill="#F59E42"
                    fillOpacity="0.08"
                  />

                  {act1Data.series.map((s) => {
                    const d = s.points
                      .map(
                        (pt, idx) =>
                          `${idx === 0 ? 'M' : 'L'} ${act1X(pt.kwh).toFixed(1)} ${act1Y(pt.avgPrice).toFixed(1)}`,
                      )
                      .join(' ');
                    const lastPt = s.points[s.points.length - 1];
                    const endX = act1X(lastPt.kwh);
                    const endY = act1Y(lastPt.avgPrice);
                    const labelY = act1EndLabels.get(s.code) ?? endY;
                    const isEmphasized = act1Focus !== null && isReversalSeriesFocused(s.code, act1Focus);
                    const isDimmed = act1Focus !== null && !isEmphasized;
                    return (
                      <g
                        key={s.code}
                        data-story-series={s.code}
                        className={isEmphasized ? 'story-series-emphasized' : undefined}
                        style={{
                          opacity: isDimmed ? 0.24 : 1,
                          transition: 'opacity 180ms ease',
                        }}
                      >
                        <path
                          d={d}
                          fill="none"
                          stroke={s.color}
                          strokeWidth={isEmphasized ? s.strokeWidth + 1.1 : s.strokeWidth}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <path
                          d={`M ${endX} ${endY} L ${endX + 9} ${labelY} H ${endX + 12}`}
                          fill="none"
                          stroke={s.color}
                          strokeWidth="1.25"
                          strokeLinecap="round"
                          className="story-series-leader"
                        />
                        <text
                          x={endX + 17}
                          y={labelY}
                          fill={s.color}
                          fontSize="11.5"
                          fontWeight={isEmphasized ? '700' : '600'}
                          dominantBaseline="middle"
                          className="curve-callout-text"
                        >
                          {s.name}
                        </text>
                      </g>
                    );
                  })}

                  {act1Data.crossovers.map((m) => {
                    const cx = act1X(m.kwh);
                    const cy = act1Y(m.avgPrice);
                    return (
                      <g key={m.id}>
                        <circle
                          cx={cx}
                          cy={cy}
                          r="7"
                          fill={m.color}
                          fillOpacity="0.16"
                        />
                        <circle
                          cx={cx}
                          cy={cy}
                          r="3.8"
                          fill="#FDFBF7"
                          stroke={m.color}
                          strokeWidth="2"
                        />
                        <text
                          x={cx + m.labelDx}
                          y={cy + m.labelDy}
                          textAnchor={m.labelDx < 0 ? 'end' : 'start'}
                          fill={m.color}
                          fontSize="10.5"
                          fontWeight="600"
                          className="curve-callout-text story-crossover-caption"
                        >
                          {m.label}
                        </text>
                      </g>
                    );
                  })}
                </g>

                {act1ReadKwh !== null && (
                  <g pointerEvents="none">
                    <line
                      x1={act1X(act1ReadKwh)}
                      y1={act1Pad.top}
                      x2={act1X(act1ReadKwh)}
                      y2={act1Pad.top + act1PlotH}
                      stroke="#1C1B18"
                      strokeOpacity="0.52"
                      strokeWidth="1"
                      strokeDasharray="3 3"
                    />
                    {act1HoverSnapshot?.map((item) => (
                      <circle
                        key={item.code}
                        cx={act1X(act1ReadKwh)}
                        cy={act1Y(item.avgPrice)}
                        r="4"
                        fill="#FDFBF7"
                        stroke={item.color}
                        strokeWidth="2"
                      />
                    ))}
                  </g>
                )}
              </svg>

              {act1ReadKwh !== null && act1HoverSnapshot && (
                <div
                  className="story-hover-readout"
                  data-testid="story-act1-tooltip"
                >
                  <span className="story-hover-kwh tnum">{act1ReadKwh} 度/月</span>
                  <div className="story-hover-list">
                    {act1HoverSnapshot.map((item) => (
                      <span key={item.code} className="story-hover-chip tnum">
                        <i style={{ backgroundColor: item.color }} />
                        {item.name} {formatPrice(item.avgPrice)} 元/度 · ¥{formatYuan(item.monthlyBill)}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <ul className="story-crossover-key" aria-label="反转交点">
              {act1Data.crossovers.map((point) => (
                <li key={point.id}>
                  <i style={{ backgroundColor: point.color }} aria-hidden="true" />
                  {point.label.replace('°', ' 度')}
                </li>
              ))}
            </ul>
            <div className="story-chart-footer">
              <span>折合均价（元/度） · 月用电量（度）</span>
              <button
                type="button"
                className="story-action"
                onClick={() => {
                  const focus = act1Focus ?? 'SH';
                  const url = storyShareUrl('story-reversal', reversalScene(act1Data, focus).target);
                  onShare(createStoryShareImage(reversalShareContent(act1Data, focus, url)));
                }}
              >
                分享这张图
              </button>
            </div>
          </div>
        </div>
      </section>

      <section
        id="story-reverse-tier"
        className="story-act-section story-act-flow"
        aria-label="幕二：全国唯一的倒阶梯与新疆一口价"
        tabIndex={-1}
        onKeyDown={flow.onKeyDown}
      >
        <div
          ref={act2Ref}
          className={`editorial-container story-flow-head scroll-reveal${act2Revealed ? ' scroll-reveal-visible' : ''}`}
        >
          <div className="story-flow-head-copy">
            <p className="editorial-kicker">02 · 倒阶梯与一口价 · 7 月夏季实算</p>
            <h2 className="story-serif-heading">
              全国 29 省越用越贵，只有新疆一口价、西藏越用越便宜
            </h2>
            <p className="story-flow-summary">
              新疆全疆实行无阶梯一口价{' '}
              <button type="button" className="story-inline-trigger" {...flow.trigger('XJ')} data-testid="story-view-xj">
                {formatPrice(act2Data.xjBasePrice)} 元/度
              </button>；
              西藏 5–10 月丰水期水电充沛，首档{' '}
              <span className="editorial-num tnum">{formatPrice(act2Data.xzTier1)}</span> 元/度，超过 100 / 200 度单价逐档下探至{' '}
              <span className="editorial-num-jade tnum">{formatPrice(act2Data.xzTier3)}</span> 元/度，7 月 400 度月电费仅{' '}
              <button type="button" className="story-inline-trigger" {...flow.trigger('XZ')} data-testid="story-jump-xz-summer">
                ¥{formatYuan(act2Data.at400.xzBill)}
              </button>。
            </p>
            {flowDetails && act2Focus && (
              <StoryDetail
                {...flowDetails}
                id={flow.id}
                onClose={flow.close}
                onViewBill={(trigger) => onViewBill(flowDetails.target, trigger, {
                  chapter: 'story-reverse-tier', selection: { key: act2Focus, placement: 'text' },
                })}
              />
            )}
          </div>
        </div>

        <div
          ref={flowWrapRef}
          className="story-flow-canvas-wrap"
        >
          <canvas
            ref={flowCanvasRef}
            className="story-flow-canvas"
            data-testid="story-flow-canvas"
            data-story-focus={act2Focus ?? undefined}
            aria-label="全国最高与均价阶梯上升波浪对比西藏7月丰水期倒阶梯下降点彩流"
            onPointerMove={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              if (rect.width <= 0 || event.pointerType === 'touch' || act2Focus) {
                return;
              }
              const compact = rect.width < 680;
              const padL = compact ? 42 : Math.max(56, Math.min(140, rect.width * 0.065));
              const padR = compact ? 20 : Math.max(56, Math.min(140, rect.width * 0.065));
              const plotW = Math.max(120, rect.width - padL - padR);
              const lx = event.clientX - rect.left;
              const ratio = Math.max(0, Math.min(1, (lx - padL) / plotW));
              setAct2HoverKwh(Math.round((ratio * FLOW_MAX_KWH) / 5) * 5);
            }}
            onPointerLeave={() => setAct2HoverKwh(null)}
          />

          <div className="editorial-container">
            <div className="story-flow-hud tnum" data-testid="story-flow-hud">
              <span className="story-flow-hud-kwh">
                {act2Focus ? (act2Focus === 'XZ' ? '查看西藏' : '查看新疆') : act2HoverKwh !== null ? '悬停刻度' : '默认聚焦'} ·{' '}
                <strong>{formatKwh(act2HoverSnapshot.kwh)} 度/月</strong>
              </span>
              <span className="story-flow-hud-item story-hud-warm">
                全国最高 ({act2HoverSnapshot.maxProvName}) {formatPrice(act2HoverSnapshot.maxPrice)} 元/度 · ¥
                {formatYuan(act2HoverSnapshot.maxBill)}
              </span>
              <span className="story-flow-hud-item story-hud-muted">
                31 省均值 {formatPrice(act2HoverSnapshot.meanPrice)}元/度
              </span>
              <span className="story-flow-hud-item story-hud-jade">
                西藏 7 月 {formatPrice(act2HoverSnapshot.xzPrice)}元/度 · ¥
                {formatYuan(act2HoverSnapshot.xzBill)}
              </span>
              <span className="story-flow-hud-item story-hud-cool">
                新疆一口价 {formatPrice(act2HoverSnapshot.xjPrice)}元/度 · ¥
                {formatYuan(act2HoverSnapshot.xjBill)}
              </span>
            </div>
            <div className="story-chart-footer">
              <span>折合均价（元/度） · 月用电量（度）</span>
              <button
                type="button"
                className="story-action"
                onClick={() => {
                  const focus = act2Focus ?? 'XZ';
                  const url = storyShareUrl('story-reverse-tier', flowScene(act2Data, focus).target);
                  onShare(createStoryShareImage(flowShareContent(act2Data, focus, url)));
                }}
              >
                分享这张图
              </button>
            </div>
          </div>
        </div>
      </section>

      <section
        id="story-subregions"
        className="story-act-section"
        aria-label="幕三：省内多价区落差"
        tabIndex={-1}
        onKeyDown={bars.onKeyDown}
      >
        <div
          ref={act3Ref}
          className={`editorial-container story-split-grid scroll-reveal-group${act3Revealed ? ' scroll-reveal-visible' : ''}`}
        >
          <div className="story-text-col scroll-reveal-item">
            <p className="editorial-kicker">03 · 省内多价区 · 200 度月电费实算</p>
            <h2 className="story-serif-heading">
              省内 9 价区：同在广东，潮汕比上海还贵
            </h2>
            <div className="story-prose">
              <p>
                广东全省细分为 9 个电价片区。广州/东莞/韶关首档{' '}
                <span className="editorial-num tnum">{formatPrice(act3Data.gd1Price)}</span> 元/度，深圳{' '}
                <span className="editorial-num tnum">{formatPrice(act3Data.gd8Price)}</span> 元/度，潮汕/揭阳/肇庆/云浮等片区则达{' '}
                <span className="editorial-num-vermilion tnum">{formatPrice(act3Data.gd9Price)}</span> 元/度。
              </p>
              <p>
                在 200 度用电量下，潮汕片区月费{' '}
                <button type="button" className="story-inline-trigger tnum" {...bars.trigger(guangdongBar.key)} data-testid="story-view-tide">
                  ¥{formatYuan(act3Data.gd9Bill200)}
                </button>，已经高出
                <button type="button" className="story-inline-trigger" {...bars.trigger(shanghaiBar.key)}>
                  上海全市统一首档
                </button>
                （<span className="editorial-num tnum">{formatPrice(act3Data.shPrice)}</span> 元/度，
                <span className="editorial-num tnum">¥{formatYuan(act3Data.shBill200)}</span>）。
              </p>
              <p>
                <button type="button" className="story-inline-trigger" {...bars.trigger(innerMongoliaBar.key)}>
                  内蒙古同样分为蒙西与蒙东 4 电网
                </button>
                （<span className="editorial-num tnum">{formatPrice(act3Data.nm1Price)}</span> →{' '}
                <span className="editorial-num tnum">{formatPrice(act3Data.nm4Price)}</span> 元/度）。点图中的价区，可查看它和上海的月费差。
              </p>
              {focusedBar && bars.selection?.placement === 'text' && subregionDetails(focusedBar, 'text')}
            </div>
          </div>

          <div className="story-visual-col scroll-reveal-item scroll-reveal-delay">
            <div
              className={`story-bars-list${act3Revealed ? ' story-bars-revealed' : ''}`}
              data-testid="story-subregion-bars"
            >
              {act3Data.rows.map((row, idx) => {
                const widthPct = Math.max(18, (row.bill200 / act3Data.maxBill) * 100);
                const isHighlighted = act3Focus === row.key;
                return (
                  <Fragment key={row.key}>
                    <button
                      type="button"
                      data-testid={`story-bar-${row.key}`}
                      data-story-selected={isHighlighted || undefined}
                      className={`story-bar-row story-bar-row-${row.tone}${isHighlighted ? ' story-bar-row-highlighted' : ''}`}
                      {...bars.trigger(row.key, 'chart')}
                    >
                      <div className="story-bar-top">
                        <span className="story-bar-label">{row.label}</span>
                        <span className="story-bar-meta tnum">
                          首档 {formatPrice(row.basePrice)} 元/度 ·{' '}
                          <strong>¥{formatYuan(row.bill200)}</strong>
                        </span>
                      </div>
                      <div className="story-bar-track" aria-hidden="true">
                        <span
                          className={`story-bar-fill story-bar-fill-${row.tone}`}
                          style={{
                            width: `${widthPct.toFixed(1)}%`,
                            transitionDelay: `${idx * 55}ms`,
                          }}
                        />
                      </div>
                    </button>
                    {bars.isOpen(row.key, 'chart') && subregionDetails(row, 'chart')}
                  </Fragment>
                );
              })}
            </div>
            <div className="story-chart-footer">
              <span>全年均摊 · 每月 200 度 · 上海为基准</span>
              <button
                type="button"
                className="story-action"
                onClick={() => {
                  const row = focusedBar ?? guangdongBar;
                  const url = storyShareUrl('story-subregions', subregionScene(act3Data, row).target);
                  onShare(createStoryShareImage(subregionShareContent(act3Data, row, url)));
                }}
              >
                分享这张图
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
