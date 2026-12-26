export interface PaperFieldMetrics {
  cols: number;
  rows: number;
  cellPx: number;
  maxAbsH: number;
  maxAbsV: number;
  active: boolean;
}

export interface PaperGradientSample {
  gx: number;
  gy: number;
  h: number;
}

export interface PaperDirtyRect {
  minCol: number;
  maxCol: number;
  minRow: number;
  maxRow: number;
}

export interface PaperDrawRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

export interface PaperLightingStats {
  shadowPixels: number;
  highlightPixels: number;
  maxShadowAlpha: number;
  maxHighlightAlpha: number;
  dirtyRect: PaperDirtyRect | null;
}

const TARGET_CELL_PX = 12;
const REFERENCE_CELL_PX = 12;
const MAX_CELLS = 20000;
const MIN_COLS = 24;
const MIN_ROWS = 16;
const DIRTY_PAD_CELLS = 2;

const MAX_FRAME_DT = 0.033;
const FIXED_SUB_DT = 1 / 60;
const MAX_ABS_STATE = 2.5;
const SLEEP_EPSILON = 1e-4;

const WAVE_SPEED_PX = 195;
const STIFFNESS = 22;
const DAMPING = 7.2;
const LAPLACIAN_SCALE = 0.3;

const MOVE_SIGMA_PX = 31;
const HOVER_SIGMA_PX = 31;
const CLICK_SIGMA_PX = 26;
const HOVER_TARGET_DEPTH = 0.048;
const HOVER_FOLLOW_RATE = 18;
const MAX_INTERP_DISTANCE_PX = 480;
const INTERP_STEP_PX = 14;
const MAX_INTERP_STEPS = 24;

const SHADE_GAIN = 5.1;
const SQRT_HALF = Math.SQRT1_2;

const SHADOW_R = 56;
const SHADOW_G = 44;
const SHADOW_B = 34;

const HIGHLIGHT_R = 255;
const HIGHLIGHT_G = 255;
const HIGHLIGHT_B = 253;

const AO_R = 164;
const AO_G = 120;
const AO_B = 128;

