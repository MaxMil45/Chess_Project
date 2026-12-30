import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  ClipboardPaste,
  Copy,
  Crop,
  Eraser,
  FlipVertical2,
  Loader2,
  RotateCcw,
  ScanLine,
  SwitchCamera,
  Upload,
  X,
} from 'lucide-react';
import {
  boardGridToFen,
  collectBoardWarnings,
  defaultQuad,
  detectBoardQuad,
  fenToBoardGrid,
  inferCastlingFromBoard,
  projectPoint,
  quadHomography,
  scanWarpedBoard,
  splitPieceCode,
  toBoardGrid,
  validateBoardFen,
  type BoardScanResult,
  type CastlingRights,
  type ImageBuffer,
  type PieceCode,
  type PieceColor,
  type Quad,
} from './boardScanner';
import {
  captureVideoFrame,
  decodeImageFile,
  loadPieceTemplates,
  PIECE_TYPE_NAME,
  warpToCanvasPreview,
} from './boardTemplates';

/** Renders a chess piece using chessground's already-bundled cburnett CSS rules. */
const PieceGlyph: React.FC<{ code: PieceCode; className?: string }> = ({ code, className = 'w-[88%] h-[88%]' }) => {
  const { color, type } = splitPieceCode(code);
  return (
    <span className={`cg-wrap !block !relative pointer-events-none ${className}`} aria-hidden="true">
      {React.createElement('piece', {
        className: `${PIECE_TYPE_NAME[type]} ${color === 'w' ? 'white' : 'black'}`,
        style: {
          position: 'static',
          display: 'block',
          width: '100%',
          height: '100%',
          backgroundSize: 'contain',
          backgroundPosition: 'center',
          backgroundRepeat: 'no-repeat',
        },
      })}
    </span>
  );
};

type Step = 'capture' | 'crop' | 'verify';

const PALETTE_WHITE: PieceCode[] = ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP'];
const PALETTE_BLACK: PieceCode[] = ['bK', 'bQ', 'bR', 'bB', 'bN', 'bP'];
const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

interface PhotoScanModalProps {
  /** If provided, opens straight into the board editor with this position. */
  initialFen?: string | null;
  /** If provided (from drop or global Ctrl+V), immediately scans this image. */
  initialFile?: Blob | null;
  onClose: () => void;
  onOpenInReview: (fen: string) => void;
}

