import React, { useEffect, useRef, useState } from 'react';
import type { PyqCropSegment } from '@shared/types';
import { ActionButton, InfoTip, Modal } from '../ui';
import { ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react';

type RenderTaskLike = {
  promise: Promise<void>;
  cancel: () => void;
};

type PdfDocLike = {
  numPages: number;
  getPage: (n: number) => Promise<{
    getViewport: (opts: { scale: number }) => { width: number; height: number };
    render: (opts: {
      canvasContext: CanvasRenderingContext2D;
      viewport: { width: number; height: number };
    }) => RenderTaskLike;
  }>;
  loadingTask?: { destroy: () => Promise<void> };
};

type PdfJsModuleLike = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (src: { url: string; rangeChunkSize?: number }) => { promise: Promise<PdfDocLike> };
};

let pdfjsPromise: Promise<PdfJsModuleLike> | null = null;
async function loadPdfJs(): Promise<PdfJsModuleLike> {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]).then(([mod, worker]) => {
      const pdfjs = mod as unknown as PdfJsModuleLike;
      pdfjs.GlobalWorkerOptions.workerSrc = (worker as { default: string }).default;
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

// Shared module-level LRU cache of open PDFDocumentProxy handles (max 4 PDFs)
const MAX_OPEN_PDFS = 4;
const docCache = new Map<string, Promise<PdfDocLike>>();

function getCachedPdfDoc(pdfId: string): Promise<PdfDocLike> {
  const existing = docCache.get(pdfId);
  if (existing) {
    docCache.delete(pdfId);
    docCache.set(pdfId, existing);
    return existing;
  }
  const url = `/api/pyq/pdfs/${encodeURIComponent(pdfId)}`;
  const promise = loadPdfJs().then((pdfjs) =>
    pdfjs.getDocument({ url, rangeChunkSize: 65536 * 2 }).promise,
  );
  docCache.set(pdfId, promise);
  promise.catch(() => {
    docCache.delete(pdfId);
  });
  while (docCache.size > MAX_OPEN_PDFS) {
    const oldestKey = docCache.keys().next().value;
    if (!oldestKey) break;
    const oldestPromise = docCache.get(oldestKey);
    docCache.delete(oldestKey);
    void oldestPromise?.then((d) => d.loadingTask?.destroy()).catch(() => {});
  }
  return promise;
}

/** Prefetches PDF document + page handle for 1-question-ahead rendering in `PyqTestPlayer`. */
export function prefetchPdfSegments(segments: PyqCropSegment[] | undefined): void {
  if (!segments || segments.length === 0) return;
  const first = segments[0];
  void getCachedPdfDoc(first.pdfId)
    .then((doc) => doc.getPage(Math.max(1, Math.min(doc.numPages, first.page))))
    .catch(() => {});
}

export function clampPdfPage(page: number, numPages: number | null): number {
  const minClamped = Math.max(1, Math.floor(page));
  return numPages !== null ? Math.min(Math.max(1, numPages), minClamped) : minClamped;
}

function isRenderCancelledError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'RenderingCancelledException' || /cancel/i.test(err.message))
  );
}

interface RenderSegmentOptions {
  isCancelled?: () => boolean;
  onRenderTask?: (task: RenderTaskLike | null) => void;
  onDocLoaded?: (numPages: number) => void;
}

async function renderSegmentToCanvas(
  seg: PyqCropSegment,
  canvas: HTMLCanvasElement,
  scale = 1.5,
  opts?: RenderSegmentOptions,
): Promise<void> {
  const doc = await getCachedPdfDoc(seg.pdfId);
  if (opts?.isCancelled?.()) return;
  opts?.onDocLoaded?.(doc.numPages);
  const safePage = Math.max(1, Math.min(doc.numPages, seg.page));
  const page = await doc.getPage(safePage);
  if (opts?.isCancelled?.()) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const viewport = page.getViewport({ scale: scale * dpr });

  const offscreen = document.createElement('canvas');
  offscreen.width = Math.max(1, Math.floor(viewport.width));
  offscreen.height = Math.max(1, Math.floor(viewport.height));
  const offCtx = offscreen.getContext('2d');
  if (!offCtx) return;

  const task = page.render({ canvasContext: offCtx, viewport });
  opts?.onRenderTask?.(task);
  try {
    await task.promise;
  } finally {
    opts?.onRenderTask?.(null);
  }
  if (opts?.isCancelled?.()) return;

  const sy = Math.max(0, Math.floor(seg.yStart * offscreen.height));
  const sh = Math.max(24, Math.min(offscreen.height - sy, Math.floor((seg.yEnd - seg.yStart) * offscreen.height)));
  canvas.width = offscreen.width;
  canvas.height = sh;
  canvas.style.width = '100%';
  canvas.style.height = 'auto';
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.drawImage(offscreen, 0, sy, offscreen.width, sh, 0, 0, offscreen.width, sh);
}

