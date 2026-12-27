import React, { useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import type { ModelInfo, RuntimeConfig, UserSettings } from '../types/caseleaf.ts';
import { apiFetch } from '../lib/api.ts';

interface SettingsViewProps {
  config: RuntimeConfig | null;
  onSettingsChanged: (settings: UserSettings) => void;
}

export function SettingsView({ config, onSettingsChanged }: SettingsViewProps) {
  const [settings, setSettings] = useState<UserSettings>({
    preferredModel: 'gemini-helium',
    preferredLanguage: 'en',
    citationStrictness: 'strict',
    includeContraryEvidence: true,
  });
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    latencyMs?: number;
    model?: string;
    error?: string;
  } | null>(null);
  const [savedNotice, setSavedNotice] = useState('');

  useEffect(() => {
    apiFetch<{
      settings: UserSettings;
      models: ModelInfo[];
      geminiConfigured: boolean;
    }>('/api/settings')
      .then((res) => {
        setSettings(res.settings);
        setModels(res.models || []);
        setGeminiConfigured(res.geminiConfigured);
      })
      .catch(() => {});
  }, []);

  const updateSetting = async (patch: Partial<UserSettings>) => {
    const optimistic = { ...settings, ...patch };
    setSettings(optimistic);
    setSavedNotice('');
    try {
      const res = await apiFetch<{ settings: UserSettings }>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setSettings(res.settings);
      onSettingsChanged(res.settings);
      setSavedNotice('Preferences saved.');
    } catch {
      setSavedNotice('Could not save settings.');
    }
  };

  const runConnectionTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiFetch<{ ok: boolean; latencyMs: number; model: string }>('/api/settings/test-gemini', {
        method: 'POST',
        body: JSON.stringify({ model: settings.preferredModel }),
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        error: err instanceof Error ? err.message : 'Connection test failed.',
      });
    } finally {
      setTesting(false);
    }
  };

  const envVars = [
    { name: 'NEXT_PUBLIC_SUPABASE_URL', scope: 'Public' },
    { name: 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', scope: 'Public' },
    { name: 'SUPABASE_SECRET_KEY', scope: 'Server-only' },
    { name: 'GEMINI_API_KEY', scope: 'Server-only' },
  ];

  return (
    <div className="flex-1 overflow-y-auto p-6 sm:p-8 caseleaf-scroll">
      <div className="max-w-4xl mx-auto space-y-8">
        <div>
          <h1 className="font-display text-3xl font-semibold text-[#123524]">Settings</h1>
          <p className="text-sm text-[#48584f] mt-1">
            Discover and test available Gemini models, adjust research defaults, and review server connection readiness.
          </p>
        </div>

        {/* Model Discovery & Connection Test */}
        <section className="rounded-xl border border-[#dfe5df] bg-white p-5 space-y-4">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <h2 className="font-display text-xl font-semibold text-[#123524]">Gemini Model Selection</h2>
              <p className="text-xs text-[#48584f] mt-0.5">
                {geminiConfigured
                  ? 'Gemini server connection is configured. Select a model and test live connectivity.'
                  : 'GEMINI_API_KEY is not configured on the server. Add it in your deployment environment variables.'}
              </p>
            </div>
            <button
              type="button"
              disabled={testing}
              onClick={runConnectionTest}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#164430] hover:bg-[#123524] text-white px-3.5 py-2 text-xs font-medium disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
              {testing ? 'Testing…' : 'Test Connection'}
            </button>
          </div>

          {testResult && (
            <div
              className={`rounded-lg border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
                testResult.ok
                  ? 'border-[#c7dccd] bg-[#f2f6f3] text-[#164430]'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>
                {testResult.ok
                  ? `Connected to ${testResult.model} in ${testResult.latencyMs} ms.`
                  : testResult.error}
              </span>
            </div>
          )}

          <div className="space-y-2">
            {models.map((m) => {
              const selected = settings.preferredModel === m.id;
              return (
                <label
                  key={m.id}
                  className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${
                    selected ? 'border-[#164430] bg-[#f2f6f3]' : 'border-[#dfe5df] hover:border-[#b9c6bb]'
                  }`}
                >
                  <input
                    type="radio"
                    name="preferredModel"
                    value={m.id}
                    checked={selected}
                    onChange={() => void updateSetting({ preferredModel: m.id })}
                    className="mt-1 accent-[#164430]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#123524]">{m.label}</span>
                      <span className="text-[11px] font-mono text-[#66756d]">
                        {m.tier === 'paid' ? 'Paid key tier' : 'Standard'}
                      </span>
                    </div>
                    <div className="text-xs text-[#48584f] mt-0.5">{m.description}</div>
                  </div>
                </label>
              );
            })}
          </div>
        </section>

        {/* Research Defaults */}
        <section className="rounded-xl border border-[#dfe5df] bg-white p-5 space-y-4">
          <h2 className="font-display text-xl font-semibold text-[#123524]">Research Preferences</h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#324139] mb-1.5" htmlFor="pref-lang">
                Default Answer Language
              </label>
              <select
                id="pref-lang"
                value={settings.preferredLanguage}
                onChange={(e) =>
                  void updateSetting({ preferredLanguage: e.target.value as UserSettings['preferredLanguage'] })
                }
                className="w-full rounded-lg border border-[#c8d2c9] bg-white px-3 py-2 text-xs focus:border-[#164430] focus:outline-none"
              >
                <option value="en">English</option>
                <option value="hi">हिन्दी (Hindi)</option>
                <option value="hinglish">Hinglish</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#324139] mb-1.5" htmlFor="pref-cite">
                Citation Verification Mode
              </label>
              <select
                id="pref-cite"
                value={settings.citationStrictness}
                onChange={(e) =>
                  void updateSetting({ citationStrictness: e.target.value as UserSettings['citationStrictness'] })
                }
                className="w-full rounded-lg border border-[#c8d2c9] bg-white px-3 py-2 text-xs focus:border-[#164430] focus:outline-none"
              >
                <option value="strict">Strict — omit any claim lacking verbatim quote</option>
                <option value="balanced">Balanced — allow page-level normalized quote match</option>
              </select>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-[#48584f]">
            <input
              type="checkbox"
              checked={settings.includeContraryEvidence}
              onChange={(e) => void updateSetting({ includeContraryEvidence: e.target.checked })}
              className="accent-[#164430]"
            />
            Actively check selected documents for contrary evidence and conflicting dates/amounts
          </label>
          {savedNotice && <div className="text-xs text-[#164430]">{savedNotice}</div>}
        </section>

        {/* Environment Variables Checklist (Read-Only, NEVER asks for keys in UI!) */}
        <section className="rounded-xl border border-[#dfe5df] bg-white p-5 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#164430]" />
            <h2 className="font-display text-xl font-semibold text-[#123524]">Deployment Variable Checklist</h2>
          </div>
          <p className="text-xs text-[#48584f]">
            Keys are managed strictly in your hosting environment (Vercel Environment Variables or server secrets) and never entered in this browser interface.
          </p>
          <div className="divide-y divide-[#edf1ec] text-xs">
            {envVars.map((v) => {
              const missing = config?.missingVars?.includes(v.name);
              return (
                <div key={v.name} className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <code className="font-mono text-[#123524]">{v.name}</code>
                    <span className="ml-2 text-[11px] text-[#66756d]">· {v.scope}</span>
                  </div>
                  <span className={missing ? 'text-[#875810]' : 'text-[#164430] font-medium'}>
                    {missing ? 'Not set' : 'Configured'}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
