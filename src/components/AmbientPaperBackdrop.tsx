import { useEffect, useRef } from 'react';
import { prefersReducedMotion } from '../lib/useScrollReveal';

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
  depth: number;
  alpha: number;
  radius: number;
  color: string;
  isFiber: boolean;
}

const FIBER_COLORS = ['#E57A44', '#5B73C8', '#E8A838', '#2A9D8F'] as const;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createXuanPaperTileUrl(): string {
  const size = 256;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const ctx = tile.getContext('2d');
  if (!ctx) {
    return '';
  }

  ctx.fillStyle = '#F7F5F0';
  ctx.fillRect(0, 0, size, size);

  const img = ctx.getImageData(0, 0, size, size);
  const data = img.data;
  const rand = mulberry32(20261225);

  for (let i = 0; i < data.length; i += 4) {
    const grain = (rand() - 0.5) * 11;
    const warmTint = (rand() - 0.45) * 4;
    data[i] = Math.max(0, Math.min(255, 247 + grain + warmTint));
    data[i + 1] = Math.max(0, Math.min(255, 245 + grain + warmTint * 0.4));
    data[i + 2] = Math.max(0, Math.min(255, 240 + grain - warmTint * 0.6));
    data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  ctx.lineCap = 'round';
  for (let i = 0; i < 64; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 6 + rand() * 18;
    const ang = rand() * Math.PI * 2;
    const bend = (rand() - 0.5) * 5;
    const ex = x + Math.cos(ang) * len;
    const ey = y + Math.sin(ang) * len;
    const cx = (x + ex) * 0.5 - Math.sin(ang) * bend;
    const cy = (y + ey) * 0.5 + Math.cos(ang) * bend;
    ctx.strokeStyle =
      rand() > 0.45
        ? `rgba(202, 189, 166, ${(0.08 + rand() * 0.1).toFixed(3)})`
        : `rgba(255, 253, 248, ${(0.18 + rand() * 0.14).toFixed(3)})`;
    ctx.lineWidth = 0.5 + rand() * 0.55;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(cx, cy, ex, ey);
    ctx.stroke();
  }

  for (let i = 0; i < 48; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillStyle = `rgba(186, 171, 146, ${(0.07 + rand() * 0.08).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, 0.4 + rand() * 0.65, 0, Math.PI * 2);
    ctx.fill();
  }

  return tile.toDataURL('image/png');
}

function createParticles(width: number, height: number): FiberParticle[] {
  const rand = mulberry32(31042026);
  const count = width < 680 ? 52 : 68;
  const particles: FiberParticle[] = [];

  for (let i = 0; i < count; i += 1) {
    const isFiber = i < Math.round(count * 0.64);
    const angle = rand() * Math.PI * 2;
    const speed = 4 + rand() * 8.5;
    const baseVx = Math.cos(angle) * speed;
    const baseVy = Math.sin(angle) * speed * 0.72 - 1.2;
    particles.push({
      x: rand() * width,
      y: rand() * height,
      vx: baseVx,
      vy: baseVy,
      baseVx,
      baseVy,
      length: isFiber ? 8 + rand() * 13 : 0,
      curve: (rand() - 0.5) * 6.5,
      angle: rand() * Math.PI * 2,
      spin: (rand() - 0.5) * 0.28,
      phase: rand() * Math.PI * 2,
      depth: 0.35 + rand() * 0.65,
      alpha: 0.28 + rand() * 0.3,
      radius: isFiber ? 0.8 + rand() * 0.5 : 1.0 + rand() * 1.45,
      color: FIBER_COLORS[i % FIBER_COLORS.length],
      isFiber,
    });
  }

  return particles;
}

export function AmbientPaperBackdrop() {
  const grainRef = useRef<HTMLDivElement | null>(null);
  const washARef = useRef<HTMLDivElement | null>(null);
  const washBRef = useRef<HTMLDivElement | null>(null);
  const washCRef = useRef<HTMLDivElement | null>(null);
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
    let particles = createParticles(width, height);
    let rafId: number | null = null;
    let lastTime = performance.now();
    let frameCount = 0;
    let reduced = prefersReducedMotion();
    let inViewport = true;

    const pointer = {
      x: width * 0.5,
      y: height * 0.45,
      targetX: width * 0.5,
      targetY: height * 0.45,
      active: false,
    };
    let lastScrollY = window.scrollY;
    let smoothScrollY = window.scrollY;

    const resize = (): void => {
      const nextW = Math.max(320, window.innerWidth);
      const nextH = Math.max(320, window.innerHeight);
      const nextDpr = Math.min(2, window.devicePixelRatio || 1);
      const scaleX = nextW / Math.max(1, width);
      const scaleY = nextH / Math.max(1, height);
      width = nextW;
      height = nextH;
      dpr = nextDpr;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      for (const p of particles) {
        p.x *= scaleX;
        p.y *= scaleY;
      }
      if (reduced) {
        renderFrame(performance.now(), 0);
      }
    };

    const updateWashes = (sec: number): void => {
      const normX = (pointer.x / Math.max(1, width) - 0.5) * 2;
      const normY = (pointer.y / Math.max(1, height) - 0.5) * 2;
      const scrollShift = Math.max(-180, Math.min(180, smoothScrollY * 0.05));

      if (washARef.current) {
        const ox = Math.sin((sec * Math.PI * 2) / 18) * 44 + normX * 18;
        const oy = Math.cos((sec * Math.PI * 2) / 18 + 0.6) * 30 + normY * 14 - scrollShift * 0.7;
        washARef.current.style.transform = `translate3d(${ox.toFixed(1)}px, ${oy.toFixed(1)}px, 0)`;
      }
      if (washBRef.current) {
        const ox = Math.cos((sec * Math.PI * 2) / 24 + 1.1) * 52 - normX * 15;
        const oy = Math.sin((sec * Math.PI * 2) / 24) * 34 + normY * 12 - scrollShift * 0.45;
        washBRef.current.style.transform = `translate3d(${ox.toFixed(1)}px, ${oy.toFixed(1)}px, 0)`;
      }
      if (washCRef.current) {
        const ox = Math.sin((sec * Math.PI * 2) / 31 + 2.2) * 48 + normX * 16;
        const oy = Math.cos((sec * Math.PI * 2) / 31 + 0.4) * 36 - normY * 14 + scrollShift * 0.55;
        washCRef.current.style.transform = `translate3d(${ox.toFixed(1)}px, ${oy.toFixed(1)}px, 0)`;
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

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const pad = 28;
      const repelRadius = 112;
      const repelRadiusSq = repelRadius * repelRadius;

      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i];
        if (!reduced && dt > 0) {
          const driftX = Math.sin(sec * 0.45 + p.phase) * 4.5;
          const driftY = Math.cos(sec * 0.38 + p.phase * 1.3) * 3.8;
          p.vx += (p.baseVx + driftX - p.vx) * Math.min(1, dt * 1.8);
          p.vy += (p.baseVy + driftY - p.vy) * Math.min(1, dt * 1.8);

          if (pointer.active) {
            const dx = p.x - pointer.targetX;
            const dy = p.y - pointer.targetY;
            const distSq = dx * dx + dy * dy;
            if (distSq > 0.25 && distSq < repelRadiusSq) {
              const dist = Math.sqrt(distSq);
              const force = ((repelRadius - dist) / repelRadius) * 62 * dt;
              p.vx += (dx / dist) * force;
              p.vy += (dy / dist) * force;
            }
          }

          p.x += p.vx * dt;
          p.y += p.vy * dt - scrollDelta * p.depth * 0.16;
          p.angle += p.spin * dt;

          if (p.x < -pad) {
            p.x = width + pad;
          } else if (p.x > width + pad) {
            p.x = -pad;
          }
          if (p.y < -pad) {
            p.y = height + pad;
          } else if (p.y > height + pad) {
            p.y = -pad;
          }
        }

        const shimmer = reduced ? 1 : 0.88 + 0.12 * Math.sin(sec * 1.1 + p.phase);
        ctx.globalAlpha = Math.max(0.24, Math.min(0.62, p.alpha * shimmer));

        if (p.isFiber) {
          const half = p.length * 0.5;
          const cos = Math.cos(p.angle);
          const sin = Math.sin(p.angle);
          const x1 = p.x - cos * half;
          const y1 = p.y - sin * half;
          const x2 = p.x + cos * half;
          const y2 = p.y + sin * half;
          const cx = p.x - sin * p.curve;
          const cy = p.y + cos * p.curve;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = p.radius;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.quadraticCurveTo(cx, cy, x2, y2);
          ctx.stroke();
        } else {
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.globalAlpha = 1;
      frameCount += 1;
      canvas.dataset.frameCount = String(frameCount);
    };

    const tick = (now: number): void => {
      if (reduced || document.hidden || !inViewport) {
        rafId = null;
        canvas.dataset.paused = 'true';
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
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
    };

    const handlePointerMove = (event: PointerEvent): void => {
      pointer.targetX = event.clientX;
      pointer.targetY = event.clientY;
      pointer.active = true;
    };

    const handlePointerLeave = (): void => {
      pointer.active = false;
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
    }

    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerleave', handlePointerLeave, { passive: true });
    document.addEventListener('visibilitychange', handleVisibility);
    mql?.addEventListener?.('change', handleMotionChange);

    return () => {
      stopLoop();
      observer?.disconnect();
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerleave', handlePointerLeave);
      document.removeEventListener('visibilitychange', handleVisibility);
      mql?.removeEventListener?.('change', handleMotionChange);
    };
  }, []);

  return (
    <div
      className="ambient-paper-backdrop"
      aria-hidden="true"
      data-testid="ambient-paper-backdrop"
    >
      <div ref={grainRef} className="ambient-paper-grain" />
      <div className="ambient-wash-layer">
        <div ref={washARef} className="ambient-wash ambient-wash-apricot" />
        <div ref={washBRef} className="ambient-wash ambient-wash-vermilion" />
        <div ref={washCRef} className="ambient-wash ambient-wash-cornflower" />
      </div>
      <canvas
        ref={canvasRef}
        className="ambient-paper-canvas"
        data-testid="ambient-paper-canvas"
      />
    </div>
  );
}
