/**
 * Pure, DOM-free digital chess board detector and piece classifier.
 *
 * Works on screenshots and straight/tilted photos of digital boards
 * (KnightForge, Lichess, Chess.com, PDFs, etc.). Zero external calls.
 */
import { Chess, validateFen } from 'chess.js';

export type PieceColor = 'w' | 'b';
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export type PieceCode = `${PieceColor}${Uppercase<PieceType>}`;

export interface Point {
  x: number;
  y: number;
}

/** Board corners in image pixel coords: Top-Left, Top-Right, Bottom-Right, Bottom-Left. */
export type Quad = [Point, Point, Point, Point];

export interface ImageBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface DetectedBoard {
  quad: Quad;
  confidence: number;
  autoDetected: boolean;
}

export interface PieceTemplate {
  code: PieceCode;
  color: PieceColor;
  type: PieceType;
  /** 32x32 normalized binary silhouette (0..1). */
  mask: Float32Array;
  /** 32x32 Gaussian-blurred silhouette for style-tolerant matching. */
  blur: Float32Array;
  /** 32x32 normalized interior luminance (0..1, 0 outside mask). */
  gray: Float32Array;
  /** 8-bin horizontal width profile across the bounding box (0..1). */
  widthProfile: Float32Array;
  /** Left-right silhouette mirror symmetry (0..1). */
  symmetry: number;
  /** Normalized bounding-box aspect ratio (width / height). */
  aspect: number;
  /** Height fraction of a standard chess square (0..1). */
  relHeight: number;
  /** Fill density inside the piece bounding box (0..1). */
  fillDensity: number;
  /** Top profile (width of top 15% and number of top crown peaks). */
  topWidth: number;
  crownPeaks: number;
}

export interface BoardScanResult {
  /** 8x8 grid in image orientation: row 0 = top of image, col 0 = left of image. */
  grid: (PieceCode | null)[][];
  /** Per-square confidence (0..1). */
  confidence: number[][];
  /** Per-square flag for squares the user should glance at. */
  uncertain: boolean[][];
  /** Detected color of the player at the bottom of the image. */
  orientation: 'white' | 'black';
  lightColor: [number, number, number];
  darkColor: [number, number, number];
  pieceCount: number;
  warnings: string[];
}

export interface CastlingRights {
  K: boolean;
  Q: boolean;
  k: boolean;
  q: boolean;
}

export const TEMPLATE_SIZE = 32;
export const WARP_SIZE = 512;

export const PIECE_TYPES: PieceType[] = ['p', 'n', 'b', 'r', 'q', 'k'];

export function makePieceCode(color: PieceColor, type: PieceType): PieceCode {
  return `${color}${type.toUpperCase()}` as PieceCode;
}

export function splitPieceCode(code: PieceCode): { color: PieceColor; type: PieceType } {
  return {
    color: code[0] as PieceColor,
    type: code[1].toLowerCase() as PieceType,
  };
}

// ── Color & Geometry helpers ─────────────────────────────────────────────────

function rgbDist(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  // Slightly luminance-weighted Euclidean RGB distance (range ~0..441)
  return Math.sqrt(0.3 * dr * dr + 0.59 * dg * dg + 0.11 * db * db) * 1.732;
}

function luma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5;
}

function medianRgb(samples: [number, number, number][]): [number, number, number] {
  if (samples.length === 0) return [128, 128, 128];
  const rs: number[] = new Array(samples.length);
  const gs: number[] = new Array(samples.length);
  const bs: number[] = new Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    rs[i] = samples[i][0];
    gs[i] = samples[i][1];
    bs[i] = samples[i][2];
  }
  return [Math.round(medianOf(rs)), Math.round(medianOf(gs)), Math.round(medianOf(bs))];
}

export function defaultQuad(width: number, height: number): Quad {
  const side = Math.min(width, height) * 0.78;
  const x0 = (width - side) / 2;
  const y0 = (height - side) / 2;
  return [
    { x: x0, y: y0 },
    { x: x0 + side, y: y0 },
    { x: x0 + side, y: y0 + side },
    { x: x0, y: y0 + side },
  ];
}

// ── Homography & Perspective Warp ────────────────────────────────────────────

/** Solves an n×n linear system A x = b via Gaussian elimination with partial pivoting. */
function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    let best = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > best) {
        best = v;
        pivot = r;
      }
    }
    if (best < 1e-10) return null;
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }
    const div = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (factor === 0) continue;
      for (let j = col; j <= n; j++) M[r][j] -= factor * M[col][j];
    }
  }
  return M.map((row) => row[n]);
}

/**
 * Computes a 3×3 homography mapping normalized square coordinates [0..1]²
 * to image coordinates given by `quad` (TL, TR, BR, BL).
 */
export function quadHomography(quad: Quad): number[] | null {
  const dst: Point[] = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ];
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const u = dst[i].x;
    const v = dst[i].y;
    const x = quad[i].x;
    const y = quad[i].y;
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }
  const h = solveLinear(A, b);
  if (!h) return null;
  return [...h, 1];
}

export function projectPoint(h: number[], u: number, v: number): Point {
  const denom = h[6] * u + h[7] * v + h[8];
  if (Math.abs(denom) < 1e-8) return { x: 0, y: 0 };
  return {
    x: (h[0] * u + h[1] * v + h[2]) / denom,
    y: (h[3] * u + h[4] * v + h[5]) / denom,
  };
}

/** Perspective-warps `quad` from `src` into a clean square ImageBuffer of size `dstSize`. */
export function warpImageBuffer(
  src: ImageBuffer,
  quad: Quad,
  dstSize = WARP_SIZE
): ImageBuffer {
  const out = new Uint8ClampedArray(dstSize * dstSize * 4);
  const h = quadHomography(quad);
  if (!h) return { data: out, width: dstSize, height: dstSize };

  const { data, width, height } = src;
  const maxX = width - 1;
  const maxY = height - 1;

  for (let dy = 0; dy < dstSize; dy++) {
    const v = (dy + 0.5) / dstSize;
    for (let dx = 0; dx < dstSize; dx++) {
      const u = (dx + 0.5) / dstSize;
      const denom = h[6] * u + h[7] * v + h[8];
      // Shift by -0.5 to map continuous corner coordinates [0..W] to pixel centers [0..W-1],
      // preventing a constant half-pixel blur/shift even on identity warps.
      const sx = (h[0] * u + h[1] * v + h[2]) / denom - 0.5;
      const sy = (h[3] * u + h[4] * v + h[5]) / denom - 0.5;

      const di = (dy * dstSize + dx) * 4;
      if (sx < -0.5 || sy < -0.5 || sx > maxX + 0.5 || sy > maxY + 0.5) {
        out[di + 3] = 255;
        continue;
      }
      // Bilinear interpolation
      const csx = Math.max(0, Math.min(maxX, sx));
      const csy = Math.max(0, Math.min(maxY, sy));
      const x0 = Math.floor(csx);
      const y0 = Math.floor(csy);
      const x1 = Math.min(maxX, x0 + 1);
      const y1 = Math.min(maxY, y0 + 1);
      const fx = csx - x0;
      const fy = csy - y0;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (y0 * width + x0) * 4;
      const i10 = (y0 * width + x1) * 4;
      const i01 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;

      out[di] = data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11;
      out[di + 1] = data[i00 + 1] * w00 + data[i10 + 1] * w10 + data[i01 + 1] * w01 + data[i11 + 1] * w11;
      out[di + 2] = data[i00 + 2] * w00 + data[i10 + 2] * w10 + data[i01 + 2] * w01 + data[i11 + 2] * w11;
      out[di + 3] = 255;
    }
  }
  return { data: out, width: dstSize, height: dstSize };
}

// ── Automatic Digital Board Detection ────────────────────────────────────────

