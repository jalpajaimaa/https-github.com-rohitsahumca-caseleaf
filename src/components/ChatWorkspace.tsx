import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  ArrowUp,
  Bookmark,
  Check,
  Copy,
  Edit3,
  FileDown,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  ActiveCitationFocus,
  CaseRecord,
  ResearchLanguage,
  ResearchMessage,
  ResearchMode,
  ResearchTemplate,
  ResearchThread,
  SourceRecord,
  VerifiedCitation,
} from '../types/caseleaf.ts';
import { ApiError, apiFetch, downloadExportFile } from '../lib/api.ts';

interface ChatWorkspaceProps {
  activeCase: CaseRecord | null;
  sources: SourceRecord[];
  thread: ResearchThread | null;
  messages: ResearchMessage[];
  suggestedQuestions: string[];
  geminiConfigured: boolean;
  defaultLanguage: ResearchLanguage;
  onThreadUpdated: (thread: ResearchThread, newMessages: ResearchMessage[]) => void;
  onDeleteMessage: (messageId: string) => void;
  onToggleSourceSelected: (sourceId: string, selected: boolean) => void;
  onInspectCitation: (focus: ActiveCitationFocus) => void;
  onOpenKnowledgeBase: () => void;
  onLoadSampleCase: () => void;
  onSavedNotice: (msg: string) => void;
}

const MODES: Array<{ id: ResearchMode; label: string }> = [
  { id: 'research', label: 'Research' },
  { id: 'agreement_review', label: 'Agreement Review' },
  { id: 'legal_risks', label: 'Legal Risks' },
  { id: 'student_explanation', label: 'Student Guide' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'opposing_arguments', label: 'Opposing View' },
  { id: 'summary', label: 'Full Summary' },
];

