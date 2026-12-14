import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  BookOpen,
  Briefcase,
  FileText,
  Folder as FolderIcon,
  FolderKanban,
  LayoutDashboard,
  Lightbulb,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Star,
  Sun,
  Trash2,
  User,
  Wand2,
  X,
} from 'lucide-react';
import { AssistantView } from './components/AssistantView';
import { ConfirmDialog } from './components/ConfirmDialog';
import { DashboardView } from './components/DashboardView';
import { EditableTitle } from './components/EditableTitle';
import { GrokBotAvatar } from './components/GrokBotAvatar';
import { LibraryView } from './components/LibraryView';
import { NoteAiToolsView } from './components/NoteAiToolsView';
import { NotesView } from './components/NotesView';
import { SettingsView } from './components/SettingsView';
import { SharedNoteView } from './components/SharedNoteView';
import { WebAccessGate } from './components/WebAccessGate';
import { api } from './lib/api';
import { DEFAULT_CUSTOM_LABELS, resolveLabels } from './lib/labels';
import { reconcileVaultWithServer } from './lib/localVault';
import {
  applyThemeColorsToRoot,
  loadStoredThemeColors,
  saveStoredThemeColors,
} from './lib/themeColors';
import type {
  AppSettings,
  CustomLabels,
  DashboardSummary,
  Folder,
  NavSection,
  NotesFilter,
} from './types/hub';

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function safeHex(val: string | null | undefined, fallback: string): string {
  if (typeof val === 'string' && HEX_COLOR_RE.test(val.trim())) {
    return val.trim().toLowerCase();
  }
  return fallback;
}

const DEFAULT_SETTINGS: AppSettings = {
  theme:
    typeof window !== 'undefined' && localStorage.getItem('pkh_theme') === 'dark'
      ? 'dark'
      : 'light',
  defaultAgentMode: 'qa',
  strictSourceMode: true,
  autoSyncLinkedNotes: false,
  hoverColor:
    typeof window !== 'undefined' ? safeHex(localStorage.getItem('pkh_hover_color'), '#52525b') : '#52525b',
  activeColor:
    typeof window !== 'undefined' ? safeHex(localStorage.getItem('pkh_active_color'), '#18181b') : '#18181b',
  hoverStyle:
    typeof window !== 'undefined' &&
    (localStorage.getItem('pkh_hover_style') === 'border' ||
      localStorage.getItem('pkh_hover_style') === 'fill')
      ? (localStorage.getItem('pkh_hover_style') as 'border' | 'fill')
      : 'both',
  fontCrispness:
    typeof window !== 'undefined' && localStorage.getItem('pkh_font_crisp') === 'standard'
      ? 'standard'
      : 'bold',
  themeColors: loadStoredThemeColors(),
  customLabels: {},
};

function getSidebarZoneIcon(name: string) {
  const lower = name.toLowerCase();
  if (lower.includes('công việc') || lower.includes('work')) return Briefcase;
  if (lower.includes('cá nhân') || lower.includes('personal')) return User;
  if (lower.includes('học') || lower.includes('study')) return BookOpen;
  if (lower.includes('ý tưởng') || lower.includes('idea')) return Lightbulb;
  if (lower.includes('dự án') || lower.includes('project')) return FolderKanban;
  return FolderIcon;
}

export default function App() {
  const params =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const shareToken = params?.get('share')?.trim() || '';
  const accessToken = params?.get('access')?.trim() || '';

  if (shareToken) {
    return <SharedNoteView token={shareToken} />;
  }

  if (accessToken) {
    return (
      <WebAccessGate token={accessToken}>
        <WorkspaceApp />
      </WebAccessGate>
    );
  }

  return <WorkspaceApp />;
}