export interface PdfQuestionCanvasProps {
  segments: PyqCropSegment[];
  previewText?: string;
  croppedHeightWarning?: boolean;
  lazy?: boolean;
  label?: string;
}

export const PdfQuestionCanvas: React.FC<PdfQuestionCanvasProps> = ({
  segments,
  previewText,
  croppedHeightWarning,
  lazy = false,
  label = 'Question preview',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRefs = useRef<Array<HTMLCanvasElement | null>>([]);
  const fullCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [visible, setVisible] = useState(!lazy);
  const [error, setError] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [numPages, setNumPages] = useState<number | null>(null);
  const [modalPage, setModalPage] = useState(1);
  const [fullPageOpen, setFullPageOpen] = useState(false);

  const hasSegments = segments.length > 0;
  const activePdfId = hasSegments ? segments[0].pdfId : '';
  const basePage = hasSegments ? segments[0].page : 1;

  useEffect(() => {
    setNumPages(null);
    setModalError(null);
  }, [activePdfId]);

  const openModalAtPage = (page: number) => {
    setModalError(null);
    setModalPage(clampPdfPage(page, numPages));
    setFullPageOpen(true);
  };

  useEffect(() => {
    if (!lazy || visible) return;
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [lazy, visible]);

  useEffect(() => {
    if (!visible || !hasSegments) return;
    let cancelled = false;
    let activeTask: RenderTaskLike | null = null;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        for (let i = 0; i < segments.length; i += 1) {
          const canvas = canvasRefs.current[i];
          if (!canvas || cancelled) continue;
          await renderSegmentToCanvas(segments[i], canvas, 1.45, {
            isCancelled: () => cancelled,
            onRenderTask: (task) => {
              activeTask = task;
            },
            onDocLoaded: (count) => {
              if (!cancelled) setNumPages(count);
            },
          });
          if (cancelled) return;
        }
      } catch (err) {
        if (!cancelled && !isRenderCancelledError(err)) {
          setError(err instanceof Error ? err.message : 'Unable to render PDF crop.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      activeTask?.cancel();
    };
  }, [visible, hasSegments, segments]);

  useEffect(() => {
    if (!fullPageOpen || !hasSegments || !fullCanvasRef.current) return;
    let cancelled = false;
    let activeTask: RenderTaskLike | null = null;
    setModalError(null);
    const targetPage = Math.max(1, modalPage);
    void renderSegmentToCanvas(
      {
        pdfId: activePdfId,
        page: targetPage,
        yStart: 0,
        yEnd: 1,
        pageWidth: segments[0].pageWidth,
        pageHeight: segments[0].pageHeight,
      },
      fullCanvasRef.current,
      1.6,
      {
        isCancelled: () => cancelled,
        onRenderTask: (task) => {
          activeTask = task;
        },
        onDocLoaded: (count) => {
          if (!cancelled) {
            setNumPages(count);
            setModalPage((prev) => clampPdfPage(prev, count));
          }
        },
      },
    ).catch((err) => {
      if (!cancelled && !isRenderCancelledError(err)) {
        setModalError(err instanceof Error ? err.message : 'Could not render page.');
      }
    });
    return () => {
      cancelled = true;
      activeTask?.cancel();
    };
  }, [fullPageOpen, hasSegments, activePdfId, modalPage, segments]);

  if (!hasSegments) {
    return (
      <div
        className="font-mono-tech"
        style={{
          padding: '14px 16px',
          background: 'var(--bg-canvas)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '8px',
          fontSize: '13.5px',
          lineHeight: 1.6,
          color: 'var(--text-primary)',
        }}
      >
        {previewText || 'Question preview unavailable (fetch/index official GATE Overflow PDFs for full rendered crops).'}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="flex-col gap-2">
      <div className="flex-between flex-wrap gap-2">
        <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
          <span className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '11px' }}>
            Page {basePage}
            {segments.length > 1 ? `–${segments[segments.length - 1].page}` : ''}
          </span>
          {croppedHeightWarning && (
            <span className="badge badge-amber" style={{ fontSize: '11px' }}>
              Crop clamped — check Full Page
              <InfoTip
                label="About Crop clamped warning"
                text="Detected question height looked unusual, so the crop was safely clamped — open Full Page to verify."
              />
            </span>
          )}
        </div>
        <div className="flex-row gap-1" style={{ alignItems: 'center' }}>
          <ActionButton
            size="sm"
            variant="ghost"
            disabled={basePage <= 1}
            onClick={() => openModalAtPage(basePage - 1)}
          >
            <ChevronLeft size={12} /> Prev
          </ActionButton>
          <ActionButton
            size="sm"
            variant="ghost"
            disabled={numPages !== null && basePage >= numPages}
            onClick={() => openModalAtPage(basePage + 1)}
          >
            Next <ChevronRight size={12} />
          </ActionButton>
          <ActionButton
            size="sm"
            variant="ghost"
            onClick={() => openModalAtPage(basePage)}
          >
            <Maximize2 size={11} /> Full Page
          </ActionButton>
          <InfoTip
            align="end"
            label="About PDF page controls"
            text="Prev/Next open the adjacent PDF page in Full Page view; Full Page opens the entire uncropped page."
          />
        </div>
      </div>

      {error ? (
        <div className="ui-alert ui-alert-danger" style={{ fontSize: '12px' }}>
          <span>{error}</span>
          {previewText && <div style={{ marginTop: '6px', opacity: 0.9 }}>{previewText}</div>}
        </div>
      ) : (
        <div
          className="flex-col gap-2"
          style={{
            padding: '8px',
            background: '#ffffff',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-panel)',
            overflow: 'hidden',
          }}
        >
          {loading && (
            <span className="font-mono-tech text-dim" style={{ fontSize: '11px', padding: '12px' }}>
              Loading {label}…
            </span>
          )}
          {segments.map((seg, idx) => (
            <canvas
              key={`${seg.pdfId}:${seg.page}:${idx}`}
              ref={(el) => {
                canvasRefs.current[idx] = el;
              }}
              aria-label={`${label} segment ${idx + 1}`}
              style={{ display: 'block', width: '100%', height: 'auto' }}
            />
          ))}
        </div>
      )}

      <Modal
        open={fullPageOpen}
        onClose={() => {
          setModalError(null);
          setFullPageOpen(false);
        }}
        code="PDF PREVIEW"
        title={`PDF Page ${modalPage}`}
        width="xl"
        footer={
          <div className="flex-between flex-wrap gap-2" style={{ width: '100%' }}>
            <div className="flex-row gap-2">
              <ActionButton
                size="sm"
                disabled={modalPage <= 1}
                onClick={() => {
                  setModalError(null);
                  setModalPage((p) => Math.max(1, p - 1));
                }}
              >
                <ChevronLeft size={12} /> Prev Page
              </ActionButton>
              <ActionButton
                size="sm"
                disabled={numPages !== null && modalPage >= numPages}
                onClick={() => {
                  setModalError(null);
                  setModalPage((p) => clampPdfPage(p + 1, numPages));
                }}
              >
                Next Page <ChevronRight size={12} />
              </ActionButton>
            </div>
            <ActionButton
              size="sm"
              variant="ghost"
              onClick={() => {
                setModalError(null);
                setFullPageOpen(false);
              }}
            >
              Close
            </ActionButton>
          </div>
        }
      >
        {modalError ? (
          <div className="ui-alert ui-alert-danger" style={{ fontSize: '12px' }}>
            {modalError}
          </div>
        ) : (
          <div style={{ background: '#ffffff', borderRadius: 'var(--radius-panel)', padding: '8px' }}>
            <canvas ref={fullCanvasRef} style={{ width: '100%', height: 'auto', display: 'block' }} />
          </div>
        )}
      </Modal>
    </div>
  );
};