function downsample(src: ImageBuffer, maxDim: number): { buf: ImageBuffer; scale: number } {
  const longest = Math.max(src.width, src.height);
  if (longest <= maxDim) return { buf: src, scale: 1 };
  const scale = maxDim / longest;
  const w = Math.max(16, Math.round(src.width * scale));
  const h = Math.max(16, Math.round(src.height * scale));
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(src.height - 1, Math.floor((y + 0.5) / scale));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(src.width - 1, Math.floor((x + 0.5) / scale));
      const si = (sy * src.width + sx) * 4;
      const di = (y * w + x) * 4;
      data[di] = src.data[si];
      data[di + 1] = src.data[si + 1];
      data[di + 2] = src.data[si + 2];
      data[di + 3] = 255;
    }
  }
  return { buf: { data, width: w, height: h }, scale };
}

/**
 * Evaluates how strongly a rectangle `(x0, y0, size)` matches an 8x8 checkerboard.
 * Samples near the inner corners/edges of each cell to ignore pieces in the center.
 */
function scoreCheckerboard(
  buf: ImageBuffer,
  x0: number,
  y0: number,
  w: number,
  h: number
): number {
  if (x0 < 0 || y0 < 0 || x0 + w > buf.width || y0 + h > buf.height) return -1;
  if (w < 48 || h < 48) return -1;

  const { data, width } = buf;
  const cellW = w / 8;
  const cellH = h / 8;
  const even: [number, number, number][] = [];
  const odd: [number, number, number][] = [];

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const cx0 = x0 + c * cellW;
      const cy0 = y0 + r * cellH;
      // 4 border-midpoint samples (avoids piece centers and tiny corner labels)
      const pts: [number, number][] = [
        [cx0 + cellW * 0.5, cy0 + cellH * 0.1],
        [cx0 + cellW * 0.5, cy0 + cellH * 0.9],
        [cx0 + cellW * 0.1, cy0 + cellH * 0.5],
        [cx0 + cellW * 0.9, cy0 + cellH * 0.5],
      ];
      const local: [number, number, number][] = [];
      for (const [px, py] of pts) {
        const ix = Math.min(buf.width - 1, Math.max(0, Math.round(px)));
        const iy = Math.min(buf.height - 1, Math.max(0, Math.round(py)));
        const idx = (iy * width + ix) * 4;
        local.push([data[idx], data[idx + 1], data[idx + 2]]);
      }
      const med = medianRgb(local);
      if ((r + c) % 2 === 0) even.push(med);
      else odd.push(med);
    }
  }

  const medEven = medianRgb(even);
  const medOdd = medianRgb(odd);
  const sep = rgbDist(medEven[0], medEven[1], medEven[2], medOdd[0], medOdd[1], medOdd[2]);
  if (sep < 28) return 0;

  let matches = 0;
  const tol = Math.max(24, sep * 0.42);
  for (let i = 0; i < 32; i++) {
    const e = even[i];
    const o = odd[i];
    const de = rgbDist(e[0], e[1], e[2], medEven[0], medEven[1], medEven[2]);
    const do_ = rgbDist(o[0], o[1], o[2], medOdd[0], medOdd[1], medOdd[2]);
    if (de < tol) matches++;
    if (do_ < tol) matches++;
  }
  const consistency = matches / 64;
  if (consistency < 0.72) return 0;

  // Verify the 7 internal vertical & horizontal grid lines show real color jumps.
  // Use a small scale-aware offset so 1-2px bevels are straddled cleanly without
  // letting a coarse downsampled buffer accept borders shifted by several pixels.
  let lineHits = 0;
  const lineChecks = 14 * 8;
  const minJump = Math.max(18, sep * 0.35);
  const offX = Math.max(1.5, Math.min(3.5, cellW * 0.035));
  const offY = Math.max(1.5, Math.min(3.5, cellH * 0.035));
  for (let k = 1; k < 8; k++) {
    const lx = x0 + k * cellW;
    const ax = Math.max(0, Math.min(buf.width - 1, Math.round(lx - offX)));
    const bx = Math.max(0, Math.min(buf.width - 1, Math.round(lx + offX)));
    for (let r = 0; r < 8; r++) {
      const py = Math.round(y0 + (r + 0.12) * cellH);
      const ai = (py * width + ax) * 4;
      const bi = (py * width + bx) * 4;
      if (rgbDist(data[ai], data[ai + 1], data[ai + 2], data[bi], data[bi + 1], data[bi + 2]) >= minJump) {
        lineHits++;
      }
    }
    const ly = y0 + k * cellH;
    const ay = Math.max(0, Math.min(buf.height - 1, Math.round(ly - offY)));
    const by = Math.max(0, Math.min(buf.height - 1, Math.round(ly + offY)));
    for (let c = 0; c < 8; c++) {
      const px = Math.round(x0 + (c + 0.12) * cellW);
      const ai = (ay * width + px) * 4;
      const bi = (by * width + px) * 4;
      if (rgbDist(data[ai], data[ai + 1], data[ai + 2], data[bi], data[bi + 1], data[bi + 2]) >= minJump) {
        lineHits++;
      }
    }
  }
  const edgeRatio = lineHits / lineChecks;
  if (edgeRatio < 0.38) return 0;

  return consistency * 0.5 + edgeRatio * 0.4 + Math.min(0.1, sep / 1200);
}

/** Finds strong 1D alternating-boundary intervals along a projection signal. */
function findGridRanges(edgeProj: Float32Array, minLen: number, maxLen: number): { start: number; end: number; score: number }[] {
  const n = edgeProj.length;
  // Normalize edge signal
  let maxVal = 0;
  for (let i = 0; i < n; i++) if (edgeProj[i] > maxVal) maxVal = edgeProj[i];
  if (maxVal < 1) return [];

  const peakAt = (pos: number): number => {
    const i0 = Math.max(0, Math.floor(pos) - 1);
    const i1 = Math.min(n - 1, Math.ceil(pos) + 1);
    let best = 0;
    for (let i = i0; i <= i1; i++) if (edgeProj[i] > best) best = edgeProj[i];
    return best / maxVal;
  };

  const candidates: { start: number; end: number; score: number }[] = [];
  const step = Math.max(2, Math.floor((maxLen - minLen) / 70));

  for (let len = minLen; len <= maxLen; len += step) {
    const cell = len / 8;
    const maxStart = n - len;
    const sStep = Math.max(2, Math.floor(cell / 5));
    for (let start = 0; start <= maxStart; start += sStep) {
      let onLine = 0;
      let offLine = 0;
      for (let k = 1; k < 8; k++) {
        onLine += peakAt(start + k * cell);
      }
      for (let k = 0; k < 8; k++) {
        offLine += peakAt(start + (k + 0.5) * cell);
      }
      // Also mildly reward outer borders
      const outer = (peakAt(start) + peakAt(start + len)) * 0.2;
      const score = (onLine / 7 - (offLine / 8) * 0.85) + outer;
      if (score > 0.22) {
        candidates.push({ start, end: start + len, score });
      }
    }
  }

  // Keep diverse top ranges (non-maximum suppression)
  candidates.sort((a, b) => b.score - a.score);
  const picked: { start: number; end: number; score: number }[] = [];
  for (const cand of candidates) {
    const overlap = picked.some(
      (p) => Math.abs(p.start - cand.start) < 10 && Math.abs(p.end - cand.end) < 10
    );
    if (!overlap) {
      picked.push(cand);
      if (picked.length >= 12) break;
    }
  }
  return picked;
}

/** Computes crisp 1D edge strength per column and per row (counting strong color transitions). */
function computeEdgeProjections(buf: ImageBuffer): { col: Float32Array; row: Float32Array } {
  const { data, width, height } = buf;
  const col = new Float32Array(width);
  const row = new Float32Array(height);
  const thresh = 22;

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = (y * width + x) * 4;
      const il = i - 4;
      const it = i - width * 4;
      const dx = Math.abs(data[i] - data[il]) + Math.abs(data[i + 1] - data[il + 1]) + Math.abs(data[i + 2] - data[il + 2]);
      const dy = Math.abs(data[i] - data[it]) + Math.abs(data[i + 1] - data[it + 1]) + Math.abs(data[i + 2] - data[it + 2]);
      if (dx > thresh) col[x] += Math.min(3, dx / 40);
      if (dy > thresh) row[y] += Math.min(3, dy / 40);
    }
  }
  return { col, row };
}

