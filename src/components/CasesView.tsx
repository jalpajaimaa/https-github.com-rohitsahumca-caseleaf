import React, { useState } from 'react';
import { Briefcase, FolderOpen, Plus, Trash2 } from 'lucide-react';
import type { CaseRecord } from '../types/caseleaf.ts';
import { apiFetch } from '../lib/api.ts';

interface CasesViewProps {
  cases: CaseRecord[];
  activeCase: CaseRecord | null;
  onSelectCase: (caseId: string) => void;
  onRefreshCases: (selectId?: string) => void;
  onLoadSampleCase: () => Promise<void>;
}

export function CasesView({
  cases,
  activeCase,
  onSelectCase,
  onRefreshCases,
  onLoadSampleCase,
}: CasesViewProps) {
  const [showNew, setShowNew] = useState(false);
  const [title, setTitle] = useState('');
  const [matterNumber, setMatterNumber] = useState('');
  const [jurisdiction, setJurisdiction] = useState('India — Commercial / Civil');
  const [courtOrForum, setCourtOrForum] = useState('');
  const [description, setDescription] = useState('');
  const [loadingSample, setLoadingSample] = useState(false);
  const [error, setError] = useState('');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await apiFetch<{ caseRecord: CaseRecord }>('/api/cases', {
        method: 'POST',
        body: JSON.stringify({ title, matterNumber, jurisdiction, courtOrForum, description }),
      });
      setTitle('');
      setMatterNumber('');
      setCourtOrForum('');
      setDescription('');
      setShowNew(false);
      onRefreshCases(res.caseRecord.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create matter.');
    }
  };

  const handleDelete = async (caseId: string) => {
    try {
      await apiFetch(`/api/cases/${caseId}`, { method: 'DELETE' });
      onRefreshCases();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete matter.');
    }
  };

  const handleSample = async () => {
    setLoadingSample(true);
    setError('');
    try {
      await onLoadSampleCase();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load sample case.');
    } finally {
      setLoadingSample(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 sm:p-8 caseleaf-scroll">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="font-display text-3xl font-semibold text-[#123524]">Cases &amp; Matters</h1>
            <p className="text-sm text-[#48584f] mt-1">
              Each matter keeps its own isolated files, citations, research history, and exports.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loadingSample}
              onClick={handleSample}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#c8d2c9] bg-white hover:bg-[#faf6ec] px-3.5 py-2 text-xs font-medium text-[#123524] disabled:opacity-50"
            >
              <FolderOpen className="w-4 h-4 text-[#9f7f38]" />
              {loadingSample ? 'Loading Sample…' : 'Load Sample Case'}
            </button>
            <button
              type="button"
              onClick={() => setShowNew((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#164430] hover:bg-[#123524] px-3.5 py-2 text-xs font-medium text-white"
            >
              <Plus className="w-4 h-4" /> New Matter
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
            {error}
          </div>
        )}

        {showNew && (
          <form onSubmit={handleCreate} className="rounded-xl border border-[#dfe5df] bg-white p-5 space-y-3">
            <div className="text-sm font-semibold text-[#123524]">Create a new case matter</div>
            <div className="grid sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Matter title (e.g., Mehta v. State of Maharashtra)"
                className="rounded-lg border border-[#c8d2c9] px-3 py-2 text-xs focus:border-[#164430] focus:outline-none"
              />
              <input
                type="text"
                value={matterNumber}
                onChange={(e) => setMatterNumber(e.target.value)}
                placeholder="Case / File number (optional)"
                className="rounded-lg border border-[#c8d2c9] px-3 py-2 text-xs focus:border-[#164430] focus:outline-none"
              />
              <input
                type="text"
                value={jurisdiction}
                onChange={(e) => setJurisdiction(e.target.value)}
                placeholder="Jurisdiction"
                className="rounded-lg border border-[#c8d2c9] px-3 py-2 text-xs focus:border-[#164430] focus:outline-none"
              />
              <input
                type="text"
                value={courtOrForum}
                onChange={(e) => setCourtOrForum(e.target.value)}
                placeholder="Court or forum (optional)"
                className="rounded-lg border border-[#c8d2c9] px-3 py-2 text-xs focus:border-[#164430] focus:outline-none"
              />
            </div>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Brief summary of facts or research objective…"
              className="w-full rounded-lg border border-[#c8d2c9] p-3 text-xs focus:border-[#164430] focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowNew(false)} className="px-3 py-1.5 text-xs text-[#48584f]">
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-[#164430] text-white text-xs font-medium hover:bg-[#123524]"
              >
                Create Matter
              </button>
            </div>
          </form>
        )}

        <div className="grid md:grid-cols-2 gap-4">
          {cases.length === 0 ? (
            <div className="md:col-span-2 rounded-xl border border-[#dfe5df] bg-white p-10 text-center space-y-3">
              <Briefcase className="w-7 h-7 text-[#66756d] mx-auto" />
              <div className="font-display text-lg text-[#123524]">No matters created yet</div>
              <p className="text-xs text-[#48584f] max-w-md mx-auto">
                Click Load Sample Case to explore a fictional Indian commercial arbitration with contradictory invoices, an unsigned addendum, noisy scans, and a hearing transcript.
              </p>
            </div>
          ) : (
            cases.map((c) => {
              const isActive = activeCase?.id === c.id;
              return (
                <div
                  key={c.id}
                  className={`rounded-xl border p-5 bg-white transition-colors space-y-3 ${
                    isActive ? 'border-[#164430]' : 'border-[#dfe5df] hover:border-[#b9c6bb]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onSelectCase(c.id)}
                        className="font-display text-lg font-semibold text-[#123524] hover:underline text-left"
                      >
                        {c.title}
                      </button>
                      <div className="text-[11px] text-[#66756d] mt-0.5 tabular-nums">
                        {c.jurisdiction}
                        {c.matterNumber ? ` · ${c.matterNumber}` : ''}
                        {c.isSample ? ' · Fictional Sample' : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDelete(c.id)}
                      aria-label={`Delete ${c.title}`}
                      className="p-1.5 rounded hover:bg-red-50 text-[#66756d] hover:text-red-700"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  {c.description && <p className="text-xs text-[#48584f] leading-relaxed">{c.description}</p>}
                  <div className="pt-2 border-t border-[#edf1ec] flex items-center justify-between text-xs">
                    <span className="text-[#66756d] tabular-nums">{c.sourceCount ?? 0} source(s)</span>
                    <button
                      type="button"
                      onClick={() => onSelectCase(c.id)}
                      className="font-medium text-[#164430] hover:underline"
                    >
                      {isActive ? 'Active matter' : 'Open matter'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
