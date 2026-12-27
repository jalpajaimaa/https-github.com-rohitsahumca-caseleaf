import React, { useState } from 'react';
import { CheckCircle2, ExternalLink, Globe, RefreshCw, ShieldCheck, Trash2, XCircle } from 'lucide-react';
import type { ActiveCitationFocus, CaseRecord, SourceRecord } from '../types/caseleaf.ts';
import { apiFetch } from '../lib/api.ts';

interface WebsiteSourcesViewProps {
  activeCase: CaseRecord | null;
  sources: SourceRecord[];
  onRefresh: () => void;
  onInspectSource: (focus: ActiveCitationFocus) => void;
}

export function WebsiteSourcesView({
  activeCase,
  sources,
  onRefresh,
  onInspectSource,
}: WebsiteSourcesViewProps) {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [refreshHours, setRefreshHours] = useState('168');
  const [autoApprove, setAutoApprove] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const webSources = sources.filter((s) => s.originKind === 'web' || s.originKind === 'sitemap');

  if (!activeCase) {
    return (
      <div className="p-8 text-sm text-[#48584f]">Select a case matter first to import website sources.</div>
    );
  }

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setImporting(true);
    try {
      const res = await apiFetch<{ count?: number; source?: SourceRecord }>(
        `/api/cases/${activeCase.id}/sources/web-import`,
        {
          method: 'POST',
          body: JSON.stringify({
            url: url.trim(),
            title: title.trim() || undefined,
            refreshIntervalHours: refreshHours ? Number(refreshHours) : null,
            autoApprove,
          }),
        }
      );
      setUrl('');
      setTitle('');
      if (typeof res.count === 'number') {
        setNotice(`Imported ${res.count} page(s) from sitemap for review.`);
      } else {
        setNotice('Imported public web snapshot. Approve it below to include it in chat retrieval.');
      }
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to import that URL.');
    } finally {
      setImporting(false);
    }
  };

  const handleApprove = async (sourceId: string, approvalStatus: 'approved' | 'rejected') => {
    await apiFetch(`/api/cases/${activeCase.id}/sources/${sourceId}`, {
      method: 'PATCH',
      body: JSON.stringify({ approvalStatus, selectedForChat: approvalStatus === 'approved' }),
    });
    onRefresh();
  };

  const handleRefreshSnapshot = async (sourceId: string) => {
    setError('');
    try {
      await apiFetch(`/api/cases/${activeCase.id}/sources/${sourceId}/reprocess`, { method: 'POST' });
      setNotice('Refreshed snapshot as a new version. Open Versions in the Source Viewer to compare.');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Refresh failed.');
    }
  };

  const handleDelete = async (sourceId: string) => {
    await apiFetch(`/api/cases/${activeCase.id}/sources/${sourceId}`, { method: 'DELETE' });
    onRefresh();
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 sm:p-8 caseleaf-scroll">
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="font-display text-3xl font-semibold text-[#123524]">Website Sources</h1>
          <p className="text-sm text-[#48584f] mt-1">
            Import permitted public web pages or XML sitemaps, schedule snapshot refreshes, and approve versions before citing them.
          </p>
        </div>

        <div className="rounded-lg border border-[#dfe5df] bg-[#f2f6f3] px-4 py-2.5 text-xs text-[#244132] flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#164430] shrink-0" />
          <span>
            Private, loopback, and internal network addresses are automatically blocked. Only public HTTP(S) pages permitted for reference are fetched.
          </span>
        </div>

        <form onSubmit={handleImport} className="rounded-xl border border-[#dfe5df] bg-white p-5 space-y-4">
          <div className="grid sm:grid-cols-12 gap-3">
            <div className="sm:col-span-6">
              <label className="block text-xs font-medium text-[#324139] mb-1" htmlFor="web-url">
                Public Page or Sitemap URL
              </label>
              <input
                id="web-url"
                type="url"
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.gov.in/statute-page or /sitemap.xml"
                className="w-full rounded-lg border border-[#c8d2c9] px-3 py-2 text-xs focus:border-[#164430] focus:outline-none"
              />
            </div>
            <div className="sm:col-span-4">
              <label className="block text-xs font-medium text-[#324139] mb-1" htmlFor="web-title">
                Label (optional)
              </label>
              <input
                id="web-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Official Bare Act Circular"
                className="w-full rounded-lg border border-[#c8d2c9] px-3 py-2 text-xs focus:border-[#164430] focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#324139] mb-1" htmlFor="web-refresh">
                Refresh
              </label>
              <select
                id="web-refresh"
                value={refreshHours}
                onChange={(e) => setRefreshHours(e.target.value)}
                className="w-full rounded-lg border border-[#c8d2c9] px-2.5 py-2 text-xs focus:border-[#164430] focus:outline-none bg-white"
              >
                <option value="24">Daily</option>
                <option value="168">Weekly</option>
                <option value="720">Monthly</option>
                <option value="">Manual</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 flex-wrap">
            <label className="inline-flex items-center gap-2 text-xs text-[#48584f]">
              <input
                type="checkbox"
                checked={autoApprove}
                onChange={(e) => setAutoApprove(e.target.checked)}
                className="accent-[#164430]"
              />
              Approve immediately for chat retrieval
            </label>
            <button
              type="submit"
              disabled={importing}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#164430] hover:bg-[#123524] text-white px-4 py-2 text-xs font-medium disabled:opacity-60"
            >
              <Globe className="w-3.5 h-3.5" />
              {importing ? 'Importing…' : 'Import Snapshot'}
            </button>
          </div>

          {error && <div role="alert" className="text-xs text-red-700">{error}</div>}
          {notice && <div className="text-xs text-[#164430]">{notice}</div>}
        </form>

        <div className="rounded-xl border border-[#dfe5df] bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#dfe5df] bg-[#f4f6f3] text-[#35463c]">
                <th className="py-2.5 px-4 font-semibold">Snapshot</th>
                <th className="py-2.5 px-3 font-semibold">Version</th>
                <th className="py-2.5 px-3 font-semibold">Approval</th>
                <th className="py-2.5 px-3 font-semibold">Refresh</th>
                <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {webSources.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-[#66756d]">
                    No website snapshots imported for this matter yet.
                  </td>
                </tr>
              ) : (
                webSources.map((s) => (
                  <tr key={s.id} className="border-b border-[#edf1ec] hover:bg-[#fafbf9]">
                    <td className="py-3 px-4 max-w-sm">
                      <button
                        type="button"
                        onClick={() => onInspectSource({ sourceId: s.id, pageNumber: 1, sourceUrl: s.sourceUrl })}
                        className="font-medium text-[#123524] hover:underline text-left block truncate max-w-[34ch]"
                      >
                        {s.title}
                      </button>
                      {s.sourceUrl && (
                        <a
                          href={s.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-[#66756d] hover:text-[#164430] mt-0.5 truncate max-w-[34ch]"
                        >
                          {s.sourceUrl} <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      )}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-[#48584f]">v{s.currentVersion}</td>
                    <td className="py-3 px-3 capitalize">
                      <span
                        className={
                          s.approvalStatus === 'approved'
                            ? 'text-[#164430] font-medium'
                            : s.approvalStatus === 'rejected'
                            ? 'text-red-700'
                            : 'text-[#875810] font-medium'
                        }
                      >
                        {s.approvalStatus}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-[#48584f] tabular-nums">
                      {s.refreshIntervalHours ? `Every ${s.refreshIntervalHours}h` : 'Manual'}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {s.approvalStatus !== 'approved' && (
                          <button
                            type="button"
                            onClick={() => void handleApprove(s.id, 'approved')}
                            title="Approve snapshot"
                            className="p-1.5 rounded hover:bg-[#e5eee8] text-[#164430]"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                          </button>
                        )}
                        {s.approvalStatus !== 'rejected' && (
                          <button
                            type="button"
                            onClick={() => void handleApprove(s.id, 'rejected')}
                            title="Reject snapshot"
                            className="p-1.5 rounded hover:bg-red-50 text-[#875810]"
                          >
                            <XCircle className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleRefreshSnapshot(s.id)}
                          title="Refresh snapshot version"
                          className="p-1.5 rounded hover:bg-[#e5eee8] text-[#48584f]"
                        >
                          <RefreshCw className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(s.id)}
                          title="Delete snapshot"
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