/**
 * Trims solid/uniform outer frame rows and columns from a candidate board rectangle
 * (e.g. dark app borders or 1-2px outer frames around screenshots) without eating into
 * alternating checkerboard squares.
 */
function stripUniformBorderInRect(
  buf: ImageBuffer,
  rx0: number,
  ry0: number,
  rx1: number,
  ry1: number,
  maxTrimX: number,
  maxTrimY: number
): { x0: number; y0: number; x1: number; y1: number } {
  const { data, width, height } = buf;
  let x0 = Math.max(0, Math.round(rx0));
  let y0 = Math.max(0, Math.round(ry0));
  let x1 = Math.min(width, Math.round(rx1));
  let y1 = Math.min(height, Math.round(ry1));

  const isUniformCol = (x: number): boolean => {
    const pad = Math.floor((y1 - y0) * 0.05);
    const start = y0 + pad;
    const end = y1 - pad;
    const span = end - start;
    if (span < 16) return false;
    const step = Math.max(1, Math.floor(span / 32));
    const samples: [number, number, number][] = [];
    for (let y = start; y < end; y += step) {
      const i = (y * width + x) * 4;
      samples.push([data[i], data[i + 1], data[i + 2]]);
    }
    const med = medianRgb(samples);
    let same = 0;
    for (const s of samples) {
      if (rgbDist(s[0], s[1], s[2], med[0], med[1], med[2]) <= 32) same++;
    }
    return same / samples.length >= 0.86;
  };

  const isUniformRow = (y: number): boolean => {
    const pad = Math.floor((x1 - x0) * 0.05);
    const start = x0 + pad;
    const end = x1 - pad;
    const span = end - start;
    if (span < 16) return false;
    const step = Math.max(1, Math.floor(span / 32));
    const samples: [number, number, number][] = [];
    for (let x = start; x < end; x += step) {
      const i = (y * width + x) * 4;
      samples.push([data[i], data[i + 1], data[i + 2]]);
    }
    const med = medianRgb(samples);
    let same = 0;
    for (const s of samples) {
      if (rgbDist(s[0], s[1], s[2], med[0], med[1], med[2]) <= 32) same++;
    }
    return same / samples.length >= 0.86;
  };

  const leftLim = Math.min(x1 - 48, x0 + maxTrimX);
  const rightLim = Math.max(x0 + 48, x1 - maxTrimX);
  const topLim = Math.min(y1 - 48, y0 + maxTrimY);
  const bottomLim = Math.max(y0 + 48, y1 - maxTrimY);

  while (x0 < leftLim && isUniformCol(x0)) x0++;
  while (x1 > rightLim && isUniformCol(x1 - 1)) x1--;
  while (y0 < topLim && isUniformRow(y0)) y0++;
  while (y1 > bottomLim && isUniformRow(y1 - 1)) y1--;

  return { x0, y0, x1, y1 };
}

/**
 * Refines each of the 4 board edges independently against `buf` using checkerboard
 * alignment. Optionally clamps edges inside `bounds` so refinement never drifts back
 * into a known stripped frame.
 */
function refineBoardEdges(
  buf: ImageBuffer,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  bounds: { x0: number; y0: number; x1: number; y1: number } = { x0: 0, y0: 0, x1: buf.width, y1: buf.height }
): { x0: number; y0: number; x1: number; y1: number; score: number } {
  let left = Math.max(bounds.x0, Math.round(x0));
  let top = Math.max(bounds.y0, Math.round(y0));
  let right = Math.min(bounds.x1, Math.round(x1));
  let bottom = Math.min(bounds.y1, Math.round(y1));
  let score = scoreCheckerboard(buf, left, top, right - left, bottom - top);

  const initStep = Math.max(4, Math.round(Math.min(right - left, bottom - top) * 0.02));
  const steps = initStep > 6 ? [initStep, 6, 3, 2, 1] : [6, 3, 2, 1];
  for (const step of steps) {
    for (let pass = 0; pass < 3; pass++) {
      let improved = false;
      for (const dl of [-step, 0, step]) {
        const nl = left + dl;
        if (nl < bounds.x0 || right - nl < 48) continue;
        const s = scoreCheckerboard(buf, nl, top, right - nl, bottom - top);
        if (s > score + 0.002) {
          left = nl;
          score = s;
          improved = true;
        }
      }
      for (const dr of [-step, 0, step]) {
        const nr = right + dr;
        if (nr > bounds.x1 || nr - left < 48) continue;
        const s = scoreCheckerboard(buf, left, top, nr - left, bottom - top);
        if (s > score + 0.002) {
          right = nr;
          score = s;
          improved = true;
        }
      }
      for (const dt of [-step, 0, step]) {
        const nt = top + dt;
        if (nt < bounds.y0 || bottom - nt < 48) continue;
        const s = scoreCheckerboard(buf, left, nt, right - left, bottom - nt);
        if (s > score + 0.002) {
          top = nt;
          score = s;
          improved = true;
        }
      }
      for (const db of [-step, 0, step]) {
        const nb = bottom + db;
        if (nb > bounds.y1 || nb - top < 48) continue;
        const s = scoreCheckerboard(buf, left, top, right - left, nb - top);
        if (s > score + 0.002) {
          bottom = nb;
          score = s;
          improved = true;
        }
      }
      if (!improved) break;
    }
  }
  return { x0: left, y0: top, x1: right, y1: bottom, score };
}

/**
 * Automatically locates a digital 8×8 chess board in an image (best for screenshots
 * and nearly straight photos of screens). Falls back to a centered square if uncertain.
 */
export function detectBoardQuad(src: ImageBuffer): DetectedBoard {
  const { width, height } = src;

  // Fast path: check if the entire image (minus any thin uniform outer border frame)
  // is already a cropped square board. Always verify at full resolution so a thin
  // frame (3-15px) cannot slip past a downsampled check and bleed into border squares.
  const stripped = stripUniformBorderInRect(
    src,
    0,
    0,
    width,
    height,
    Math.floor(width * 0.08),
    Math.floor(height * 0.08)
  );
  const sw = stripped.x1 - stripped.x0;
  const sh = stripped.y1 - stripped.y0;
  if (sw >= 48 && sh >= 48) {
    const aspect = sw / sh;
    if (aspect >= 0.94 && aspect <= 1.06) {
      const fullScore = scoreCheckerboard(src, stripped.x0, stripped.y0, sw, sh);
      if (fullScore >= 0.78) {
        return {
          quad: [
            { x: stripped.x0, y: stripped.y0 },
            { x: stripped.x1, y: stripped.y0 },
            { x: stripped.x1, y: stripped.y1 },
            { x: stripped.x0, y: stripped.y1 },
          ],
          confidence: fullScore,
          autoDetected: true,
        };
      }
    }
  }

  const { buf, scale } = downsample(src, 320);

  const { col, row } = computeEdgeProjections(buf);
  const shortSide = Math.min(buf.width, buf.height);
  const minBoard = Math.max(48, Math.floor(shortSide * 0.35));

  const xRanges = findGridRanges(col, minBoard, buf.width);
  const yRanges = findGridRanges(row, minBoard, buf.height);

  let best: { x0: number; y0: number; w: number; h: number; score: number } | null = null;
  for (const xr of xRanges) {
    const w = xr.end - xr.start;
    for (const yr of yRanges) {
      const h = yr.end - yr.start;
      const ratio = w / h;
      if (ratio < 0.85 || ratio > 1.18) continue;
      const score = scoreCheckerboard(buf, xr.start, yr.start, w, h);
      if (score > (best?.score ?? 0)) {
        best = { x0: xr.start, y0: yr.start, w, h, score };
      }
    }
  }

  // Fallback square grid search if projection peaks missed due to heavy UI chrome
  if (!best || best.score < 0.62) {
    const sideSteps = [1.0, 0.9, 0.8, 0.7, 0.6, 0.5];
    for (const frac of sideSteps) {
      const side = Math.round(shortSide * frac);
      if (side < 56) continue;
      const stride = Math.max(4, Math.floor(side / 16));
      for (let y0 = 0; y0 + side <= buf.height; y0 += stride) {
        for (let x0 = 0; x0 + side <= buf.width; x0 += stride) {
          const score = scoreCheckerboard(buf, x0, y0, side, side);
          if (score > (best?.score ?? 0)) {
            best = { x0, y0, w: side, h: side, score };
          }
        }
      }
      if (best && best.score >= 0.82) break;
    }
  }

  if (!best || best.score < 0.58) {
    return { quad: defaultQuad(width, height), confidence: best?.score ?? 0, autoDetected: false };
  }

  // Scale the coarse box back to full resolution, then snap each edge and strip any
  // remaining uniform outer frame so border pixels never bleed into edge squares.
  const inv = 1 / scale;
  const approxX0 = Math.max(0, best.x0 * inv);
  const approxY0 = Math.max(0, best.y0 * inv);
  const approxX1 = Math.min(width, (best.x0 + best.w) * inv);
  const approxY1 = Math.min(height, (best.y0 + best.h) * inv);

  const refined = refineBoardEdges(src, approxX0, approxY0, approxX1, approxY1);
  const maxTrimX = Math.floor((refined.x1 - refined.x0) * 0.05);
  const maxTrimY = Math.floor((refined.y1 - refined.y0) * 0.05);
  const tight = stripUniformBorderInRect(
    src,
    refined.x0,
    refined.y0,
    refined.x1,
    refined.y1,
    maxTrimX,
    maxTrimY
  );
  const finalScore = Math.max(
    refined.score,
    scoreCheckerboard(src, tight.x0, tight.y0, tight.x1 - tight.x0, tight.y1 - tight.y0)
  );

  return {
    quad: [
      { x: tight.x0, y: tight.y0 },
      { x: tight.x1, y: tight.y0 },
      { x: tight.x1, y: tight.y1 },
      { x: tight.x0, y: tight.y1 },
    ],
    confidence: Math.min(1, finalScore),
    autoDetected: true,
  };
}

