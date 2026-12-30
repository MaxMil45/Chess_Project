import { describe, expect, it } from 'vitest';
import {
  boardGridToFen,
  collectBoardWarnings,
  detectBoardQuad,
  detectOrientation,
  estimateBoardColors,
  fenToBoardGrid,
  inferCastlingFromBoard,
  projectPoint,
  quadHomography,
  scanWarpedBoard,
  toBoardGrid,
  validateBoardFen,
  warpImageBuffer,
  type ImageBuffer,
  type PieceCode,
  type Quad,
} from '../src/features/review/boardScanner';

function fillRect(
  buf: ImageBuffer,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgb: [number, number, number]
) {
  for (let y = Math.max(0, y0); y < Math.min(buf.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(buf.width, x0 + w); x++) {
      const i = (y * buf.width + x) * 4;
      buf.data[i] = rgb[0];
      buf.data[i + 1] = rgb[1];
      buf.data[i + 2] = rgb[2];
      buf.data[i + 3] = 255;
    }
  }
}

function makeSolid(width: number, height: number, rgb: [number, number, number]): ImageBuffer {
  const buf: ImageBuffer = { data: new Uint8ClampedArray(width * height * 4), width, height };
  fillRect(buf, 0, 0, width, height, rgb);
  return buf;
}

function drawCheckerboard(
  buf: ImageBuffer,
  x0: number,
  y0: number,
  size: number,
  light: [number, number, number] = [238, 238, 210],
  dark: [number, number, number] = [118, 150, 86]
) {
  const sq = size / 8;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      fillRect(
        buf,
        Math.round(x0 + c * sq),
        Math.round(y0 + r * sq),
        Math.round(sq),
        Math.round(sq),
        (r + c) % 2 === 0 ? light : dark
      );
    }
  }
}

/** Draws a stylized outlined piece silhouette inside cell (r, c) so we can test occupancy & color. */
function drawPieceBlob(
  buf: ImageBuffer,
  r: number,
  c: number,
  fill: [number, number, number],
  outline: [number, number, number] = [0, 0, 0]
) {
  const sq = buf.width / 8;
  const x0 = Math.round(c * sq + sq * 0.2);
  const y0 = Math.round(r * sq + sq * 0.14);
  const w = Math.round(sq * 0.6);
  const h = Math.round(sq * 0.74);
  fillRect(buf, x0, y0, w, h, outline);
  fillRect(buf, x0 + 3, y0 + 3, w - 6, h - 6, fill);
}

describe('boardScanner homography & warp', () => {
  it('projects the 4 normalized unit-square corners accurately', () => {
    const quad: Quad = [
      { x: 40, y: 20 },
      { x: 300, y: 35 },
      { x: 330, y: 310 },
      { x: 10, y: 295 },
    ];
    const h = quadHomography(quad);
    expect(h).not.toBeNull();
    expect(projectPoint(h!, 0, 0).x).toBeCloseTo(40, 3);
    expect(projectPoint(h!, 0, 0).y).toBeCloseTo(20, 3);
    expect(projectPoint(h!, 1, 0).x).toBeCloseTo(300, 3);
    expect(projectPoint(h!, 1, 1).y).toBeCloseTo(310, 3);
    expect(projectPoint(h!, 0, 1).x).toBeCloseTo(10, 3);
  });

  it('warps an inset board region back into a square 8x8 checkerboard', () => {
    const src = makeSolid(400, 300, [25, 25, 25]);
    drawCheckerboard(src, 80, 30, 240);
    const quad: Quad = [
      { x: 80, y: 30 },
      { x: 320, y: 30 },
      { x: 320, y: 270 },
      { x: 80, y: 270 },
    ];
    const warped = warpImageBuffer(src, quad, 256);
    const colors = estimateBoardColors(warped);
    expect(colors.lightColor[0]).toBeGreaterThan(220);
    expect(colors.darkColor[1]).toBeGreaterThan(130);
  });
});

describe('detectBoardQuad', () => {
  it('auto-detects a full-bleed square checkerboard screenshot', () => {
    const img = makeSolid(320, 320, [0, 0, 0]);
    drawCheckerboard(img, 0, 0, 320);
    const det = detectBoardQuad(img);
    expect(det.autoDetected).toBe(true);
    expect(det.confidence).toBeGreaterThan(0.75);
    expect(det.quad[0].x).toBeLessThan(10);
    expect(det.quad[0].y).toBeLessThan(10);
    expect(det.quad[2].x).toBeGreaterThan(310);
    expect(det.quad[2].y).toBeGreaterThan(310);
  });

  it('auto-detects a checkerboard embedded inside UI chrome', () => {
    const img = makeSolid(640, 400, [22, 21, 18]);
    drawCheckerboard(img, 160, 40, 320, [240, 217, 181], [181, 136, 99]);
    const det = detectBoardQuad(img);
    expect(det.autoDetected).toBe(true);
    expect(Math.abs(det.quad[0].x - 160)).toBeLessThan(18);
    expect(Math.abs(det.quad[0].y - 40)).toBeLessThan(18);
    expect(Math.abs(det.quad[2].x - 480)).toBeLessThan(18);
    expect(Math.abs(det.quad[2].y - 360)).toBeLessThan(18);
  });

  it('falls back cleanly when no chessboard is present', () => {
    const blank = makeSolid(400, 300, [40, 42, 48]);
    const det = detectBoardQuad(blank);
    expect(det.autoDetected).toBe(false);
  });
});