function WorkspaceApp() {
  const [section, setSection] = useState<NavSection>('dashboard');
  const [notesFilter, setNotesFilter] = useState<NotesFilter>({ type: 'all' });
  const [globalSearch, setGlobalSearch] = useState('');
  const [scrollToZoneId, setScrollToZoneId] = useState<string | null>(null);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [dashboard, setDashboard] = useState<DashboardSummary | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [loadingDashboard, setLoadingDashboard] = useState(true);

  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [newDraftSignal, setNewDraftSignal] = useState(0);
  const [closeEditorSignal, setCloseEditorSignal] = useState(0);
  const [editingNavKey, setEditingNavKey] = useState<string | null>(null);
  const [hasUnsavedNoteChanges, setHasUnsavedNoteChanges] = useState(false);
  const [confirmUnsavedExit, setConfirmUnsavedExit] = useState(false);
  const pendingExitActionRef = useRef<(() => void) | null>(null);
  const [aiToolsNoteId, setAiToolsNoteId] = useState<string | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [newChatSignal, setNewChatSignal] = useState(0);
  const [linkedNoteIdsForAi, setLinkedNoteIdsForAi] = useState<string[]>([]);
  const [refreshTick, setRefreshTick] = useState(0);
  const [vaultReady, setVaultReady] = useState(false);
  const hasReconciledRef = useRef(false);

  const guardUnsavedNavigation = useCallback(
    (action: () => void) => {
      if (section === 'notes' && hasUnsavedNoteChanges) {
        pendingExitActionRef.current = action;
        setConfirmUnsavedExit(true);
        return;
      }
      action();
    },
    [section, hasUnsavedNoteChanges],
  );

  const labels = useMemo(
    () => resolveLabels(settings.customLabels),
    [settings.customLabels],
  );

  // Sync Tailwind dark class, hover/active highlight CSS variables, and font crispness on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('pkh_theme', settings.theme);

    const hoverHex = safeHex(settings.hoverColor, '#52525b');
    const activeHex = safeHex(settings.activeColor, '#18181b');
    const hoverStyle =
      settings.hoverStyle === 'border' || settings.hoverStyle === 'fill'
        ? settings.hoverStyle
        : 'both';
    const fontCrispness = settings.fontCrispness === 'standard' ? 'standard' : 'bold';

    root.style.setProperty('--ui-hover-color', hoverHex);
    root.style.setProperty('--ui-active-color', activeHex);
    root.setAttribute('data-hover-style', hoverStyle);
    root.setAttribute('data-font-crisp', fontCrispness);

    localStorage.setItem('pkh_hover_color', hoverHex);
    localStorage.setItem('pkh_active_color', activeHex);
    localStorage.setItem('pkh_hover_style', hoverStyle);
    localStorage.setItem('pkh_font_crisp', fontCrispness);

    applyThemeColorsToRoot(settings.theme, settings.themeColors);
    saveStoredThemeColors(settings.themeColors);
  }, [
    settings.theme,
    settings.hoverColor,
    settings.activeColor,
    settings.hoverStyle,
    settings.fontCrispness,
    settings.themeColors,
  ]);

  const loadWorkspaceMeta = useCallback(async () => {
    try {
      if (!hasReconciledRef.current) {
        hasReconciledRef.current = true;
        await reconcileVaultWithServer();
      }
      const [loadedSettings, summary, folderList] = await Promise.all([
        api.getSettings(),
        api.dashboard(),
        api.listFolders(),
      ]);
      const storedColors = loadStoredThemeColors();
      setSettings({
        ...loadedSettings,
        themeColors: loadedSettings.themeColors ?? storedColors,
      });
      setDashboard(summary);
      setFolders(folderList);
    } catch (err) {
      console.error('Không thể tải thông tin không gian làm việc:', err);
    } finally {
      setVaultReady(true);
      setLoadingDashboard(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspaceMeta();
  }, [loadWorkspaceMeta, refreshTick]);

  const handleUpdateSettings = async (patch: Partial<AppSettings>) => {
    const optimistic = { ...settings, ...patch };
    setSettings(optimistic);
    try {
      const saved = await api.updateSettings(patch);
      setSettings(saved);
    } catch (err) {
      console.error('Không thể lưu cài đặt:', err);
    }
  };

  const handleUpdateLabel = (key: keyof CustomLabels, value: string) => {
    const clean = value.trim();
    if (!clean) return;
    const nextLabels = {
      ...(settings.customLabels ?? {}),
      [key]: clean,
    };
    void handleUpdateSettings({ customLabels: nextLabels });
  };

  const handleResetLabels = () => {
    void handleUpdateSettings({ customLabels: { ...DEFAULT_CUSTOM_LABELS } });
  };

  const handleCreateNewNote = () => {
    guardUnsavedNavigation(() => {
      setSelectedNoteId(null);
      setScrollToZoneId(null);
      if (notesFilter.type === 'archived' || notesFilter.type === 'trashed') {
        setNotesFilter({ type: 'all' });
      }
      setSection('notes');
      setNewDraftSignal((s) => (s <= 0 ? 1 : s + 1));
      setMobileNavOpen(false);
    });
  };

  const handleStartNewChat = () => {
    guardUnsavedNavigation(() => {
      setSelectedSessionId(null);
      setNewChatSignal((s) => s + 1);
      setSection('assistant');
      setMobileNavOpen(false);
    });
  };

  const handleOpenNotesFilter = (filter: NotesFilter) => {
    guardUnsavedNavigation(() => {
      setSelectedNoteId(null);
      setNewDraftSignal(0);
      setScrollToZoneId(null);
      setNotesFilter(filter);
      setSection('notes');
      setCloseEditorSignal((s) => s + 1);
      setMobileNavOpen(false);
    });
  };

  const handleJumpToSidebarZone = (zoneId: string) => {
    guardUnsavedNavigation(() => {
      setSelectedNoteId(null);
      setNewDraftSignal(0);
      setScrollToZoneId(null);
      setNotesFilter({ type: 'folder', value: zoneId });
      setSection('notes');
      setCloseEditorSignal((s) => s + 1);
      setMobileNavOpen(false);
    });
  };

  const handleNavigateSection = (nextSection: NavSection) => {
    guardUnsavedNavigation(() => {
      if (nextSection === 'assistant') {
        setNewChatSignal(0);
      }
      setSection(nextSection);
      setMobileNavOpen(false);
    });
  };

  const activeTopTitleMeta: { title: string; labelKey?: keyof CustomLabels } = (() => {
    if (section === 'dashboard') return { title: labels.dashboardTitle, labelKey: 'dashboardTitle' };
    if (section === 'note_ai_tools')
      return { title: labels.noteAiToolsTitle, labelKey: 'noteAiToolsTitle' };
    if (section === 'library') return { title: labels.libraryTitle, labelKey: 'libraryTitle' };
    if (section === 'assistant') return { title: labels.assistantTitle, labelKey: 'assistantTitle' };
    if (section === 'settings') return { title: labels.settingsTitle, labelKey: 'settingsTitle' };
    if (notesFilter.type === 'favorite')
      return { title: labels.notesFavoriteTitle, labelKey: 'notesFavoriteTitle' };
    if (notesFilter.type === 'archived')
      return { title: labels.notesArchivedTitle, labelKey: 'notesArchivedTitle' };
    if (notesFilter.type === 'trashed')
      return { title: labels.notesTrashedTitle, labelKey: 'notesTrashedTitle' };
    if (notesFilter.type === 'folder' && notesFilter.value) {
      return {
        title: folders.find((f) => f.id === notesFilter.value)?.name || 'Vùng ghi chú',
      };
    }
    return { title: labels.notesAllTitle, labelKey: 'notesAllTitle' };
  })();

  const noteFilterNavItems: Array<{
    id: string;
    labelKey: keyof CustomLabels;
    label: string;
    filter: NotesFilter;
    icon: typeof FileText;
    count?: number;
  }> = [
    {
      id: 'notes-all',
      labelKey: 'notesAllTitle',
      label: labels.notesAllTitle,
      filter: { type: 'all' },
      icon: FileText,
      count: dashboard?.totalNotes ?? 0,
    },
    {
      id: 'notes-favorite',
      labelKey: 'notesFavoriteTitle',
      label: labels.notesFavoriteTitle,
      filter: { type: 'favorite' },
      icon: Star,
      count: dashboard?.favoriteNotes ?? 0,
    },
    {
      id: 'notes-archived',
      labelKey: 'notesArchivedTitle',
      label: labels.notesArchivedTitle,
      filter: { type: 'archived' },
      icon: Archive,
      count: dashboard?.archivedNotes ?? 0,
    },
    {
      id: 'notes-trashed',
      labelKey: 'notesTrashedTitle',
      label: labels.notesTrashedTitle,
      filter: { type: 'trashed' },
      icon: Trash2,
      count: dashboard?.trashedNotes ?? 0,
    },
  ];

  const brandInitials = useMemo(() => {
    const words = labels.appTitle.trim().split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      return `${words[0][0]}${words[1][0]}`.toUpperCase();
    }
    return labels.appTitle.slice(0, 2).toUpperCase() || 'KT';
  }, [labels.appTitle]);

  return (
    <div className="app-bg flex h-screen w-full overflow-hidden">
      {/* Mobile Sidebar Backdrop */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-zinc-950/50 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Collapsible Sidebar */}
      <aside
        className={`app-sidebar fixed inset-y-0 left-0 z-50 flex flex-col border-r border-zinc-200 transition-all duration-200 dark:border-zinc-800 lg:static ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        } ${sidebarCollapsed ? 'lg:w-[68px]' : 'w-64'}`}
      >
        {/* Brand Row */}
        <div className="flex h-14 items-center justify-between gap-2 border-b border-zinc-200 px-3.5 dark:border-zinc-800">
          {!sidebarCollapsed && (
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <button
                type="button"
                onClick={() => handleNavigateSection('dashboard')}
                className="app-primary-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-xl font-display text-xs font-bold shadow-xs"
                title={labels.appTitle}
              >
                {brandInitials}
              </button>
              <EditableTitle
                value={labels.appTitle}
                onSave={(next) => handleUpdateLabel('appTitle', next)}
                className="truncate font-display text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100"
                inputClassName="text-xs font-semibold w-28"
                titleHint="Đổi tên ứng dụng"
              />
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 lg:inline-flex"
            aria-label={sidebarCollapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
            title={sidebarCollapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 lg:hidden dark:text-slate-400 dark:hover:bg-slate-800"
            aria-label="Đóng menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 overflow-y-auto p-2.5">
          <div className="space-y-0.5">
            <div
              onClick={() => {
                if (editingNavKey !== 'dashboardTitle') handleNavigateSection('dashboard');
              }}
              className={`btn-fx-row group/nav flex items-center justify-between gap-1 rounded-lg px-3 py-2 text-sm font-semibold ${
                section === 'dashboard'
                  ? 'app-active-item'
                  : 'hover:bg-black/5 dark:hover:bg-white/5'
              } ${sidebarCollapsed ? 'justify-center px-0' : ''}`}
            >
              {(sidebarCollapsed || editingNavKey !== 'dashboardTitle') && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleNavigateSection('dashboard');
                  }}
                  title={sidebarCollapsed ? labels.dashboardTitle : undefined}
                  className={`flex min-w-0 flex-1 items-center gap-2.5 text-left whitespace-nowrap ${
                    sidebarCollapsed ? 'justify-center' : ''
                  }`}
                >
                  <LayoutDashboard className="h-4 w-4 shrink-0" />
                  {!sidebarCollapsed && <span className="truncate">{labels.dashboardTitle}</span>}
                </button>
              )}
              {!sidebarCollapsed && (
                <span
                  className={
                    editingNavKey === 'dashboardTitle'
                      ? 'flex w-full min-w-0'
                      : 'opacity-0 transition-opacity group-hover/nav:opacity-100 focus-within:opacity-100'
                  }
                >
                  <EditableTitle
                    value={labels.dashboardTitle}
                    onSave={(next) => handleUpdateLabel('dashboardTitle', next)}
                    showText={false}
                    alwaysShowIcon
                    inputClassName="text-xs w-full flex-1"
                    titleHint={`Đổi tên ${labels.dashboardTitle}`}
                    onEditingChange={(ed) => setEditingNavKey(ed ? 'dashboardTitle' : null)}
                  />
                </span>
              )}
            </div>

            {noteFilterNavItems.map((item) => {
              const Icon = item.icon;
              const active = section === 'notes' && notesFilter.type === item.filter.type;
              const isEditingThis = !sidebarCollapsed && editingNavKey === item.labelKey;
              return (
                <div
                  key={item.id}
                  onClick={() => {
                    if (!isEditingThis) handleOpenNotesFilter(item.filter);
                  }}
                  className={`btn-fx-row group/nav flex items-center justify-between gap-1 rounded-lg px-3 py-2 text-sm font-semibold ${
                    active
                      ? 'app-active-item'
                      : 'hover:bg-black/5 dark:hover:bg-white/5'
                  } ${sidebarCollapsed ? 'justify-center px-0' : ''}`}
                >
                  {!isEditingThis && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenNotesFilter(item.filter);
                      }}
                      title={sidebarCollapsed ? item.label : undefined}
                      className={`flex min-w-0 flex-1 items-center gap-2.5 text-left whitespace-nowrap ${
                        sidebarCollapsed ? 'justify-center' : ''
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                    </button>
                  )}
                  {!sidebarCollapsed && (
                    <div
                      className={
                        isEditingThis
                          ? 'flex w-full min-w-0 items-center'
                          : 'flex items-center gap-1 shrink-0'
                      }
                    >
                      <span
                        className={
                          isEditingThis
                            ? 'flex w-full min-w-0'
                            : 'opacity-0 transition-opacity group-hover/nav:opacity-100 focus-within:opacity-100'
                        }
                      >
                        <EditableTitle
                          value={item.label}
                          onSave={(next) => handleUpdateLabel(item.labelKey, next)}
                          showText={false}
                          alwaysShowIcon
                          inputClassName="text-xs w-full flex-1"
                          titleHint={`Đổi tên ${item.label}`}
                          onEditingChange={(ed) => setEditingNavKey(ed ? item.labelKey : null)}
                        />
                      </span>
                      {!isEditingThis && item.count !== undefined && (
                        <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums dark:text-slate-400">
                          {item.count}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            <div
              onClick={() => {
                if (editingNavKey !== 'libraryTitle') handleNavigateSection('library');
              }}
              className={`btn-fx-row group/nav flex items-center justify-between gap-1 rounded-lg px-3 py-2 text-sm font-semibold ${
                section === 'library'
                  ? 'app-active-item'
                  : 'hover:bg-black/5 dark:hover:bg-white/5'
              } ${sidebarCollapsed ? 'justify-center px-0' : ''}`}
            >
              {(sidebarCollapsed || editingNavKey !== 'libraryTitle') && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleNavigateSection('library');
                  }}
                  title={sidebarCollapsed ? labels.libraryTitle : undefined}
                  className={`flex min-w-0 flex-1 items-center gap-2.5 text-left whitespace-nowrap ${
                    sidebarCollapsed ? 'justify-center' : ''
                  }`}
                >
                  <FolderKanban className="h-4 w-4 shrink-0" />
                  {!sidebarCollapsed && <span className="truncate">{labels.libraryTitle}</span>}
                </button>
              )}
              {!sidebarCollapsed && (
                <div
                  className={
                    editingNavKey === 'libraryTitle'
                      ? 'flex w-full min-w-0 items-center'
                      : 'flex items-center gap-1 shrink-0'
                  }
                >
                  <span
                    className={
                      editingNavKey === 'libraryTitle'
                        ? 'flex w-full min-w-0'
                        : 'opacity-0 transition-opacity group-hover/nav:opacity-100 focus-within:opacity-100'
                    }
                  >
                    <EditableTitle
                      value={labels.libraryTitle}
                      onSave={(next) => handleUpdateLabel('libraryTitle', next)}
                      showText={false}
                      alwaysShowIcon
                      inputClassName="text-xs w-full flex-1"
                      titleHint={`Đổi tên ${labels.libraryTitle}`}
                      onEditingChange={(ed) => setEditingNavKey(ed ? 'libraryTitle' : null)}
                    />
                  </span>
                  {editingNavKey !== 'libraryTitle' && dashboard && (
                    <span className="font-mono text-xs text-slate-400 tabular-nums">
                      {dashboard.readyDocuments}
                    </span>
                  )}
                </div>
              )}
            </div>

            <div
              onClick={() => {
                if (editingNavKey !== 'assistantTitle') handleNavigateSection('assistant');
              }}
              className={`btn-fx-row group/nav flex items-center justify-between gap-1 rounded-xl px-3 py-2 text-sm font-semibold ${
                section === 'assistant'
                  ? 'app-active-item'
                  : 'hover:bg-black/5 dark:hover:bg-white/5'
              } ${sidebarCollapsed ? 'justify-center px-0' : ''}`}
            >
              {(sidebarCollapsed || editingNavKey !== 'assistantTitle') && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleNavigateSection('assistant');
                  }}
                  title={sidebarCollapsed ? labels.assistantTitle : undefined}
                  className={`flex min-w-0 flex-1 items-center gap-2 text-left whitespace-nowrap ${
                    sidebarCollapsed ? 'justify-center' : ''
                  }`}
                >
                  <GrokBotAvatar size="xs" inheritColor />
                  {!sidebarCollapsed && <span className="truncate">{labels.assistantTitle}</span>}
                </button>
              )}
              {!sidebarCollapsed && (
                <span
                  className={
                    editingNavKey === 'assistantTitle'
                      ? 'flex w-full min-w-0'
                      : 'opacity-0 transition-opacity group-hover/nav:opacity-100 focus-within:opacity-100'
                  }
                >
                  <EditableTitle
                    value={labels.assistantTitle}
                    onSave={(next) => handleUpdateLabel('assistantTitle', next)}
                    showText={false}
                    alwaysShowIcon
                    inputClassName="text-xs w-full flex-1"
                    titleHint={`Đổi tên ${labels.assistantTitle}`}
                    onEditingChange={(ed) => setEditingNavKey(ed ? 'assistantTitle' : null)}
                  />
                </span>
              )}
            </div>

            <div
              onClick={() => {
                if (editingNavKey !== 'noteAiToolsTitle') handleNavigateSection('note_ai_tools');
              }}
              className={`btn-fx-row group/nav flex items-center justify-between gap-1 rounded-lg px-3 py-2 text-sm font-semibold ${
                section === 'note_ai_tools'
                  ? 'app-active-item'
                  : 'hover:bg-black/5 dark:hover:bg-white/5'
              } ${sidebarCollapsed ? 'justify-center px-0' : ''}`}
            >
              {(sidebarCollapsed || editingNavKey !== 'noteAiToolsTitle') && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleNavigateSection('note_ai_tools');
                  }}
                  title={sidebarCollapsed ? labels.noteAiToolsTitle : undefined}
                  className={`flex min-w-0 flex-1 items-center gap-2.5 text-left whitespace-nowrap ${
                    sidebarCollapsed ? 'justify-center' : ''
                  }`}
                >
                  <Wand2 className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                  {!sidebarCollapsed && <span className="truncate">{labels.noteAiToolsTitle}</span>}
                </button>
              )}
              {!sidebarCollapsed && (
                <span
                  className={
                    editingNavKey === 'noteAiToolsTitle'
                      ? 'flex w-full min-w-0'
                      : 'opacity-0 transition-opacity group-hover/nav:opacity-100 focus-within:opacity-100'
                  }
                >
                  <EditableTitle
                    value={labels.noteAiToolsTitle}
                    onSave={(next) => handleUpdateLabel('noteAiToolsTitle', next)}
                    showText={false}
                    alwaysShowIcon
                    inputClassName="text-xs w-full flex-1"
                    titleHint={`Đổi tên ${labels.noteAiToolsTitle}`}
                    onEditingChange={(ed) => setEditingNavKey(ed ? 'noteAiToolsTitle' : null)}
                  />
                </span>
              )}
            </div>

            <div
              onClick={() => {
                if (editingNavKey !== 'settingsTitle') handleNavigateSection('settings');
              }}
              className={`btn-fx-row group/nav flex items-center justify-between gap-1 rounded-lg px-3 py-2 text-sm font-semibold ${
                section === 'settings'
                  ? 'app-active-item'
                  : 'hover:bg-black/5 dark:hover:bg-white/5'
              } ${sidebarCollapsed ? 'justify-center px-0' : ''}`}
            >
              {(sidebarCollapsed || editingNavKey !== 'settingsTitle') && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleNavigateSection('settings');
                  }}
                  title={sidebarCollapsed ? labels.settingsTitle : undefined}
                  className={`flex min-w-0 flex-1 items-center gap-2.5 text-left whitespace-nowrap ${
                    sidebarCollapsed ? 'justify-center' : ''
                  }`}
                >
                  <Settings className="h-4 w-4 shrink-0" />
                  {!sidebarCollapsed && <span className="truncate">{labels.settingsTitle}</span>}
                </button>
              )}
              {!sidebarCollapsed && (
                <span
                  className={
                    editingNavKey === 'settingsTitle'
                      ? 'flex w-full min-w-0'
                      : 'opacity-0 transition-opacity group-hover/nav:opacity-100 focus-within:opacity-100'
                  }
                >
                  <EditableTitle
                    value={labels.settingsTitle}
                    onSave={(next) => handleUpdateLabel('settingsTitle', next)}
                    showText={false}
                    alwaysShowIcon
                    inputClassName="text-xs w-full flex-1"
                    titleHint={`Đổi tên ${labels.settingsTitle}`}
                    onEditingChange={(ed) => setEditingNavKey(ed ? 'settingsTitle' : null)}
                  />
                </span>
              )}
            </div>
          </div>

          {/* Danh mục (Note Zones) matching Screenshot 2 */}
          {!sidebarCollapsed && (
            <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="px-3">
                <EditableTitle
                  value={labels.categoriesTitle}
                  onSave={(next) => handleUpdateLabel('categoriesTitle', next)}
                  className="text-xs font-medium text-slate-400 dark:text-slate-500"
                  inputClassName="text-xs w-28"
                  titleHint="Đổi tên nhóm Danh mục"
                />
              </div>
              <div className="mt-2 space-y-0.5">
                {folders.map((folder) => {
                  const Icon = getSidebarZoneIcon(folder.name);
                  const active =
                    section === 'notes' &&
                    notesFilter.type === 'folder' &&
                    notesFilter.value === folder.id;
                  return (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => handleJumpToSidebarZone(folder.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                        active
                          ? 'app-active-item'
                          : 'hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon className="h-4 w-4 shrink-0 text-slate-400" />
                        <span className="truncate">{folder.name}</span>
                      </span>
                      <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums dark:text-slate-400">
                        {folder.noteCount ?? 0}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </nav>

        {/* Bottom Theme Toggle */}
        <div className="border-t border-slate-200 p-3 dark:border-slate-800">
          <button
            type="button"
            onClick={() =>
              void handleUpdateSettings({
                theme: settings.theme === 'dark' ? 'light' : 'dark',
              })
            }
            className={`flex w-full items-center gap-2.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap ${
              sidebarCollapsed ? 'justify-center px-0' : ''
            }`}
            title="Chuyển chế độ Sáng / Tối"
          >
            {settings.theme === 'dark' ? (
              <Sun className="h-4 w-4 shrink-0" />
            ) : (
              <Moon className="h-4 w-4 shrink-0" />
            )}
            {!sidebarCollapsed && (
              <span>{settings.theme === 'dark' ? 'Chế độ Sáng' : 'Chế độ Tối'}</span>
            )}
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-stone-200/80 bg-white/80 backdrop-blur-md px-3 dark:border-zinc-800/80 dark:bg-zinc-900/80 sm:gap-4 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-2 lg:flex-initial">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Mở menu điều hướng"
            >
              <Menu className="h-4 w-4" />
            </button>

            {section !== 'dashboard' && (
              <button
                type="button"
                onClick={() => handleNavigateSection('dashboard')}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
                aria-label="Quay lại Tổng quan"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}

            {activeTopTitleMeta.labelKey ? (
              <EditableTitle
                value={activeTopTitleMeta.title}
                onSave={(next) => handleUpdateLabel(activeTopTitleMeta.labelKey!, next)}
                className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100"
                inputClassName="text-sm font-semibold w-36 sm:w-44"
                titleHint={`Đổi tiêu đề ${activeTopTitleMeta.title}`}
              />
            ) : (
              <span className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                {activeTopTitleMeta.title}
              </span>
            )}
          </div>

          {/* Center Global Search */}
          <div className="hidden max-w-md min-w-[160px] flex-1 lg:block">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => {
                  const val = e.target.value;
                  if (section !== 'notes' && val.trim()) {
                    guardUnsavedNavigation(() => {
                      setGlobalSearch(val);
                      setNewDraftSignal(0);
                      setNotesFilter({ type: 'all' });
                      setSection('notes');
                    });
                    return;
                  }
                  setGlobalSearch(val);
                }}
                placeholder="Tìm theo tiêu đề, nội dung hoặc tag..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-600 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-500 dark:focus:bg-slate-900"
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCreateNewNote}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap shrink-0 sm:px-3"
              title="Tạo ghi chú mới"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Tạo ghi chú</span>
              <span className="sm:hidden">Ghi chú</span>
            </button>

            <button
              type="button"
              onClick={() => handleNavigateSection('note_ai_tools')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-zinc-800 transition-colors hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0 sm:px-3"
              title={labels.noteAiToolsTitle}
            >
              <Wand2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{labels.noteAiToolsTitle}</span>
            </button>

            <button
              type="button"
              onClick={handleStartNewChat}
              className="app-primary-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold shadow-xs transition-opacity hover:opacity-90 whitespace-nowrap shrink-0 sm:px-3.5"
            >
              <GrokBotAvatar size="xs" inheritColor className="-my-1" />
              <span>{labels.assistantTitle}</span>
            </button>
          </div>
        </header>

        {/* Active View Viewport */}
        <div
          className={`min-h-0 flex-1 ${
            section === 'assistant' ? 'overflow-hidden' : 'overflow-y-auto'
          }`}
        >
          {!vaultReady ? (
            <div className="flex h-full items-center justify-center p-8 text-sm text-slate-500 dark:text-slate-400">
              Đang đồng bộ dữ liệu ghi chú...
            </div>
          ) : (
            <>
          {section === 'dashboard' && (
            <DashboardView
              summary={dashboard}
              loading={loadingDashboard}
              labels={labels}
              onUpdateLabel={handleUpdateLabel}
              onNavigate={handleNavigateSection}
              onOpenNotesFilter={handleOpenNotesFilter}
              onCreateNewNote={handleCreateNewNote}
              onStartNewChat={handleStartNewChat}
              onOpenNote={(noteId) =>
                guardUnsavedNavigation(() => {
                  setNewDraftSignal(0);
                  setSelectedNoteId(noteId);
                  setNotesFilter({ type: 'all' });
                  setSection('notes');
                })
              }
              onOpenChat={(sessionId) =>
                guardUnsavedNavigation(() => {
                  setNewChatSignal(0);
                  setSelectedSessionId(sessionId);
                  setSection('assistant');
                })
              }
              onDataChanged={() => setRefreshTick((t) => t + 1)}
            />
          )}

          {section === 'notes' && (
            <NotesView
              initialSelectedNoteId={selectedNoteId}
              newDraftSignal={newDraftSignal}
              closeEditorSignal={closeEditorSignal}
              onDirtyChange={setHasUnsavedNoteChanges}
              activeFilter={notesFilter}
              onFilterChange={setNotesFilter}
              globalSearch={globalSearch}
              scrollToZoneId={scrollToZoneId}
              onZoneScrolled={() => setScrollToZoneId(null)}
              labels={labels}
              onUpdateLabel={handleUpdateLabel}
              onBackDashboard={() => handleNavigateSection('dashboard')}
              onOpenAiTools={(noteId) =>
                guardUnsavedNavigation(() => {
                  setAiToolsNoteId(noteId ?? null);
                  setSection('note_ai_tools');
                })
              }
              onAskAiWithNote={(noteId) =>
                guardUnsavedNavigation(() => {
                  setLinkedNoteIdsForAi((prev) => Array.from(new Set([...prev, noteId])));
                  setSection('assistant');
                })
              }
              onDataChanged={() => setRefreshTick((t) => t + 1)}
            />
          )}

          {section === 'note_ai_tools' && (
            <NoteAiToolsView
              initialNoteId={aiToolsNoteId}
              titleLabel={labels.noteAiToolsTitle}
              onUpdateTitle={(next) => handleUpdateLabel('noteAiToolsTitle', next)}
              onBack={() => setSection('notes')}
              onEditNote={(noteId) => {
                setNewDraftSignal(0);
                setSelectedNoteId(noteId);
                setNotesFilter({ type: 'all' });
                setSection('notes');
              }}
              onOpenInAssistant={(noteId, sessionId) => {
                setLinkedNoteIdsForAi((prev) => Array.from(new Set([...prev, noteId])));
                if (sessionId) {
                  setNewChatSignal(0);
                  setSelectedSessionId(sessionId);
                }
                setSection('assistant');
              }}
              onDataChanged={() => setRefreshTick((t) => t + 1)}
            />
          )}

          {section === 'library' && (
            <LibraryView
              titleLabel={labels.libraryTitle}
              onUpdateTitle={(next) => handleUpdateLabel('libraryTitle', next)}
              onDataChanged={() => setRefreshTick((t) => t + 1)}
            />
          )}

          {section === 'assistant' && (
            <AssistantView
              initialSessionId={selectedSessionId}
              newChatSignal={newChatSignal}
              initialLinkedNoteIds={linkedNoteIdsForAi}
              settings={settings}
              labels={labels}
              onOpenAiTools={() => setSection('note_ai_tools')}
              onNoteCreated={(noteId) => {
                setNewDraftSignal(0);
                setSelectedNoteId(noteId);
                setNotesFilter({ type: 'all' });
                setSection('notes');
                setRefreshTick((t) => t + 1);
              }}
              onDataChanged={() => setRefreshTick((t) => t + 1)}
            />
          )}

          {section === 'settings' && (
            <SettingsView
              settings={settings}
              labels={labels}
              onUpdateSettings={handleUpdateSettings}
              onUpdateLabel={handleUpdateLabel}
              onResetLabels={handleResetLabels}
              onDataRestored={() => setRefreshTick((t) => t + 1)}
            />
          )}
            </>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmUnsavedExit}
        title="Bạn chưa lưu thay đổi"
        description="Nội dung ghi chú đang chỉnh sửa chưa được lưu. Bạn muốn thoát mà không lưu hay ở lại?"
        confirmLabel="Thoát"
        cancelLabel="Không thoát"
        destructive
        onConfirm={() => {
          setConfirmUnsavedExit(false);
          setHasUnsavedNoteChanges(false);
          const act = pendingExitActionRef.current;
          pendingExitActionRef.current = null;
          act?.();
        }}
        onCancel={() => {
          setConfirmUnsavedExit(false);
          pendingExitActionRef.current = null;
        }}
      />
    </div>
  );
}
