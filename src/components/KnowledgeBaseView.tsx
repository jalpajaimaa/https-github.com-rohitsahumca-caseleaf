import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Eye,
  FilePlus2,
  FolderPlus,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  ActiveCitationFocus,
  CaseRecord,
  CollectionRecord,
  IngestionJob,
  SourceRecord,
} from '../types/caseleaf.ts';
import { apiFetch } from '../lib/api.ts';

interface KnowledgeBaseViewProps {
  activeCase: CaseRecord | null;
  sources: SourceRecord[];
  jobs: IngestionJob[];
  collections: CollectionRecord[];
  onRefresh: () => void;
  onInspectSource: (focus: ActiveCitationFocus) => void;
}

export function KnowledgeBaseView({
  activeCase,
  sources,
  jobs,
  collections,
  onRefresh,
  onInspectSource,
}: KnowledgeBaseViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [showPaste, setShowPaste] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [pasteTags, setPasteTags] = useState('');
  const [newCollection, setNewCollection] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'ready' | 'review' | 'pending'>('all');
  const [searchText, setSearchText] = useState('');

  if (!activeCase) {
    return (
      <div className="p-8 text-sm text-[#48584f]">
        Select or create a matter in Cases &amp; Matters to manage documents.
      </div>
    );
  }

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setErrorMsg('');
    setUploadMsg('');
    const form = new FormData();
    Array.from(fileList).forEach((f) => form.append('files', f));
    try {
      const res = await apiFetch<{
        sources: SourceRecord[];
        errors: Array<{ fileName: string; error: string }>;
      }>(`/api/cases/${activeCase.id}/sources/upload`, { method: 'POST', body: form });
      if (res.errors.length > 0) {
        setErrorMsg(res.errors.map((e) => `${e.fileName}: ${e.error}`).join(' · '));
      }
      if (res.sources.length > 0) {
        setUploadMsg(`Queued ${res.sources.length} document(s) for parsing, scan checks, and indexing.`);
      }
      onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    try {
      await apiFetch(`/api/cases/${activeCase.id}/sources/paste`, {
        method: 'POST',
        body: JSON.stringify({
          title: pasteTitle,
          text: pasteText,
          tags: pasteTags.split(',').map((t) => t.trim()).filter(Boolean),
        }),
      });
      setPasteTitle('');
      setPasteText('');
      setPasteTags('');
      setShowPaste(false);
      setUploadMsg('Pasted text indexed and ready for research.');
      onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save pasted text.');
    }
  };

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCollection.trim()) return;
    await apiFetch(`/api/cases/${activeCase.id}/collections`, {
      method: 'POST',
      body: JSON.stringify({ name: newCollection.trim() }),
    });
    setNewCollection('');
    onRefresh();
  };

  const handleDelete = async (sourceId: string) => {
    await apiFetch(`/api/cases/${activeCase.id}/sources/${sourceId}`, { method: 'DELETE' });
    onRefresh();
  };

  const handleReprocess = async (sourceId: string) => {
    setErrorMsg('');
    await apiFetch(`/api/cases/${activeCase.id}/sources/${sourceId}/reprocess`, { method: 'POST' });
    onRefresh();
  };

  const handleToggleSelect = async (s: SourceRecord) => {
    await apiFetch(`/api/cases/${activeCase.id}/sources/${s.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ selectedForChat: !s.selectedForChat }),
    });
    onRefresh();
  };

  const filteredSources = sources.filter((s) => {
    if (filterStatus === 'ready' && s.status !== 'ready') return false;
    if (filterStatus === 'review' && s.status !== 'ocr_review' && s.signatureStatus !== 'unsigned') return false;
    if (filterStatus === 'pending' && s.approvalStatus !== 'pending' && s.status !== 'processing' && s.status !== 'queued') {
      return false;
    }
    if (searchText.trim()) {
      const q = searchText.toLowerCase();
      return (
        s.title.toLowerCase().includes(q) ||
        s.tags.some((t) => t.toLowerCase().includes(q)) ||
        s.docType.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const activeJobs = jobs.filter((j) => j.status === 'queued' || j.status === 'running' || j.status === 'failed');

  return (
    <div className="flex-1 overflow-y-auto p-6 sm:p-8 caseleaf-scroll">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="font-display text-3xl font-semibold text-[#123524]">Knowledge Base</h1>
            <p className="text-sm text-[#48584f] mt-1">
              {activeCase.title} · Upload agreements, scans, spreadsheets, notes, or recordings (max 25 MB each).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowPaste((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#c8d2c9] bg-white hover:bg-[#f2f6f3] px-3.5 py-2 text-xs font-medium text-[#123524]"
            >
              <FilePlus2 className="w-4 h-4" /> Paste Text
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#164430] hover:bg-[#123524] px-3.5 py-2 text-xs font-medium text-white"
            >
              <Upload className="w-4 h-4" /> Upload Files
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              accept=".pdf,.docx,.txt,.md,.csv,.xlsx,.xls,.png,.jpg,.jpeg,.webp,.mp3,.wav,.webm,.m4a,.mp4"
              onChange={(e) => void handleUploadFiles(e.target.files)}
            />
          </div>
        </div>

        {/* Drag and Drop Zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            void handleUploadFiles(e.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
          }}
          className={`rounded-xl border border-dashed p-6 text-center cursor-pointer transition-colors ${
            dragActive
              ? 'border-[#164430] bg-[#e5eee8]'
              : 'border-[#c8d2c9] bg-white hover:border-[#164430] hover:bg-[#f8faf7]'
          }`}
        >
          <div className="text-sm font-medium text-[#123524]">
            {uploading ? 'Uploading and starting ingestion…' : 'Drag and drop legal files here, or click to browse'}
          </div>
          <div className="text-xs text-[#66756d] mt-1">
            PDF, scanned PDF, DOCX, TXT, Markdown, CSV/XLSX, PNG/JPG/WebP, MP3/WAV/MP4 · Private isolated storage
          </div>
        </div>

        {errorMsg && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
            {errorMsg}
          </div>
        )}
        {uploadMsg && (
          <div className="rounded-lg border border-[#c7dccd] bg-[#f2f6f3] px-4 py-2.5 text-xs text-[#164430]">
            {uploadMsg}
          </div>
        )}

        {/* Paste Text Form */}
        {showPaste && (
          <form onSubmit={handlePasteSubmit} className="rounded-xl border border-[#dfe5df] bg-white p-5 space-y-3">
            <div className="text-sm font-semibold text-[#123524]">Add pasted legal text or note</div>
            <div className="grid sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={pasteTitle}
                onChange={(e) => setPasteTitle(e.target.value)}
                placeholder="Document title"
                className="rounded-lg border border-[#c8d2c9] px-3 py-2 text-xs focus:border-[#164430] focus:outline-none"
              />
              <input
                type="text"
                value={pasteTags}
                onChange={(e) => setPasteTags(e.target.value)}
                placeholder="Tags (comma-separated, optional)"
                className="rounded-lg border border-[#c8d2c9] px-3 py-2 text-xs focus:border-[#164430] focus:outline-none"
              />
            </div>
            <textarea
              required
              rows={6}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="Paste clause excerpt, statute text, email notice, or hearing notes…"
              className="w-full rounded-lg border border-[#c8d2c9] p-3 text-xs leading-relaxed focus:border-[#164430] focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPaste(false)}
                className="px-3 py-1.5 text-xs text-[#48584f]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-[#164430] text-white text-xs font-medium hover:bg-[#123524]"
              >
                Save &amp; Index
              </button>
            </div>
          </form>
        )}

        {/* Active Ingestion Jobs */}
        {activeJobs.length > 0 && (
          <div className="rounded-xl border border-[#dfe5df] bg-white p-4 space-y-2.5">
            <div className="text-xs font-semibold text-[#123524]">Ingestion jobs</div>
            {activeJobs.map((j) => (
              <div key={j.id} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#16201b] truncate">{j.sourceTitle}</span>
                  <span className="text-[#48584f] font-mono text-[11px] tabular-nums">
                    {j.stage} · {j.progressPct}%
                  </span>
                </div>
                <div className="h-1.5 w-full bg-[#edf1ec] rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all ${j.status === 'failed' ? 'bg-red-600' : 'bg-[#164430]'}`}
                    style={{ width: `${Math.max(5, j.progressPct)}%` }}
                  />
                </div>
                {j.lastError && <div className="text-[11px] text-red-700">{j.lastError}</div>}
              </div>
            ))}
          </div>
        )}

        {/* Filter Toolbar & Collections */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-1 p-1 bg-[#eef2ed] rounded-lg">
            {(
              [
                { id: 'all', label: `All (${sources.length})` },
                { id: 'ready', label: 'Ready' },
                { id: 'review', label: 'Needs Review' },
                { id: 'pending', label: 'Pending' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setFilterStatus(t.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  filterStatus === t.id ? 'bg-white text-[#123524] shadow-sm' : 'text-[#48584f] hover:text-[#123524]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <input
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Filter sources or tags…"
              className="rounded-lg border border-[#c8d2c9] bg-white px-3 py-1.5 text-xs focus:border-[#164430] focus:outline-none"
            />
            <form onSubmit={handleCreateCollection} className="hidden sm:flex items-center gap-1.5">
              <input
                type="text"
                value={newCollection}
                onChange={(e) => setNewCollection(e.target.value)}
                placeholder="New collection"
                className="w-32 rounded-lg border border-[#c8d2c9] bg-white px-2.5 py-1.5 text-xs focus:border-[#164430] focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Create collection"
                className="p-1.5 rounded-lg border border-[#c8d2c9] bg-white hover:bg-[#f2f6f3] text-[#123524]"
              >
                <FolderPlus className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>

        {collections.length > 0 && (
          <div className="text-xs text-[#66756d]">
            Collections: {collections.map((c) => c.name).join(' · ')}
          </div>
        )}

        {/* Sources Table */}
        <div className="rounded-xl border border-[#dfe5df] bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#dfe5df] bg-[#f4f6f3] text-[#35463c]">
                <th className="py-2.5 px-3 w-10">Chat</th>
                <th className="py-2.5 px-3 font-semibold">Document</th>
                <th className="py-2.5 px-3 font-semibold">Classification</th>
                <th className="py-2.5 px-3 font-semibold">Pages</th>
                <th className="py-2.5 px-3 font-semibold">Index Status</th>
                <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredSources.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-[#66756d]">
                    No sources match this filter. Upload a document or paste legal text above.
                  </td>
                </tr>
              ) : (
                filteredSources.map((s) => (
                  <tr key={s.id} className="border-b border-[#edf1ec] hover:bg-[#fafbf9]">
                    <td className="py-3 px-3">
                      <input
                        type="checkbox"
                        checked={s.selectedForChat}
                        onChange={() => void handleToggleSelect(s)}
                        aria-label={`Select ${s.title} for chat`}
                        className="accent-[#164430] w-4 h-4"
                      />
                    </td>
                    <td className="py-3 px-3 max-w-xs">
                      <button
                        type="button"
                        onClick={() => onInspectSource({ sourceId: s.id, pageNumber: 1 })}
                        className="font-medium text-[#123524] hover:underline text-left block truncate max-w-[30ch]"
                      >
                        {s.title}
                      </button>
                      <div className="text-[11px] text-[#66756d] truncate">
                        v{s.currentVersion}
                        {s.docDate ? ` · ${s.docDate}` : ''}
                        {s.tags.length ? ` · ${s.tags.slice(0, 3).join(', ')}` : ''}
                        {s.duplicateOfSourceId ? ' · Duplicate hash detected' : ''}
                      </div>
                      {s.signatureStatus === 'unsigned' && (
                        <div className="inline-flex items-center gap-1 text-[11px] text-[#875810] mt-0.5">
                          <AlertTriangle className="w-3 h-3" /> Unsigned draft
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-[#48584f] capitalize whitespace-nowrap">
                      {s.docType.replace('_', ' ')}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-[#48584f] whitespace-nowrap">
                      {s.pageCount || '—'}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={
                          s.status === 'ready'
                            ? 'text-[#164430] font-medium'
                            : s.status === 'ocr_review'
                            ? 'text-[#875810] font-medium'
                            : s.status === 'failed'
                            ? 'text-red-700 font-medium'
                            : 'text-[#48584f]'
                        }
                      >
                        {s.status === 'ready'
                          ? 'Ready'
                          : s.status === 'ocr_review'
                          ? 'Review scan flags'
                          : s.status === 'failed'
                          ? 'Failed'
                          : s.status === 'processing'
                          ? 'Processing…'
                          : 'Queued'}
                      </span>
                      {s.approvalStatus === 'pending' && (
                        <div className="text-[11px] text-[#875810]">Pending approval</div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onInspectSource({ sourceId: s.id, pageNumber: 1 })}
                          title="Inspect source"
                          aria-label="Inspect source"
                          className="p-1.5 rounded hover:bg-[#e5eee8] text-[#164430]"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleReprocess(s.id)}
                          title="Reprocess"
                          aria-label="Reprocess source"
                          className="p-1.5 rounded hover:bg-[#e5eee8] text-[#48584f]"
                        >
                          <RefreshCw className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(s.id)}
                          title="Delete and purge"
                          aria-label="Delete source"
                          className="p-1.5 rounded hover:bg-red-50 text-red-700"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
