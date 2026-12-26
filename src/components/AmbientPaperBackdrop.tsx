import { useEffect, useRef, type RefObject } from 'react';
import {
  PaperField,
  computeFieldDrawRect,
  mergeDirtyRects,
  type PaperDirtyRect,
} from '../lib/paper-field';
import { PaperPress } from '../lib/paper-press';
import { drawPaperCore, type PaperCore } from '../lib/paper-discharge';
import { prefersReducedMotion } from '../lib/useScrollReveal';

const PRESS_CORE_SIZE = 360;

type FiberLayer = 'far' | 'near';

interface FiberParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  baseVx: number;
  baseVy: number;
  length: number;
  curve: number;
  angle: number;
  spin: number;
  phase: number;
  layer: FiberLayer;
  parallax: number;
  fieldShiftScale: number;
  maxShiftPx: number;
  alpha: number;
  lineWidth: number;
  radius: number;
  color: string;
  isFiber: boolean;
}

const ARCHIVAL_FIBER_COLORS = [
  '#c85a3b',
  '#4a64a6',
  '#c4933f',
  '#b86d82',
  '#5a534a',
] as const;

const PAPER_TILE_SIZE = 256;
const FAR_PARALLAX = 0.14;
const NEAR_PARALLAX = 0.34;
const SQRT_HALF = Math.SQRT1_2;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function addPeriodicValueNoise(
  target: Float32Array,
  size: number,
  freq: number,
  amplitude: number,
  rand: () => number,
): void {
  const lattice = new Float32Array(freq * freq);
  for (let i = 0; i < lattice.length; i += 1) {
    lattice[i] = rand() * 2 - 1;
  }

  const invSize = freq / size;
  for (let y = 0; y < size; y += 1) {
    const fy = y * invSize;
    const y0 = Math.floor(fy) % freq;
    const y1 = (y0 + 1) % freq;
    const uy = fy - Math.floor(fy);
    const ty = uy * uy * (3 - 2 * uy);
    const row0 = y0 * freq;
    const row1 = y1 * freq;
    const outRow = y * size;

    for (let x = 0; x < size; x += 1) {
      const fx = x * invSize;
      const x0 = Math.floor(fx) % freq;
      const x1 = (x0 + 1) % freq;
      const ux = fx - Math.floor(fx);
      const tx = ux * ux * (3 - 2 * ux);

      const n00 = lattice[row0 + x0];
      const n10 = lattice[row0 + x1];
      const n01 = lattice[row1 + x0];
      const n11 = lattice[row1 + x1];
      const nx0 = n00 + (n10 - n00) * tx;
      const nx1 = n01 + (n11 - n01) * tx;
      target[outRow + x] += (nx0 + (nx1 - nx0) * ty) * amplitude;
    }
  }
}