// ── Square Background Estimation & Piece Segmentation ────────────────────────

interface SquareBgInfo {
  color: [number, number, number];
  edgesAgree: number;
  /** Per-edge median colors [top, bottom, left, right] for gradient-aware subtraction. */
  edgeMeds: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ];
  /** Robust border noise estimate (85th-percentile RGB dist from each edge's median). */
  noise: number;
}

function sampleSquareBorderColor(buf: ImageBuffer, r: number, c: number): SquareBgInfo {
  const sq = buf.width / 8;
  const x0 = Math.floor(c * sq);
  const y0 = Math.floor(r * sq);
  const size = Math.floor(sq);
  // Step slightly inward (8%) so minor grid-line bleed from neighboring squares never pollutes the edge.
  const margin = Math.max(2, Math.floor(size * 0.08));
  const { data, width } = buf;

  const start = Math.floor(size * 0.28);
  const end = Math.ceil(size * 0.72);
  const step = Math.max(1, Math.floor((end - start) / 10));

  const top: [number, number, number][] = [];
  const bottom: [number, number, number][] = [];
  const left: [number, number, number][] = [];
  const right: [number, number, number][] = [];

  for (let i = start; i <= end; i += step) {
    const push = (arr: [number, number, number][], px: number, py: number) => {
      const idx = (py * width + px) * 4;
      arr.push([data[idx], data[idx + 1], data[idx + 2]]);
    };
    push(top, x0 + i, y0 + margin);
    push(bottom, x0 + i, y0 + size - 1 - margin);
    push(left, x0 + margin, y0 + i);
    push(right, x0 + size - 1 - margin, y0 + i);
  }

  const edgeMeds: SquareBgInfo['edgeMeds'] = [
    medianRgb(top),
    medianRgb(bottom),
    medianRgb(left),
    medianRgb(right),
  ];
  const color = medianRgb(edgeMeds);
  const edgesAgree = edgeMeds.filter(
    (e) => rgbDist(e[0], e[1], e[2], color[0], color[1], color[2]) <= 28
  ).length;

  // Estimate per-square background noise (grain, JPEG ringing, wood texture) from edge residuals.
  const devs: number[] = [];
  const edgeLists = [top, bottom, left, right];
  for (let e = 0; e < 4; e++) {
    const em = edgeMeds[e];
    for (const px of edgeLists[e]) {
      devs.push(rgbDist(px[0], px[1], px[2], em[0], em[1], em[2]));
    }
  }
  devs.sort((a, b) => a - b);
  const noise = devs.length > 0 ? devs[Math.min(devs.length - 1, Math.floor(devs.length * 0.85))] : 0;

  return { color, edgesAgree, edgeMeds, noise };
}

export function estimateBoardColors(buf: ImageBuffer): {
  lightColor: [number, number, number];
  darkColor: [number, number, number];
  squareBgs: [number, number, number][][];
  squareInfo: SquareBgInfo[][];
} {
  const perSquare: SquareBgInfo[][] = [];
  const even: [number, number, number][] = [];
  const odd: [number, number, number][] = [];

  for (let r = 0; r < 8; r++) {
    const row: SquareBgInfo[] = [];
    for (let c = 0; c < 8; c++) {
      const sample = sampleSquareBorderColor(buf, r, c);
      row.push(sample);
      if ((r + c) % 2 === 0) even.push(sample.color);
      else odd.push(sample.color);
    }
    perSquare.push(row);
  }

  const medEven = medianRgb(even);
  const medOdd = medianRgb(odd);
  const evenLuma = luma(medEven[0], medEven[1], medEven[2]);
  const oddLuma = luma(medOdd[0], medOdd[1], medOdd[2]);

  const lightColor = evenLuma >= oddLuma ? medEven : medOdd;
  const darkColor = evenLuma >= oddLuma ? medOdd : medEven;

  // Use a square's own border color whenever at least 3 of its 4 edges agree and it
  // differs meaningfully from the parity baseline (handles highlights, vignetting,
  // and uneven screen brightness across photos).
  const squareBgs: [number, number, number][][] = perSquare.map((row, r) =>
    row.map(({ color: bg, edgesAgree }, c) => {
      const baseline = (r + c) % 2 === 0 ? medEven : medOdd;
      const dist = rgbDist(bg[0], bg[1], bg[2], baseline[0], baseline[1], baseline[2]);
      return dist > 14 && edgesAgree >= 3 ? bg : baseline;
    })
  );

  return { lightColor, darkColor, squareBgs, squareInfo: perSquare };
}

interface SquareSegmentation {
  occupied: boolean;
  /** Binary foreground mask at `sqSize × sqSize`. */
  mask: Uint8Array;
  /** Grayscale luminance (0..255) at `sqSize × sqSize`. */
  gray: Uint8Array;
  /** Eroded interior pixel luminances for adaptive White/Black calibration. */
  interiorLumas: number[];
  sqSize: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  fillRatio: number;
  pieceColor: PieceColor;
  colorConfidence: number;
}