describe('segmentSquare, occupancy & piece color', () => {
  it('detects white and black pieces on both light and dark squares, ignores highlighted squares & move dots', () => {
    const board = makeSolid(512, 512, [0, 0, 0]);
    drawCheckerboard(board, 0, 0, 512);
    // Highlight e2-e4 last move in warm yellow tint
    fillRect(board, 4 * 64, 6 * 64, 64, 64, [245, 246, 130]);
    fillRect(board, 4 * 64, 4 * 64, 64, 64, [186, 202, 68]);

    // White piece on light square (7,4) -> needs outline flood-fill to stay white
    drawPieceBlob(board, 7, 4, [255, 255, 255], [10, 10, 10]);
    // White piece on dark square (6,1)
    drawPieceBlob(board, 6, 1, [255, 255, 255], [10, 10, 10]);
    // Black piece on light square (0,0)
    drawPieceBlob(board, 0, 0, [20, 20, 20], [0, 0, 0]);
    // Black piece on dark square (0,1)
    drawPieceBlob(board, 0, 1, [20, 20, 20], [0, 0, 0]);
    // Small legal-move dot in center of empty square (3,3) -> must be ignored
    fillRect(board, 3 * 64 + 26, 3 * 64 + 26, 12, 12, [90, 110, 70]);

    const res = scanWarpedBoard(board);
    expect(res.pieceCount).toBe(4);
    expect(res.grid[7][4]?.[0]).toBe('w');
    expect(res.grid[6][1]?.[0]).toBe('w');
    expect(res.grid[0][0]?.[0]).toBe('b');
    expect(res.grid[0][1]?.[0]).toBe('b');
    expect(res.grid[3][3]).toBeNull();
    expect(res.grid[6][4]).toBeNull();
    expect(res.grid[4][4]).toBeNull();
    expect(res.orientation).toBe('white');
  });
});

describe('orientation, castling, FEN & validation helpers', () => {
  it('detects flipped orientation when White is at the top of the image', () => {
    const grid: (PieceCode | null)[][] = Array.from({ length: 8 }, () => Array(8).fill(null));
    grid[0][4] = 'wK';
    grid[1][4] = 'wP';
    grid[6][4] = 'bP';
    grid[7][4] = 'bK';
    expect(detectOrientation(grid)).toBe('black');

    const normalized = toBoardGrid(grid, 'black');
    expect(normalized[7][3]).toBe('wK');
    expect(normalized[0][3]).toBe('bK');
  });

  it('round-trips FEN and infers castling rights accurately', () => {
    const startFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const parsed = fenToBoardGrid(startFen);
    expect(parsed.turn).toBe('b');
    expect(inferCastlingFromBoard(parsed.grid)).toEqual({ K: true, Q: true, k: true, q: true });
    expect(boardGridToFen(parsed.grid, parsed.turn, parsed.castling)).toBe(startFen);
    expect(validateBoardFen(startFen)).toBeNull();
  });

  it('flags missing kings, back-rank pawns, and illegal check states', () => {
    const empty: (PieceCode | null)[][] = Array.from({ length: 8 }, () => Array(8).fill(null));
    empty[0][0] = 'wP';
    const warnings = collectBoardWarnings(empty);
    expect(warnings).toContain('Missing White king.');
    expect(warnings).toContain('Missing Black king.');
    expect(warnings.some((w) => w.includes('pawn'))).toBe(true);

    // Black to move while White king on e1 is attacked by Black rook on e8 -> invalid!
    expect(validateBoardFen('4r2k/8/8/8/8/8/8/4K3 b - - 0 1')).toMatch(/in check/i);
  });

  it('returns consistent 8x8 confidence and uncertainty grids', () => {
    const board = makeSolid(256, 256, [0, 0, 0]);
    drawCheckerboard(board, 0, 0, 256);
    const res = scanWarpedBoard(board);
    expect(res.pieceCount).toBe(0);
    expect(res.grid.length).toBe(8);
    expect(res.confidence.every((row) => row.length === 8)).toBe(true);
    expect(res.uncertain.every((row) => row.every((flag) => !flag))).toBe(true);
  });
});