export const PhotoScanModal: React.FC<PhotoScanModalProps> = ({
  initialFen = null,
  initialFile = null,
  onClose,
  onOpenInReview,
}) => {
  const [step, setStep] = useState<Step>(initialFen ? 'verify' : 'capture');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Source image + detected quad
  const [sourceUrl, setSourceUrl] = useState('');
  const [sourceBuf, setSourceBuf] = useState<ImageBuffer | null>(null);
  const [quad, setQuad] = useState<Quad>([
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ]);
  const [autoNote, setAutoNote] = useState('');
  const [warpedUrl, setWarpedUrl] = useState('');

  // Live camera state
  const [cameraOpen, setCameraOpen] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Verification / editor state
  const [scanResult, setScanResult] = useState<BoardScanResult | null>(null);
  const [imageGrid, setImageGrid] = useState<(PieceCode | null)[][]>(() => {
    if (initialFen) return fenToBoardGrid(initialFen).grid;
    return Array.from({ length: 8 }, () => Array(8).fill(null));
  });
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [turn, setTurn] = useState<PieceColor>(() => (initialFen ? fenToBoardGrid(initialFen).turn : 'w'));
  const [castling, setCastling] = useState<CastlingRights>(() =>
    initialFen
      ? fenToBoardGrid(initialFen).castling
      : { K: false, Q: false, k: false, q: false }
  );
  const [selectedTool, setSelectedTool] = useState<PieceCode | 'erase' | null>(null);
  const [showCompare, setShowCompare] = useState(true);
  const [copiedFen, setCopiedFen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const cropImgRef = useRef<HTMLImageElement | null>(null);
  const draggingCorner = useRef<number | null>(null);
  const [dragActive, setDragActive] = useState(false);

  // Close camera cleanly whenever leaving camera or unmounting
  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraOpen(false);
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);

  // Escape closes modal
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopCamera();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, stopCamera]);

  const startCamera = useCallback(
    async (facing: 'environment' | 'user' = facingMode) => {
      setError('');
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Live camera is not available here. Use "Take photo" or upload a screenshot instead.');
        return;
      }
      stopCamera();
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1280 },
            height: { ideal: 960 },
          },
          audio: false,
        });
        streamRef.current = stream;
        setFacingMode(facing);
        setCameraOpen(true);
        // Attach on next frame after video element mounts
        requestAnimationFrame(() => {
          if (videoRef.current && streamRef.current === stream) {
            videoRef.current.srcObject = stream;
            void videoRef.current.play().catch(() => {});
          }
        });
      } catch (err) {
        const name = (err as Error)?.name;
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setError('Camera permission was blocked. Allow camera access or use "Take photo" / upload a screenshot.');
        } else {
          setError('Could not open a camera. Use "Take photo" or upload a screenshot instead.');
        }
      }
    },
    [facingMode, stopCamera]
  );

  // Run scanning on a chosen quad
  const runScanOnQuad = useCallback(async (buf: ImageBuffer, targetQuad: Quad) => {
    setBusy(true);
    setError('');
    try {
      const templates = await loadPieceTemplates();
      const { warped, previewUrl } = warpToCanvasPreview(buf, targetQuad);
      const result = scanWarpedBoard(warped, templates);
      setWarpedUrl(previewUrl);
      setScanResult(result);
      setImageGrid(result.grid.map((r) => r.slice()));
      setOrientation(result.orientation);
      const boardGrid = toBoardGrid(result.grid, result.orientation);
      setCastling(inferCastlingFromBoard(boardGrid));
      setShowCompare(true);
      setStep('verify');
    } catch {
      setError('Could not scan that crop. Try adjusting the corners tightly around the 8×8 board.');
    } finally {
      setBusy(false);
    }
  }, []);

  // Process a freshly captured or uploaded image buffer
  const acceptImage = useCallback(
    async (url: string, buf: ImageBuffer) => {
      stopCamera();
      setSourceUrl(url);
      setSourceBuf(buf);
      setError('');
      setBusy(true);
      try {
        const detected = detectBoardQuad(buf);
        setQuad(detected.quad);
        if (detected.autoDetected && detected.confidence >= 0.72) {
          setAutoNote('Board detected automatically — double-check any amber squares below.');
          await runScanOnQuad(buf, detected.quad);
        } else {
          setAutoNote(
            detected.autoDetected
              ? 'Board roughly detected. Adjust the 4 corners onto the edges of the 8×8 grid.'
              : 'Drag the 4 corners onto the exact corners of the digital chess board.'
          );
          setStep('crop');
        }
      } catch {
        setQuad(defaultQuad(buf.width, buf.height));
        setAutoNote('Drag the 4 corners onto the exact corners of the digital chess board.');
        setStep('crop');
      } finally {
        setBusy(false);
      }
    },
    [runScanOnQuad, stopCamera]
  );

  const handleFile = useCallback(
    async (file: Blob) => {
      setError('');
      setBusy(true);
      try {
        const { url, buffer } = await decodeImageFile(file);
        await acceptImage(url, buffer);
      } catch (err) {
        setBusy(false);
        setError(err instanceof Error ? err.message : 'Could not read that image.');
      }
    },
    [acceptImage]
  );

  const handleShutter = () => {
    if (!videoRef.current) return;
    const frame = captureVideoFrame(videoRef.current);
    if (!frame) {
      setError('Camera frame is not ready yet. Try again in a moment.');
      return;
    }
    void acceptImage(frame.url, frame.buffer);
  };

  // Auto-scan when opened directly with a pasted or dropped screenshot
  const handledInitialFile = useRef<Blob | null>(null);
  useEffect(() => {
    if (!initialFile || handledInitialFile.current === initialFile) return;
    handledInitialFile.current = initialFile;
    void handleFile(initialFile);
  }, [initialFile, handleFile]);

  // Global clipboard paste while modal is open (checks both items and files for Windows Snipping Tool)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const data = e.clipboardData;
      if (!data) return;
      for (const item of data.items ?? []) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            void handleFile(blob);
            return;
          }
        }
      }
      for (const file of data.files ?? []) {
        if (file.type.startsWith('image/')) {
          e.preventDefault();
          void handleFile(file);
          return;
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleFile]);

  const handlePasteButton = async () => {
    setError('');
    if (!navigator.clipboard?.read) {
      setError('Press Ctrl+V (or ⌘+V) to paste a screenshot.');
      return;
    }
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          await handleFile(blob);
          return;
        }
      }
      setError('No image found on the clipboard. Copy or take a screenshot first.');
    } catch {
      setError('Clipboard read was blocked. Press Ctrl+V (or ⌘+V) to paste instead.');
    }
  };

  // Dragging corners in Step 2
  const updateCornerFromPointer = (clientX: number, clientY: number, idx: number) => {
    const img = cropImgRef.current;
    if (!img || !sourceBuf) return;
    const rect = img.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = Math.max(0, Math.min(sourceBuf.width, ((clientX - rect.left) / rect.width) * sourceBuf.width));
    const ny = Math.max(0, Math.min(sourceBuf.height, ((clientY - rect.top) / rect.height) * sourceBuf.height));
    setQuad((prev) => {
      const next: Quad = [{ ...prev[0] }, { ...prev[1] }, { ...prev[2] }, { ...prev[3] }];
      next[idx] = { x: nx, y: ny };
      return next;
    });
  };

  const handleCornerPointerDown = (e: React.PointerEvent, idx: number) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    draggingCorner.current = idx;
  };

  const handleCornerPointerMove = (e: React.PointerEvent) => {
    if (draggingCorner.current === null) return;
    updateCornerFromPointer(e.clientX, e.clientY, draggingCorner.current);
  };

  const handleCornerPointerUp = (e: React.PointerEvent) => {
    if (draggingCorner.current !== null) {
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      draggingCorner.current = null;
    }
  };

  // Projected 8x8 grid overlay lines for Step 2 SVG
  const gridLines = useMemo(() => {
    if (!sourceBuf || step !== 'crop') return [];
    const h = quadHomography(quad);
    if (!h) return [];
    const lines: { x1: number; y1: number; x2: number; y2: number; outer: boolean }[] = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const a = projectPoint(h, t, 0);
      const b = projectPoint(h, t, 1);
      lines.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, outer: i === 0 || i === 8 });
      const c = projectPoint(h, 0, t);
      const d = projectPoint(h, 1, t);
      lines.push({ x1: c.x, y1: c.y, x2: d.x, y2: d.y, outer: i === 0 || i === 8 });
    }
    return lines;
  }, [quad, sourceBuf, step]);

  // Live FEN & validation
  const boardGrid = useMemo(() => toBoardGrid(imageGrid, orientation), [imageGrid, orientation]);
  const fen = useMemo(() => boardGridToFen(boardGrid, turn, castling), [boardGrid, turn, castling]);
  const warnings = useMemo(() => collectBoardWarnings(boardGrid), [boardGrid]);
  const fenError = useMemo(() => validateBoardFen(fen), [fen]);

  const uncertainCount = useMemo(() => {
    if (!scanResult) return 0;
    let n = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if (scanResult.uncertain[r][c]) n++;
      }
    }
    return n;
  }, [scanResult]);

  const handleSquareTap = (imgRow: number, imgCol: number) => {
    setImageGrid((prev) => {
      const next = prev.map((row) => row.slice());
      if (selectedTool === 'erase') {
        next[imgRow][imgCol] = null;
      } else if (selectedTool) {
        next[imgRow][imgCol] = next[imgRow][imgCol] === selectedTool ? null : selectedTool;
      } else {
        // Without a tool selected, tapping cycles empty -> remove piece
        if (next[imgRow][imgCol]) next[imgRow][imgCol] = null;
      }
      return next;
    });
    // Clear amber flag once user touches the square
    setScanResult((prev) => {
      if (!prev || !prev.uncertain[imgRow][imgCol]) return prev;
      const u = prev.uncertain.map((row) => row.slice());
      u[imgRow][imgCol] = false;
      return { ...prev, uncertain: u };
    });
  };

  const handleFlipOrientation = () => {
    setOrientation((o) => {
      const next = o === 'white' ? 'black' : 'white';
      setCastling(inferCastlingFromBoard(toBoardGrid(imageGrid, next)));
      return next;
    });
  };

  const handleCopyFen = async () => {
    try {
      await navigator.clipboard.writeText(fen);
      setCopiedFen(true);
      window.setTimeout(() => setCopiedFen(false), 1500);
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Scan digital chess board"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          stopCamera();
          onClose();
        }
      }}
    >
      <div className="w-full max-w-4xl max-h-[94dvh] flex flex-col rounded-2xl bg-[#1f1e1a] border border-white/10 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 bg-[#191815] border-b border-white/[0.08]">
          <div className="flex items-center gap-2 min-w-0">
            <ScanLine className="w-4 h-4 text-[#81b64c] shrink-0" />
            <h2 className="text-sm font-extrabold text-white truncate">
              {initialFen && step === 'verify'
                ? 'Edit position'
                : step === 'capture'
                ? 'Scan digital board'
                : step === 'crop'
                ? 'Align board corners'
                : 'Verify & open in Review'}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            {!initialFen && (
              <div className="hidden sm:flex items-center gap-1 text-[11px] font-bold">
                {(['capture', 'crop', 'verify'] as Step[]).map((s, idx) => (
                  <span
                    key={s}
                    className={`px-2 py-0.5 rounded-full ${
                      step === s
                        ? 'bg-[#81b64c]/20 text-[#9ad163]'
                        : 'text-zinc-500'
                    }`}
                  >
                    {idx + 1}. {s === 'capture' ? 'Photo' : s === 'crop' ? 'Align' : 'Verify'}
                  </span>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              aria-label="Close scanner"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-5">
          {error && (
            <div
              role="alert"
              className="mb-3 flex items-start gap-2 rounded-xl bg-rose-500/15 border border-rose-500/40 px-3 py-2 text-xs text-rose-100"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
              <span>{error}</span>
            </div>
          )}

          {/* ── Step 1: Capture / Upload / Paste ── */}
          {step === 'capture' && (
            <div className="space-y-4">
              {cameraOpen ? (
                <div className="space-y-3">
                  <div className="relative rounded-xl overflow-hidden bg-black aspect-[4/3] max-h-[55dvh] mx-auto flex items-center justify-center">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      autoPlay
                      className="w-full h-full object-contain"
                    />
                    {/* Framing guide */}
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <div className="w-[min(72vw,42dvh)] aspect-square border-2 border-[#81b64c]/80 rounded-lg shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
                    </div>
                  </div>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => void startCamera(facingMode === 'environment' ? 'user' : 'environment')}
                      className="px-3 py-2 rounded-xl bg-[#2a2925] hover:bg-[#35332e] text-xs font-bold text-zinc-200 flex items-center gap-1.5 cursor-pointer"
                    >
                      <SwitchCamera className="w-4 h-4" /> Flip camera
                    </button>
                    <button
                      type="button"
                      onClick={handleShutter}
                      className="px-5 py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Camera className="w-4 h-4" /> Take photo
                    </button>
                    <button
                      type="button"
                      onClick={stopCamera}
                      className="px-3 py-2 rounded-xl bg-[#2a2925] hover:bg-[#35332e] text-xs font-bold text-zinc-200 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <input
                    ref={fileInputRef}
                    hidden
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      const f = e.currentTarget.files?.[0];
                      e.currentTarget.value = '';
                      if (f) void handleFile(f);
                    }}
                  />
                  <input
                    ref={cameraInputRef}
                    hidden
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(e) => {
                      const f = e.currentTarget.files?.[0];
                      e.currentTarget.value = '';
                      if (f) void handleFile(f);
                    }}
                  />

                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragActive(true);
                    }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragActive(false);
                      const f = e.dataTransfer.files?.[0];
                      if (f && f.type.startsWith('image/')) void handleFile(f);
                      else setError('Drop an image file (PNG, JPG, or WebP).');
                    }}
                    className={`rounded-2xl border-2 border-dashed p-6 sm:p-8 text-center transition ${
                      dragActive
                        ? 'border-[#81b64c] bg-[#81b64c]/10'
                        : 'border-white/15 bg-[#161512]'
                    }`}
                  >
                    <div className="mx-auto w-12 h-12 rounded-2xl bg-[#81b64c]/15 text-[#9ad163] flex items-center justify-center mb-3">
                      {busy ? <Loader2 className="w-6 h-6 animate-spin" /> : <Camera className="w-6 h-6" />}
                    </div>
                    <h3 className="text-sm font-bold text-white">
                      {busy ? 'Detecting board…' : 'Snap or upload a digital chess board'}
                    </h3>
                    <p className="text-xs text-zinc-400 mt-1 max-w-md mx-auto leading-relaxed">
                      Works 100% offline with screenshots or clear photos of a screen (Lichess, Chess.com,
                      KnightForge, PDFs). Nothing is uploaded anywhere.
                    </p>

                    <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void startCamera()}
                        className="px-4 py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] disabled:opacity-50 text-[#161512] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Camera className="w-4 h-4" /> Open camera
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => cameraInputRef.current?.click()}
                        className="sm:hidden px-4 py-2.5 rounded-xl bg-[#2c2a26] hover:bg-[#383631] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Camera className="w-4 h-4" /> Device camera
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => fileInputRef.current?.click()}
                        className="px-4 py-2.5 rounded-xl bg-[#2c2a26] hover:bg-[#383631] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Upload className="w-4 h-4" /> Choose image
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handlePasteButton()}
                        className="px-4 py-2.5 rounded-xl bg-[#2c2a26] hover:bg-[#383631] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <ClipboardPaste className="w-4 h-4" /> Paste screenshot
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ── Step 2: Align 4 Corners ── */}
          {step === 'crop' && sourceBuf && (
            <div className="space-y-3">
              <p className="text-xs text-zinc-300 leading-relaxed">
                {autoNote || 'Drag the 4 green corners to the outer corners of the 8×8 board.'}
              </p>

              <div className="relative mx-auto w-fit max-w-full select-none rounded-xl overflow-hidden bg-black border border-white/10">
                <img
                  ref={cropImgRef}
                  src={sourceUrl}
                  alt="Captured chess board"
                  draggable={false}
                  className="block max-h-[58dvh] max-w-full w-auto h-auto"
                />
                <svg
                  viewBox={`0 0 ${sourceBuf.width} ${sourceBuf.height}`}
                  className="pointer-events-none absolute inset-0 w-full h-full"
                  preserveAspectRatio="none"
                >
                  {gridLines.map((ln, idx) => (
                    <line
                      key={idx}
                      x1={ln.x1}
                      y1={ln.y1}
                      x2={ln.x2}
                      y2={ln.y2}
                      stroke={ln.outer ? '#81b64c' : 'rgba(154,209,99,0.65)'}
                      strokeWidth={ln.outer ? Math.max(2, sourceBuf.width * 0.005) : Math.max(1, sourceBuf.width * 0.002)}
                    />
                  ))}
                </svg>

                {/* Draggable corners */}
                {quad.map((pt, idx) => {
                  const labels = ['Top-left corner', 'Top-right corner', 'Bottom-right corner', 'Bottom-left corner'];
                  return (
                    <button
                      key={idx}
                      type="button"
                      aria-label={labels[idx]}
                      onPointerDown={(e) => handleCornerPointerDown(e, idx)}
                      onPointerMove={handleCornerPointerMove}
                      onPointerUp={handleCornerPointerUp}
                      onPointerCancel={handleCornerPointerUp}
                      style={{
                        left: `${(pt.x / sourceBuf.width) * 100}%`,
                        top: `${(pt.y / sourceBuf.height) * 100}%`,
                      }}
                      className="absolute -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-[#81b64c]/35 border-2 border-[#a3d160] shadow-lg touch-none cursor-grab active:cursor-grabbing flex items-center justify-center"
                    >
                      <span className="w-2.5 h-2.5 rounded-full bg-white shadow" />
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStep('capture')}
                    className="px-3 py-2 rounded-xl bg-[#2a2925] hover:bg-[#35332e] text-xs font-bold text-zinc-200 cursor-pointer"
                  >
                    New photo
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const det = detectBoardQuad(sourceBuf);
                      setQuad(det.quad);
                    }}
                    className="px-3 py-2 rounded-xl bg-[#2a2925] hover:bg-[#35332e] text-xs font-bold text-zinc-200 flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Auto-detect
                  </button>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runScanOnQuad(sourceBuf, quad)}
                  className="px-5 py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] disabled:opacity-50 text-[#161512] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ScanLine className="w-4 h-4" />}
                  Scan board
                </button>
              </div>
            </div>
          )}

          {/* ── Step 3: Verify & Edit Board ── */}
          {step === 'verify' && (
            <div className="space-y-3">
              {autoNote && !initialFen && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#161512] border border-white/[0.08] px-3 py-2 text-xs text-zinc-300">
                  <span>{autoNote}</span>
                  {uncertainCount > 0 && (
                    <span className="text-amber-300 font-bold">
                      {uncertainCount} uncertain square{uncertainCount === 1 ? '' : 's'} highlighted
                    </span>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-[1fr_240px] gap-4 items-start">
                {/* Interactive board (+ optional side-by-side photo) */}
                <div className={`grid gap-3 ${warpedUrl && showCompare ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 max-w-[380px] mx-auto w-full'}`}>
                  <div className="space-y-1.5">
                    {warpedUrl && showCompare && (
                      <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                        Detected board (tap to fix)
                      </div>
                    )}
                    <div
                      className="grid grid-cols-8 w-full aspect-square rounded-lg overflow-hidden border border-white/15 select-none"
                      aria-label="Editable chess board"
                    >
                      {imageGrid.map((row, r) =>
                        row.map((piece, c) => {
                          const isLight = (r + c) % 2 === 0;
                          const isUncertain = scanResult?.uncertain[r][c] ?? false;
                          const rankLabel = orientation === 'white' ? String(8 - r) : String(r + 1);
                          const fileLabel = orientation === 'white' ? FILES[c] : FILES[7 - c];
                          return (
                            <button
                              key={`${r}-${c}`}
                              type="button"
                              onClick={() => handleSquareTap(r, c)}
                              aria-label={`${fileLabel}${rankLabel}${piece ? ` ${piece}` : ' empty'}`}
                              className={`relative aspect-square flex items-center justify-center cursor-pointer transition ${
                                isLight ? 'bg-[#eeeed2]' : 'bg-[#769656]'
                              } ${isUncertain ? 'ring-2 ring-inset ring-amber-400' : 'hover:brightness-95'}`}
                            >
                              {c === 0 && (
                                <span
                                  className={`pointer-events-none absolute top-0.5 left-1 text-[9px] font-bold leading-none ${
                                    isLight ? 'text-[#769656]' : 'text-[#eeeed2]'
                                  }`}
                                >
                                  {rankLabel}
                                </span>
                              )}
                              {r === 7 && (
                                <span
                                  className={`pointer-events-none absolute bottom-0.5 right-1 text-[9px] font-bold leading-none ${
                                    isLight ? 'text-[#769656]' : 'text-[#eeeed2]'
                                  }`}
                                >
                                  {fileLabel}
                                </span>
                              )}
                              {piece && <PieceGlyph code={piece} className="w-[88%] h-[88%]" />}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {warpedUrl && showCompare && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                        Cropped photo
                      </div>
                      <img
                        src={warpedUrl}
                        alt="Cropped digital chess board"
                        className="w-full aspect-square object-cover rounded-lg border border-white/15"
                      />
                    </div>
                  )}
                </div>

                {/* Right controls: palette + turn + castling */}
                <div className="space-y-3 rounded-xl bg-[#161512] border border-white/[0.07] p-3">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-1.5">
                      Tap a piece, then a square
                    </div>
                    <div className="grid grid-cols-6 gap-1">
                      {PALETTE_WHITE.map((code) => (
                        <button
                          key={code}
                          type="button"
                          onClick={() => setSelectedTool(selectedTool === code ? null : code)}
                          aria-pressed={selectedTool === code}
                          aria-label={`White ${code[1]}`}
                          className={`aspect-square rounded-md flex items-center justify-center cursor-pointer transition ${
                            selectedTool === code
                              ? 'bg-[#81b64c]/30 ring-2 ring-[#9ad163]'
                              : 'bg-[#2a2925] hover:bg-[#35332e]'
                          }`}
                        >
                          <PieceGlyph code={code} className="w-7 h-7" />
                        </button>
                      ))}
                      {PALETTE_BLACK.map((code) => (
                        <button
                          key={code}
                          type="button"
                          onClick={() => setSelectedTool(selectedTool === code ? null : code)}
                          aria-pressed={selectedTool === code}
                          aria-label={`Black ${code[1]}`}
                          className={`aspect-square rounded-md flex items-center justify-center cursor-pointer transition ${
                            selectedTool === code
                              ? 'bg-[#81b64c]/30 ring-2 ring-[#9ad163]'
                              : 'bg-[#2a2925] hover:bg-[#35332e]'
                          }`}
                        >
                          <PieceGlyph code={code} className="w-7 h-7" />
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedTool(selectedTool === 'erase' ? null : 'erase')}
                      aria-pressed={selectedTool === 'erase'}
                      className={`mt-1.5 w-full py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                        selectedTool === 'erase'
                          ? 'bg-rose-500/25 text-rose-200 ring-1 ring-rose-400'
                          : 'bg-[#252420] text-zinc-300 hover:bg-[#302e2a]'
                      }`}
                    >
                      <Eraser className="w-3.5 h-3.5" /> Remove piece
                    </button>
                  </div>

                  {/* Turn */}
                  <div className="space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                      Side to move
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      {(['w', 'b'] as PieceColor[]).map((c) => (
                        <button
                          key={c}
                          type="button"
                          aria-pressed={turn === c}
                          onClick={() => setTurn(c)}
                          className={`py-1.5 rounded-lg text-xs font-bold cursor-pointer transition ${
                            turn === c
                              ? 'bg-[#81b64c]/20 text-[#9ad163] ring-1 ring-[#81b64c]'
                              : 'bg-[#252420] text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {c === 'w' ? 'White' : 'Black'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Castling */}
                  <div className="space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                      Castling rights
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      {(['K', 'Q', 'k', 'q'] as (keyof CastlingRights)[]).map((flag) => (
                        <button
                          key={flag}
                          type="button"
                          aria-pressed={castling[flag]}
                          onClick={() => setCastling((prev) => ({ ...prev, [flag]: !prev[flag] }))}
                          className={`py-1 rounded-md text-xs font-mono font-bold cursor-pointer transition ${
                            castling[flag]
                              ? 'bg-[#81b64c]/20 text-[#9ad163] ring-1 ring-[#81b64c]'
                              : 'bg-[#252420] text-zinc-500 hover:text-zinc-300'
                          }`}
                        >
                          {flag}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Utility actions */}
                  <div className="flex flex-wrap gap-1.5 pt-1 border-t border-white/[0.07]">
                    <button
                      type="button"
                      onClick={handleFlipOrientation}
                      className="flex-1 py-1.5 px-2 rounded-lg bg-[#252420] hover:bg-[#302e2a] text-[11px] font-bold text-zinc-200 flex items-center justify-center gap-1 cursor-pointer"
                      title="Swap which color is at the bottom of the photo"
                    >
                      <FlipVertical2 className="w-3.5 h-3.5" /> {orientation === 'white' ? 'White' : 'Black'} bottom
                    </button>
                    {warpedUrl && (
                      <button
                        type="button"
                        onClick={() => setShowCompare((s) => !s)}
                        className="py-1.5 px-2 rounded-lg bg-[#252420] hover:bg-[#302e2a] text-[11px] font-bold text-zinc-200 cursor-pointer"
                      >
                        {showCompare ? 'Hide photo' : 'Show photo'}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Warnings + FEN */}
              {(warnings.length > 0 || fenError) && (
                <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-3 py-2 text-xs text-amber-200 space-y-0.5">
                  {warnings.map((w) => (
                    <div key={w}>• {w}</div>
                  ))}
                  {fenError && !warnings.includes(fenError) && <div>• {fenError}</div>}
                </div>
              )}

              <div className="flex items-center gap-2 rounded-xl bg-[#161512] border border-white/[0.08] px-3 py-1.5">
                <span className="text-[10px] font-bold uppercase text-zinc-500 shrink-0">FEN</span>
                <code className="flex-1 min-w-0 truncate text-[11px] font-mono text-zinc-300">{fen}</code>
                <button
                  type="button"
                  onClick={() => void handleCopyFen()}
                  className="shrink-0 p-1 rounded text-zinc-400 hover:text-white cursor-pointer"
                  title="Copy FEN"
                  aria-label="Copy FEN"
                >
                  {copiedFen ? <Check className="w-3.5 h-3.5 text-[#81b64c]" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer actions for Verify step */}
        {step === 'verify' && (
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-[#191815] border-t border-white/[0.08]">
            <div className="flex items-center gap-2">
              {sourceBuf && (
                <button
                  type="button"
                  onClick={() => setStep('crop')}
                  className="px-3 py-2 rounded-xl bg-[#2a2925] hover:bg-[#35332e] text-xs font-bold text-zinc-200 flex items-center gap-1.5 cursor-pointer"
                >
                  <Crop className="w-3.5 h-3.5" /> Adjust corners
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setAutoNote('');
                  setError('');
                  setStep('capture');
                }}
                className="px-3 py-2 rounded-xl bg-[#2a2925] hover:bg-[#35332e] text-xs font-bold text-zinc-200 flex items-center gap-1.5 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" /> New photo
              </button>
            </div>
            <button
              type="button"
              disabled={Boolean(fenError)}
              onClick={() => onOpenInReview(fen)}
              className="px-5 py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] disabled:opacity-40 disabled:cursor-not-allowed text-[#161512] text-xs font-extrabold cursor-pointer"
            >
              Open in Review
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