/** Keeps the largest connected component(s) near the square center to strip coordinate text and edge noise. */
function filterMainComponents(mask: Uint8Array, size: number): {
  cleaned: Uint8Array;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  area: number;
} {
  const visited = new Uint8Array(size * size);
  const cleaned = new Uint8Array(size * size);
  const queue = new Int32Array(size * size);

  interface Comp {
    pixels: number[];
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  }
  const comps: Comp[] = [];

  for (let i = 0; i < size * size; i++) {
    if (!mask[i] || visited[i]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;
    const pixels: number[] = [];
    let x0 = size, y0 = size, x1 = 0, y1 = 0;
    while (head < tail) {
      const cur = queue[head++];
      pixels.push(cur);
      const x = cur % size;
      const y = (cur - x) / size;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      // 8-neighborhood
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= size) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= size) continue;
          const ni = ny * size + nx;
          if (mask[ni] && !visited[ni]) {
            visited[ni] = 1;
            queue[tail++] = ni;
          }
        }
      }
    }
    if (pixels.length >= 6) {
      comps.push({ pixels, x0, y0, x1, y1 });
    }
  }

  if (comps.length === 0) {
    return { cleaned, bbox: { x0: 0, y0: 0, x1: 0, y1: 0 }, area: 0 };
  }

  // Largest component anchors the piece
  comps.sort((a, b) => b.pixels.length - a.pixels.length);
  const main = comps[0];

  // Keep any secondary component that overlaps the central area (e.g. disconnected queen crown balls or bishop tip)
  const keep: Comp[] = [main];
  const centerX = size * 0.5;
  const centerY = size * 0.5;
  for (let k = 1; k < comps.length; k++) {
    const comp = comps[k];
    const cx = (comp.x0 + comp.x1) * 0.5;
    const cy = (comp.y0 + comp.y1) * 0.5;
    const nearMain =
      comp.x0 <= main.x1 + size * 0.12 &&
      comp.x1 >= main.x0 - size * 0.12 &&
      comp.y0 <= main.y1 + size * 0.12 &&
      comp.y1 >= main.y0 - size * 0.12;
    const notCorner = Math.abs(cx - centerX) < size * 0.36 && Math.abs(cy - centerY) < size * 0.42;
    if (nearMain && notCorner && comp.pixels.length >= 10) {
      keep.push(comp);
    }
  }

  let bx0 = size, by0 = size, bx1 = 0, by1 = 0, area = 0;
  for (const comp of keep) {
    for (const p of comp.pixels) {
      cleaned[p] = 1;
    }
    area += comp.pixels.length;
    if (comp.x0 < bx0) bx0 = comp.x0;
    if (comp.y0 < by0) by0 = comp.y0;
    if (comp.x1 > bx1) bx1 = comp.x1;
    if (comp.y1 > by1) by1 = comp.y1;
  }

  return { cleaned, bbox: { x0: bx0, y0: by0, x1: bx1, y1: by1 }, area };
}

/**
 * Flood-fills from the square edges through background pixels so white pieces
 * on light squares (whose bright interior matches the light square background!)
 * stay solidly filled inside their dark outlines.
 */
function fillEnclosedRegions(edgeMask: Uint8Array, size: number): Uint8Array {
  const outside = new Uint8Array(size * size);
  const queue = new Int32Array(size * size);
  let head = 0;
  let tail = 0;

  const push = (idx: number) => {
    if (!outside[idx] && !edgeMask[idx]) {
      outside[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < size; x++) {
    push(x);
    push((size - 1) * size + x);
  }
  for (let y = 0; y < size; y++) {
    push(y * size);
    push(y * size + (size - 1));
  }

  while (head < tail) {
    const cur = queue[head++];
    const x = cur % size;
    const y = (cur - x) / size;
    if (x > 0) push(cur - 1);
    if (x < size - 1) push(cur + 1);
    if (y > 0) push(cur - size);
    if (y < size - 1) push(cur + size);
  }

  const filled = new Uint8Array(size * size);
  for (let i = 0; i < size * size; i++) {
    filled[i] = outside[i] ? 0 : 1;
  }
  return filled;
}

function segmentSquare(
  buf: ImageBuffer,
  r: number,
  c: number,
  bg: [number, number, number],
  info?: SquareBgInfo
): SquareSegmentation {
  const sqSize = Math.floor(buf.width / 8);
  const x0 = c * sqSize;
  const y0 = r * sqSize;
  const { data, width } = buf;

  const rawMask = new Uint8Array(sqSize * sqSize);
  const gray = new Uint8Array(sqSize * sqSize);
  const margin = Math.max(2, Math.floor(sqSize * 0.04));

  // Adapt foreground threshold to measured border noise so clean screenshots stay sharp
  // while noisy/JPEG/wood-grain photos suppress background speckles without dropping dark pieces.
  const edgeNoise = info?.noise ?? 0;
  const diffThresh = Math.max(30, Math.min(48, edgeNoise * 2.2 + 24));
  const minPeakDist = Math.max(52, diffThresh * 1.15);

  // Detect gentle planar lighting gradients across a square (e.g. vignette / screen glare).
  // Require the midpoints of opposite edge pairs to agree so a single edge polluted by a
  // piece base or drop-shadow never fakes a gradient and eats the bottom of the piece.
  const edgeMeds = info?.edgeMeds;
  let isPlanarGrad = false;
  if (edgeMeds != null && info!.edgesAgree >= 3) {
    const [t, bo, le, ri] = edgeMeds;
    const planarErr = rgbDist(
      (t[0] + bo[0]) * 0.5,
      (t[1] + bo[1]) * 0.5,
      (t[2] + bo[2]) * 0.5,
      (le[0] + ri[0]) * 0.5,
      (le[1] + ri[1]) * 0.5,
      (le[2] + ri[2]) * 0.5
    );
    isPlanarGrad = planarErr <= 10;
  }
  const useGradY =
    isPlanarGrad &&
    edgeMeds != null &&
    rgbDist(edgeMeds[0][0], edgeMeds[0][1], edgeMeds[0][2], edgeMeds[1][0], edgeMeds[1][1], edgeMeds[1][2]) >= 8 &&
    rgbDist(edgeMeds[0][0], edgeMeds[0][1], edgeMeds[0][2], edgeMeds[1][0], edgeMeds[1][1], edgeMeds[1][2]) <= 60;
  const useGradX =
    isPlanarGrad &&
    edgeMeds != null &&
    rgbDist(edgeMeds[2][0], edgeMeds[2][1], edgeMeds[2][2], edgeMeds[3][0], edgeMeds[3][1], edgeMeds[3][2]) >= 8 &&
    rgbDist(edgeMeds[2][0], edgeMeds[2][1], edgeMeds[2][2], edgeMeds[3][0], edgeMeds[3][1], edgeMeds[3][2]) <= 60;
  const useGrad = useGradX || useGradY;

  let maxDist = 0;
  let fgCount = 0;

  for (let y = 0; y < sqSize; y++) {
    const ty = y / Math.max(1, sqSize - 1);
    for (let x = 0; x < sqSize; x++) {
      const idx = ((y0 + y) * width + (x0 + x)) * 4;
      const rr = data[idx];
      const gg = data[idx + 1];
      const bb = data[idx + 2];
      const li = y * sqSize + x;
      gray[li] = Math.round(luma(rr, gg, bb));
      if (x < margin || y < margin || x >= sqSize - margin || y >= sqSize - margin) continue;

      let br = bg[0];
      let bg_ = bg[1];
      let bb_ = bg[2];
      if (useGrad && edgeMeds) {
        const tx = x / Math.max(1, sqSize - 1);
        const [t, bo, le, ri] = edgeMeds;
        if (useGradX && useGradY) {
          br = ((1 - ty) * t[0] + ty * bo[0] + (1 - tx) * le[0] + tx * ri[0]) * 0.5;
          bg_ = ((1 - ty) * t[1] + ty * bo[1] + (1 - tx) * le[1] + tx * ri[1]) * 0.5;
          bb_ = ((1 - ty) * t[2] + ty * bo[2] + (1 - tx) * le[2] + tx * ri[2]) * 0.5;
        } else if (useGradY) {
          br = (1 - ty) * t[0] + ty * bo[0];
          bg_ = (1 - ty) * t[1] + ty * bo[1];
          bb_ = (1 - ty) * t[2] + ty * bo[2];
        } else {
          br = (1 - tx) * le[0] + tx * ri[0];
          bg_ = (1 - tx) * le[1] + tx * ri[1];
          bb_ = (1 - tx) * le[2] + tx * ri[2];
        }
      }

      const d = rgbDist(rr, gg, bb, br, bg_, bb_);
      if (d > maxDist) maxDist = d;
      if (d > diffThresh) {
        rawMask[li] = 1;
        fgCount++;
      }
    }
  }

  const { cleaned, bbox, area } = filterMainComponents(rawMask, sqSize);
  const fillRatio = area / (sqSize * sqSize);
  const bboxW = bbox.x1 - bbox.x0 + 1;
  const bboxH = bbox.y1 - bbox.y0 + 1;
  const relH = bboxH / sqSize;
  const relW = bboxW / sqSize;

  // Reject empty squares, subtle noise, corner coordinate labels, and small legal-move dots
  const isPiece =
    area >= sqSize * sqSize * 0.055 &&
    relH >= 0.42 &&
    relW >= 0.24 &&
    maxDist >= minPeakDist &&
    fgCount >= 18;

  if (!isPiece) {
    return {
      occupied: false,
      mask: cleaned,
      gray,
      interiorLumas: [],
      sqSize,
      bbox,
      fillRatio,
      pieceColor: 'w',
      colorConfidence: 1,
    };
  }

  // Fill enclosed holes so white pieces sitting on light squares become solid silhouettes.
  // Guard against degenerate flood-fills that accidentally swallow the whole square.
  const solid = fillEnclosedRegions(cleaned, sqSize);
  const solidFiltered = filterMainComponents(solid, sqSize);
  const saneSolid =
    solidFiltered.area >= area && solidFiltered.area <= sqSize * sqSize * 0.78;
  const finalMask = saneSolid ? solidFiltered.cleaned : cleaned;
  const finalBbox = saneSolid ? solidFiltered.bbox : bbox;

  // Collect **interior** pixels (away from the dark outer stroke outline) for color classification.
  const interiorLumas: number[] = [];
  for (let y = Math.max(1, finalBbox.y0); y <= Math.min(sqSize - 2, finalBbox.y1); y++) {
    for (let x = Math.max(1, finalBbox.x0); x <= Math.min(sqSize - 2, finalBbox.x1); x++) {
      const i = y * sqSize + x;
      if (!finalMask[i]) continue;
      // 2-pixel erosion keeps us firmly inside the piece fill rather than its outline
      if (
        x >= 2 &&
        y >= 2 &&
        x < sqSize - 2 &&
        y < sqSize - 2 &&
        finalMask[i - 1] &&
        finalMask[i + 1] &&
        finalMask[i - sqSize] &&
        finalMask[i + sqSize] &&
        finalMask[i - 2] &&
        finalMask[i + 2] &&
        finalMask[i - sqSize * 2] &&
        finalMask[i + sqSize * 2]
      ) {
        interiorLumas.push(gray[i]);
      }
    }
  }

  // Fallback to 1px erosion if piece is very thin
  if (interiorLumas.length < 20) {
    for (let y = Math.max(1, finalBbox.y0); y <= Math.min(sqSize - 2, finalBbox.y1); y++) {
      for (let x = Math.max(1, finalBbox.x0); x <= Math.min(sqSize - 2, finalBbox.x1); x++) {
        const i = y * sqSize + x;
        if (finalMask[i] && finalMask[i - 1] && finalMask[i + 1] && finalMask[i - sqSize] && finalMask[i + sqSize]) {
          interiorLumas.push(gray[i]);
        }
      }
    }
  }

  const { color: pieceColor, confidence: colorConfidence } = classifyPieceColor(
    interiorLumas,
    175,
    95,
    132
  );

  return {
    occupied: true,
    mask: finalMask,
    gray,
    interiorLumas,
    sqSize,
    bbox: finalBbox,
    fillRatio: solidFiltered.area / (sqSize * sqSize),
    pieceColor,
    colorConfidence,
  };
}

function classifyPieceColor(
  interiorLumas: number[],
  brightCut: number,
  darkCut: number,
  midCut: number
): { color: PieceColor; confidence: number } {
  let brightCount = 0;
  let darkCount = 0;
  for (const v of interiorLumas) {
    if (v >= brightCut) brightCount++;
    else if (v <= darkCut) darkCount++;
  }
  const medLuma = medianOf(interiorLumas);
  const brightFrac = interiorLumas.length > 0 ? brightCount / interiorLumas.length : 0;
  const darkFrac = interiorLumas.length > 0 ? darkCount / interiorLumas.length : 0;

  // White pieces have bright filled interiors; black pieces have dark filled interiors.
  // Intricate white pieces (e.g. cburnett Queen) contain dense dark crown strokes, so
  // keep a small brightFrac margin so anti-aliased outlines never flip them to black.
  if (brightFrac >= 0.36 && brightFrac >= darkFrac) {
    return { color: 'w', confidence: Math.min(1, 0.65 + (brightFrac - darkFrac) * 0.5) };
  }
  if (darkFrac > brightFrac + 0.1) {
    return { color: 'b', confidence: Math.min(1, 0.65 + (darkFrac - brightFrac) * 0.5) };
  }
  return {
    color: medLuma >= midCut ? 'w' : 'b',
    confidence: Math.min(1, 0.5 + Math.abs(medLuma - midCut) / 140),
  };
}

/**
 * Calibrates White/Black luminance cutoffs from all occupied pieces on the board so
 * dimmed/dark-mode photos (white at ~150) and overexposed photos (black at ~95)
 * still separate cleanly. Falls back to standard absolute thresholds on monochrome boards.
 */
function calibrateColorThresholds(segs: SquareSegmentation[]): {
  brightCut: number;
  darkCut: number;
  midCut: number;
} {
  const p75s: number[] = [];
  const p25s: number[] = [];
  for (const seg of segs) {
    if (!seg.occupied || seg.interiorLumas.length < 10) continue;
    const sorted = seg.interiorLumas.slice().sort((a, b) => a - b);
    p75s.push(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.75))]);
    p25s.push(sorted[Math.floor(sorted.length * 0.25)]);
  }
  if (p75s.length < 2) return { brightCut: 175, darkCut: 95, midCut: 132 };

  p75s.sort((a, b) => a - b);
  p25s.sort((a, b) => a - b);
  const whiteRef = p75s[Math.min(p75s.length - 1, Math.floor(p75s.length * 0.9))];
  const blackRef = p25s[Math.floor(p25s.length * 0.1)];
  const span = whiteRef - blackRef;
  if (span < 70) return { brightCut: 175, darkCut: 95, midCut: 132 };

  return {
    brightCut: blackRef + span * 0.65,
    darkCut: blackRef + span * 0.35,
    midCut: (whiteRef + blackRef) * 0.5,
  };
}

