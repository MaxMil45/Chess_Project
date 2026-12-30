/**
 * Browser-side helpers for digital board scanning:
 * reads the already-bundled cburnett SVG piece data URIs directly from
 * chessground's stylesheet (via computed styles on a transient probe node)
 * — zero extra bundle bytes, 100% offline, CSP-safe, and immune to bundler
 * `?raw` CSS transforms.
 */
import {
  extractTemplateFeatures,
  splitPieceCode,
  type ImageBuffer,
  type PieceCode,
  type PieceColor,
  type PieceTemplate,
  type PieceType,
  type Quad,
  WARP_SIZE,
  warpImageBuffer,
} from './boardScanner';

export const PIECE_TYPE_NAME: Record<PieceType, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

const ALL_PIECE_CODES: PieceCode[] = [
  'wK', 'wQ', 'wR', 'wB', 'wN', 'wP',
  'bK', 'bQ', 'bR', 'bB', 'bN', 'bP',
];

function extractUrlFromCssBg(bg: string): string | null {
  const match = /url\(['"]?(data:image\/svg\+xml[^'")]+)['"]?\)/.exec(bg);
  return match ? match[1] : null;
}

/**
 * Extracts the 12 cburnett inline SVG data URIs from the loaded chessground CSS.
 * Memoized once resolved in a browser DOM environment.
 */
let cachedSvgUrls: Partial<Record<PieceCode, string>> | null = null;

export function getPieceSvgUrls(): Partial<Record<PieceCode, string>> {
  if (cachedSvgUrls && Object.keys(cachedSvgUrls).length === 12) return cachedSvgUrls;
  if (typeof document === 'undefined' || !document.body) return {};

  const urls: Partial<Record<PieceCode, string>> = {};
  const wrap = document.createElement('div');
  wrap.className = 'cg-wrap';
  wrap.style.position = 'fixed';
  wrap.style.left = '-9999px';
  wrap.style.top = '-9999px';
  wrap.style.width = '1px';
  wrap.style.height = '1px';
  wrap.style.visibility = 'hidden';
  wrap.style.pointerEvents = 'none';

  const probe = document.createElement('piece');
  wrap.appendChild(probe);
  document.body.appendChild(wrap);

  try {
    for (const code of ALL_PIECE_CODES) {
      const { color, type } = splitPieceCode(code);
      probe.className = `${PIECE_TYPE_NAME[type]} ${color === 'w' ? 'white' : 'black'}`;
      const bg = window.getComputedStyle(probe).backgroundImage;
      const url = extractUrlFromCssBg(bg);
      if (url) urls[code] = url;
    }
  } finally {
    wrap.remove();
  }

  if (Object.keys(urls).length === 12) cachedSvgUrls = urls;
  return urls;
}

let cachedTemplatesPromise: Promise<PieceTemplate[]> | null = null;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image.'));
    img.src = src;
  });
}

/** Rasterizes all 12 bundled cburnett SVG pieces into normalized matching templates (cached). */
export function loadPieceTemplates(): Promise<PieceTemplate[]> {
  if (cachedTemplatesPromise) return cachedTemplatesPromise;

  cachedTemplatesPromise = (async () => {
    const svgUrls = getPieceSvgUrls();
    const entries = Object.entries(svgUrls) as [PieceCode, string][];
    if (entries.length === 0) {
      cachedTemplatesPromise = null;
      return [];
    }

    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return [];

    const templates: PieceTemplate[] = [];
    for (const [code, dataUrl] of entries) {
      try {
        const img = await loadImage(dataUrl);
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        const mask = new Uint8Array(size * size);
        const gray = new Uint8Array(size * size);
        let x0 = size, y0 = size, x1 = 0, y1 = 0, count = 0;

        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const idx = (y * size + x) * 4;
            const alpha = data[idx + 3];
            if (alpha >= 80) {
              const li = y * size + x;
              mask[li] = 1;
              gray[li] = Math.round(0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]);
              if (x < x0) x0 = x;
              if (x > x1) x1 = x;
              if (y < y0) y0 = y;
              if (y > y1) y1 = y;
              count++;
            }
          }
        }
        if (count === 0) continue;

        const color: PieceColor = code[0] as PieceColor;
        const type: PieceType = code[1].toLowerCase() as PieceType;
        templates.push(
          extractTemplateFeatures(mask, gray, size, { x0, y0, x1, y1 }, color, type)
        );
      } catch {
        // Skip any piece that fails to rasterize; others remain available.
      }
    }
    if (templates.length < 12) cachedTemplatesPromise = null;
    return templates;
  })().catch(() => {
    cachedTemplatesPromise = null;
    return [];
  });

  return cachedTemplatesPromise;
}

/** Reads an uploaded/captured Blob or File into a bounded working ImageBuffer + preview data URL. */
export async function decodeImageFile(
  file: Blob,
  maxDim = 1400
): Promise<{ url: string; buffer: ImageBuffer }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objectUrl);
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) throw new Error('That image appears to be empty.');

    const scale = Math.min(1, maxDim / Math.max(natW, natH));
    const w = Math.max(1, Math.round(natW * scale));
    const h = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas is unavailable in this browser.');
    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const url = canvas.toDataURL('image/jpeg', 0.9);

    return {
      url,
      buffer: { data: imgData.data, width: w, height: h },
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/** Captures the current video frame from an active camera stream into an ImageBuffer + preview data URL. */
export function captureVideoFrame(
  video: HTMLVideoElement,
  maxDim = 1400
): { url: string; buffer: ImageBuffer } | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;

  const scale = Math.min(1, maxDim / Math.max(vw, vh));
  const w = Math.max(1, Math.round(vw * scale));
  const h = Math.max(1, Math.round(vh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  return {
    url: canvas.toDataURL('image/jpeg', 0.92),
    buffer: { data: imgData.data, width: w, height: h },
  };
}

/** Warps the chosen quad and returns both the raw pixel buffer and a preview data URL. */
export function warpToCanvasPreview(
  src: ImageBuffer,
  quad: Quad,
  dstSize = WARP_SIZE
): { warped: ImageBuffer; previewUrl: string } {
  const warped = warpImageBuffer(src, quad, dstSize);
  const canvas = document.createElement('canvas');
  canvas.width = dstSize;
  canvas.height = dstSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { warped, previewUrl: '' };
  ctx.putImageData(new ImageData(new Uint8ClampedArray(warped.data), dstSize, dstSize), 0, 0);
  return { warped, previewUrl: canvas.toDataURL('image/jpeg', 0.9) };
}