function clampFinite(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

function computeGridDimensions(
  viewportWidth: number,
  viewportHeight: number,
): { cols: number; rows: number; cellPx: number } {
  const safeW = Math.max(240, Number.isFinite(viewportWidth) ? viewportWidth : 1280);
  const safeH = Math.max(180, Number.isFinite(viewportHeight) ? viewportHeight : 720);

  let cols = Math.max(MIN_COLS, Math.round(safeW / TARGET_CELL_PX));
  let rows = Math.max(MIN_ROWS, Math.round(safeH / TARGET_CELL_PX));

  if (cols * rows > MAX_CELLS) {
    const scale = Math.sqrt(MAX_CELLS / (cols * rows));
    cols = Math.max(MIN_COLS, Math.floor(cols * scale));
    rows = Math.max(MIN_ROWS, Math.floor(rows * scale));
  }

  const cellPx = Math.sqrt((safeW / cols) * (safeH / rows));
  return { cols, rows, cellPx };
}

export function computeFieldDrawRect(
  dirtyRect: PaperDirtyRect,
  cols: number,
  rows: number,
  viewportWidth: number,
  viewportHeight: number,
): PaperDrawRect {
  const spanCols = Math.max(1, cols - 1);
  const spanRows = Math.max(1, rows - 1);
  const sw = Math.max(0, dirtyRect.maxCol - dirtyRect.minCol);
  const sh = Math.max(0, dirtyRect.maxRow - dirtyRect.minRow);
  return {
    sx: dirtyRect.minCol + 0.5,
    sy: dirtyRect.minRow + 0.5,
    sw,
    sh,
    dx: (dirtyRect.minCol / spanCols) * viewportWidth,
    dy: (dirtyRect.minRow / spanRows) * viewportHeight,
    dw: (sw / spanCols) * viewportWidth,
    dh: (sh / spanRows) * viewportHeight,
  };
}

export function mergeDirtyRects(
  a: PaperDirtyRect | null,
  b: PaperDirtyRect | null,
  cols: number,
  rows: number,
  extraPad = 0,
): PaperDirtyRect | null {
  if (!a && !b) {
    return null;
  }
  const minCol = Math.min(a ? a.minCol : cols - 1, b ? b.minCol : cols - 1) - extraPad;
  const maxCol = Math.max(a ? a.maxCol : 0, b ? b.maxCol : 0) + extraPad;
  const minRow = Math.min(a ? a.minRow : rows - 1, b ? b.minRow : rows - 1) - extraPad;
  const maxRow = Math.max(a ? a.maxRow : 0, b ? b.maxRow : 0) + extraPad;
  return {
    minCol: Math.max(0, minCol),
    maxCol: Math.min(cols - 1, maxCol),
    minRow: Math.max(0, minRow),
    maxRow: Math.min(rows - 1, maxRow),
  };
}

export class PaperField {
  private viewportWidth: number;
  private viewportHeight: number;
  private _cols: number;
  private _rows: number;
  private _cellPx: number;
  private h: Float32Array;
  private v: Float32Array;
  private pointerActive = false;
  private hasLastPointer = false;
  private fieldActive = false;
  private targetX = 0;
  private targetY = 0;
  private hoverX = 0;
  private hoverY = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private maxAbsH = 0;
  private maxAbsV = 0;

  constructor(viewportWidth: number, viewportHeight: number) {
    this.viewportWidth = Math.max(240, Number.isFinite(viewportWidth) ? viewportWidth : 1280);
    this.viewportHeight = Math.max(180, Number.isFinite(viewportHeight) ? viewportHeight : 720);
    const dims = computeGridDimensions(this.viewportWidth, this.viewportHeight);
    this._cols = dims.cols;
    this._rows = dims.rows;
    this._cellPx = dims.cellPx;
    const total = this._cols * this._rows;
    this.h = new Float32Array(total);
    this.v = new Float32Array(total);
  }

  get cols(): number {
    return this._cols;
  }

  get rows(): number {
    return this._rows;
  }

  get cellPx(): number {
    return this._cellPx;
  }

  isActive(): boolean {
    return this.pointerActive || this.fieldActive;
  }

  getMetrics(): PaperFieldMetrics {
    return {
      cols: this._cols,
      rows: this._rows,
      cellPx: this._cellPx,
      maxAbsH: this.maxAbsH,
      maxAbsV: this.maxAbsV,
      active: this.isActive(),
    };
  }

  resize(viewportWidth: number, viewportHeight: number): boolean {
    const safeW = Math.max(240, Number.isFinite(viewportWidth) ? viewportWidth : this.viewportWidth);
    const safeH = Math.max(180, Number.isFinite(viewportHeight) ? viewportHeight : this.viewportHeight);
    const dims = computeGridDimensions(safeW, safeH);
    this.viewportWidth = safeW;
    this.viewportHeight = safeH;
    this._cellPx = dims.cellPx;

    if (dims.cols === this._cols && dims.rows === this._rows) {
      return false;
    }

    this._cols = dims.cols;
    this._rows = dims.rows;
    const total = this._cols * this._rows;
    this.h = new Float32Array(total);
    this.v = new Float32Array(total);
    this.fieldActive = false;
    this.maxAbsH = 0;
    this.maxAbsV = 0;
    return true;
  }

  reset(): void {
    this.h.fill(0);
    this.v.fill(0);
    this.pointerActive = false;
    this.hasLastPointer = false;
    this.fieldActive = false;
    this.maxAbsH = 0;
    this.maxAbsV = 0;
  }

  pointerLeave(): void {
    this.pointerActive = false;
    this.hasLastPointer = false;
  }

  pointerMove(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }

    this.targetX = x;
    this.targetY = y;
    this.pointerActive = true;
    this.fieldActive = true;

    if (!this.hasLastPointer) {
      this.hoverX = x;
      this.hoverY = y;
      this.lastPointerX = x;
      this.lastPointerY = y;
      this.hasLastPointer = true;
      this.stampMoveDimple(x, y, 0.45, 1);
      return;
    }

    const dx = x - this.lastPointerX;
    const dy = y - this.lastPointerY;
    const dist = Math.hypot(dx, dy);
    const prevX = this.lastPointerX;
    const prevY = this.lastPointerY;
    this.lastPointerX = x;
    this.lastPointerY = y;

    if (dist < 0.5) {
      return;
    }

    const segDist = Math.min(dist, MAX_INTERP_DISTANCE_PX);
    const startX = dist > MAX_INTERP_DISTANCE_PX ? x - (dx / dist) * segDist : prevX;
    const startY = dist > MAX_INTERP_DISTANCE_PX ? y - (dy / dist) * segDist : prevY;
    const steps = Math.max(1, Math.min(MAX_INTERP_STEPS, Math.ceil(segDist / INTERP_STEP_PX)));
    const speedFactor = Math.min(1, 0.35 + segDist / 90);

    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      const sx = startX + (x - startX) * t;
      const sy = startY + (y - startY) * t;
      this.stampMoveDimple(sx, sy, speedFactor, steps);
    }
  }

  pointerDown(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }

    this.targetX = x;
    this.targetY = y;
    this.hoverX = x;
    this.hoverY = y;
    this.lastPointerX = x;
    this.lastPointerY = y;
    this.hasLastPointer = true;
    this.pointerActive = true;
    this.fieldActive = true;

    this.injectGaussian(x, y, CLICK_SIGMA_PX, -0.21, -2.38, -0.34, false);
  }

  step(dtSec: number): boolean {
    if (!this.isActive()) {
      return false;
    }

    const clampedDt = Number.isFinite(dtSec) ? Math.min(MAX_FRAME_DT, Math.max(0, dtSec)) : 0;
    if (clampedDt <= 0) {
      return this.isActive();
    }

    const subSteps = Math.max(1, Math.ceil(clampedDt / FIXED_SUB_DT - 1e-6));
    const subDt = clampedDt / subSteps;

    const cols = this._cols;
    const rows = this._rows;
    const h = this.h;
    const v = this.v;

    const rawC2 = (WAVE_SPEED_PX / this._cellPx) ** 2 / LAPLACIAN_SCALE;
    const maxStableC2 = (1.1 / subDt) ** 2 / 1.6;
    const c2 = Math.min(rawC2, maxStableC2);
    const dampFactor = Math.exp(-DAMPING * subDt);
    const hoverForce =
      HOVER_TARGET_DEPTH * ((2 * WAVE_SPEED_PX * WAVE_SPEED_PX) / (HOVER_SIGMA_PX * HOVER_SIGMA_PX) + STIFFNESS);

    let maxH = 0;
    let maxV = 0;

    for (let s = 0; s < subSteps; s += 1) {
      if (this.pointerActive) {
        const follow = 1 - Math.exp(-HOVER_FOLLOW_RATE * subDt);
        this.hoverX += (this.targetX - this.hoverX) * follow;
        this.hoverY += (this.targetY - this.hoverY) * follow;
        this.applyHoverForce(this.hoverX, this.hoverY, hoverForce * subDt);
      }

      for (let y = 1; y < rows - 1; y += 1) {
        const rowOffset = y * cols;
        const upOffset = rowOffset - cols;
        const downOffset = rowOffset + cols;
        for (let x = 1; x < cols - 1; x += 1) {
          const idx = rowOffset + x;
          const center = h[idx];
          const cardinals = h[idx - 1] + h[idx + 1] + h[upOffset + x] + h[downOffset + x];
          const diagonals =
            h[upOffset + x - 1] +
            h[upOffset + x + 1] +
            h[downOffset + x - 1] +
            h[downOffset + x + 1];
          const lap = cardinals * 0.2 + diagonals * 0.05 - center;
          const rawV = (v[idx] + (c2 * lap - STIFFNESS * center) * subDt) * dampFactor;
          v[idx] =
            rawV > MAX_ABS_STATE
              ? MAX_ABS_STATE
              : rawV < -MAX_ABS_STATE
                ? -MAX_ABS_STATE
                : rawV === rawV
                  ? rawV
                  : 0;
        }
      }

      const isFinalSubStep = s === subSteps - 1;
      if (isFinalSubStep) {
        maxH = 0;
        maxV = 0;
      }

      for (let y = 1; y < rows - 1; y += 1) {
        const rowOffset = y * cols;
        for (let x = 1; x < cols - 1; x += 1) {
          const idx = rowOffset + x;
          const nextV = v[idx];
          const rawH = h[idx] + nextV * subDt;
          const nextH =
            rawH > MAX_ABS_STATE
              ? MAX_ABS_STATE
              : rawH < -MAX_ABS_STATE
                ? -MAX_ABS_STATE
                : rawH === rawH
                  ? rawH
                  : 0;
          h[idx] = nextH;
          if (isFinalSubStep) {
            const absH = nextH < 0 ? -nextH : nextH;
            const absV = nextV < 0 ? -nextV : nextV;
            if (absH > maxH) {
              maxH = absH;
            }
            if (absV > maxV) {
              maxV = absV;
            }
          }
        }
      }
    }

    this.maxAbsH = maxH;
    this.maxAbsV = maxV;

    if (!this.pointerActive && maxH < SLEEP_EPSILON && maxV < SLEEP_EPSILON) {
      this.h.fill(0);
      this.v.fill(0);
      this.maxAbsH = 0;
      this.maxAbsV = 0;
      this.fieldActive = false;
      return false;
    }

    this.fieldActive = true;
    return true;
  }

  sampleGradient(viewportX: number, viewportY: number): PaperGradientSample {
    if (!this.fieldActive || !Number.isFinite(viewportX) || !Number.isFinite(viewportY)) {
      return { gx: 0, gy: 0, h: 0 };
    }

    const fx = (viewportX / this.viewportWidth) * (this._cols - 1);
    const fy = (viewportY / this.viewportHeight) * (this._rows - 1);

    if (fx < 1 || fx >= this._cols - 2 || fy < 1 || fy >= this._rows - 2) {
      return { gx: 0, gy: 0, h: 0 };
    }

    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const cols = this._cols;
    const h = this.h;
    const scale = REFERENCE_CELL_PX / this._cellPx;

    const i00 = y0 * cols + x0;
    const i10 = i00 + 1;
    const i01 = i00 + cols;
    const i11 = i01 + 1;

    const w00 = (1 - tx) * (1 - ty);
    const w10 = tx * (1 - ty);
    const w01 = (1 - tx) * ty;
    const w11 = tx * ty;

    const gx00 = h[i00 + 1] - h[i00 - 1];
    const gx10 = h[i10 + 1] - h[i10 - 1];
    const gx01 = h[i01 + 1] - h[i01 - 1];
    const gx11 = h[i11 + 1] - h[i11 - 1];

    const gy00 = h[i00 + cols] - h[i00 - cols];
    const gy10 = h[i10 + cols] - h[i10 - cols];
    const gy01 = h[i01 + cols] - h[i01 - cols];
    const gy11 = h[i11 + cols] - h[i11 - cols];

    return {
      gx: (gx00 * w00 + gx10 * w10 + gx01 * w01 + gx11 * w11) * scale,
      gy: (gy00 * w00 + gy10 * w10 + gy01 * w01 + gy11 * w11) * scale,
      h: h[i00] * w00 + h[i10] * w10 + h[i01] * w01 + h[i11] * w11,
    };
  }

  renderLightingToPixels(pixels: Uint8ClampedArray): PaperLightingStats {
    const cols = this._cols;
    const rows = this._rows;
    const h = this.h;
    const gradScale = (REFERENCE_CELL_PX / this._cellPx) * SHADE_GAIN;

    let shadowPixels = 0;
    let highlightPixels = 0;
    let maxShadowAlpha = 0;
    let maxHighlightAlpha = 0;
    let rawMinCol = cols;
    let rawMaxCol = -1;
    let rawMinRow = rows;
    let rawMaxRow = -1;

    pixels.fill(0);

    for (let y = 1; y < rows - 1; y += 1) {
      const rowOffset = y * cols;
      for (let x = 1; x < cols - 1; x += 1) {
        const idx = rowOffset + x;
        const heightVal = h[idx];
        const gx = h[idx + 1] - h[idx - 1];
        const gy = h[idx + cols] - h[idx - cols];
        const lit = (gx + gy) * SQRT_HALF * gradScale;

        let dirR = 0;
        let dirG = 0;
        let dirB = 0;
        let dirA = 0;
        let aoA = 0;

        if (lit > 0.004) {
          const b = lit;
          dirA = Math.min(0.93, (b * 3.1) / (1 + b * 1.9));
          dirR = HIGHLIGHT_R;
          dirG = HIGHLIGHT_G;
          dirB = HIGHLIGHT_B;
          if (dirA > 0.008) {
            highlightPixels += 1;
            if (dirA > maxHighlightAlpha) {
              maxHighlightAlpha = dirA;
            }
          }
        } else {
          if (lit < -0.004) {
            const s = -lit;
            dirA = Math.min(0.145, (s * 0.34) / (1 + s * 1.35));
            dirR = SHADOW_R;
            dirG = SHADOW_G;
            dirB = SHADOW_B;
            if (dirA > 0.008) {
              shadowPixels += 1;
              if (dirA > maxShadowAlpha) {
                maxShadowAlpha = dirA;
              }
            }
          }
          if (heightVal < -0.002) {
            aoA = Math.min(0.036, -heightVal * 0.16);
          }
        }

        const outA = dirA + aoA * (1 - dirA);

        if (outA > 0.002) {
          const invA = 1 / outA;
          const aoWeight = aoA * (1 - dirA);
          const pIdx = idx * 4;
          pixels[pIdx] = Math.round((dirR * dirA + AO_R * aoWeight) * invA);
          pixels[pIdx + 1] = Math.round((dirG * dirA + AO_G * aoWeight) * invA);
          pixels[pIdx + 2] = Math.round((dirB * dirA + AO_B * aoWeight) * invA);
          pixels[pIdx + 3] = Math.round(outA * 255);

          if (x < rawMinCol) {
            rawMinCol = x;
          }
          if (x > rawMaxCol) {
            rawMaxCol = x;
          }
          if (y < rawMinRow) {
            rawMinRow = y;
          }
          if (y > rawMaxRow) {
            rawMaxRow = y;
          }
        }
      }
    }

    const dirtyRect: PaperDirtyRect | null =
      rawMaxCol >= rawMinCol && rawMaxRow >= rawMinRow
        ? {
            minCol: Math.max(0, rawMinCol - DIRTY_PAD_CELLS),
            maxCol: Math.min(cols - 1, rawMaxCol + DIRTY_PAD_CELLS),
            minRow: Math.max(0, rawMinRow - DIRTY_PAD_CELLS),
            maxRow: Math.min(rows - 1, rawMaxRow + DIRTY_PAD_CELLS),
          }
        : null;

    return {
      shadowPixels,
      highlightPixels,
      maxShadowAlpha,
      maxHighlightAlpha,
      dirtyRect,
    };
  }

  private stampMoveDimple(x: number, y: number, speedFactor: number, steps: number): void {
    const stepAtten = 1 / Math.pow(steps, 0.62);
    const directDepth = -(0.056 + 0.042 * speedFactor) * stepAtten;
    const velocityKick = -(0.46 + 0.46 * speedFactor) * stepAtten;
    const depthFloor = -(0.118 + 0.048 * speedFactor);
    this.injectGaussian(x, y, MOVE_SIGMA_PX, directDepth, velocityKick, depthFloor, true);
  }

  private applyHoverForce(x: number, y: number, impulseMag: number): void {
    const cx = (x / this.viewportWidth) * (this._cols - 1);
    const cy = (y / this.viewportHeight) * (this._rows - 1);
    const sigmaX = (HOVER_SIGMA_PX / this.viewportWidth) * (this._cols - 1);
    const sigmaY = (HOVER_SIGMA_PX / this.viewportHeight) * (this._rows - 1);
    const invTwoSigX2 = 1 / Math.max(0.25, 2 * sigmaX * sigmaX);
    const invTwoSigY2 = 1 / Math.max(0.25, 2 * sigmaY * sigmaY);

    const radX = Math.ceil(sigmaX * 2.6);
    const radY = Math.ceil(sigmaY * 2.6);
    const minX = Math.max(1, Math.floor(cx - radX));
    const maxX = Math.min(this._cols - 2, Math.ceil(cx + radX));
    const minY = Math.max(1, Math.floor(cy - radY));
    const maxY = Math.min(this._rows - 2, Math.ceil(cy + radY));
    const cols = this._cols;
    const v = this.v;

    for (let gy = minY; gy <= maxY; gy += 1) {
      const dy = gy - cy;
      const ey = dy * dy * invTwoSigY2;
      const rowOffset = gy * cols;
      for (let gx = minX; gx <= maxX; gx += 1) {
        const dx = gx - cx;
        const exponent = dx * dx * invTwoSigX2 + ey;
        if (exponent > 6.5) {
          continue;
        }
        const weight = Math.exp(-exponent);
        const idx = rowOffset + gx;
        v[idx] = clampFinite(v[idx] - impulseMag * weight, -MAX_ABS_STATE, MAX_ABS_STATE);
      }
    }
  }

  private injectGaussian(
    x: number,
    y: number,
    sigmaPx: number,
    directHeightDelta: number,
    velocityDelta: number,
    heightFloor: number,
    respectFloorOnVelocity: boolean,
  ): void {
    const cx = (x / this.viewportWidth) * (this._cols - 1);
    const cy = (y / this.viewportHeight) * (this._rows - 1);
    const sigmaX = (sigmaPx / this.viewportWidth) * (this._cols - 1);
    const sigmaY = (sigmaPx / this.viewportHeight) * (this._rows - 1);
    const invTwoSigX2 = 1 / Math.max(0.25, 2 * sigmaX * sigmaX);
    const invTwoSigY2 = 1 / Math.max(0.25, 2 * sigmaY * sigmaY);

    const radX = Math.ceil(sigmaX * 2.75);
    const radY = Math.ceil(sigmaY * 2.75);
    const minX = Math.max(1, Math.floor(cx - radX));
    const maxX = Math.min(this._cols - 2, Math.ceil(cx + radX));
    const minY = Math.max(1, Math.floor(cy - radY));
    const maxY = Math.min(this._rows - 2, Math.ceil(cy + radY));
    const cols = this._cols;
    const h = this.h;
    const v = this.v;
    const absFloor = Math.max(1e-4, Math.abs(heightFloor));

    for (let gy = minY; gy <= maxY; gy += 1) {
      const dy = gy - cy;
      const ey = dy * dy * invTwoSigY2;
      const rowOffset = gy * cols;
      for (let gx = minX; gx <= maxX; gx += 1) {
        const dx = gx - cx;
        const exponent = dx * dx * invTwoSigX2 + ey;
        if (exponent > 7.2) {
          continue;
        }
        const weight = Math.exp(-exponent);
        const idx = rowOffset + gx;
        const currentH = h[idx];
        const proposedH = currentH + directHeightDelta * weight;
        const boundedH = Math.max(heightFloor, proposedH);
        if (boundedH < currentH) {
          h[idx] = clampFinite(boundedH, -MAX_ABS_STATE, MAX_ABS_STATE);
        }
        const headroom = respectFloorOnVelocity
          ? Math.max(0, Math.min(1, 1 + currentH / absFloor))
          : 1;
        v[idx] = clampFinite(v[idx] + velocityDelta * weight * headroom, -MAX_ABS_STATE, MAX_ABS_STATE);
      }
    }
  }
}