// ── Feature Extraction & Template Matching ───────────────────────────────────

export function blur32(src: Float32Array): Float32Array {
  const N = TEMPLATE_SIZE;
  const tmp = new Float32Array(N * N);
  const out = new Float32Array(N * N);
  // Separable 5-tap Gaussian kernel [1, 4, 6, 4, 1] / 16
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let s = 0;
      for (let k = -2; k <= 2; k++) {
        const w = k === 0 ? 6 : Math.abs(k) === 1 ? 4 : 1;
        const xx = Math.max(0, Math.min(N - 1, x + k));
        s += src[y * N + xx] * w;
      }
      tmp[y * N + x] = s / 16;
    }
  }
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let s = 0;
      for (let k = -2; k <= 2; k++) {
        const w = k === 0 ? 6 : Math.abs(k) === 1 ? 4 : 1;
        const yy = Math.max(0, Math.min(N - 1, y + k));
        s += tmp[yy * N + x] * w;
      }
      out[y * N + x] = s / 16;
    }
  }
  return out;
}

export function extractTemplateFeatures(
  mask: Uint8Array | Float32Array,
  gray: Uint8Array | Float32Array,
  srcSize: number,
  bbox: { x0: number; y0: number; x1: number; y1: number },
  color: PieceColor,
  type: PieceType = 'p'
): PieceTemplate {
  const N = TEMPLATE_SIZE;
  const bw = Math.max(1, bbox.x1 - bbox.x0 + 1);
  const bh = Math.max(1, bbox.y1 - bbox.y0 + 1);
  const normMask = new Float32Array(N * N);
  const normGray = new Float32Array(N * N);

  // Preserve aspect ratio while fitting inside 30x30 (1px margin) centered horizontally, bottom-aligned
  const target = N - 2;
  const scale = target / Math.max(bw, bh);
  const drawW = bw * scale;
  const drawH = bh * scale;
  const offsetX = (N - drawW) / 2;
  const offsetY = N - 1 - drawH;

  let activeCount = 0;
  for (let dy = 0; dy < N; dy++) {
    const sy = bbox.y0 + (dy + 0.5 - offsetY) / scale;
    if (sy < bbox.y0 || sy > bbox.y1 + 0.99) continue;
    const isy = Math.min(srcSize - 1, Math.max(0, Math.floor(sy)));
    for (let dx = 0; dx < N; dx++) {
      const sx = bbox.x0 + (dx + 0.5 - offsetX) / scale;
      if (sx < bbox.x0 || sx > bbox.x1 + 0.99) continue;
      const isx = Math.min(srcSize - 1, Math.max(0, Math.floor(sx)));
      const si = isy * srcSize + isx;
      const m = mask[si] > 0.5 ? 1 : 0;
      normMask[dy * N + dx] = m;
      normGray[dy * N + dx] = m ? Math.min(1, Math.max(0, gray[si] / 255)) : 0;
      if (m) activeCount++;
    }
  }

  // Horizontal width profile in 8 vertical slices
  const widthProfile = new Float32Array(8);
  for (let band = 0; band < 8; band++) {
    const yStart = Math.floor(offsetY + (band / 8) * drawH);
    const yEnd = Math.max(yStart + 1, Math.floor(offsetY + ((band + 1) / 8) * drawH));
    let spanSum = 0;
    let rows = 0;
    for (let y = Math.max(0, yStart); y < Math.min(N, yEnd); y++) {
      let lx = -1;
      let rx = -1;
      for (let x = 0; x < N; x++) {
        if (normMask[y * N + x] > 0.5) {
          if (lx === -1) lx = x;
          rx = x;
        }
      }
      if (lx !== -1) spanSum += (rx - lx + 1) / Math.max(1, drawW);
      rows++;
    }
    widthProfile[band] = rows > 0 ? spanSum / rows : 0;
  }

  // Left-right mirror symmetry (knights are strongly asymmetric)
  let symInter = 0;
  let symUnion = 0;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const a = normMask[y * N + x] > 0.5;
      const b = normMask[y * N + (N - 1 - x)] > 0.5;
      if (a && b) symInter++;
      if (a || b) symUnion++;
    }
  }
  const symmetry = symUnion > 0 ? symInter / symUnion : 1;

  // Count distinct peaks near the top of the silhouette (distinguishes Queen crown from King/Rook/Bishop)
  const topY = Math.max(0, Math.floor(offsetY + drawH * 0.2));
  const peakRow = new Uint8Array(N);
  for (let x = 0; x < N; x++) {
    let hit = 0;
    for (let y = Math.max(0, Math.floor(offsetY)); y <= Math.min(N - 1, topY); y++) {
      if (normMask[y * N + x] > 0.5) {
        hit = 1;
        break;
      }
    }
    peakRow[x] = hit;
  }
  let crownPeaks = 0;
  for (let x = 0; x < N; x++) {
    if (peakRow[x] && (x === 0 || !peakRow[x - 1])) crownPeaks++;
  }

  const fillDensity = drawW * drawH > 0 ? activeCount / (drawW * drawH) : 0;
  return {
    code: makePieceCode(color, type),
    color,
    type,
    mask: normMask,
    blur: blur32(normMask),
    gray: normGray,
    widthProfile,
    symmetry,
    aspect: bw / bh,
    relHeight: bh / srcSize,
    fillDensity,
    topWidth: widthProfile[0] * 0.5 + widthProfile[1] * 0.5,
    crownPeaks,
  };
}

