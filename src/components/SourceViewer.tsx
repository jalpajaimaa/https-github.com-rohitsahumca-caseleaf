import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  RefreshCw,
  Save,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type {
  ActiveCitationFocus,
  SourcePage,
  SourceRecord,
  SourceVersion,
} from '../types/caseleaf.ts';
import { apiFetch } from '../lib/api.ts';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface SourceViewerProps {
  caseId: string;
  focus: ActiveCitationFocus | null;
  onClose: () => void;
  onSourceUpdated?: () => void;
}

interface SourceDetailPayload {
  source: SourceRecord;
  pages: SourcePage[];
  versions: SourceVersion[];
  signedFileUrl: string | null;
  signedExpiresAt: string | null;
}

export function SourceViewer({ caseId, focus, onClose, onSourceUpdated }: SourceViewerProps) {
  const [detail, setDetail] = useState<SourceDetailPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'original' | 'cleaned' | 'raw' | 'versions'>('original');
  const [pageNum, setPageNum] = useState(1);
  const [zoom, setZoom] = useState(1.1);
  const [pdfRenderNote, setPdfRenderNote] = useState('');
  const [editingText, setEditingText] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [reprocessing, setReprocessing] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [highlightRects, setHighlightRects] = useState<Array<{ left: number; top: number; width: number; height: number }>>([]);

  useEffect(() => {
    if (!focus?.sourceId || !caseId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    setIsEditing(false);
    setPageNum(focus.pageNumber || 1);

    apiFetch<SourceDetailPayload>(`/api/cases/${caseId}/sources/${focus.sourceId}`)
      .then((res) => {
        if (cancelled) return;
        setDetail(res);
        if (res.source.mimeType === 'application/pdf' && res.signedFileUrl) {
          setTab('original');
        } else {
          setTab('cleaned');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to load source.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [caseId, focus?.sourceId, focus?.pageNumber, focus?.quote]);

  // Load PDF.js document when signed URL is available
  useEffect(() => {
    if (!detail?.signedFileUrl || detail.source.mimeType !== 'application/pdf') {
      setPdfDoc(null);
      return;
    }
    let cancelled = false;
    setPdfRenderNote('');
    const task = pdfjsLib.getDocument({ url: detail.signedFileUrl });
    task.promise
      .then((doc) => {
        if (!cancelled) {
          setPdfDoc(doc);
          setPageNum((prev) => Math.min(Math.max(prev, 1), doc.numPages));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPdfRenderNote('Original PDF preview could not render. View Cleaned Text or Raw OCR tabs.');
        }
      });
    return () => {
      cancelled = true;
      void task.destroy();
    };
  }, [detail?.signedFileUrl, detail?.source.mimeType]);

  // Render active page onto canvas + compute quote highlight boxes from PDF.js text layer
  useEffect(() => {
    if (tab !== 'original' || !pdfDoc || !canvasRef.current) return;
    let cancelled = false;
    setHighlightRects([]);

    pdfDoc.getPage(Math.min(Math.max(pageNum, 1), pdfDoc.numPages)).then(async (page) => {
      if (cancelled || !canvasRef.current) return;
      const viewport = page.getViewport({ scale: zoom });
      const canvas = canvasRef.current;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      await page.render({ canvasContext: ctx, viewport, canvas }).promise;

      // Attempt text highlight matching for supporting quote
      if (focus?.quote && focus.quote.trim().length >= 8 && pageNum === (focus.pageNumber || 1)) {
        const textContent = await page.getTextContent();
        const words = focus.quote
          .toLowerCase()
          .replace(/[^\p{L}\p{N}\s]/gu, ' ')
          .split(/\s+/)
          .filter((w) => w.length > 3)
          .slice(0, 6);

        const rects: Array<{ left: number; top: number; width: number; height: number }> = [];
        for (const item of textContent.items as Array<{ str?: string; transform?: number[]; width?: number; height?: number }>) {
          const s = (item.str || '').toLowerCase();
          if (!s.trim() || !item.transform) continue;
          if (words.some((w) => s.includes(w))) {
            const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
            const h = Math.max(12, Math.abs(item.height || 10) * zoom);
            const w = Math.max(24, (item.width || 40) * zoom);
            rects.push({
              left: tx[4],
              top: tx[5] - h,
              width: w,
              height: h + 3,
            });
          }
        }
        if (!cancelled) {
          setHighlightRects(rects.slice(0, 24));
        }
      }
    }).catch(() => {
      if (!cancelled) setPdfRenderNote('Unable to draw this PDF page.');
    });

    return () => {
      cancelled = true;
    };
  }, [pdfDoc, pageNum, zoom, tab, focus?.quote, focus?.pageNumber]);

  const activePage = detail?.pages.find((p) => p.pageNumber === pageNum) || detail?.pages[0];

  const handleSaveCorrection = async () => {
    if (!detail || !activePage) return;
    setSavingEdit(true);
    try {
      const res = await apiFetch<{ page: SourcePage; source: SourceRecord }>(
        `/api/cases/${caseId}/sources/${detail.source.id}/pages/${activePage.pageNumber}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ cleanedText: editingText }),
        }
      );
      setDetail({
        ...detail,
        source: res.source,
        pages: detail.pages.map((p) => (p.pageNumber === res.page.pageNumber ? res.page : p)),
      });
      setIsEditing(false);
      onSourceUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save correction.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleReprocess = async () => {
    if (!detail) return;
    setReprocessing(true);
    try {
      await apiFetch(`/api/cases/${caseId}/sources/${detail.source.id}/reprocess`, {
        method: 'POST',
      });
      const fresh = await apiFetch<SourceDetailPayload>(`/api/cases/${caseId}/sources/${detail.source.id}`);
      setDetail(fresh);
      onSourceUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reprocessing failed.');
    } finally {
      setReprocessing(false);
    }
  };

  const renderHighlightedText = (text: string) => {
    const q = focus?.quote?.trim();
    if (!q || q.length < 6) return <span className="whitespace-pre-wrap">{text}</span>;
    const idx = text.toLowerCase().indexOf(q.toLowerCase());
    if (idx === -1) return <span className="whitespace-pre-wrap">{text}</span>;
    return (
      <span className="whitespace-pre-wrap">
        {text.slice(0, idx)}
        <mark className="bg-[#f4e7be] text-[#16201b] rounded px-0.5 py-0.5">
          {text.slice(idx, idx + q.length)}
        </mark>
        {text.slice(idx + q.length)}
      </span>
    );
  };

  return (
    <aside
      aria-label="Source Viewer"
      className="w-full xl:w-[440px] shrink-0 border-l border-[#dfe5df] bg-white flex flex-col h-full"
    >
      {/* Header */}
      <div className="h-14 px-4 border-b border-[#dfe5df] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[#123524] truncate">
            {detail?.source.title || 'Source Viewer'}
          </div>
          {detail && (
            <div className="text-[11px] text-[#66756d] truncate tabular-nums">
              {detail.source.docType.replace('_', ' ')} · v{detail.source.currentVersion} · {detail.source.pageCount}p
            </div>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {detail && (
            <button
              type="button"
              onClick={handleReprocess}
              disabled={reprocessing}
              title="Reprocess source"
              aria-label="Reprocess source"
              className="p-1.5 rounded-md text-[#48584f] hover:bg-[#f2f6f3] hover:text-[#123524]"
            >
              <RefreshCw className={`w-4 h-4 ${reprocessing ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close source viewer"
            className="p-1.5 rounded-md text-[#48584f] hover:bg-[#f2f6f3] hover:text-[#123524]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {!focus ? (
        <div className="flex-1 flex items-center justify-center p-8 text-center">
          <div className="max-w-xs space-y-2">
            <div className="font-display text-lg text-[#123524]">Inspect any cited passage</div>
            <p className="text-xs text-[#66756d] leading-relaxed">
              Click a citation marker in a research answer or open a document from the Knowledge Base to view the original PDF page, cleaned text, scan flags, and version history.
            </p>
          </div>
        </div>
      ) : loading ? (
        <div className="p-6 space-y-3">
          <div className="h-4 w-2/3 bg-[#eef2ed] rounded animate-pulse" />
          <div className="h-64 w-full bg-[#eef2ed] rounded animate-pulse" />
        </div>
      ) : error ? (
        <div className="p-5 text-xs text-red-800 bg-red-50 border-b border-red-200">{error}</div>
      ) : detail ? (
        <>
          {/* Citation focus note */}
          {focus.quote && (
            <div className="px-4 py-2.5 bg-[#faf6ec] border-b border-[#e8dcc0] text-[11px] text-[#5d4a1e] shrink-0">
              <div className="font-medium flex items-center justify-between gap-2">
                <span>
                  Supporting quote · p.{focus.pageNumber}
                  {focus.clauseLabel ? ` · ${focus.clauseLabel}` : ''}
                </span>
                {focus.precisionLevel === 'page_level' && (
                  <span className="text-[#876b2c]">Page-level match</span>
                )}
                {focus.precisionLevel === 'timestamp' && focus.timestampStartSec !== undefined && (
                  <span className="font-mono tabular-nums">
                    {Math.floor(focus.timestampStartSec / 60)}:
                    {String(Math.floor(focus.timestampStartSec % 60)).padStart(2, '0')}
                  </span>
                )}
              </div>
              {focus.sourceUrl && (
                <a
                  href={focus.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 mt-1 text-[#164430] underline underline-offset-2"
                >
                  Open original web URL <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}

          {/* Unsigned / warning banner */}
          {detail.source.signatureStatus === 'unsigned' && (
            <div className="px-4 py-2 bg-[#fff8eb] border-b border-[#f0d8a8] text-[11px] text-[#7a500c] flex items-center gap-2 shrink-0">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>Unsigned or draft execution block detected. Do not assume this document is executed.</span>
            </div>
          )}

          {/* Tabs */}
          <div className="flex items-center gap-1 px-3 py-2 border-b border-[#dfe5df] bg-[#fafbf9] shrink-0">
            {detail.source.mimeType === 'application/pdf' && (
              <button
                type="button"
                onClick={() => setTab('original')}
                className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap ${
                  tab === 'original' ? 'bg-[#164430] text-white font-medium' : 'text-[#48584f] hover:bg-[#e5eee8]'
                }`}
              >
                Original PDF
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab('cleaned')}
              className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap ${
                tab === 'cleaned' ? 'bg-[#164430] text-white font-medium' : 'text-[#48584f] hover:bg-[#e5eee8]'
              }`}
            >
              Cleaned Text
            </button>
            <button
              type="button"
              onClick={() => setTab('raw')}
              className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap ${
                tab === 'raw' ? 'bg-[#164430] text-white font-medium' : 'text-[#48584f] hover:bg-[#e5eee8]'
              }`}
            >
              Raw OCR & Flags
            </button>
            <button
              type="button"
              onClick={() => setTab('versions')}
              className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap ${
                tab === 'versions' ? 'bg-[#164430] text-white font-medium' : 'text-[#48584f] hover:bg-[#e5eee8]'
              }`}
            >
              Versions ({detail.versions.length})
            </button>
          </div>

          {/* Page nav bar */}
          {detail.pages.length > 1 && tab !== 'versions' && (
            <div className="px-4 py-1.5 border-b border-[#dfe5df] flex items-center justify-between text-xs text-[#48584f] shrink-0">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={pageNum <= 1}
                  onClick={() => setPageNum((p) => Math.max(1, p - 1))}
                  className="p-1 rounded hover:bg-[#eef2ed] disabled:opacity-35"
                  aria-label="Previous page"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="tabular-nums font-mono text-[11px]">
                  Page {pageNum} / {detail.pages.length}
                </span>
                <button
                  type="button"
                  disabled={pageNum >= detail.pages.length}
                  onClick={() => setPageNum((p) => Math.min(detail.pages.length, p + 1))}
                  className="p-1 rounded hover:bg-[#eef2ed] disabled:opacity-35"
                  aria-label="Next page"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              {tab === 'original' && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.7, Number((z - 0.15).toFixed(2))))}
                    className="p-1 rounded hover:bg-[#eef2ed]"
                    aria-label="Zoom out"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <span className="text-[11px] font-mono tabular-nums">{Math.round(zoom * 100)}%</span>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))}
                    className="p-1 rounded hover:bg-[#eef2ed]"
                    aria-label="Zoom in"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-4 caseleaf-scroll">
            {tab === 'original' && (
              <div className="space-y-3">
                {pdfRenderNote && (
                  <div className="text-xs text-[#7a500c] bg-[#fff8eb] border border-[#f0d8a8] rounded-md p-2.5">
                    {pdfRenderNote}
                  </div>
                )}
                {highlightRects.length === 0 && focus.quote && (
                  <div className="text-[11px] text-[#66756d]">
                    Exact coordinate highlighting is unavailable for this passage; showing page {pageNum}. Use Cleaned Text to inspect the matched quote.
                  </div>
                )}
                <div className="relative inline-block border border-[#dfe5df] rounded shadow-sm overflow-hidden bg-white">
                  <canvas ref={canvasRef} className="block max-w-full h-auto" />
                  {highlightRects.map((r, idx) => (
                    <div
                      key={idx}
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        left: r.left,
                        top: r.top,
                        width: r.width,
                        height: r.height,
                      }}
                      className="bg-[#e8c660]/40 border border-[#b59449]/60 pointer-events-none rounded-[2px]"
                    />
                  ))}
                </div>
              </div>
            )}

            {tab === 'cleaned' && activePage && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[#66756d]">
                    Method: {activePage.ocrMethod.replace('_', ' ')} · Quality{' '}
                    <span className="font-mono tabular-nums">{Math.round(activePage.qualityScore * 100)}%</span>
                  </span>
                  {!isEditing ? (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingText(activePage.cleanedText);
                        setIsEditing(true);
                      }}
                      className="text-xs font-medium text-[#164430] hover:underline"
                    >
                      Correct text
                    </button>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setIsEditing(false)}
                        className="text-xs text-[#66756d] hover:text-[#16201b]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={savingEdit}
                        onClick={handleSaveCorrection}
                        className="inline-flex items-center gap-1 text-xs font-medium text-white bg-[#164430] px-2.5 py-1 rounded-md hover:bg-[#123524]"
                      >
                        <Save className="w-3 h-3" /> Save & Re-index
                      </button>
                    </div>
                  )}
                </div>

                {isEditing ? (
                  <textarea
                    value={editingText}
                    onChange={(e) => setEditingText(e.target.value)}
                    rows={16}
                    className="w-full rounded-lg border border-[#c8d2c9] p-3 text-xs leading-relaxed font-mono focus:border-[#164430] focus:outline-none"
                  />
                ) : (
                  <div className="rounded-lg border border-[#dfe5df] bg-[#fafbf9] p-3.5 text-xs leading-relaxed text-[#1c2721]">
                    {renderHighlightedText(activePage.cleanedText)}
                  </div>
                )}

                {activePage.flaggedItems.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-[#dfe5df]">
                    <div className="text-[11px] font-semibold text-[#7a500c]">Review Flags</div>
                    {activePage.flaggedItems.map((f, i) => (
                      <div key={i} className="text-[11px] text-[#5d4a1e] bg-[#faf6ec] border border-[#e8dcc0] rounded-md px-2.5 py-1.5">
                        <span className="font-medium">{f.text}:</span> {f.note}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'raw' && activePage && (
              <div className="space-y-4">
                {activePage.suppressedItems.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-[#123524]">
                      Suppressed watermarks, repeated headers & scan noise
                    </div>
                    <ul className="space-y-1 text-[11px] text-[#48584f]">
                      {activePage.suppressedItems.map((item, i) => (
                        <li key={i} className="flex items-start gap-1.5">
                          <Check className="w-3.5 h-3.5 text-[#1f5a3f] shrink-0 mt-0.5" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div>
                  <div className="text-[11px] font-semibold text-[#123524] mb-1.5">Raw extracted page text</div>
                  <pre className="whitespace-pre-wrap text-[11px] font-mono leading-relaxed bg-[#f4f6f3] border border-[#dfe5df] rounded-lg p-3 text-[#2f3d35]">
                    {activePage.rawText || '(No text extracted on this page.)'}
                  </pre>
                </div>
              </div>
            )}

            {tab === 'versions' && (
              <div className="space-y-3">
                {detail.versions.map((v) => (
                  <div key={v.id} className="rounded-lg border border-[#dfe5df] p-3 space-y-1">
                    <div className="flex items-center justify-between text-xs font-semibold text-[#123524]">
                      <span>Version {v.versionNumber}</span>
                      <span className="font-mono text-[11px] font-normal text-[#66756d] tabular-nums">
                        {new Date(v.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#48584f]">{v.changeSummary}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      ) : null}
    </aside>
  );
}
