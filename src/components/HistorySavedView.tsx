import React, { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Copy, FileDown, Search, Trash2 } from 'lucide-react';
import type { CaseRecord, ResearchThread, SavedAnswer } from '../types/caseleaf.ts';
import { apiFetch, downloadExportFile } from '../lib/api.ts';

interface HistorySavedViewProps {
  mode: 'history' | 'saved';
  activeCase: CaseRecord | null;
  onOpenThread: (threadId: string) => void;
}

export function HistorySavedView({ mode, activeCase, onOpenThread }: HistorySavedViewProps) {
  const [query, setQuery] = useState('');
  const [threads, setThreads] = useState<ResearchThread[]>([]);
  const [saved, setSaved] = useState<SavedAnswer[]>([]);
  const [loading, setLoading] = useState(false);

  const loadData = async () => {
    if (!activeCase) return;
    setLoading(true);
    try {
      if (mode === 'history') {
        const res = await apiFetch<{ threads: ResearchThread[] }>(
          `/api/cases/${activeCase.id}/threads${query ? `?q=${encodeURIComponent(query)}` : ''}`
        );
        setThreads(res.threads || []);
      } else {
        const res = await apiFetch<{ savedAnswers: SavedAnswer[] }>(
          `/api/cases/${activeCase.id}/saved`
        );
        setSaved(res.savedAnswers || []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [activeCase?.id, mode, query]);

  if (!activeCase) {
    return (
      <div className="p-8 text-sm text-[#48584f]">Select a matter to view {mode === 'history' ? 'research history' : 'saved answers'}.</div>
    );
  }

  const handleDeleteThread = async (id: string) => {
    await apiFetch(`/api/cases/${activeCase.id}/threads/${id}`, { method: 'DELETE' });
    void loadData();
  };

  const handleDeleteSaved = async (id: string) => {
    await apiFetch(`/api/cases/${activeCase.id}/saved/${id}`, { method: 'DELETE' });
    void loadData();
  };

  const filteredSaved = query.trim()
    ? saved.filter(
        (s) =>
          s.title.toLowerCase().includes(query.toLowerCase()) ||
          s.contentMarkdown.toLowerCase().includes(query.toLowerCase())
      )
    : saved;

  return (
    <div className="flex-1 overflow-y-auto p-6 sm:p-8 caseleaf-scroll">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="font-display text-3xl font-semibold text-[#123524]">
              {mode === 'history' ? 'Research History' : 'Saved Answers'}
            </h1>
            <p className="text-sm text-[#48584f] mt-1">{activeCase.title}</p>
          </div>
          <div className="relative">
            <Search className="w-4 h-4 text-[#66756d] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={mode === 'history' ? 'Search threads…' : 'Search saved notes…'}
              className="pl-9 pr-3 py-2 rounded-lg border border-[#c8d2c9] bg-white text-xs focus:border-[#164430] focus:outline-none w-60"
            />
          </div>
        </div>

        {loading ? (
          <div className="space-y-3">
            <div className="h-20 bg-[#eef2ed] rounded-xl animate-pulse" />
            <div className="h-20 bg-[#eef2ed] rounded-xl animate-pulse" />
          </div>
        ) : mode === 'history' ? (
          threads.length === 0 ? (
            <div className="rounded-xl border border-[#dfe5df] bg-white p-10 text-center text-xs text-[#66756d]">
              No research conversations recorded in this matter yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {threads.map((t) => (
                <div
                  key={t.id}
                  className="rounded-xl border border-[#dfe5df] bg-white p-4 flex items-start justify-between gap-4 hover:border-[#b9c6bb] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onOpenThread(t.id)}
                    className="text-left min-w-0 flex-1 space-y-1"
                  >
                    <div className="font-medium text-sm text-[#123524] truncate">{t.title}</div>
                    {t.lastSnippet && (
                      <div className="text-xs text-[#48584f] line-clamp-2">{t.lastSnippet}</div>
                    )}
                    <div className="text-[11px] text-[#66756d] tabular-nums">
                      {t.mode.replace('_', ' ')} · {t.language.toUpperCase()} · {t.messageCount || 0} messages ·{' '}
                      {new Date(t.updatedAt).toLocaleDateString()}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteThread(t.id)}
                    aria-label="Delete thread"
                    className="p-1.5 rounded hover:bg-red-50 text-[#66756d] hover:text-red-700 shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )
        ) : filteredSaved.length === 0 ? (
          <div className="rounded-xl border border-[#dfe5df] bg-white p-10 text-center text-xs text-[#66756d]">
            No saved answers yet. Click Save on any verified research response in chat.
          </div>
        ) : (
          <div className="space-y-4">
            {filteredSaved.map((item) => (
              <div key={item.id} className="rounded-xl border border-[#dfe5df] bg-white p-5 space-y-3">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="font-display text-lg font-semibold text-[#123524]">{item.title}</h3>
                    <div className="text-[11px] text-[#66756d] tabular-nums">
                      {new Date(item.createdAt).toLocaleDateString()} · {item.citations.length} verified citation(s)
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 text-xs text-[#48584f]">
                    <button
                      type="button"
                      onClick={() => void navigator.clipboard.writeText(item.contentMarkdown)}
                      className="inline-flex items-center gap-1 hover:text-[#123524]"
                    >
                      <Copy className="w-3.5 h-3.5" /> Copy
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void downloadExportFile(activeCase.id, {
                          format: 'pdf',
                          title: item.title,
                          contentMarkdown: item.contentMarkdown,
                          citations: item.citations,
                          gaps: [],
                          contraryNotes: [],
                        })
                      }
                      className="inline-flex items-center gap-1 hover:text-[#123524]"
                    >
                      <FileDown className="w-3.5 h-3.5" /> PDF
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void downloadExportFile(activeCase.id, {
                          format: 'docx',
                          title: item.title,
                          contentMarkdown: item.contentMarkdown,
                          citations: item.citations,
                          gaps: [],
                          contraryNotes: [],
                        })
                      }
                      className="inline-flex items-center gap-1 hover:text-[#123524]"
                    >
                      <FileDown className="w-3.5 h-3.5" /> DOCX
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteSaved(item.id)}
                      aria-label="Delete saved answer"
                      className="hover:text-red-700"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="legal-prose text-xs">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{item.contentMarkdown}</ReactMarkdown>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
