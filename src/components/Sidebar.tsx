import React from 'react';
import {
  Bookmark,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  FileText,
  FolderOpen,
  Globe,
  History,
  LogOut,
  MessageSquarePlus,
  Settings,
} from 'lucide-react';
import type { CaseRecord, UserProfile } from '../types/caseleaf.ts';

export type WorkspaceView =
  | 'chat'
  | 'history'
  | 'saved'
  | 'knowledge'
  | 'cases'
  | 'websites'
  | 'reports'
  | 'settings';

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  activeView: WorkspaceView;
  onSelectView: (view: WorkspaceView) => void;
  onNewResearch: () => void;
  cases: CaseRecord[];
  activeCase: CaseRecord | null;
  onSelectCase: (caseId: string) => void;
  user: UserProfile;
  onLogout: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{ id: WorkspaceView; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'chat', label: 'Research Chat', icon: MessageSquarePlus },
  { id: 'knowledge', label: 'Knowledge Base', icon: FolderOpen },
  { id: 'cases', label: 'Cases & Matters', icon: Briefcase },
  { id: 'websites', label: 'Website Sources', icon: Globe },
  { id: 'history', label: 'History', icon: History },
  { id: 'saved', label: 'Saved Answers', icon: Bookmark },
  { id: 'reports', label: 'Reports & Exports', icon: FileText },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function Sidebar({
  collapsed,
  onToggleCollapse,
  activeView,
  onSelectView,
  onNewResearch,
  cases,
  activeCase,
  onSelectCase,
  user,
  onLogout,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const sidebarBody = (
    <div className="flex flex-col h-full bg-[#123524] text-[#eef3ef] select-none">
      {/* Brand + Collapse */}
      <div className="h-14 px-4 flex items-center justify-between border-b border-white/10 shrink-0">
        {!collapsed && (
          <button
            type="button"
            onClick={() => {
              onSelectView('chat');
              onCloseMobile();
            }}
            className="font-display text-lg font-semibold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            Caseleaf AI
          </button>
        )}
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-md text-[#c8d8ce] hover:text-white hover:bg-white/10 transition-colors"
        >
          {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
        </button>
      </div>

      {/* Case switcher */}
      {!collapsed && (
        <div className="px-3 pt-4 pb-2 shrink-0">
          <label htmlFor="case-switcher" className="block px-1 text-[11px] text-[#b4c7bc] mb-1.5">
            Active matter
          </label>
          <select
            id="case-switcher"
            value={activeCase?.id || ''}
            onChange={(e) => {
              onSelectCase(e.target.value);
              onCloseMobile();
            }}
            className="w-full rounded-lg bg-[#0d2419] border border-white/15 px-2.5 py-2 text-xs text-white focus:border-[#b59449] focus:outline-none truncate"
          >
            {cases.length === 0 ? (
              <option value="">No matters yet</option>
            ) : (
              cases.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))
            )}
          </select>
        </div>
      )}

      {/* New Research button */}
      <div className="px-3 py-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            onNewResearch();
            onCloseMobile();
          }}
          title="New Research"
          className={`w-full inline-flex items-center ${
            collapsed ? 'justify-center px-2' : 'justify-center px-3'
          } gap-2 py-2 rounded-lg bg-[#b59449] hover:bg-[#9f7f38] text-[#0d2419] text-xs font-semibold transition-colors whitespace-nowrap`}
        >
          <MessageSquarePlus className="w-4 h-4 shrink-0" />
          {!collapsed && <span>New Research</span>}
        </button>
      </div>

      {/* Primary navigation */}
      <nav aria-label="Workspace navigation" className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5 caseleaf-scroll">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectView(item.id);
                onCloseMobile();
              }}
              title={collapsed ? item.label : undefined}
              className={`w-full flex items-center ${
                collapsed ? 'justify-center px-2' : 'px-3'
              } gap-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-white/12 text-white'
                  : 'text-[#c9d7ce] hover:bg-white/7 hover:text-white'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#e8dcc0]' : 'opacity-80'}`} />
              {!collapsed && <span className="truncate">{item.label}</span>}
            </button>
          );
        })}
      </nav>

      {/* Account footer */}
      <div className="p-3 border-t border-white/10 shrink-0">
        {!collapsed ? (
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-medium text-white truncate">{user.fullName}</div>
              <div className="text-[11px] text-[#b4c7bc] truncate">{user.email}</div>
            </div>
            <button
              type="button"
              onClick={onLogout}
              title="Sign Out"
              aria-label="Sign out"
              className="p-2 rounded-md text-[#c8d8ce] hover:text-white hover:bg-white/10 transition-colors shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onLogout}
            title="Sign Out"
            aria-label="Sign out"
            className="w-full flex justify-center p-2 rounded-md text-[#c8d8ce] hover:text-white hover:bg-white/10"
          >
            <LogOut className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside
        className={`hidden lg:block shrink-0 h-screen sticky top-0 transition-[width] duration-200 ${
          collapsed ? 'w-[64px]' : 'w-[252px]'
        }`}
      >
        {sidebarBody}
      </aside>

      {/* Mobile slide-over */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-black/40" onClick={onCloseMobile} aria-hidden="true" />
          <aside className="relative w-[272px] max-w-[85vw] h-full shadow-xl">{sidebarBody}</aside>
        </div>
      )}
    </>
  );
}
