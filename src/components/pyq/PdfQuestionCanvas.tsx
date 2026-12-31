import React, { useEffect, useRef, useState } from 'react';
import type { PyqCropSegment } from '@shared/types';
import { ActionButton, InfoTip } from '../ui';
import { ChevronLeft, ChevronRight, Maximize2, X } from 'lucide-react';

type PdfDocLike = {
  numPages: number;
  getPage: (n: number) => Promise<{
    getViewport: (opts: { scale: number }) => { width: number; height: number };
    render: (opts: {
      canvasContext: CanvasRenderingContext2D;
      viewport: { width: number; height: number };
    }) => { promise: Promise<void> };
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

async function renderSegmentToCanvas(
  seg: PyqCropSegment,
  canvas: HTMLCanvasElement,
  scale = 1.5,
): Promise<void> {
  const doc = await getCachedPdfDoc(seg.pdfId);
  const safePage = Math.max(1, Math.min(doc.numPages, seg.page));
  const page = await doc.getPage(safePage);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const viewport = page.getViewport({ scale: scale * dpr });

  const offscreen = document.createElement('canvas');
  offscreen.width = Math.max(1, Math.floor(viewport.width));
  offscreen.height = Math.max(1, Math.floor(viewport.height));
  const offCtx = offscreen.getContext('2d');
  if (!offCtx) return;

  await page.render({ canvasContext: offCtx, viewport }).promise;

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
  const [loading, setLoading] = useState(false);
  const [pageOffset, setPageOffset] = useState(0);
  const [fullPageOpen, setFullPageOpen] = useState(false);

  const hasSegments = segments.length > 0;
  const activePdfId = hasSegments ? segments[0].pdfId : '';
  const basePage = hasSegments ? segments[0].page : 1;
  const currentModalPage = Math.max(1, basePage + pageOffset);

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
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        for (let i = 0; i < segments.length; i += 1) {
          const canvas = canvasRefs.current[i];
          if (!canvas || cancelled) continue;
          await renderSegmentToCanvas(segments[i], canvas, 1.45);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to render PDF crop.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [visible, hasSegments, segments]);

  useEffect(() => {
    if (!fullPageOpen || !hasSegments || !fullCanvasRef.current) return;
    let cancelled = false;
    void renderSegmentToCanvas(
      {
        pdfId: activePdfId,
        page: currentModalPage,
        yStart: 0,
        yEnd: 1,
        pageWidth: segments[0].pageWidth,
        pageHeight: segments[0].pageHeight,
      },
      fullCanvasRef.current,
      1.6,
    ).catch((err) => {
      if (!cancelled) setError(err instanceof Error ? err.message : 'Could not render page.');
    });
    return () => {
      cancelled = true;
    };
  }, [fullPageOpen, hasSegments, activePdfId, currentModalPage, segments]);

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
            onClick={() => {
              setPageOffset(-1);
              setFullPageOpen(true);
            }}
          >
            <ChevronLeft size={12} /> Prev
          </ActionButton>
          <ActionButton
            size="sm"
            variant="ghost"
            onClick={() => {
              setPageOffset(1);
              setFullPageOpen(true);
            }}
          >
            Next <ChevronRight size={12} />
          </ActionButton>
          <ActionButton
            size="sm"
            variant="ghost"
            onClick={() => {
              setPageOffset(0);
              setFullPageOpen(true);
            }}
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
          {loading && !visible && (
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

      {fullPageOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Full PDF page ${currentModalPage}`}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.78)',
            zIndex: 1200,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
          }}
          onClick={() => setFullPageOpen(false)}
        >
          <div
            className="flex-col gap-3"
            style={{
              background: 'var(--bg-container)',
              border: '1px solid var(--border-strong)',
              borderRadius: 'var(--radius-panel)',
              padding: '16px',
              maxWidth: '920px',
              width: '100%',
              maxHeight: '92vh',
              overflow: 'auto',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex-between flex-wrap gap-2">
              <strong className="font-mono-tech tabular-nums">PDF Page {currentModalPage}</strong>
              <div className="flex-row gap-2">
                <ActionButton
                  size="sm"
                  disabled={currentModalPage <= 1}
                  onClick={() => setPageOffset((n) => n - 1)}
                >
                  <ChevronLeft size={12} /> Prev Page
                </ActionButton>
                <ActionButton size="sm" onClick={() => setPageOffset((n) => n + 1)}>
                  Next Page <ChevronRight size={12} />
                </ActionButton>
                <ActionButton
                  size="sm"
                  variant="ghost"
                  aria-label="Close full page preview"
                  onClick={() => setFullPageOpen(false)}
                >
                  <X size={14} />
                </ActionButton>
              </div>
            </div>
            <div style={{ background: '#ffffff', borderRadius: 'var(--radius-panel)', padding: '8px' }}>
              <canvas ref={fullCanvasRef} style={{ width: '100%', height: 'auto', display: 'block' }} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
