import { useEffect, useMemo, useRef, useState } from 'react';
import { computeProvinceCrossovers, resolveCalloutLayout } from '../lib/curve-data';
import {
  formatKwh,
  formatPrice,
  formatYuan,
  getRegionCompactLabel,
} from '../lib/format';
import {
  calcProvinceBill,
  rankProvinces,
  type CalculationMode,
  type ProvinceTariff,
} from '../lib/tariff-calc';
import { prefersReducedMotion, useScrollReveal } from '../lib/useScrollReveal';

export interface StoryJumpTarget {
  provinceCode: string;
  regionId?: string;
  kwh: number;
  mode: CalculationMode;
}

interface StoryChaptersProps {
  provinces: readonly ProvinceTariff[];
  onJumpToHero: (target: StoryJumpTarget) => void;
}

interface ReversalSeriesMeta {
  code: string;
  name: string;
  color: string;
  strokeWidth: number;
  points: Array<{ kwh: number; avgPrice: number; monthlyBill: number }>;
}

interface CrossoverMarker {
  id: string;
  kwh: number;
  avgPrice: number;
  label: string;
  color: string;
  labelDx: number;
  labelDy: number;
}

interface FlowParticle {
  t: number;
  speed: number;
  offset: number;
  radius: number;
  alpha: number;
  stream: 'warm' | 'hydro' | 'flat';
}

interface SubregionBarRow {
  key: string;
  provinceCode: string;
  regionId?: string;
  label: string;
  group: 'GD' | 'SH' | 'NM';
  basePrice: number;
  bill200: number;
  tone: 'warm' | 'ref' | 'cool';
}

const REVERSAL_MAX_KWH = 600;
const REVERSAL_CODES = [
  { code: 'HI', color: '#D84D30', strokeWidth: 2.3 },
  { code: 'HA', color: '#E87A3E', strokeWidth: 2.0 },
  { code: 'SH', color: '#1C1B18', strokeWidth: 2.5 },
  { code: 'QH', color: '#C99628', strokeWidth: 2.1 },
  { code: 'BJ', color: '#4B63BF', strokeWidth: 2.0 },
] as const;

const FLOW_MAX_KWH = 600;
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

