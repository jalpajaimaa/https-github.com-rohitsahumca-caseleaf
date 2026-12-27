import React, { useCallback, useEffect, useState } from 'react';
import { Menu, PanelRightOpen } from 'lucide-react';
import type {
  ActiveCitationFocus,
  CaseRecord,
  CollectionRecord,
  IngestionJob,
  ResearchMessage,
  ResearchThread,
  RuntimeConfig,
  SourceRecord,
  UserProfile,
  UserSettings,
} from './types/caseleaf.ts';
import { apiFetch, clearAuthToken, setAuthToken } from './lib/api.ts';
import { AuthView } from './components/AuthView.tsx';
import { Sidebar, type WorkspaceView } from './components/Sidebar.tsx';
import { ChatWorkspace } from './components/ChatWorkspace.tsx';
import { SourceViewer } from './components/SourceViewer.tsx';
import { KnowledgeBaseView } from './components/KnowledgeBaseView.tsx';
import { CasesView } from './components/CasesView.tsx';
import { WebsiteSourcesView } from './components/WebsiteSourcesView.tsx';
import { HistorySavedView } from './components/HistorySavedView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { SettingsView } from './components/SettingsView.tsx';

export default function App() {
  const [config, setConfig] = useState<RuntimeConfig | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [settings, setSettings] = useState<UserSettings>({
    preferredModel: 'gemini-helium',
    preferredLanguage: 'en',
    citationStrictness: 'strict',
    includeContraryEvidence: true,
  });

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeView, setActiveView] = useState<WorkspaceView>('chat');
  const [viewerOpen, setViewerOpen] = useState(false);
  const [citationFocus, setCitationFocus] = useState<ActiveCitationFocus | null>(null);

  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [activeCaseId, setActiveCaseId] = useState<string>('');
  const [sources, setSources] = useState<SourceRecord[]>([]);
  const [jobs, setJobs] = useState<IngestionJob[]>([]);
  const [collections, setCollections] = useState<CollectionRecord[]>([]);
  const [suggestedQuestions, setSuggestedQuestions] = useState<string[]>([]);

  const [activeThread, setActiveThread] = useState<ResearchThread | null>(null);
  const [messages, setMessages] = useState<ResearchMessage[]>([]);
  const [toast, setToast] = useState('');

  useEffect(() => {
    apiFetch<RuntimeConfig>('/api/config')
      .then((res) => setConfig(res))
      .catch(() => setConfig(null));
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2600);
  };

  const loadCases = useCallback(async (selectCaseId?: string) => {
    const res = await apiFetch<{ cases: CaseRecord[] }>('/api/cases');
    const list = res.cases || [];
    setCases(list);
    setActiveCaseId((prev) => {
      if (selectCaseId && list.some((c) => c.id === selectCaseId)) return selectCaseId;
      if (prev && list.some((c) => c.id === prev)) return prev;
      return list[0]?.id || '';
    });
  }, []);

  const loadCaseData = useCallback(async (caseId: string) => {
    if (!caseId) {
      setSources([]);
      setJobs([]);
      setCollections([]);
      setSuggestedQuestions([]);
      return;
    }
    const [srcRes, colRes] = await Promise.all([
      apiFetch<{
        sources: SourceRecord[];
        jobs: IngestionJob[];
        suggestedQuestions: string[];
      }>(`/api/cases/${caseId}/sources`),
      apiFetch<{ collections: CollectionRecord[] }>(`/api/cases/${caseId}/collections`),
    ]);
    setSources(srcRes.sources || []);
    setJobs(srcRes.jobs || []);
    setCollections(colRes.collections || []);
    setSuggestedQuestions(srcRes.suggestedQuestions || []);
  }, []);

  useEffect(() => {
    if (user) {
      void loadCases();
    }
  }, [user, loadCases]);

  useEffect(() => {
    if (user && activeCaseId) {
      void loadCaseData(activeCaseId);
    }
  }, [user, activeCaseId, loadCaseData]);

  // Poll gently only while ingestion jobs are queued/running
  useEffect(() => {
    const hasRunning = jobs.some((j) => j.status === 'queued' || j.status === 'running');
    if (!hasRunning || !activeCaseId) return;
    const timer = setInterval(() => {
      void loadCaseData(activeCaseId);
    }, 1800);
    return () => clearInterval(timer);
  }, [jobs, activeCaseId, loadCaseData]);

  const activeCase = cases.find((c) => c.id === activeCaseId) || null;

  const handleAuthenticated = async (authedUser: UserProfile, token: string) => {
    setAuthToken(token);
    setUser(authedUser);
    try {
      const me = await apiFetch<{ settings: UserSettings }>('/api/auth/me');
      if (me.settings) setSettings(me.settings);
    } catch {
      // keep defaults
    }
  };

  const handleLogout = () => {
    clearAuthToken();
    setUser(null);
    setCases([]);
    setActiveCaseId('');
    setSources([]);
    setActiveThread(null);
    setMessages([]);
    setCitationFocus(null);
    setViewerOpen(false);
  };

  const handleSelectCase = (caseId: string) => {
    setActiveCaseId(caseId);
    setActiveThread(null);
    setMessages([]);
    setCitationFocus(null);
    setActiveView('chat');
  };

  const handleNewResearch = () => {
    setActiveThread(null);
    setMessages([]);
    setActiveView('chat');
  };

  const handleLoadSampleCase = async () => {
    const res = await apiFetch<{ caseRecord: CaseRecord }>('/api/cases/load-sample', {
      method: 'POST',
    });
    await loadCases(res.caseRecord.id);
    setActiveCaseId(res.caseRecord.id);
    await loadCaseData(res.caseRecord.id);
    setActiveView('chat');
    showToast('Loaded sample case: Arvind Textiles v. Kaveri Logistics.');
  };

  const handleInspectCitation = (focus: ActiveCitationFocus) => {
    setCitationFocus(focus);
    setViewerOpen(true);
  };

  const handleToggleSourceSelected = async (sourceId: string, selected: boolean) => {
    if (!activeCaseId) return;
    await apiFetch(`/api/cases/${activeCaseId}/sources/${sourceId}`, {
      method: 'PATCH',
      body: JSON.stringify({ selectedForChat: selected }),
    });
    await loadCaseData(activeCaseId);
  };

  const handleOpenThread = async (threadId: string) => {
    if (!activeCaseId) return;
    const res = await apiFetch<{ thread: ResearchThread; messages: ResearchMessage[] }>(
      `/api/cases/${activeCaseId}/threads/${threadId}`
    );
    setActiveThread(res.thread);
    setMessages(res.messages || []);
    setActiveView('chat');
  };

  const handleDeleteMessage = async (messageId: string) => {
    if (!activeCaseId) return;
    await apiFetch(`/api/cases/${activeCaseId}/messages/${messageId}`, { method: 'DELETE' });
    setMessages((prev) => prev.filter((m) => m.id !== messageId));
  };

  if (!user) {
    return <AuthView config={config} onAuthenticated={(u, t) => void handleAuthenticated(u, t)} />;
  }

  return (
    <div className="h-screen w-full flex overflow-hidden bg-[#fafbf9] text-[#16201b]">
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        activeView={activeView}
        onSelectView={setActiveView}
        onNewResearch={handleNewResearch}
        cases={cases}
        activeCase={activeCase}
        onSelectCase={handleSelectCase}
        user={user}
        onLogout={handleLogout}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Clean compact workspace header */}
        <header className="h-14 px-4 sm:px-6 border-b border-[#dfe5df] bg-white flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-1.5 rounded-md text-[#123524] hover:bg-[#eef2ed]"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-xs text-[#66756d] truncate">
              <span className="font-medium text-[#123524]">
                {activeCase?.title || 'Caseleaf Workspace'}
              </span>
              <span className="mx-1.5" aria-hidden="true">
                /
              </span>
              <span className="capitalize">
                {activeView === 'chat'
                  ? 'Research Chat'
                  : activeView === 'knowledge'
                  ? 'Knowledge Base'
                  : activeView === 'websites'
                  ? 'Website Sources'
                  : activeView === 'saved'
                  ? 'Saved Answers'
                  : activeView === 'reports'
                  ? 'Reports & Exports'
                  : activeView}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setViewerOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#c8d2c9] bg-white hover:bg-[#f2f6f3] px-3 py-1.5 text-xs font-medium text-[#123524] whitespace-nowrap shrink-0"
          >
            <PanelRightOpen className="w-4 h-4" />
            <span className="hidden sm:inline">{viewerOpen ? 'Hide Source Viewer' : 'Source Viewer'}</span>
          </button>
        </header>

        {/* Active Workspace Pane + Optional Right-Hand Source Viewer */}
        <div className="flex-1 flex min-h-0 relative overflow-hidden">
          <main className="flex-1 flex flex-col min-w-0 min-h-0">
            {activeView === 'chat' && (
              <ChatWorkspace
                activeCase={activeCase}
                sources={sources}
                thread={activeThread}
                messages={messages}
                suggestedQuestions={suggestedQuestions}
                geminiConfigured={Boolean(config?.geminiConfigured)}
                defaultLanguage={settings.preferredLanguage}
                onThreadUpdated={(t, nextMsgs) => {
                  setActiveThread(t);
                  setMessages(nextMsgs);
                }}
                onDeleteMessage={(id) => void handleDeleteMessage(id)}
                onToggleSourceSelected={(id, sel) => void handleToggleSourceSelected(id, sel)}
                onInspectCitation={handleInspectCitation}
                onOpenKnowledgeBase={() => setActiveView('knowledge')}
                onLoadSampleCase={() => void handleLoadSampleCase()}
                onSavedNotice={showToast}
              />
            )}

            {activeView === 'knowledge' && (
              <KnowledgeBaseView
                activeCase={activeCase}
                sources={sources}
                jobs={jobs}
                collections={collections}
                onRefresh={() => activeCaseId && void loadCaseData(activeCaseId)}
                onInspectSource={handleInspectCitation}
              />
            )}

            {activeView === 'cases' && (
              <CasesView
                cases={cases}
                activeCase={activeCase}
                onSelectCase={handleSelectCase}
                onRefreshCases={(id) => void loadCases(id)}
                onLoadSampleCase={handleLoadSampleCase}
              />
            )}

            {activeView === 'websites' && (
              <WebsiteSourcesView
                activeCase={activeCase}
                sources={sources}
                onRefresh={() => activeCaseId && void loadCaseData(activeCaseId)}
                onInspectSource={handleInspectCitation}
              />
            )}

            {(activeView === 'history' || activeView === 'saved') && (
              <HistorySavedView
                mode={activeView}
                activeCase={activeCase}
                onOpenThread={(id) => void handleOpenThread(id)}
              />
            )}

            {activeView === 'reports' && <ReportsView activeCase={activeCase} />}

            {activeView === 'settings' && (
              <SettingsView
                config={config}
                onSettingsChanged={(next) => setSettings(next)}
              />
            )}
          </main>

          {viewerOpen && activeCaseId && (
            <div className="fixed inset-0 z-40 xl:static xl:z-auto flex justify-end">
              <div
                className="fixed inset-0 bg-black/30 xl:hidden"
                onClick={() => setViewerOpen(false)}
                aria-hidden="true"
              />
              <div className="relative z-10 h-full w-full max-w-[440px] xl:w-auto flex">
                <SourceViewer
                  caseId={activeCaseId}
                  focus={citationFocus}
                  onClose={() => setViewerOpen(false)}
                  onSourceUpdated={() => void loadCaseData(activeCaseId)}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 rounded-lg bg-[#123524] text-white px-4 py-2.5 text-xs shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
