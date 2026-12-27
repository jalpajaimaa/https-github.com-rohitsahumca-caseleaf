import React, { useEffect, useState } from 'react';
import { FileDown, Plus, Trash2 } from 'lucide-react';
import type { CaseRecord, ResearchMode, ResearchTemplate, SavedAnswer } from '../types/caseleaf.ts';
import { apiFetch, downloadExportFile } from '../lib/api.ts';

interface ReportsViewProps {
  activeCase: CaseRecord | null;
}

export function ReportsView({ activeCase }: ReportsViewProps) {
  const [templates, setTemplates] = useState<ResearchTemplate[]>([]);
  const [saved, setSaved] = useState<SavedAnswer[]>([]);
  const [name, setName] = useState('');
  const [mode, setMode] = useState<ResearchMode>('custom');
  const [promptBody, setPromptBody] = useState('');
  const [memoTitle, setMemoTitle] = useState('Case Research Memorandum');
  const [memoBody, setMemoBody] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const load = async () => {
    if (!activeCase) return;
    const [tRes, sRes] = await Promise.all([
      apiFetch<{ templates: ResearchTemplate[] }>(`/api/cases/${activeCase.id}/templates`),
      apiFetch<{ savedAnswers: SavedAnswer[] }>(`/api/cases/${activeCase.id}/saved`),
    ]);
    setTemplates(tRes.templates || []);
    setSaved(sRes.savedAnswers || []);
  };

  useEffect(() => {
    void load();
  }, [activeCase?.id]);

  if (!activeCase) {
    return <div className="p-8 text-sm text-[#48584f]">Select a matter to manage templates and export reports.</div>;
  }

  const handleAddTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch(`/api/cases/${activeCase.id}/templates`, {
      method: 'POST',
      body: JSON.stringify({ name, mode, promptBody }),
    });
    setName('');
    setPromptBody('');
    setStatusMsg('Template saved and available in Research Chat.');
    void load();
  };

  const handleDeleteTemplate = async (id: string) => {
    await apiFetch(`/api/cases/${activeCase.id}/templates/${id}`, { method: 'DELETE' });
    void load();
  };

  const handleExportCustom = async (format: 'pdf' | 'docx') => {
    if (!memoBody.trim()) return;
    const allCitations = saved.flatMap((s) => s.citations || []);
    await downloadExportFile(activeCase.id, {
      format,
      title: memoTitle,
      contentMarkdown: memoBody,
      citations: allCitations.slice(0, 20),
      gaps: [],
      contraryNotes: [],
    });
  };

  const compileSavedIntoDraft = () => {
    const compiled = saved
      .map((s, idx) => `### ${idx + 1}. ${s.title}\n\n${s.contentMarkdown}`)
      .join('\n\n');
    setMemoBody(compiled);
    setStatusMsg(`Loaded ${saved.length} saved answer(s) into the memorandum draft.`);
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 sm:p-8 caseleaf-scroll">
      <div className="max-w-5xl mx-auto space-y-8">
        <div>
          <h1 className="font-display text-3xl font-semibold text-[#123524]">Reports &amp; Templates</h1>
          <p className="text-sm text-[#48584f] mt-1">
            Build reusable legal research templates and export clean PDF or DOCX memoranda with verified references.
          </p>
        </div>

        {statusMsg && (
          <div className="rounded-lg border border-[#c7dccd] bg-[#f2f6f3] px-4 py-2.5 text-xs text-[#164430]">
            {statusMsg}
          </div>
        )}

        {/* Export Memorandum Builder */}
        <section className="rounded-xl border border-[#dfe5df] bg-white p-5 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h2 className="font-display text-xl font-semibold text-[#123524]">Export Research Memorandum</h2>
            <button
              type="button"
              disabled={saved.length === 0}
              onClick={compileSavedIntoDraft}
              className="text-xs font-medium text-[#164430] hover:underline disabled:opacity-40"
            >
              Compile {saved.length} saved answer(s)
            </button>
          </div>
          <input
            type="text"
            value={memoTitle}
            onChange={(e) => setMemoTitle(e.target.value)}
            placeholder="Memorandum title"
            className="w-full rounded-lg border border-[#c8d2c9] px-3 py-2 text-sm font-medium focus:border-[#164430] focus:outline-none"
          />
          <textarea
            rows={8}
            value={memoBody}
            onChange={(e) => setMemoBody(e.target.value)}
            placeholder="Draft or compile verified findings to export as a formatted PDF or DOCX brief with references…"
            className="w-full rounded-lg border border-[#c8d2c9] p-3 text-xs leading-relaxed focus:border-[#164430] focus:outline-none"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={!memoBody.trim()}
              onClick={() => void handleExportCustom('pdf')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#c8d2c9] bg-white hover:bg-[#f2f6f3] px-4 py-2 text-xs font-medium text-[#123524] disabled:opacity-40"
            >
              <FileDown className="w-4 h-4" /> Export PDF
            </button>
            <button
              type="button"
              disabled={!memoBody.trim()}
              onClick={() => void handleExportCustom('docx')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#164430] hover:bg-[#123524] px-4 py-2 text-xs font-medium text-white disabled:opacity-40"
            >
              <FileDown className="w-4 h-4" /> Export DOCX
            </button>
          </div>
        </section>

        {/* Custom Templates */}
        <section className="space-y-4">
          <h2 className="font-display text-xl font-semibold text-[#123524]">Custom Research Templates</h2>
          <form onSubmit={handleAddTemplate} className="rounded-xl border border-[#dfe5df] bg-white p-5 space-y-3">
            <div className="grid sm:grid-cols-3 gap-3">
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Template name (e.g., Written Statement Audit)"
                className="sm:col-span-2 rounded-lg border border-[#c8d2c9] px-3 py-2 text-xs focus:border-[#164430] focus:outline-none"
              />
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as ResearchMode)}
                className="rounded-lg border border-[#c8d2c9] px-3 py-2 text-xs bg-white focus:border-[#164430] focus:outline-none"
              >
                <option value="custom">Custom</option>
                <option value="agreement_review">Agreement Review</option>
                <option value="legal_risks">Legal Risks</option>
                <option value="student_explanation">Student Guide</option>
                <option value="opposing_arguments">Opposing View</option>
              </select>
            </div>
            <textarea
              required
              rows={3}
              value={promptBody}
              onChange={(e) => setPromptBody(e.target.value)}
              placeholder="Specify exact output structure, columns, or checklist items…"
              className="w-full rounded-lg border border-[#c8d2c9] p-3 text-xs focus:border-[#164430] focus:outline-none"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#164430] hover:bg-[#123524] text-white px-4 py-2 text-xs font-medium"
              >
                <Plus className="w-4 h-4" /> Save Template
              </button>
            </div>
          </form>

          <div className="grid md:grid-cols-2 gap-3">
            {templates.map((t) => (
              <div key={t.id} className="rounded-xl border border-[#dfe5df] bg-white p-4 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-semibold text-sm text-[#123524]">{t.name}</div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteTemplate(t.id)}
                    aria-label={`Delete ${t.name}`}
                    className="p-1 rounded hover:bg-red-50 text-[#66756d] hover:text-red-700"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="text-[11px] text-[#66756d] capitalize">{t.mode.replace('_', ' ')}</div>
                <p className="text-xs text-[#48584f] leading-relaxed">{t.promptBody}</p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