function strokeWrappedQuadratic(
  ctx: CanvasRenderingContext2D,
  size: number,
  x1: number,
  y1: number,
  cx: number,
  cy: number,
  x2: number,
  y2: number,
): void {
  for (let oy = -1; oy <= 1; oy += 1) {
    const dy = oy * size;
    for (let ox = -1; ox <= 1; ox += 1) {
      const dx = ox * size;
      if (
        Math.max(x1 + dx, cx + dx, x2 + dx) < -4 ||
        Math.min(x1 + dx, cx + dx, x2 + dx) > size + 4 ||
        Math.max(y1 + dy, cy + dy, y2 + dy) < -4 ||
        Math.min(y1 + dy, cy + dy, y2 + dy) > size + 4
      ) {
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(x1 + dx, y1 + dy);
      ctx.quadraticCurveTo(cx + dx, cy + dy, x2 + dx, y2 + dy);
      ctx.stroke();
    }
  }
}

function createXuanPaperTileUrl(): string {
  const size = PAPER_TILE_SIZE;
  const mask = size - 1;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const ctx = tile.getContext('2d');
  if (!ctx) {
    return '';
  }

  const rand = mulberry32(20261226);
  const heightMap = new Float32Array(size * size);
  addPeriodicValueNoise(heightMap, size, 8, 0.19, rand);
  addPeriodicValueNoise(heightMap, size, 16, 0.23, rand);
  addPeriodicValueNoise(heightMap, size, 32, 0.3, rand);
  addPeriodicValueNoise(heightMap, size, 64, 0.31, rand);
  addPeriodicValueNoise(heightMap, size, 128, 0.21, rand);

  for (let i = 0; i < heightMap.length; i += 1) {
    heightMap[i] += (rand() - 0.5) * 0.16;
  }

  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y += 1) {
    const row = y * size;
    const upRow = ((y + mask) & mask) * size;
    const downRow = ((y + 1) & mask) * size;
    for (let x = 0; x < size; x += 1) {
      const idx = row + x;
      const gx = heightMap[row + ((x + 1) & mask)] - heightMap[row + ((x + mask) & mask)];
      const gy = heightMap[downRow + x] - heightMap[upRow + x];
      const lit = (gx + gy) * SQRT_HALF;
      const ridge = clamp(lit * 12.2 + heightMap[idx] * 2.9, -8.5, 8.5) * 0.68;
      const warmShift = (rand() - 0.48) * 1.1;
      const pIdx = idx * 4;
      data[pIdx] = Math.round(clamp(247 + ridge + warmShift * 0.7, 228, 255));
      data[pIdx + 1] = Math.round(clamp(245 + ridge + warmShift * 0.25, 224, 255));
      data[pIdx + 2] = Math.round(clamp(240 + ridge * 0.94 - warmShift * 0.5, 218, 253));
      data[pIdx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  ctx.globalAlpha = 0.68;
  ctx.lineCap = 'round';
  for (let i = 0; i < 76; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 6 + rand() * 16;
    const ang = rand() * Math.PI * 2;
    const bend = (rand() - 0.5) * 5.2;
    const ex = x + Math.cos(ang) * len;
    const ey = y + Math.sin(ang) * len;
    const cx = (x + ex) * 0.5 - Math.sin(ang) * bend;
    const cy = (y + ey) * 0.5 + Math.cos(ang) * bend;
    ctx.strokeStyle =
      rand() > 0.44
        ? `rgba(188, 173, 148, ${(0.075 + rand() * 0.085).toFixed(3)})`
        : `rgba(255, 253, 248, ${(0.16 + rand() * 0.14).toFixed(3)})`;
    ctx.lineWidth = 0.45 + rand() * 0.55;
    strokeWrappedQuadratic(ctx, size, x, y, cx, cy, ex, ey);
  }

  for (let i = 0; i < 52; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.4 + rand() * 0.7;
    ctx.fillStyle = `rgba(176, 160, 136, ${(0.065 + rand() * 0.075).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  return tile.toDataURL('image/png');
}

function createLayerParticles(
  layer: FiberLayer,
  count: number,
  width: number,
  height: number,
  rand: () => number,
): FiberParticle[] {
  const isNear = layer === 'near';
  const parallax = isNear ? NEAR_PARALLAX : FAR_PARALLAX;
  const fieldShiftScale = isNear ? 42 : 22;
  const maxShiftPx = isNear ? 4 : 2.2;
  const speedScale = isNear ? 1 : 0.62;
  const fiberCount = Math.round(count * 0.65);
  const particles: FiberParticle[] = [];

  for (let i = 0; i < count; i += 1) {
    const isFiber = i < fiberCount;
    const angle = rand() * Math.PI * 2;
    const speed = (2.6 + rand() * 5.2) * speedScale;
    const baseVx = Math.cos(angle) * speed;
    const baseVy = Math.sin(angle) * speed * 0.72 - 0.65 * speedScale;
    const length = isFiber ? (isNear ? 8 + rand() * 10 : 6 + rand() * 9) : 0;
    const lineWidth = isNear ? 0.8 + rand() * 0.4 : 0.7 + rand() * 0.35;
    const radius = isNear ? 1.0 + rand() * 1.2 : 0.8 + rand() * 0.95;

    particles.push({
      x: rand() * width,
      y: rand() * height,
      vx: baseVx,
      vy: baseVy,
      baseVx,
      baseVy,
      length,
      curve: (rand() - 0.5) * (isNear ? 6.2 : 4.8),
      angle: rand() * Math.PI * 2,
      spin: (rand() - 0.5) * (isNear ? 0.22 : 0.14),
      phase: rand() * Math.PI * 2,
      layer,
      parallax,
      fieldShiftScale,
      maxShiftPx,
      alpha: isNear ? 0.34 + rand() * 0.24 : 0.22 + rand() * 0.17,
      lineWidth,
      radius,
      color: ARCHIVAL_FIBER_COLORS[(i + (isNear ? 2 : 0)) % ARCHIVAL_FIBER_COLORS.length],
      isFiber,
    });
  }

  return particles;
}

function createTwoLayerParticles(width: number, height: number): {
  far: FiberParticle[];
  near: FiberParticle[];
} {
  const rand = mulberry32(31042027);
  const areaScale = clamp((width * height) / (1920 * 935), 0.55, 1.9);
  const farCount = Math.round(70 * areaScale);
  const nearCount = Math.round(54 * areaScale);

  return {
    far: createLayerParticles('far', farCount, width, height, rand),
    near: createLayerParticles('near', nearCount, width, height, rand),
  };
}

export function AmbientPaperBackdrop({ pressCoreRef }: { pressCoreRef: RefObject<HTMLCanvasElement | null> }) {
  const grainRef = useRef<HTMLDivElement | null>(null);
  const washARef = useRef<HTMLDivElement | null>(null);
  const washBRef = useRef<HTMLDivElement | null>(null);
  const washCRef = useRef<HTMLDivElement | null>(null);
  const pressVeilRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const grainEl = grainRef.current;
    if (grainEl) {
      const url = createXuanPaperTileUrl();
      if (url) {
        grainEl.style.backgroundImage = `url("${url}")`;
      }
    }

    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    let width = Math.max(320, window.innerWidth);
    let height = Math.max(320, window.innerHeight);
    let dpr = Math.min(2, window.devicePixelRatio || 1);
    let particleLayers = createTwoLayerParticles(width, height);
    const paperField = new PaperField(width, height);
    const paperPress = new PaperPress(mulberry32(310401075));

    const fieldCanvas = document.createElement('canvas');
    fieldCanvas.width = paperField.cols;
    fieldCanvas.height = paperField.rows;
    const fieldCtx = fieldCanvas.getContext('2d');
    let fieldImageData = fieldCtx ? fieldCtx.createImageData(paperField.cols, paperField.rows) : null;
    let prevDirtyRect: PaperDirtyRect | null = null;

    let rafId: number | null = null;
    let lastTime = performance.now();
    let frameCount = 0;
    let reduced = prefersReducedMotion();
    let inViewport = true;
    let veilOpacity = '';
    const pressVeil = pressVeilRef.current;
    const pressCore = pressCoreRef.current;
    const pressCoreCtx = pressCore?.getContext('2d');
    const coreHalf = PRESS_CORE_SIZE / 2;
    if (pressCore) {
      pressCore.style.width = `${PRESS_CORE_SIZE}px`;
      pressCore.style.height = `${PRESS_CORE_SIZE}px`;
    }

    const renderPressCore = (core?: PaperCore): void => {
      if (!pressCore || !pressCoreCtx) return;
      const hidden = !core;
      if (pressCore.hidden !== hidden) pressCore.hidden = hidden;
      if (!core) return;
      const pixels = Math.round(PRESS_CORE_SIZE * dpr);
      if (pressCore.width !== pixels) {
        pressCore.width = pixels;
        pressCore.height = pixels;
      }
      const scale = pixels / PRESS_CORE_SIZE;
      pressCoreCtx.setTransform(scale, 0, 0, scale, pixels / 2, pixels / 2);
      pressCoreCtx.clearRect(-coreHalf, -coreHalf, PRESS_CORE_SIZE, PRESS_CORE_SIZE);
      drawPaperCore(pressCoreCtx, core);
      pressCore.style.transform = `translate3d(${core.x - coreHalf}px, ${core.y - coreHalf}px, 0)`;
    };

    const pointer = {
      x: width * 0.5,
      y: height * 0.45,
      targetX: width * 0.5,
      targetY: height * 0.45,
    };
    let lastScrollY = window.scrollY;
    let smoothScrollY = window.scrollY;

    const syncFieldCanvasSize = (): void => {
      if (!fieldCtx) {
        return;
      }
      if (fieldCanvas.width !== paperField.cols || fieldCanvas.height !== paperField.rows) {
        fieldCanvas.width = paperField.cols;
        fieldCanvas.height = paperField.rows;
        fieldImageData = fieldCtx.createImageData(paperField.cols, paperField.rows);
        prevDirtyRect = null;
      }
    };

    const drawParticleGroup = (
      group: FiberParticle[],
      sec: number,
      dt: number,
      scrollDelta: number,
      fieldActive: boolean,
    ): void => {
      const pad = 28;
      const spanX = width + pad * 2;
      const spanY = height + pad * 2;
      for (let i = 0; i < group.length; i += 1) {
        const p = group[i];
        if (!reduced && dt > 0) {
          const driftX = Math.sin(sec * 0.36 + p.phase) * 3.2;
          const driftY = Math.cos(sec * 0.31 + p.phase * 1.25) * 2.8;
          p.vx += (p.baseVx + driftX - p.vx) * Math.min(1, dt * 1.6);
          p.vy += (p.baseVy + driftY - p.vy) * Math.min(1, dt * 1.6);

          p.x += p.vx * dt;
          p.y += p.vy * dt - scrollDelta * p.parallax;
          p.angle += p.spin * dt;

          p.x = ((((p.x + pad) % spanX) + spanX) % spanX) - pad;
          p.y = ((((p.y + pad) % spanY) + spanY) % spanY) - pad;
        }

        let drawX = p.x;
        let drawY = p.y;
        let drawAngle = p.angle;
        if (fieldActive) {
          const grad = paperField.sampleGradient(p.x, p.y);
          drawX += clamp(grad.gx * p.fieldShiftScale, -p.maxShiftPx, p.maxShiftPx);
          drawY += clamp(grad.gy * p.fieldShiftScale, -p.maxShiftPx, p.maxShiftPx);
          drawAngle += clamp((grad.gx - grad.gy) * 0.55, -0.14, 0.14);
        }

        const shimmer = reduced ? 1 : 0.9 + 0.1 * Math.sin(sec * 0.95 + p.phase);
        ctx.globalAlpha = clamp(p.alpha * shimmer, 0.16, 0.62);

        if (p.isFiber) {
          const half = p.length * 0.5;
          const cos = Math.cos(drawAngle);
          const sin = Math.sin(drawAngle);
          const x1 = drawX - cos * half;
          const y1 = drawY - sin * half;
          const x2 = drawX + cos * half;
          const y2 = drawY + sin * half;
          const cx = drawX - sin * p.curve;
          const cy = drawY + cos * p.curve;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = p.lineWidth;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.quadraticCurveTo(cx, cy, x2, y2);
          ctx.stroke();
        } else {
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(drawX, drawY, p.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    const updateWashes = (sec: number): void => {
      const normX = (pointer.x / Math.max(1, width) - 0.5) * 2;
      const normY = (pointer.y / Math.max(1, height) - 0.5) * 2;
      const scrollShift = clamp(smoothScrollY * 0.05, -180, 180);

      if (washARef.current) {
        const ox = reduced ? 0 : Math.sin((sec * Math.PI * 2) / 18) * 42 + normX * 16;
        const oy = reduced ? 0 : Math.cos((sec * Math.PI * 2) / 18 + 0.6) * 28 + normY * 12 - scrollShift * 0.7;
        const opacity = reduced ? 1 : 0.92 + Math.sin((sec * Math.PI * 2) / 22) * 0.08;
        washARef.current.style.transform = `translate3d(${ox.toFixed(1)}px, ${oy.toFixed(1)}px, 0)`;
        washARef.current.style.opacity = opacity.toFixed(3);
      }
      if (washBRef.current) {
        const ox = reduced ? 0 : Math.cos((sec * Math.PI * 2) / 24 + 1.1) * 48 - normX * 14;
        const oy = reduced ? 0 : Math.sin((sec * Math.PI * 2) / 24) * 32 + normY * 10 - scrollShift * 0.45;
        const opacity = reduced ? 1 : 0.92 + Math.cos((sec * Math.PI * 2) / 27 + 0.8) * 0.08;
        washBRef.current.style.transform = `translate3d(${ox.toFixed(1)}px, ${oy.toFixed(1)}px, 0)`;
        washBRef.current.style.opacity = opacity.toFixed(3);
      }
      if (washCRef.current) {
        const ox = reduced ? 0 : Math.sin((sec * Math.PI * 2) / 31 + 2.2) * 44 + normX * 15;
        const oy = reduced ? 0 : Math.cos((sec * Math.PI * 2) / 31 + 0.4) * 34 - normY * 12 + scrollShift * 0.55;
        const opacity = reduced ? 1 : 0.93 + Math.sin((sec * Math.PI * 2) / 29 + 1.9) * 0.07;
        washCRef.current.style.transform = `translate3d(${ox.toFixed(1)}px, ${oy.toFixed(1)}px, 0)`;
        washCRef.current.style.opacity = opacity.toFixed(3);
      }
    };

    const renderFrame = (now: number, dt: number): void => {
      const sec = now * 0.001;
      const scrollNow = window.scrollY;
      const scrollDelta = scrollNow - lastScrollY;
      lastScrollY = scrollNow;
      smoothScrollY += (scrollNow - smoothScrollY) * Math.min(1, dt * 6 + 0.12);

      pointer.x += (pointer.targetX - pointer.x) * Math.min(1, dt * 5 + 0.08);
      pointer.y += (pointer.targetY - pointer.y) * Math.min(1, dt * 5 + 0.08);

      updateWashes(reduced ? 0 : sec);

      let fieldActive = false;
      let activeDirtyRect: PaperDirtyRect | null = null;
      if (!reduced && paperField.isActive()) {
        fieldActive = dt > 0 ? paperField.step(dt) : paperField.isActive();
        if (fieldActive && fieldCtx && fieldImageData) {
          const lightingStats = paperField.renderLightingToPixels(fieldImageData.data);
          activeDirtyRect = lightingStats.dirtyRect;
          const uploadRect = mergeDirtyRects(
            prevDirtyRect,
            activeDirtyRect,
            paperField.cols,
            paperField.rows,
            1,
          );
          if (uploadRect) {
            fieldCtx.putImageData(
              fieldImageData,
              0,
              0,
              uploadRect.minCol,
              uploadRect.minRow,
              uploadRect.maxCol - uploadRect.minCol + 1,
              uploadRect.maxRow - uploadRect.minRow + 1,
            );
          }
          prevDirtyRect = activeDirtyRect;
        }
      }

      if ((!fieldActive || !activeDirtyRect) && prevDirtyRect && fieldCtx) {
        fieldCtx.clearRect(
          prevDirtyRect.minCol,
          prevDirtyRect.minRow,
          prevDirtyRect.maxCol - prevDirtyRect.minCol + 1,
          prevDirtyRect.maxRow - prevDirtyRect.minRow + 1,
        );
        prevDirtyRect = null;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      drawParticleGroup(particleLayers.far, sec, dt, scrollDelta, fieldActive);

      if (fieldActive && activeDirtyRect && fieldCtx) {
        const drawRect = computeFieldDrawRect(
          activeDirtyRect,
          paperField.cols,
          paperField.rows,
          width,
          height,
        );
        if (drawRect.sw > 0 && drawRect.sh > 0) {
          ctx.globalAlpha = 1;
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(
            fieldCanvas,
            drawRect.sx,
            drawRect.sy,
            drawRect.sw,
            drawRect.sh,
            drawRect.dx,
            drawRect.dy,
            drawRect.dw,
            drawRect.dh,
          );
        }
      }

      drawParticleGroup(particleLayers.near, sec, dt, scrollDelta, fieldActive);

      ctx.globalAlpha = 1;
      const press = reduced ? null : paperPress.draw(ctx, now, width, height);
      renderPressCore(press?.core);
      const dim = press?.dim ?? 0;
      const nextOpacity = dim > 0.001 ? dim.toFixed(3) : '';
      if (pressVeil && nextOpacity !== veilOpacity) {
        if (!veilOpacity || !nextOpacity) pressVeil.style.willChange = nextOpacity ? 'opacity' : '';
        pressVeil.style.opacity = nextOpacity;
        veilOpacity = nextOpacity;
      }
      frameCount += 1;
      canvas.dataset.frameCount = String(frameCount);
      canvas.dataset.fieldActive = fieldActive ? 'true' : 'false';
    };

    const resize = (): void => {
      paperPress.cancel();
      const nextW = Math.max(320, window.innerWidth);
      const nextH = Math.max(320, window.innerHeight);
      const nextDpr = Math.min(2, window.devicePixelRatio || 1);
      const prevArea = Math.max(1, width * height);
      const nextArea = nextW * nextH;
      const scaleX = nextW / Math.max(1, width);
      const scaleY = nextH / Math.max(1, height);

      width = nextW;
      height = nextH;
      dpr = nextDpr;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;

      paperField.resize(width, height);
      syncFieldCanvasSize();

      if (Math.abs(nextArea - prevArea) / prevArea > 0.35) {
        particleLayers = createTwoLayerParticles(width, height);
      } else {
        for (const p of particleLayers.far) {
          p.x *= scaleX;
          p.y *= scaleY;
        }
        for (const p of particleLayers.near) {
          p.x *= scaleX;
          p.y *= scaleY;
        }
      }

      if (reduced) {
        renderFrame(performance.now(), 0);
      }
    };

    const tick = (now: number): void => {
      if (reduced || document.hidden || !inViewport) {
        rafId = null;
        canvas.dataset.paused = 'true';
        return;
      }
      const dt = Math.min(0.033, Math.max(0.001, (now - lastTime) * 0.001));
      lastTime = now;
      renderFrame(now, dt);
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
      renderPressCore();
    };

    const handlePointerMove = (event: PointerEvent): void => {
      if (reduced || event.pointerType === 'touch') {
        return;
      }
      pointer.targetX = event.clientX;
      pointer.targetY = event.clientY;
      paperField.pointerMove(event.clientX, event.clientY);
    };

    const handlePointerDown = (event: PointerEvent): void => {
      paperPress.down(event, !reduced && inViewport && !document.hidden);
      if (reduced || event.pointerType === 'touch') {
        return;
      }
      pointer.targetX = event.clientX;
      pointer.targetY = event.clientY;
      paperField.pointerDown(event.clientX, event.clientY);
    };

    const handlePointerLeave = (): void => {
      paperPress.cancel();
      paperField.pointerLeave();
    };

    const handlePointerOut = (event: PointerEvent): void => {
      if (!event.relatedTarget) {
        handlePointerLeave();
      }
    };

    const handleVisibility = (): void => {
      if (document.hidden) {
        stopLoop();
        handlePointerLeave();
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
              paperPress.cancel();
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
        paperPress.cancel();
        paperField.reset();
        stopLoop();
        renderFrame(performance.now(), 0);
      } else {
        startLoop();
      }
    };

    resize();
    renderFrame(performance.now(), 0);
    if (!reduced) {
      startLoop();
    } else {
      canvas.dataset.paused = 'true';
    }

    const listeners = new AbortController();
    const passive = { passive: true, signal: listeners.signal };
    const capture = { ...passive, capture: true };
    const cancelPress = (): void => paperPress.cancel();
    window.addEventListener('resize', resize, passive);
    window.addEventListener('pointermove', event => paperPress.move(event), capture);
    window.addEventListener('pointermove', handlePointerMove, passive);
    window.addEventListener('pointerdown', handlePointerDown, passive);
    window.addEventListener('mousedown', event => paperPress.focusBlank(event), { signal: listeners.signal });
    window.addEventListener('pointerup', event => paperPress.up(event), capture);
    window.addEventListener('pointercancel', cancelPress, capture);
    window.addEventListener('lostpointercapture', event => paperPress.lostCapture(event), capture);
    window.addEventListener('pointerleave', handlePointerLeave, passive);
    document.documentElement.addEventListener('pointerleave', handlePointerLeave, passive);
    window.addEventListener('pointerout', handlePointerOut, passive);
    window.addEventListener('blur', handlePointerLeave, passive);
    window.addEventListener('pagehide', handlePointerLeave, passive);
    window.addEventListener('scroll', () => paperPress.scroll(), passive);
    window.addEventListener('wheel', cancelPress, passive);
    window.addEventListener('keydown', cancelPress, passive);
    window.addEventListener('dragstart', cancelPress, passive);
    document.addEventListener('selectstart', event => paperPress.select(event), { signal: listeners.signal });
    document.addEventListener('selectionchange', () => {
      const selection = document.getSelection();
      if (selection && !selection.isCollapsed) cancelPress();
    }, passive);
    document.addEventListener('visibilitychange', handleVisibility, passive);
    mql?.addEventListener?.('change', handleMotionChange);

    return () => {
      stopLoop();
      paperPress.cancel();
      observer?.disconnect();
      listeners.abort();
      mql?.removeEventListener?.('change', handleMotionChange);
    };
  }, [pressCoreRef]);

  return (
    <div
      className="ambient-paper-backdrop"
      aria-hidden="true"
      data-testid="ambient-paper-backdrop"
    >
      <div ref={grainRef} className="ambient-paper-grain" />
      <div className="ambient-wash-layer">
        <div ref={washARef} className="ambient-wash ambient-wash-apricot" />
        <div ref={washBRef} className="ambient-wash ambient-wash-lotus" />
        <div ref={washCRef} className="ambient-wash ambient-wash-cornflower" />
      </div>
      <div ref={pressVeilRef} className="ambient-paper-press-veil" />
      <canvas
        ref={canvasRef}
        className="ambient-paper-canvas"
        data-testid="ambient-paper-canvas"
      />
    </div>
  );
}