export function StoryChapters({ provinces, onJumpToHero }: StoryChaptersProps) {
  const act1Ref = useRef<HTMLDivElement | null>(null);
  const act2Ref = useRef<HTMLDivElement | null>(null);
  const act3Ref = useRef<HTMLDivElement | null>(null);
  const act1Revealed = useScrollReveal(act1Ref);
  const act2Revealed = useScrollReveal(act2Ref);
  const act3Revealed = useScrollReveal(act3Ref);

  const [act1HoverKwh, setAct1HoverKwh] = useState<number | null>(null);
  const [act1FocusGroup, setAct1FocusGroup] = useState<'top' | 'low' | null>(null);
  const [act2HoverKwh, setAct2HoverKwh] = useState<number | null>(null);
  const [act3FocusGroup, setAct3FocusGroup] = useState<'GD' | 'SH' | 'NM' | null>(null);
  const flowCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const flowWrapRef = useRef<HTMLDivElement | null>(null);
  const flowRedrawRef = useRef<(() => void) | null>(null);
  const act2HoverRef = useRef<number | null>(null);
  act2HoverRef.current = act2HoverKwh;

  useEffect(() => {
    if (prefersReducedMotion()) {
      flowRedrawRef.current?.();
    }
  }, [act2HoverKwh]);

  const provincesByCode = useMemo(() => {
    const map = new Map<string, ProvinceTariff>();
    for (const p of provinces) {
      map.set(p.code, p);
    }
    return map;
  }, [provinces]);

  const act1Data = useMemo(() => {
    const ranked200 = rankProvinces(provinces, 200, 'annual_avg');
    const ranked400 = rankProvinces(provinces, 400, 'annual_avg');
    const by200 = new Map(ranked200.map((r) => [r.province.code, r]));
    const by400 = new Map(ranked400.map((r) => [r.province.code, r]));

    const sampleKwhs: number[] = [];
    for (let k = 0; k <= REVERSAL_MAX_KWH; k += 10) {
      sampleKwhs.push(k);
    }
    for (const bp of [150, 180, 220, 240, 260, 270, 290, 310, 380, 400, 440, 480]) {
      if (!sampleKwhs.includes(bp)) {
        sampleKwhs.push(bp);
      }
    }
    sampleKwhs.sort((a, b) => a - b);

    let yMin = Number.POSITIVE_INFINITY;
    let yMax = Number.NEGATIVE_INFINITY;

    const series: ReversalSeriesMeta[] = REVERSAL_CODES.map((cfg) => {
      const prov = provincesByCode.get(cfg.code)!;
      const points = sampleKwhs.map((kwh) => {
        const res = calcProvinceBill(prov, kwh, 'annual_avg');
        if (res.avgPrice < yMin) {
          yMin = res.avgPrice;
        }
        if (res.avgPrice > yMax) {
          yMax = res.avgPrice;
        }
        return {
          kwh,
          avgPrice: res.avgPrice,
          monthlyBill: res.monthlyBill,
        };
      });
      return {
        code: cfg.code,
        name: prov.province,
        color: cfg.color,
        strokeWidth: cfg.strokeWidth,
        points,
      };
    });

    const hiCrossSh = computeProvinceCrossovers(
      provincesByCode.get('HI')!,
      undefined,
      provincesByCode.get('SH')!,
      undefined,
      'annual_avg',
      REVERSAL_MAX_KWH,
    ).find((c) => c.overtakerCode === 'HI');
    const haCrossSh = computeProvinceCrossovers(
      provincesByCode.get('HA')!,
      undefined,
      provincesByCode.get('SH')!,
      undefined,
      'annual_avg',
      REVERSAL_MAX_KWH,
    ).find((c) => c.overtakerCode === 'HA');
    const qhCrossBj = computeProvinceCrossovers(
      provincesByCode.get('QH')!,
      undefined,
      provincesByCode.get('BJ')!,
      undefined,
      'annual_avg',
      REVERSAL_MAX_KWH,
    ).find((c) => c.overtakerCode === 'QH');

    const crossovers: CrossoverMarker[] = [];
    if (hiCrossSh) {
      crossovers.push({
        id: 'hi-sh',
        kwh: hiCrossSh.kwh,
        avgPrice: hiCrossSh.avgPrice,
        label: `海南反超上海 · ${hiCrossSh.kwh}°`,
        color: '#C84B31',
        labelDx: -10,
        labelDy: -16,
      });
    }
    if (haCrossSh) {
      crossovers.push({
        id: 'ha-sh',
        kwh: haCrossSh.kwh,
        avgPrice: haCrossSh.avgPrice,
        label: `河南反超 · ${haCrossSh.kwh}°`,
        color: '#D46B2E',
        labelDx: 10,
        labelDy: 16,
      });
    }
    if (qhCrossBj) {
      crossovers.push({
        id: 'qh-bj',
        kwh: qhCrossBj.kwh,
        avgPrice: qhCrossBj.avgPrice,
        label: `青海反超北京 · ${qhCrossBj.kwh}°`,
        color: '#B5821A',
        labelDx: -6,
        labelDy: 20,
      });
    }

    const qhProv = provincesByCode.get('QH')!;
    const qhSeason = qhProv.regions[0].seasons[0];
    const qhTier1 = qhSeason.tiers[0];
    const qhTier2 = qhSeason.tiers[1];
    const qhTier3 = qhSeason.tiers[2];
    const qhUpTo1 = qhTier1.upTo ?? 150;
    const qhUpTo2 = qhTier2.upTo ?? 230;
    const qhAdd2 = Number((qhTier2.price - qhTier1.price).toFixed(4));
    const qhAdd3 = Number((qhTier3.price - qhTier1.price).toFixed(4));

    return {
      sh200: by200.get('SH')!,
      qh200: by200.get('QH')!,
      hi400: by400.get('HI')!,
      ha400: by400.get('HA')!,
      sh400: by400.get('SH')!,
      qh400: by400.get('QH')!,
      bj400: by400.get('BJ')!,
      qhTier1Price: qhTier1.price,
      qhUpTo1,
      qhUpTo2,
      qhAdd2,
      qhAdd3,
      series,
      crossovers,
      yMin: Math.floor((yMin - 0.03) * 20) / 20,
      yMax: Math.ceil((yMax + 0.03) * 20) / 20,
    };
  }, [provinces, provincesByCode]);

  const act2Data = useMemo(() => {
    const xz = provincesByCode.get('XZ')!;
    const xj = provincesByCode.get('XJ')!;
    const xjBasePrice = xj.regions[0].seasons[0].tiers[0].price;
    const xzSummer = xz.regions[0].seasons.find((s) => s.months.includes(7)) ?? xz.regions[0].seasons[0];
    const xzTier1 = xzSummer.tiers[0].price;
    const xzTier3 = xzSummer.tiers[xzSummer.tiers.length - 1].price;
    const xzJul400 = calcProvinceBill(xz, 400, 'summer_jul');
    const xjJul400 = calcProvinceBill(xj, 400, 'summer_jul');

    const sampleKwhs: number[] = [];
    for (let k = 0; k <= FLOW_MAX_KWH; k += 10) {
      sampleKwhs.push(k);
    }

    const points = sampleKwhs.map((kwh) => {
      let maxPrice = Number.NEGATIVE_INFINITY;
      let maxProvName = '';
      let maxBill = 0;
      let sumPrice = 0;
      for (const p of provinces) {
        const r = calcProvinceBill(p, kwh, 'summer_jul');
        sumPrice += r.avgPrice;
        if (r.avgPrice > maxPrice) {
          maxPrice = r.avgPrice;
          maxProvName = p.province;
          maxBill = r.monthlyBill;
        }
      }
      const xzRes = calcProvinceBill(xz, kwh, 'summer_jul');
      const xjRes = calcProvinceBill(xj, kwh, 'summer_jul');
      return {
        kwh,
        maxPrice,
        maxProvName,
        maxBill,
        meanPrice: sumPrice / provinces.length,
        xzPrice: xzRes.avgPrice,
        xzBill: xzRes.monthlyBill,
        xjPrice: xjRes.avgPrice,
        xjBill: xjRes.monthlyBill,
      };
    });

    return {
      xjBasePrice,
      xzTier1,
      xzTier3,
      xzJul400,
      xjJul400,
      points,
    };
  }, [provinces, provincesByCode]);

  const act3Data = useMemo(() => {
    const gd = provincesByCode.get('GD')!;
    const sh = provincesByCode.get('SH')!;
    const nm = provincesByCode.get('NM')!;

    const gd1 = gd.regions.find((r) => r.id === 'gd-1')!;
    const gd8 = gd.regions.find((r) => r.id === 'gd-8')!;
    const gd9 = gd.regions.find((r) => r.id === 'gd-9')!;
    const shRes = calcProvinceBill(sh, 200, 'annual_avg');
    const nm1 = nm.regions.find((r) => r.id === 'nm-1')!;
    const nm4 = nm.regions.find((r) => r.id === 'nm-4')!;

    const pickSpecs: Array<{
      code: 'GD' | 'SH' | 'NM';
      regionId?: string;
    }> = [
      { code: 'GD', regionId: 'gd-9' },
      { code: 'GD', regionId: 'gd-8' },
      { code: 'GD', regionId: 'gd-7' },
      { code: 'GD', regionId: 'gd-6' },
      { code: 'SH' },
      { code: 'GD', regionId: 'gd-1' },
      { code: 'NM', regionId: 'nm-4' },
      { code: 'NM', regionId: 'nm-2' },
      { code: 'NM', regionId: 'nm-1' },
    ];

    const rows: SubregionBarRow[] = pickSpecs.map((spec) => {
      const prov = provincesByCode.get(spec.code)!;
      const res = calcProvinceBill(prov, 200, 'annual_avg', spec.regionId);
      const basePrice = res.region.seasons[0].tiers[0].price;
      const label =
        spec.code === 'SH'
          ? '上海 · 全市基准线'
          : `${prov.province} · ${getRegionCompactLabel(res.region)}`;
      const tone: SubregionBarRow['tone'] =
        spec.code === 'SH'
          ? 'ref'
          : res.monthlyBill > shRes.monthlyBill + 1e-6
            ? 'warm'
            : 'cool';
      return {
        key: `${spec.code}-${res.region.id}`,
        provinceCode: spec.code,
        regionId: spec.regionId,
        label,
        group: spec.code,
        basePrice,
        bill200: res.monthlyBill,
        tone,
      };
    });

    const maxBill = Math.max(...rows.map((r) => r.bill200), 1);

    return {
      gd1Price: gd1.seasons[0].tiers[0].price,
      gd8Price: gd8.seasons[0].tiers[0].price,
      gd9Price: gd9.seasons[0].tiers[0].price,
      gd9Bill200: calcProvinceBill(gd, 200, 'annual_avg', 'gd-9').monthlyBill,
      shPrice: sh.regions[0].seasons[0].tiers[0].price,
      shBill200: shRes.monthlyBill,
      nm1Price: nm1.seasons[0].tiers[0].price,
      nm4Price: nm4.seasons[0].tiers[0].price,
      rows,
      maxBill,
    };
  }, [provincesByCode]);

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
    let height = width < 680 ? 270 : 356;
    let dpr = Math.min(2, window.devicePixelRatio || 1);
    let rafId: number | null = null;
    let lastTime = performance.now();
    let frameCount = 0;
    let reduced = prefersReducedMotion();
    let inViewport = false;
    let revealStartTime: number | null = null;
    let revealProgress = reduced ? 1 : 0;

    const pts = act2Data.points;
    const minP = 0.32;
    const maxP = Math.max(0.84, ...pts.map((p) => p.maxPrice)) + 0.03;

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
      height = width < 680 ? 270 : 356;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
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

      const hoverKwh = act2HoverRef.current;
      if (hoverKwh !== null) {
        const hx = xOf(hoverKwh);
        const hs = sampleFlow(hoverKwh / FLOW_MAX_KWH);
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
          { y: yOf(hs.maxPrice), color: '#D84D30' },
          { y: yOf(hs.meanPrice), color: '#7A7469' },
          { y: yOf(hs.xjPrice), color: '#4B63BF' },
          { y: yOf(hs.xzPrice), color: '#158075' },
        ];
        for (const d of dots) {
          ctx.beginPath();
          ctx.arc(hx, d.y, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = '#FDFBF7';
          ctx.fill();
          ctx.strokeStyle = d.color;
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.restore();
      }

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
    const laidOut = resolveCalloutLayout(raw, act1Pad.top + 6, act1Pad.top + act1PlotH - 4, 15);
    return new Map(laidOut.map((item) => [item.provinceCode, item.y]));
  }, [act1Data]);

  const act1HoverSnapshot = useMemo(() => {
    if (act1HoverKwh === null) {
      return null;
    }
    return REVERSAL_CODES.map((cfg) => {
      const prov = provincesByCode.get(cfg.code)!;
      const res = calcProvinceBill(prov, act1HoverKwh, 'annual_avg');
      return {
        code: cfg.code,
        name: prov.province,
        color: cfg.color,
        avgPrice: res.avgPrice,
        monthlyBill: res.monthlyBill,
      };
    }).sort((a, b) => b.avgPrice - a.avgPrice);
  }, [act1HoverKwh, provincesByCode]);

  const act2HoverSnapshot = useMemo(() => {
    const kwh = act2HoverKwh ?? 400;
    const xz = provincesByCode.get('XZ')!;
    const xj = provincesByCode.get('XJ')!;
    let maxPrice = Number.NEGATIVE_INFINITY;
    let maxBill = 0;
    let maxName = '';
    let sumPrice = 0;
    for (const p of provinces) {
      const r = calcProvinceBill(p, kwh, 'summer_jul');
      sumPrice += r.avgPrice;
      if (r.avgPrice > maxPrice) {
        maxPrice = r.avgPrice;
        maxBill = r.monthlyBill;
        maxName = p.province;
      }
    }
    const xzRes = calcProvinceBill(xz, kwh, 'summer_jul');
    const xjRes = calcProvinceBill(xj, kwh, 'summer_jul');
    return {
      kwh,
      isLiveHover: act2HoverKwh !== null,
      maxName,
      maxPrice,
      maxBill,
      meanPrice: sumPrice / provinces.length,
      xzPrice: xzRes.avgPrice,
      xzBill: xzRes.monthlyBill,
      xjPrice: xjRes.avgPrice,
      xjBill: xjRes.monthlyBill,
    };
  }, [act2HoverKwh, provinces, provincesByCode]);

  return (
    <div className="story-chapters-band" aria-label="电价机制深度观察三幕长文">
      <section
        id="story-reversal"
        className="story-act-section"
        aria-label="幕一：400度大反转"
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
                  onMouseEnter={() => setAct1FocusGroup('top')}
                  onMouseLeave={() => setAct1FocusGroup(null)}
                  onFocus={() => setAct1FocusGroup('top')}
                  onBlur={() => setAct1FocusGroup(null)}
                  onClick={() =>
                    onJumpToHero({
                      provinceCode: 'SH',
                      kwh: 400,
                      mode: 'annual_avg',
                    })
                  }
                >
                  上海退至第 {act1Data.sh400.rank}（¥{formatYuan(act1Data.sh400.monthlyBill)}）
                </button>
                ，海南（<span className="editorial-num tnum">¥{formatYuan(act1Data.hi400.monthlyBill)}</span>）与河南（
                <span className="editorial-num tnum">¥{formatYuan(act1Data.ha400.monthlyBill)}</span>）包揽前二。
              </p>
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
                  onMouseEnter={() => setAct1FocusGroup('low')}
                  onMouseLeave={() => setAct1FocusGroup(null)}
                  onFocus={() => setAct1FocusGroup('low')}
                  onBlur={() => setAct1FocusGroup(null)}
                  onClick={() =>
                    onJumpToHero({
                      provinceCode: 'QH',
                      kwh: 400,
                      mode: 'annual_avg',
                    })
                  }
                >
                  青海反而比北京贵（¥{formatYuan(act1Data.qh400.monthlyBill)} vs ¥{formatYuan(act1Data.bj400.monthlyBill)}）
                </button>
                。
              </p>
            </div>
          </div>

          <div className="story-visual-col scroll-reveal-item scroll-reveal-delay">
            <div
              className={`story-chart-wrap story-chart-sweep${act1Revealed ? ' story-chart-sweep-revealed' : ''}`}
              data-testid="story-act1-chart"
            >
              <svg
                viewBox={`0 0 ${act1SvgW} ${act1SvgH}`}
                className="story-reversal-svg"
                role="img"
                aria-label="海南、河南、上海、青海、北京 0 至 600 度折合均价反转折线图"
                onMouseMove={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  if (rect.width <= 0) {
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
                    <g key={tick}>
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
                    const isEmphasized =
                      act1FocusGroup === 'top'
                        ? s.code === 'SH' || s.code === 'HI' || s.code === 'HA'
                        : act1FocusGroup === 'low'
                          ? s.code === 'QH' || s.code === 'BJ'
                          : false;
                    const isDimmed = act1FocusGroup !== null && !isEmphasized;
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
                        <text
                          x={act1X(lastPt.kwh) + 6}
                          y={(act1EndLabels.get(s.code) ?? act1Y(lastPt.avgPrice)) + 4}
                          fill={s.color}
                          fontSize="11.5"
                          fontWeight={isEmphasized ? '700' : '600'}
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
                          className="curve-callout-text"
                        >
                          {m.label}
                        </text>
                      </g>
                    );
                  })}
                </g>

                {act1HoverKwh !== null && (
                  <g pointerEvents="none">
                    <line
                      x1={act1X(act1HoverKwh)}
                      y1={act1Pad.top}
                      x2={act1X(act1HoverKwh)}
                      y2={act1Pad.top + act1PlotH}
                      stroke="#1C1B18"
                      strokeOpacity="0.52"
                      strokeWidth="1"
                      strokeDasharray="3 3"
                    />
                    {act1HoverSnapshot?.map((item) => (
                      <circle
                        key={item.code}
                        cx={act1X(act1HoverKwh)}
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

              {act1HoverKwh !== null && act1HoverSnapshot && (
                <div
                  className="story-hover-readout"
                  data-testid="story-act1-tooltip"
                >
                  <span className="story-hover-kwh tnum">{act1HoverKwh} 度/月</span>
                  <div className="story-hover-list">
                    {act1HoverSnapshot.map((item) => (
                      <span key={item.code} className="story-hover-chip tnum">
                        <i style={{ backgroundColor: item.color }} />
                        {item.name} {formatPrice(item.avgPrice)}元 (¥{formatYuan(item.monthlyBill)})
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <section
        id="story-reverse-tier"
        className="story-act-section story-act-flow"
        aria-label="幕二：全国唯一的倒阶梯与新疆一口价"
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
              <span className="editorial-num tnum">{formatPrice(act2Data.xjBasePrice)}</span> 元/度；
              西藏 5–10 月丰水期水电充沛，首档{' '}
              <span className="editorial-num tnum">{formatPrice(act2Data.xzTier1)}</span> 元/度，超过 100 / 200 度单价逐档下探至{' '}
              <span className="editorial-num-jade tnum">{formatPrice(act2Data.xzTier3)}</span> 元/度，7 月 400 度月电费仅{' '}
              <span className="editorial-num-jade tnum">¥{formatYuan(act2Data.xzJul400.monthlyBill)}</span>。
            </p>
          </div>

          <button
            type="button"
            className="story-flow-cta"
            data-testid="story-jump-xz-summer"
            onClick={() =>
              onJumpToHero({
                provinceCode: 'XZ',
                kwh: 400,
                mode: 'summer_jul',
              })
            }
          >
            切看 7 月夏季 · 西藏 400° →
          </button>
        </div>

        <div
          ref={flowWrapRef}
          className="story-flow-canvas-wrap"
          onPointerMove={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            if (rect.width <= 0) {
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
        >
          <canvas
            ref={flowCanvasRef}
            className="story-flow-canvas"
            data-testid="story-flow-canvas"
            aria-label="全国最高与均价阶梯上升波浪对比西藏7月丰水期倒阶梯下降点彩流"
          />

          <div className="editorial-container">
            <div className="story-flow-hud tnum" data-testid="story-flow-hud">
              <span className="story-flow-hud-kwh">
                {act2HoverSnapshot.isLiveHover ? '悬停刻度' : '默认聚焦'} ·{' '}
                <strong>{formatKwh(act2HoverSnapshot.kwh)} 度/月</strong>
              </span>
              <span className="story-flow-hud-item story-hud-warm">
                全国最高 ({act2HoverSnapshot.maxName}) {formatPrice(act2HoverSnapshot.maxPrice)}元/度 · ¥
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
          </div>
        </div>
      </section>

      <section
        id="story-subregions"
        className="story-act-section"
        aria-label="幕三：省内多价区落差"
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
                <span
                  className="story-hover-cue"
                  onMouseEnter={() => setAct3FocusGroup('GD')}
                  onMouseLeave={() => setAct3FocusGroup(null)}
                >
                  广东全省细分为 9 个电价片区
                </span>
                ：广州/东莞/韶关首档{' '}
                <span className="editorial-num tnum">{formatPrice(act3Data.gd1Price)}</span> 元/度，深圳{' '}
                <span className="editorial-num tnum">{formatPrice(act3Data.gd8Price)}</span> 元/度，潮汕/揭阳/肇庆/云浮等片区则达{' '}
                <span className="editorial-num-vermilion tnum">{formatPrice(act3Data.gd9Price)}</span> 元/度。
              </p>
              <p>
                在 200 度用电量下，潮汕片区月费{' '}
                <span className="editorial-num-vermilion tnum">¥{formatYuan(act3Data.gd9Bill200)}</span>，
                已经高出
                <span
                  className="story-hover-cue"
                  onMouseEnter={() => setAct3FocusGroup('SH')}
                  onMouseLeave={() => setAct3FocusGroup(null)}
                >
                  上海全市统一首档
                </span>
                （<span className="editorial-num tnum">{formatPrice(act3Data.shPrice)}</span> 元/度，
                <span className="editorial-num tnum">¥{formatYuan(act3Data.shBill200)}</span>）。
              </p>
              <p>
                <span
                  className="story-hover-cue"
                  onMouseEnter={() => setAct3FocusGroup('NM')}
                  onMouseLeave={() => setAct3FocusGroup(null)}
                >
                  内蒙古同样分为蒙西与蒙东 4 电网
                </span>
                （<span className="editorial-num tnum">{formatPrice(act3Data.nm1Price)}</span> →{' '}
                <span className="editorial-num tnum">{formatPrice(act3Data.nm4Price)}</span> 元/度）。点击右侧任意一条，即可直接切到对应子价区回主图对比。
              </p>
            </div>
          </div>

          <div className="story-visual-col scroll-reveal-item scroll-reveal-delay">
            <div
              className={`story-bars-list${act3Revealed ? ' story-bars-revealed' : ''}`}
              data-testid="story-subregion-bars"
            >
              {act3Data.rows.map((row, idx) => {
                const widthPct = Math.max(18, (row.bill200 / act3Data.maxBill) * 100);
                const isGroupHighlighted = act3FocusGroup === row.group;
                const isGroupDimmed = act3FocusGroup !== null && act3FocusGroup !== row.group;
                return (
                  <button
                    key={row.key}
                    type="button"
                    data-testid={`story-bar-${row.key}`}
                    className={`story-bar-row story-bar-row-${row.tone}${isGroupHighlighted ? ' story-bar-row-highlighted' : ''}${isGroupDimmed ? ' story-bar-row-dimmed' : ''}`}
                    onClick={() =>
                      onJumpToHero({
                        provinceCode: row.provinceCode,
                        regionId: row.regionId,
                        kwh: 200,
                        mode: 'annual_avg',
                      })
                    }
                  >
                    <div className="story-bar-top">
                      <span className="story-bar-label">{row.label}</span>
                      <span className="story-bar-meta tnum">
                        首档 {formatPrice(row.basePrice)}元 ·{' '}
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
                );
              })}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