function cosineSim(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na * nb);
  return denom > 1e-8 ? dot / denom : 0;
}

function maskIoU(a: Float32Array, b: Float32Array): number {
  let inter = 0;
  let uni = 0;
  for (let i = 0; i < a.length; i++) {
    const am = a[i] > 0.5;
    const bm = b[i] > 0.5;
    if (am && bm) inter++;
    if (am || bm) uni++;
  }
  return uni > 0 ? inter / uni : 0;
}

function l1ProfileSim(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return Math.max(0, 1 - sum / a.length);
}

function mirrorTemplateX(tpl: PieceTemplate): PieceTemplate {
  const N = TEMPLATE_SIZE;
  const mask = new Float32Array(N * N);
  const blur = new Float32Array(N * N);
  const gray = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const si = y * N + (N - 1 - x);
      const di = y * N + x;
      mask[di] = tpl.mask[si];
      blur[di] = tpl.blur[si];
      gray[di] = tpl.gray[si];
    }
  }
  return { ...tpl, mask, blur, gray };
}

/** Scores a segmented piece against one template (higher = better match). */
function matchScore(piece: PieceTemplate, tpl: PieceTemplate): number {
  const iou = maskIoU(piece.mask, tpl.mask);
  const blurSim = cosineSim(piece.blur, tpl.blur);
  const profSim = l1ProfileSim(piece.widthProfile, tpl.widthProfile);
  const symSim = 1 - Math.abs(piece.symmetry - tpl.symmetry);
  const hSim = Math.max(0, 1 - Math.abs(piece.relHeight - tpl.relHeight) * 3.0);
  const topSim = Math.max(0, 1 - Math.abs(piece.topWidth - tpl.topWidth) * 1.5);
  const aspectSim = Math.max(0, 1 - Math.abs(piece.aspect - tpl.aspect) * 1.2);
  // Subtle crown-peak agreement separates crowned queens (>= 3 peaks) from single-peak pieces.
  const pieceMulti = piece.crownPeaks >= 3 && piece.relHeight >= 0.72;
  const tplMulti = tpl.crownPeaks >= 3;
  const crownSim = pieceMulti === tplMulti ? 1 : 0;

  // Rely on style-invariant silhouette and proportions rather than interior gray fill,
  // which strongly biases non-cburnett black pieces away from pure-black pawn templates.
  return (
    iou * 0.29 +
    blurSim * 0.24 +
    profSim * 0.06 +
    symSim * 0.09 +
    hSim * 0.18 +
    topSim * 0.07 +
    aspectSim * 0.03 +
    crownSim * 0.04
  );
}

/**
 * Fallback style-agnostic heuristic scorer used only when no raster templates are provided
 * (e.g., headless unit tests without DOM canvas).
 */
function heuristicScore(piece: PieceTemplate, type: PieceType): number {
  const asym = 1 - piece.symmetry;
  switch (type) {
    case 'n':
      return asym * 1.6 + (piece.widthProfile[1] > 0.4 ? 0.25 : 0);
    case 'p':
      return (1 - piece.relHeight) * 0.9 + piece.symmetry * 0.4 + (1 - piece.topWidth) * 0.4;
    case 'r':
      return piece.topWidth * 0.7 + piece.symmetry * 0.3 + piece.fillDensity * 0.4 - asym * 0.5;
    case 'q':
      return piece.topWidth * 0.6 + piece.relHeight * 0.4 + Math.min(3, piece.crownPeaks) * 0.18 + piece.symmetry * 0.25;
    case 'k':
      return piece.relHeight * 0.7 + (piece.widthProfile[0] < 0.35 ? 0.35 : 0) + piece.widthProfile[2] * 0.25 + piece.symmetry * 0.3;
    case 'b':
      return piece.relHeight * 0.5 + (1 - piece.topWidth) * 0.5 + piece.symmetry * 0.35 - asym * 0.4;
  }
}

function classifySegmentedPiece(
  seg: SquareSegmentation,
  templates: PieceTemplate[]
): { type: PieceType; confidence: number } {
  const feat = extractTemplateFeatures(seg.mask, seg.gray, seg.sqSize, seg.bbox, seg.pieceColor);
  const candidates = templates.filter((t) => t.color === seg.pieceColor);
  const mirrored = candidates.some((t) => t.type === 'n') ? mirrorTemplateX(feat) : null;

  const scored: { type: PieceType; score: number }[] =
    candidates.length > 0
      ? candidates.map((tpl) => {
          const direct = matchScore(feat, tpl);
          // Match knights regardless of left- vs right-facing artwork.
          const score =
            tpl.type === 'n' && mirrored ? Math.max(direct, matchScore(mirrored, tpl)) : direct;
          return { type: tpl.type, score };
        })
      : PIECE_TYPES.map((type) => ({ type, score: heuristicScore(feat, type) }));

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  const runnerUp = scored[1]?.score ?? 0;
  const margin = Math.max(0, top.score - runnerUp);
  // Combine absolute match quality + separation over runner-up + color certainty
  const shapeConf = candidates.length > 0
    ? Math.min(1, Math.max(0, top.score * 0.75 + margin * 2.2))
    : Math.min(0.65, Math.max(0.25, 0.4 + margin * 0.8));

  return {
    type: top.type,
    confidence: Math.min(1, shapeConf * seg.colorConfidence),
  };
}