export function ChatWorkspace({
  activeCase,
  sources,
  thread,
  messages,
  suggestedQuestions,
  geminiConfigured,
  defaultLanguage,
  onThreadUpdated,
  onDeleteMessage,
  onToggleSourceSelected,
  onInspectCitation,
  onOpenKnowledgeBase,
  onLoadSampleCase,
  onSavedNotice,
}: ChatWorkspaceProps) {
  const [question, setQuestion] = useState('');
  const [mode, setMode] = useState<ResearchMode>(thread?.mode || 'research');
  const [language, setLanguage] = useState<ResearchLanguage>(thread?.language || defaultLanguage);
  const [sending, setSending] = useState(false);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [templates, setTemplates] = useState<ResearchTemplate[]>([]);
  const [activeTemplateId, setActiveTemplateId] = useState('');
  const [errorBanner, setErrorBanner] = useState('');
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  useEffect(() => {
    if (!activeCase) return;
    apiFetch<{ templates: ResearchTemplate[] }>(`/api/cases/${activeCase.id}/templates`)
      .then((res) => setTemplates(res.templates || []))
      .catch(() => setTemplates([]));
  }, [activeCase?.id]);

  const approvedReadySources = sources.filter(
    (s) => (s.status === 'ready' || s.status === 'ocr_review') && s.approvalStatus === 'approved'
  );
  const selectedSources = approvedReadySources.filter((s) => s.selectedForChat);

  const sendQuestion = async (
    textToSend: string,
    enginePreference: 'gemini' | 'local_search' = 'gemini'
  ) => {
    if (!activeCase || !textToSend.trim() || sending) return;
    setErrorBanner('');
    setSending(true);
    const activeTpl = templates.find((t) => t.id === activeTemplateId);

    try {
      const res = await apiFetch<{
        thread: ResearchThread;
        userMessage: ResearchMessage;
        assistantMessage: ResearchMessage;
      }>(`/api/cases/${activeCase.id}/chat`, {
        method: 'POST',
        body: JSON.stringify({
          threadId: thread?.id,
          question: textToSend.trim(),
          mode: activeTpl ? activeTpl.mode : mode,
          language,
          selectedSourceIds: selectedSources.map((s) => s.id),
          customInstruction: activeTpl?.promptBody,
          enginePreference,
        }),
      });
      onThreadUpdated(res.thread, [...messages, res.userMessage, res.assistantMessage]);
      setQuestion('');
      setEditingMsgId(null);
    } catch (err) {
      if (err instanceof ApiError && err.data?.assistantMessage && err.data?.thread) {
        onThreadUpdated(err.data.thread as ResearchThread, [
          ...messages,
          err.data.userMessage as ResearchMessage,
          err.data.assistantMessage as ResearchMessage,
        ]);
        setErrorBanner(err.message);
      } else {
        setErrorBanner(err instanceof Error ? err.message : 'Unable to send research query.');
      }
    } finally {
      setSending(false);
    }
  };

  const handleSaveAnswer = async (msg: ResearchMessage) => {
    if (!activeCase) return;
    try {
      await apiFetch(`/api/cases/${activeCase.id}/saved`, {
        method: 'POST',
        body: JSON.stringify({
          title: msg.contentMarkdown.replace(/[#*`]/g, '').slice(0, 72) || 'Saved research answer',
          contentMarkdown: msg.contentMarkdown,
          citations: msg.citations,
          messageId: msg.id,
          tags: [msg.mode, msg.language],
        }),
      });
      onSavedNotice('Answer saved to Saved Answers.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not save answer.');
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      setErrorBanner('Copy permission unavailable in browser.');
    }
  };

  const handleExportMsg = async (msg: ResearchMessage, format: 'pdf' | 'docx') => {
    if (!activeCase) return;
    try {
      await downloadExportFile(activeCase.id, {
        format,
        title: thread?.title || `${activeCase.title} Research Memo`,
        contentMarkdown: msg.contentMarkdown,
        citations: msg.citations,
        gaps: msg.gaps,
        contraryNotes: msg.contraryNotes,
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const openCitation = (c: VerifiedCitation) => {
    onInspectCitation({
      sourceId: c.sourceId,
      pageNumber: c.pageNumber,
      quote: c.quote,
      clauseLabel: c.clauseLabel,
      charStart: c.charStart,
      charEnd: c.charEnd,
      precisionLevel: c.precisionLevel,
      timestampStartSec: c.timestampStartSec,
      sourceUrl: c.sourceUrl,
      highlightBox: c.highlightBox,
    });
  };

  if (!activeCase) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <div className="max-w-md text-center space-y-4">
          <h1 className="font-display text-3xl font-semibold text-[#123524]">
            Start your first legal matter
          </h1>
          <p className="text-sm text-[#48584f] leading-relaxed">
            Create a case in Cases &amp; Matters or load the fictional Indian commercial arbitration sample case with contradictory invoices, an unsigned addendum, and noisy scans.
          </p>
          <button
            type="button"
            onClick={onLoadSampleCase}
            className="inline-flex items-center justify-center rounded-lg bg-[#164430] hover:bg-[#123524] text-white px-5 py-2.5 text-sm font-medium transition-colors"
          >
            Load Sample Case
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full">
      {/* Compact Selected Sources Bar */}
      <div className="px-4 sm:px-6 py-2.5 border-b border-[#dfe5df] bg-white shrink-0">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-2 text-xs text-[#48584f] min-w-0">
            <span className="font-medium text-[#123524] shrink-0">Selected sources:</span>
            {approvedReadySources.length === 0 ? (
              <button
                type="button"
                onClick={onOpenKnowledgeBase}
                className="text-[#164430] underline underline-offset-2 hover:text-[#123524]"
              >
                Upload documents to begin
              </button>
            ) : (
              <div className="flex items-center gap-2 overflow-x-auto max-w-[68ch] pb-0.5">
                {approvedReadySources.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onToggleSourceSelected(s.id, !s.selectedForChat)}
                    className={`px-2 py-0.5 rounded text-[11px] border transition-colors whitespace-nowrap shrink-0 ${
                      s.selectedForChat
                        ? 'bg-[#e5eee8] border-[#bfd3c5] text-[#123524] font-medium'
                        : 'bg-[#fafbf9] border-[#dfe5df] text-[#66756d] hover:text-[#123524]'
                    }`}
                  >
                    {s.selectedForChat ? '✓ ' : ''}
                    {s.title.length > 26 ? `${s.title.slice(0, 26)}…` : s.title}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs text-[#66756d] shrink-0 tabular-nums">
            <span>{selectedSources.length} active</span>
            <span aria-hidden="true">·</span>
            <span>{geminiConfigured ? 'Gemini connected' : 'Gemini unavailable'}</span>
          </div>
        </div>
      </div>

      {/* Gemini Unavailable Notice */}
      {!geminiConfigured && (
        <div className="px-4 sm:px-6 py-2 bg-[#faf6ec] border-b border-[#e8dcc0] text-xs text-[#5d4a1e] flex items-center justify-between gap-3 flex-wrap shrink-0">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#9f7f38] shrink-0" />
            <span>
              Gemini is currently unavailable. Add <code className="font-mono text-[11px]">GEMINI_API_KEY</code> in server secrets for AI synthesis, or run Local Evidence Search directly on your documents.
            </span>
          </div>
          <button
            type="button"
            onClick={() => sendQuestion(question || 'freight liability force majeure', 'local_search')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#164430] hover:underline whitespace-nowrap"
          >
            <Search className="w-3.5 h-3.5" /> Local Evidence Search
          </button>
        </div>
      )}

      {/* Messages Viewport */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 caseleaf-scroll">
        <div className="max-w-3xl mx-auto space-y-6">
          {messages.length === 0 ? (
            <div className="pt-8 space-y-7">
              <div className="space-y-2">
                <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#123524] tracking-tight">
                  {activeCase.title}
                </h1>
                <p className="text-sm text-[#48584f] max-w-2xl leading-relaxed">
                  {activeCase.jurisdiction}
                  {activeCase.matterNumber ? ` · Matter ${activeCase.matterNumber}` : ''} — Ask in English, Hindi, or Hinglish. Every factual claim is verified against the selected source passages.
                </p>
              </div>

              <div className="space-y-2.5">
                <div className="text-xs font-medium text-[#48584f]">Suggested questions for your selected sources</div>
                <div className="grid sm:grid-cols-2 gap-2.5">
                  {suggestedQuestions.map((q, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => sendQuestion(q, geminiConfigured ? 'gemini' : 'local_search')}
                      className="text-left rounded-lg border border-[#dfe5df] hover:border-[#164430] bg-white p-3.5 text-xs leading-relaxed text-[#1f2d25] transition-colors"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={
                  msg.role === 'user'
                    ? 'flex justify-end'
                    : 'bg-white border border-[#dfe5df] rounded-xl p-5 space-y-4'
                }
              >
                {msg.role === 'user' ? (
                  <div className="max-w-[85%] space-y-1.5">
                    <div className="rounded-xl bg-[#164430] text-white px-4 py-3 text-sm leading-relaxed">
                      {msg.contentMarkdown}
                    </div>
                    <div className="flex items-center justify-end gap-2 text-[11px] text-[#66756d]">
                      <button
                        type="button"
                        onClick={() => {
                          setQuestion(msg.contentMarkdown);
                          setEditingMsgId(msg.id);
                        }}
                        className="inline-flex items-center gap-1 hover:text-[#123524]"
                      >
                        <Edit3 className="w-3 h-3" /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => sendQuestion(msg.contentMarkdown, geminiConfigured ? 'gemini' : 'local_search')}
                        className="inline-flex items-center gap-1 hover:text-[#123524]"
                      >
                        <RotateCcw className="w-3 h-3" /> Retry
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteMessage(msg.id)}
                        className="inline-flex items-center gap-1 hover:text-red-700"
                      >
                        <Trash2 className="w-3 h-3" /> Delete
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Header metadata (zero pills — clean unboxed text) */}
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#edf1ec] text-[11px] text-[#66756d] flex-wrap">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-[#123524]">
                          {msg.engine === 'local_search'
                            ? 'Local Evidence Search'
                            : msg.engine === 'error'
                            ? 'Model Unavailable'
                            : 'Caseleaf Research'}
                        </span>
                        {msg.modelUsed && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{msg.modelUsed}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>{msg.mode.replace('_', ' ')}</span>
                        {msg.verificationStats && msg.verificationStats.totalClaims > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              {msg.verificationStats.verifiedClaims}/{msg.verificationStats.totalClaims} claims verified
                            </span>
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => handleCopy(msg.id, msg.contentMarkdown)}
                          className="inline-flex items-center gap-1 hover:text-[#123524]"
                        >
                          {copiedId === msg.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          {copiedId === msg.id ? 'Copied' : 'Copy'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveAnswer(msg)}
                          className="inline-flex items-center gap-1 hover:text-[#123524]"
                        >
                          <Bookmark className="w-3.5 h-3.5" /> Save
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportMsg(msg, 'pdf')}
                          className="inline-flex items-center gap-1 hover:text-[#123524]"
                        >
                          <FileDown className="w-3.5 h-3.5" /> PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportMsg(msg, 'docx')}
                          className="inline-flex items-center gap-1 hover:text-[#123524]"
                        >
                          <FileDown className="w-3.5 h-3.5" /> DOCX
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteMessage(msg.id)}
                          aria-label="Delete message"
                          className="hover:text-red-700"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Answer Body */}
                    <div className="legal-prose">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.contentMarkdown}</ReactMarkdown>
                    </div>

                    {/* Contrary Evidence */}
                    {msg.contraryNotes.length > 0 && (
                      <div className="rounded-lg border border-[#f0d8a8] bg-[#fffaf0] p-3 text-xs text-[#664611] space-y-1">
                        <div className="font-semibold">Contrary evidence &amp; conflicts noted</div>
                        <ul className="list-disc pl-4 space-y-1">
                          {msg.contraryNotes.map((n, i) => (
                            <li key={i}>{n}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Gaps */}
                    {msg.gaps.length > 0 && (
                      <div className="rounded-lg border border-[#dfe5df] bg-[#f6f8f5] p-3 text-xs text-[#48584f] space-y-1">
                        <div className="font-semibold text-[#123524]">Uncertainties &amp; gaps</div>
                        <ul className="list-disc pl-4 space-y-1">
                          {msg.gaps.map((g, i) => (
                            <li key={i}>{g}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Compact Clickable Verified Citations */}
                    {msg.citations.length > 0 && (
                      <div className="pt-2 border-t border-[#edf1ec] space-y-2">
                        <div className="text-[11px] font-semibold text-[#123524]">
                          Verified citations ({msg.citations.length})
                        </div>
                        <div className="grid sm:grid-cols-2 gap-2">
                          {msg.citations.map((c) => (
                            <button
                              key={`${msg.id}-${c.number}`}
                              type="button"
                              onClick={() => openCitation(c)}
                              className="text-left rounded-lg border border-[#dfe5df] hover:border-[#b59449] bg-[#fafbf9] hover:bg-[#faf6ec] p-2.5 transition-colors space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="font-semibold text-[#164430] truncate">
                                  [{c.number}] {c.sourceTitle}
                                </span>
                                <span className="font-mono text-[#66756d] shrink-0 tabular-nums">
                                  p.{c.pageNumber}
                                </span>
                              </div>
                              <div className="text-[11px] text-[#48584f] line-clamp-2 italic">
                                “{c.quote}”
                              </div>
                              <div className="text-[10px] text-[#66756d]">
                                {c.category.replace('_', ' ')} · v{c.versionNumber}
                                {c.precisionLevel === 'page_level' ? ' · Page-level' : ''}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Follow-up suggestions */}
                    {msg.suggestedQuestions.length > 0 && (
                      <div className="pt-2 flex flex-wrap gap-2">
                        {msg.suggestedQuestions.slice(0, 3).map((sq, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => sendQuestion(sq, geminiConfigured ? 'gemini' : 'local_search')}
                            className="text-[11px] text-[#164430] bg-[#f2f6f3] hover:bg-[#e5eee8] rounded-md px-2.5 py-1 transition-colors text-left"
                          >
                            {sq}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            ))
          )}

          {sending && (
            <div className="bg-white border border-[#dfe5df] rounded-xl p-5 space-y-2.5">
              <div className="h-3.5 w-1/3 bg-[#eef2ed] rounded animate-pulse" />
              <div className="h-3 w-full bg-[#eef2ed] rounded animate-pulse" />
              <div className="h-3 w-5/6 bg-[#eef2ed] rounded animate-pulse" />
              <div className="text-[11px] text-[#66756d] pt-1">
                Searching approved evidence and verifying supporting quotes…
              </div>
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {/* Bottom Composer */}
      <div className="border-t border-[#dfe5df] bg-white px-4 sm:px-6 py-3 shrink-0">
        <div className="max-w-3xl mx-auto space-y-2">
          {errorBanner && (
            <div role="alert" className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-md px-3 py-1.5">
              {errorBanner}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setMode(m.id);
                    setActiveTemplateId('');
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    mode === m.id && !activeTemplateId
                      ? 'bg-[#164430] text-white'
                      : 'text-[#48584f] hover:bg-[#eef2ed]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
              {templates.length > 0 && (
                <select
                  aria-label="Custom template"
                  value={activeTemplateId}
                  onChange={(e) => setActiveTemplateId(e.target.value)}
                  className="ml-1 rounded-md border border-[#c8d2c9] bg-[#fafbf9] px-2 py-1 text-[11px] text-[#123524]"
                >
                  <option value="">Templates…</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <select
              aria-label="Response language"
              value={language}
              onChange={(e) => setLanguage(e.target.value as ResearchLanguage)}
              className="rounded-md border border-[#c8d2c9] bg-[#fafbf9] px-2 py-1 text-[11px] text-[#123524] shrink-0"
            >
              <option value="en">English</option>
              <option value="hi">हिन्दी (Hindi)</option>
              <option value="hinglish">Hinglish</option>
            </select>
          </div>

          <div className="flex items-end gap-2 rounded-xl border border-[#c8d2c9] focus-within:border-[#164430] bg-[#fafbf9] p-2">
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void sendQuestion(question, geminiConfigured ? 'gemini' : 'local_search');
                }
              }}
              rows={2}
              placeholder={
                editingMsgId
                  ? 'Edit your question and resend…'
                  : 'Ask a legal question grounded in your selected sources…'
              }
              className="flex-1 resize-none bg-transparent px-2 py-1 text-sm text-[#16201b] placeholder:text-[#7a8880] focus:outline-none"
            />
            <button
              type="button"
              disabled={sending || !question.trim()}
              onClick={() => sendQuestion(question, 'local_search')}
              title="Run Local Evidence Search without AI"
              className="inline-flex items-center justify-center h-9 px-3 rounded-lg border border-[#c8d2c9] bg-white hover:bg-[#eef2ed] text-[#123524] text-xs font-medium transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Search className="w-3.5 h-3.5 sm:mr-1" />
              <span className="hidden sm:inline">Local Search</span>
            </button>
            <button
              type="button"
              disabled={sending || !question.trim()}
              onClick={() => sendQuestion(question, geminiConfigured ? 'gemini' : 'local_search')}
              aria-label="Send research question"
              className="inline-flex items-center justify-center h-9 w-9 rounded-lg bg-[#164430] hover:bg-[#123524] text-white transition-colors disabled:opacity-40 shrink-0"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