// ── Orientation, FEN & Validation helpers ────────────────────────────────────

export function detectOrientation(grid: (PieceCode | null)[][]): 'white' | 'black' {
  let wRowSum = 0, wCount = 0, bRowSum = 0, bCount = 0;
  let wKingRow = -1, bKingRow = -1;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const code = grid[r][c];
      if (!code) continue;
      if (code[0] === 'w') {
        wRowSum += r;
        wCount++;
        if (code === 'wK') wKingRow = r;
      } else {
        bRowSum += r;
        bCount++;
        if (code === 'bK') bKingRow = r;
      }
    }
  }

  if (wCount > 0 && bCount > 0) {
    const wAvg = wRowSum / wCount;
    const bAvg = bRowSum / bCount;
    if (Math.abs(wAvg - bAvg) >= 0.4) return wAvg >= bAvg ? 'white' : 'black';
  }
  if (wKingRow !== -1 && bKingRow !== -1 && wKingRow !== bKingRow) {
    return wKingRow > bKingRow ? 'white' : 'black';
  }
  return 'white';
}

/** Converts an image-orientation 8x8 grid into a board-standard 8x8 grid (rank 8 at row 0, a-file at col 0). */
export function toBoardGrid(
  imageGrid: (PieceCode | null)[][],
  orientation: 'white' | 'black'
): (PieceCode | null)[][] {
  if (orientation === 'white') return imageGrid.map((row) => row.slice());
  return Array.from({ length: 8 }, (_, r) =>
    Array.from({ length: 8 }, (_, c) => imageGrid[7 - r][7 - c])
  );
}

export function inferCastlingFromBoard(boardGrid: (PieceCode | null)[][]): CastlingRights {
  return {
    K: boardGrid[7][4] === 'wK' && boardGrid[7][7] === 'wR',
    Q: boardGrid[7][4] === 'wK' && boardGrid[7][0] === 'wR',
    k: boardGrid[0][4] === 'bK' && boardGrid[0][7] === 'bR',
    q: boardGrid[0][4] === 'bK' && boardGrid[0][0] === 'bR',
  };
}

export function castlingToString(c: CastlingRights): string {
  const s = `${c.K ? 'K' : ''}${c.Q ? 'Q' : ''}${c.k ? 'k' : ''}${c.q ? 'q' : ''}`;
  return s || '-';
}

export function boardGridToFen(
  boardGrid: (PieceCode | null)[][],
  turn: PieceColor,
  castling: CastlingRights
): string {
  const ranks: string[] = [];
  for (let r = 0; r < 8; r++) {
    let empty = 0;
    let line = '';
    for (let c = 0; c < 8; c++) {
      const code = boardGrid[r][c];
      if (!code) {
        empty++;
      } else {
        if (empty > 0) {
          line += String(empty);
          empty = 0;
        }
        const { color, type } = splitPieceCode(code);
        line += color === 'w' ? type.toUpperCase() : type;
      }
    }
    if (empty > 0) line += String(empty);
    ranks.push(line);
  }
  return `${ranks.join('/')} ${turn} ${castlingToString(castling)} - 0 1`;
}

export function fenToBoardGrid(fen: string): {
  grid: (PieceCode | null)[][];
  turn: PieceColor;
  castling: CastlingRights;
} {
  const parts = fen.trim().split(/\s+/);
  const placement = parts[0] || '8/8/8/8/8/8/8/8';
  const rows = placement.split('/');
  const grid: (PieceCode | null)[][] = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (let r = 0; r < Math.min(8, rows.length); r++) {
    let c = 0;
    for (const ch of rows[r]) {
      if (ch >= '1' && ch <= '8') {
        c += Number(ch);
      } else if (c < 8) {
        const lower = ch.toLowerCase() as PieceType;
        if (PIECE_TYPES.includes(lower)) {
          grid[r][c] = makePieceCode(ch === ch.toUpperCase() ? 'w' : 'b', lower);
          c++;
        }
      }
    }
  }
  const turn: PieceColor = parts[1] === 'b' ? 'b' : 'w';
  const cStr = parts[2] || '-';
  return {
    grid,
    turn,
    castling: {
      K: cStr.includes('K'),
      Q: cStr.includes('Q'),
      k: cStr.includes('k'),
      q: cStr.includes('q'),
    },
  };
}

export function validateBoardFen(fen: string): string | null {
  const check = validateFen(fen);
  if (!check.ok) return check.error ?? 'Invalid position.';
  try {
    const chess = new Chess(fen);
    const turn = chess.turn();
    const other: PieceColor = turn === 'w' ? 'b' : 'w';
    const [otherKing] = chess.findPiece({ type: 'k', color: other });
    if (otherKing && chess.isAttacked(otherKing, turn)) {
      return `The ${other === 'w' ? 'White' : 'Black'} king is in check, so it must be ${other === 'w' ? 'White' : 'Black'} to move.`;
    }
  } catch {
    return 'Invalid chess position.';
  }
  return null;
}

export function collectBoardWarnings(boardGrid: (PieceCode | null)[][]): string[] {
  const warnings: string[] = [];
  let wK = 0, bK = 0, backRankPawns = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = boardGrid[r][c];
      if (p === 'wK') wK++;
      if (p === 'bK') bK++;
      if ((p === 'wP' || p === 'bP') && (r === 0 || r === 7)) backRankPawns++;
    }
  }
  if (wK !== 1) warnings.push(wK === 0 ? 'Missing White king.' : `Found ${wK} White kings.`);
  if (bK !== 1) warnings.push(bK === 0 ? 'Missing Black king.' : `Found ${bK} Black kings.`);
  if (backRankPawns > 0) {
    warnings.push(`${backRankPawns} pawn${backRankPawns === 1 ? '' : 's'} detected on the 1st or 8th rank.`);
  }
  return warnings;
}

// ── Full Board Scan Entrypoint ───────────────────────────────────────────────

/**
 * Scans a perspective-warped square board buffer (`WARP_SIZE × WARP_SIZE`)
 * and returns the detected pieces, confidence scores, and orientation.
 */
export function scanWarpedBoard(
  warped: ImageBuffer,
  templates: PieceTemplate[] = []
): BoardScanResult {
  const { lightColor, darkColor, squareBgs, squareInfo } = estimateBoardColors(warped);
  const grid: (PieceCode | null)[][] = Array.from({ length: 8 }, () => Array(8).fill(null));
  const confidence: number[][] = Array.from({ length: 8 }, () => Array(8).fill(1));
  const uncertain: boolean[][] = Array.from({ length: 8 }, () => Array(8).fill(false));
  const segs: SquareSegmentation[] = [];
  let pieceCount = 0;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      segs.push(segmentSquare(warped, r, c, squareBgs[r][c], squareInfo[r][c]));
    }
  }

  // Calibrate White/Black luminance cutoffs across the whole board so dimmed or
  // overexposed screenshots keep both sides separated cleanly.
  const thresholds = calibrateColorThresholds(segs);

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const seg = segs[r * 8 + c];
      if (!seg.occupied) {
        grid[r][c] = null;
        confidence[r][c] = 1;
        uncertain[r][c] = false;
        continue;
      }
      const colorRes = classifyPieceColor(
        seg.interiorLumas,
        thresholds.brightCut,
        thresholds.darkCut,
        thresholds.midCut
      );
      seg.pieceColor = colorRes.color;
      seg.colorConfidence = colorRes.confidence;

      const { type, confidence: conf } = classifySegmentedPiece(seg, templates);
      grid[r][c] = makePieceCode(seg.pieceColor, type);
      confidence[r][c] = conf;
      uncertain[r][c] = conf < 0.68;
      pieceCount++;
    }
  }

  const orientation = detectOrientation(grid);
  const boardGrid = toBoardGrid(grid, orientation);
  const warnings = collectBoardWarnings(boardGrid);

  return {
    grid,
    confidence,
    uncertain,
    orientation,
    lightColor,
    darkColor,
    pieceCount,
    warnings,
  };
}
