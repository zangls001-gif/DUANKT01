import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Brain,
  Check,
  Copy,
  ExternalLink,
  FilePlus2,
  FileText,
  Globe,
  Link2,
  MessageSquarePlus,
  RotateCw,
  Search,
  Send,
  Sparkles,
  SquareStop,
  Trash2,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatRelativeDate, markdownToHtml } from '../lib/markdown';
import type {
  AgentMode,
  AppSettings,
  ChatMessage,
  ChatSession,
  Citation,
  CustomLabels,
  Folder,
  LibraryDocument,
  Note,
  ReasoningProfile,
} from '../types/hub';
import { ConfirmDialog } from './ConfirmDialog';
import { GrokBotAvatar } from './GrokBotAvatar';

interface AssistantViewProps {
  initialSessionId?: string | null;
  newChatSignal?: number;
  initialLinkedNoteIds?: string[];
  settings: AppSettings;
  labels: CustomLabels;
  onOpenAiTools: () => void;
  onNoteCreated: (noteId: string) => void;
  onDataChanged: () => void;
}

const MODE_LABEL_MAP: Record<AgentMode, string> = {
  qa: 'Hỏi đáp',
  explain: 'Giải thích',
  compare: 'So sánh',
  synthesize: 'Tổng hợp',
};

const SPEED_PROFILES: Array<{
  id: ReasoningProfile;
  label: string;
  hint: string;
  icon: typeof Zap;
}> = [
  { id: 'fast', label: 'Nhanh', hint: 'Phản hồi tức thì cho câu hỏi ngắn gọn', icon: Zap },
  {
    id: 'balanced',
    label: 'Cân bằng',
    hint: 'Nhanh và thông minh cho đa số tác vụ',
    icon: Sparkles,
  },
  {
    id: 'deep',
    label: 'Chuyên sâu',
    hint: 'Suy luận tối đa cho phân tích phức tạp & đa nguồn',
    icon: Brain,
  },
];

const FOLLOW_UP_ACTIONS = [
  { label: 'Tóm tắt 3 ý chính', prompt: 'Hãy tóm tắt câu trả lời trên thành 3 ý chính ngắn gọn nhất.' },
  {
    label: 'Giải thích đơn giản hơn',
    prompt: 'Hãy giải thích lại nội dung trên một cách đơn giản, dễ hiểu hơn với người mới.',
  },
  {
    label: 'Cho ví dụ thực tế',
    prompt: 'Hãy bổ sung 1-2 ví dụ thực tế cụ thể minh họa cho nội dung trên.',
  },
  {
    label: 'Lập danh sách việc cần làm',
    prompt: 'Hãy chuyển nội dung trên thành danh sách các bước hành động cụ thể theo thứ tự ưu tiên.',
  },
];

export function AssistantView({
  initialSessionId,
  newChatSignal = 0,
  initialLinkedNoteIds,
  settings,
  labels,
  onOpenAiTools,
  onNoteCreated,
  onDataChanged,
}: AssistantViewProps) {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(initialSessionId ?? null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [existingNotes, setExistingNotes] = useState<Note[]>([]);
  const [readyDocs, setReadyDocs] = useState<LibraryDocument[]>([]);

  const [mode, setMode] = useState<AgentMode>(settings.defaultAgentMode);
  const [reasoningProfile, setReasoningProfile] = useState<ReasoningProfile>(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('pkh_ai_speed') : null;
    return saved === 'fast' || saved === 'deep' ? saved : 'balanced';
  });
  const [useWebSearch, setUseWebSearch] = useState<boolean>(() => {
    const saved =
      typeof window !== 'undefined' ? localStorage.getItem('pkh_ai_web_search_v2') : null;
    return saved === 'true';
  });
  const [autoSearchNotes, setAutoSearchNotes] = useState<boolean>(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('pkh_ai_auto_notes') : null;
    return saved === 'true';
  });
  const [linkedNoteIds, setLinkedNoteIds] = useState<string[]>(initialLinkedNoteIds ?? []);
  const [scopedDocIds, setScopedDocIds] = useState<string[]>([]);
  const [showContextPicker, setShowContextPicker] = useState(false);
  const [contextTab, setContextTab] = useState<'notes' | 'docs'>('notes');
  const [contextSearch, setContextSearch] = useState('');

  const [prompt, setPrompt] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamStatus, setStreamStatus] = useState('');
  const [streamDraft, setStreamDraft] = useState('');
  const [streamCitations, setStreamCitations] = useState<Citation[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);

  const [saveNoteModal, setSaveNoteModal] = useState<{
    message: ChatMessage;
    title: string;
    folderId: string;
    targetMode: 'new' | 'existing';
    overwriteNoteId: string;
  } | null>(null);
  const [confirmOverwriteNote, setConfirmOverwriteNote] = useState<{
    title: string;
    contentHtml: string;
    folderId: string | null;
    overwriteNoteId: string;
    existingNoteTitle: string;
  } | null>(null);
  const [confirmDeleteSession, setConfirmDeleteSession] = useState<ChatSession | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);

  const loadInitial = async () => {
    try {
      const [sessionList, folderList, noteList, docList] = await Promise.all([
        api.listSessions(),
        api.listFolders(),
        api.listNotes({ archived: false, trashed: false }),
        api.listDocuments(),
      ]);
      setSessions(sessionList);
      setFolders(folderList);
      setExistingNotes(noteList);
      setReadyDocs(docList.filter((d) => d.indexingStatus === 'ready'));

      const wantsBlankChat = newChatSignal > 0 && !initialSessionId;
      const targetId = wantsBlankChat
        ? null
        : initialSessionId && sessionList.some((s) => s.id === initialSessionId)
          ? initialSessionId
          : sessionList[0]?.id ?? null;

      if (targetId) {
        setActiveSessionId(targetId);
        const sess = sessionList.find((s) => s.id === targetId);
        if (sess) {
          setMode(sess.mode);
        }
        const msgs = await api.listMessages(targetId);
        setMessages(msgs);
      } else {
        setActiveSessionId(null);
        setMessages([]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tải dữ liệu Trợ lý AI.');
    }
  };

  useEffect(() => {
    void loadInitial();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSessionId, newChatSignal]);

  useEffect(() => {
    if (initialLinkedNoteIds && initialLinkedNoteIds.length > 0) {
      setLinkedNoteIds((prev) => Array.from(new Set([...prev, ...initialLinkedNoteIds])));
    }
  }, [initialLinkedNoteIds]);

  useEffect(() => {
    localStorage.setItem('pkh_ai_speed', reasoningProfile);
  }, [reasoningProfile]);

  useEffect(() => {
    localStorage.setItem('pkh_ai_web_search_v2', String(useWebSearch));
  }, [useWebSearch]);

  useEffect(() => {
    localStorage.setItem('pkh_ai_auto_notes', String(autoSearchNotes));
  }, [autoSearchNotes]);

  useEffect(() => {
    const el = messagesContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages, streamDraft]);

  const noteMap = useMemo(
    () => new Map(existingNotes.map((n) => [n.id, n])),
    [existingNotes],
  );
  const docMap = useMemo(() => new Map(readyDocs.map((d) => [d.id, d])), [readyDocs]);

  const filteredPickerNotes = useMemo(() => {
    const q = contextSearch.trim().toLowerCase();
    if (!q) return existingNotes;
    return existingNotes.filter(
      (n) =>
        n.title.toLowerCase().includes(q) ||
        (n.folderName ?? '').toLowerCase().includes(q) ||
        n.tags.some((t) => t.toLowerCase().includes(q)),
    );
  }, [existingNotes, contextSearch]);

  const filteredPickerDocs = useMemo(() => {
    const q = contextSearch.trim().toLowerCase();
    if (!q) return readyDocs;
    return readyDocs.filter(
      (d) =>
        d.title.toLowerCase().includes(q) ||
        (d.groupName ?? '').toLowerCase().includes(q),
    );
  }, [readyDocs, contextSearch]);

  const toggleLinkedNote = (id: string) => {
    setLinkedNoteIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleZoneNotes = (folderId: string) => {
    const zoneNoteIds = existingNotes.filter((n) => n.folderId === folderId).map((n) => n.id);
    if (zoneNoteIds.length === 0) return;
    const allSelected = zoneNoteIds.every((id) => linkedNoteIds.includes(id));
    if (allSelected) {
      setLinkedNoteIds((prev) => prev.filter((id) => !zoneNoteIds.includes(id)));
    } else {
      setLinkedNoteIds((prev) => Array.from(new Set([...prev, ...zoneNoteIds])));
    }
  };

  const toggleScopedDoc = (id: string) => {
    setScopedDocIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSelectSession = async (session: ChatSession) => {
    if (streaming) return;
    setActiveSessionId(session.id);
    setMode(session.mode);
    setErrorMsg(null);
    const msgs = await api.listMessages(session.id);
    setMessages(msgs);
  };

  const handleCreateSession = async () => {
    if (streaming) return;
    const created = await api.createSession(
      'Cuộc trò chuyện mới',
      settings.defaultAgentMode,
      settings.strictSourceMode,
    );
    setSessions((prev) => [created, ...prev]);
    setActiveSessionId(created.id);
    setMessages([]);
    setMode(created.mode);
    onDataChanged();
  };

  const handleDeleteSessionConfirm = async () => {
    if (!confirmDeleteSession) return;
    await api.deleteSession(confirmDeleteSession.id);
    const nextSessions = sessions.filter((s) => s.id !== confirmDeleteSession.id);
    setSessions(nextSessions);
    setConfirmDeleteSession(null);
    if (activeSessionId === confirmDeleteSession.id) {
      if (nextSessions[0]) {
        await handleSelectSession(nextSessions[0]);
      } else {
        setActiveSessionId(null);
        setMessages([]);
      }
    }
    onDataChanged();
  };

  const handleSend = async (customPrompt?: string) => {
    const text = (customPrompt ?? prompt).trim();
    if (!text || streaming) return;

    setErrorMsg(null);
    setLastFailedPrompt(null);
    let sessionId = activeSessionId;
    if (!sessionId) {
      const created = await api.createSession(
        text.slice(0, 50),
        mode,
        settings.strictSourceMode,
      );
      setSessions((prev) => [created, ...prev]);
      sessionId = created.id;
      setActiveSessionId(sessionId);
    }

    const optimisticUser: ChatMessage = {
      id: `temp-${Date.now()}`,
      sessionId,
      role: 'user',
      content: text,
      mode,
      citations: [],
      scopedDocIds: [...scopedDocIds],
      linkedNoteIds: [...linkedNoteIds],
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);
    if (!customPrompt) setPrompt('');
    setStreaming(true);
    setStreamStatus('Đang kết nối Gemini AI...');
    setStreamDraft('');
    setStreamCitations([]);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await api.askAgentStream(
        sessionId,
        {
          prompt: text,
          mode,
          reasoningProfile,
          useWebSearch: scopedDocIds.length === 0 ? useWebSearch : false,
          autoSearchNotes,
          strictMode: settings.strictSourceMode,
          scopedDocIds,
          linkedNoteIds,
        },
        {
          onStatus: (statusText) => {
            setStreamStatus(statusText);
          },
          onDelta: (delta) => {
            setStreamDraft((prev) => prev + delta);
          },
          onCitations: (cits) => {
            setStreamCitations(cits);
          },
          onDone: async (savedAssistant) => {
            setStreaming(false);
            setStreamStatus('');
            setStreamDraft('');
            setStreamCitations([]);
            setMessages((prev) => {
              const withoutTemp = prev.filter((m) => m.id !== optimisticUser.id);
              return [
                ...withoutTemp,
                { ...optimisticUser, id: `user-${Date.now()}` },
                savedAssistant,
              ];
            });
            const refreshedSessions = await api.listSessions();
            setSessions(refreshedSessions);
            onDataChanged();
          },
          onError: (errText) => {
            setStreaming(false);
            setStreamStatus('');
            setStreamDraft('');
            setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
            if (!customPrompt) setPrompt(text);
            setLastFailedPrompt(text);
            setErrorMsg(errText);
          },
        },
        controller.signal,
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
        if (!customPrompt) setPrompt(text);
        setLastFailedPrompt(text);
        setErrorMsg(err instanceof Error ? err.message : 'Không thể nhận phản hồi từ AI.');
      }
      setStreaming(false);
      setStreamStatus('');
      setStreamDraft('');
    } finally {
      abortRef.current = null;
    }
  };

  const handleStopStreaming = () => {
    abortRef.current?.abort();
    setStreaming(false);
    setStreamStatus('');
  };

  const handleRegenerateLast = (assistantIdx: number) => {
    if (streaming) return;
    for (let i = assistantIdx - 1; i >= 0; i--) {
      if (messages[i].role === 'user') {
        void handleSend(messages[i].content);
        break;
      }
    }
  };

  const handleCopy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1500);
  };

  const handleOpenSaveAsNote = (message: ChatMessage) => {
    const firstLine = message.content
      .split('\n')
      .map((l) => l.replace(/^#+\s*/, '').trim())
      .find(Boolean);
    setSaveNoteModal({
      message,
      title: firstLine ? firstLine.slice(0, 72) : 'Ghi chú từ Trợ lý AI',
      folderId: folders[0]?.id ?? '',
      targetMode: 'new',
      overwriteNoteId: existingNotes[0]?.id ?? '',
    });
  };

  const handleSubmitSaveAsNote = async (confirmed = false) => {
    if (!saveNoteModal) return;
    const contentHtml = markdownToHtml(saveNoteModal.message.content);

    try {
      const saved = await api.createNoteFromAi({
        title: saveNoteModal.title,
        contentHtml,
        folderId: saveNoteModal.folderId || null,
        tags: ['ai-qa', saveNoteModal.message.mode],
        sourceLinks: (saveNoteModal.message.citations ?? []).map((c) => ({
          documentId: c.documentId ?? null,
          documentTitle: c.title,
          excerpt: c.excerpt,
        })),
        overwriteNoteId:
          saveNoteModal.targetMode === 'existing' ? saveNoteModal.overwriteNoteId : null,
        confirmed,
      });
      setSaveNoteModal(null);
      setConfirmOverwriteNote(null);
      onDataChanged();
      onNoteCreated(saved.id);
    } catch (err) {
      const e = err as Error & {
        status?: number;
        payload?: { requiresConfirmation?: boolean; existingNoteTitle?: string };
      };
      if (e.status === 409 && e.payload?.requiresConfirmation) {
        setConfirmOverwriteNote({
          title: saveNoteModal.title,
          contentHtml,
          folderId: saveNoteModal.folderId || null,
          overwriteNoteId: saveNoteModal.overwriteNoteId,
          existingNoteTitle: e.payload.existingNoteTitle || 'Ghi chú đã chọn',
        });
      } else {
        setErrorMsg(e.message);
      }
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden lg:flex-row">
      {/* Sessions History Rail */}
      <aside className="max-h-44 w-full shrink-0 overflow-y-auto border-b border-zinc-200 bg-zinc-50/60 p-3 dark:border-zinc-800 dark:bg-zinc-900/40 lg:max-h-none lg:w-64 lg:border-b-0 lg:border-r">
        <button
          type="button"
          onClick={() => void handleCreateSession()}
          disabled={streaming}
          className="app-primary-btn flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
        >
          <MessageSquarePlus className="h-4 w-4" />
          Cuộc trò chuyện mới
        </button>

        <div className="mt-4 space-y-1">
          {sessions.length > 0 ? (
            sessions.map((s) => {
              const active = s.id === activeSessionId;
              return (
                <div
                  key={s.id}
                  onClick={() => void handleSelectSession(s)}
                  className={`btn-fx-row group flex items-center justify-between gap-2 rounded-lg px-3 py-2 ${
                    active
                      ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                      : 'text-slate-700 hover:bg-slate-200/50 dark:text-slate-300 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleSelectSession(s);
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate text-sm font-medium">{s.title}</div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] opacity-70">
                      <span>{MODE_LABEL_MAP[s.mode] || s.mode}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatRelativeDate(s.updatedAt)}
                      </span>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDeleteSession(s);
                    }}
                    className="hidden rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400 group-hover:inline-flex"
                    aria-label={`Xóa cuộc trò chuyện ${s.title}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })
          ) : (
            <p className="px-2 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
              Chưa có lịch sử trò chuyện nào.
            </p>
          )}
        </div>
      </aside>

      {/* Main Conversation Stream */}
      <main className="app-bg relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Reasoning Speed & Context Link Bar */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-2.5 dark:border-zinc-800">
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="flex items-center gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-900"
              title="Chọn tốc độ và mức độ suy luận của AI"
            >
              {SPEED_PROFILES.map((item) => {
                const Icon = item.icon;
                const active = reasoningProfile === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setReasoningProfile(item.id)}
                    title={item.hint}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white text-blue-700 shadow-xs dark:bg-slate-800 dark:text-blue-300'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setUseWebSearch((v) => !v)}
              disabled={scopedDocIds.length > 0}
              title={
                scopedDocIds.length > 0
                  ? 'Tạm tắt khi đang chọn Tài liệu Thư viện để tập trung vào tài liệu'
                  : 'Bật/tắt tra cứu Google Search trực tiếp cho thông tin mới nhất'
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-45 whitespace-nowrap shrink-0 ${
                useWebSearch && scopedDocIds.length === 0
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/70'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              Tìm Web
            </button>

            <button
              type="button"
              onClick={() => setAutoSearchNotes((v) => !v)}
              title="Tự động tìm và đọc các ghi chú liên quan đến câu hỏi của bạn"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                autoSearchNotes
                  ? 'border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/70'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
              }`}
            >
              <Search className="h-3.5 w-3.5" />
              Tự tra cứu Ghi chú
            </button>

            <button
              type="button"
              onClick={() => setShowContextPicker((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                linkedNoteIds.length > 0 || scopedDocIds.length > 0 || showContextPicker
                  ? 'border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/70'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              Liên kết ({linkedNoteIds.length + scopedDocIds.length})
            </button>

            <button
              type="button"
              onClick={onOpenAiTools}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              <Wand2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              {labels.noteAiToolsTitle}
            </button>
          </div>
        </div>

        {/* Collapsible Linked Notes & Library Docs Context Picker */}
        {showContextPicker && (
          <div className="border-b border-slate-200 bg-slate-50/80 px-5 py-4 dark:border-slate-800 dark:bg-slate-900/70">
            <div className="mx-auto max-w-3xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setContextTab('notes')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      contextTab === 'notes'
                        ? 'bg-blue-600 text-white'
                        : 'border border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                    }`}
                  >
                    Ghi chú cá nhân ({linkedNoteIds.length}/{existingNotes.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setContextTab('docs')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      contextTab === 'docs'
                        ? 'bg-blue-600 text-white'
                        : 'border border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                    }`}
                  >
                    Tài liệu Thư viện ({scopedDocIds.length}/{readyDocs.length})
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  {(linkedNoteIds.length > 0 || scopedDocIds.length > 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        setLinkedNoteIds([]);
                        setScopedDocIds([]);
                      }}
                      className="text-xs text-red-600 hover:underline dark:text-red-400"
                    >
                      Bỏ chọn tất cả
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowContextPicker(false)}
                    className="rounded-md p-1 text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                    aria-label="Đóng chọn ngữ cảnh"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <input
                type="search"
                value={contextSearch}
                onChange={(e) => setContextSearch(e.target.value)}
                placeholder={
                  contextTab === 'notes'
                    ? 'Tìm ghi chú theo tiêu đề, vùng hoặc tag...'
                    : 'Tìm tài liệu đã lập chỉ mục...'
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />

              {contextTab === 'notes' ? (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Chọn nhanh theo vùng:
                    </span>
                    {folders.map((f) => {
                      const zoneIds = existingNotes
                        .filter((n) => n.folderId === f.id)
                        .map((n) => n.id);
                      const allInZone =
                        zoneIds.length > 0 && zoneIds.every((id) => linkedNoteIds.includes(id));
                      return (
                        <button
                          key={f.id}
                          type="button"
                          disabled={zoneIds.length === 0}
                          onClick={() => toggleZoneNotes(f.id)}
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors disabled:opacity-40 ${
                            allInZone
                              ? 'border-blue-400 bg-blue-50 text-blue-700 dark:border-blue-700 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/70'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                          }`}
                        >
                          {f.name} ({zoneIds.length})
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid max-h-44 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                    {filteredPickerNotes.length > 0 ? (
                      filteredPickerNotes.map((n) => {
                        const checked = linkedNoteIds.includes(n.id);
                        return (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => toggleLinkedNote(n.id)}
                            className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                              checked
                                ? 'border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-200'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-semibold">{n.title || '(Không có tiêu đề)'}</div>
                              <div className="truncate text-[11px] opacity-70">
                                {n.folderName || 'Chưa phân loại'}
                              </div>
                            </div>
                            <span
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                checked
                                  ? 'border-blue-600 bg-blue-600 text-white'
                                  : 'border-slate-300 dark:border-slate-600'
                              }`}
                            >
                              {checked && <Check className="h-3 w-3" />}
                            </span>
                          </button>
                        );
                      })
                    ) : (
                      <div className="col-span-2 py-3 text-center text-xs text-slate-500">
                        Không có ghi chú phù hợp.
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid max-h-44 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                  {filteredPickerDocs.length > 0 ? (
                    filteredPickerDocs.map((d) => {
                      const checked = scopedDocIds.includes(d.id);
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => toggleScopedDoc(d.id)}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                            checked
                              ? 'border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-200'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-semibold">{d.title}</div>
                            <div className="truncate text-[11px] opacity-70">
                              {d.groupName || 'Thư viện'}
                            </div>
                          </div>
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                              checked
                                ? 'border-blue-600 bg-blue-600 text-white'
                                : 'border-slate-300 dark:border-slate-600'
                            }`}
                          >
                            {checked && <Check className="h-3 w-3" />}
                          </span>
                        </button>
                      );
                    })
                  ) : (
                    <div className="col-span-2 py-3 text-center text-xs text-slate-500">
                      Chưa có tài liệu nào lập chỉ mục xong trong Thư viện.
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Messages Feed */}
        <div ref={messagesContainerRef} className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          {errorMsg && (
            <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300">
              <span className="min-w-0 flex-1">{errorMsg}</span>
              <div className="flex items-center gap-2 shrink-0">
                {lastFailedPrompt && (
                  <button
                    type="button"
                    onClick={() => void handleSend(lastFailedPrompt)}
                    className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-800 dark:bg-red-950 dark:text-red-200 dark:hover:bg-red-900/70"
                  >
                    <RotateCw className="h-3 w-3" />
                    Thử lại
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setLastFailedPrompt(null);
                  }}
                  className="text-xs underline"
                >
                  Đóng
                </button>
              </div>
            </div>
          )}

          {messages.length === 0 && !streaming ? (
            <div className="py-4" />
          ) : (
            messages.map((msg, msgIndex) => {
              const linkedNames = (msg.linkedNoteIds ?? [])
                .map((id) => noteMap.get(id)?.title)
                .filter(Boolean) as string[];
              const isLastAssistant =
                msg.role === 'assistant' && msgIndex === messages.length - 1 && !streaming;

              return (
                <div
                  key={msg.id}
                  className={`mx-auto max-w-3xl rounded-xl border p-5 transition-colors ${
                    msg.role === 'user'
                      ? 'border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900/70'
                      : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                  }`}
                >
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <div className="flex flex-wrap items-center gap-2">
                      {msg.role === 'assistant' && <GrokBotAvatar size="xs" />}
                      <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                        {msg.role === 'user' ? 'Bạn' : 'Trợ lý AI'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{MODE_LABEL_MAP[msg.mode] || msg.mode}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatRelativeDate(msg.createdAt)}
                      </span>
                      {linkedNames.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-blue-600 dark:text-blue-400">
                            Liên kết {linkedNames.length} ghi chú
                          </span>
                        </>
                      )}
                    </div>

                    {msg.role === 'assistant' && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isLastAssistant && (
                          <button
                            type="button"
                            onClick={() => handleRegenerateLast(msgIndex)}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                            title="Tạo lại câu trả lời khác"
                          >
                            <RotateCw className="h-3.5 w-3.5" />
                            Tạo lại
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleCopy(msg.id, msg.content)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          {copiedId === msg.id ? (
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          {copiedId === msg.id ? 'Đã chép' : 'Sao chép'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenSaveAsNote(msg)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                        >
                          <FilePlus2 className="h-3.5 w-3.5" />
                          Lưu thành Ghi chú
                        </button>
                      </div>
                    )}
                  </div>

                  {msg.role === 'user' ? (
                    <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-slate-900 dark:text-slate-100">
                      {msg.content}
                    </p>
                  ) : (
                    <>
                      <div
                        className="rich-content text-[15px] text-slate-800 dark:text-slate-200"
                        dangerouslySetInnerHTML={{ __html: markdownToHtml(msg.content) }}
                      />
                      {msg.citations && msg.citations.length > 0 && (
                        <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                            Nguồn tham chiếu ({msg.citations.length})
                          </div>
                          <div className="mt-1.5 space-y-1">
                            {msg.citations.map((c) => (
                              <div
                                key={c.index}
                                className="text-xs text-slate-600 dark:text-slate-400"
                              >
                                <span className="font-mono text-[11px] text-blue-600 dark:text-blue-400">
                                  [{c.index}]
                                </span>{' '}
                                {c.url ? (
                                  <a
                                    href={c.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 font-medium text-blue-600 hover:underline dark:text-blue-400"
                                  >
                                    {c.title}
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                ) : (
                                  <span className="font-medium text-slate-800 dark:text-slate-200">
                                    {c.title}
                                  </span>
                                )}
                                {c.excerpt && (
                                  <span className="ml-1.5 text-slate-500 dark:text-slate-400">
                                    — “{c.excerpt.slice(0, 120)}
                                    {c.excerpt.length > 120 ? '...' : ''}”
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {isLastAssistant && (
                        <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
                          <span className="mr-1 text-[11px] font-medium text-slate-400">
                            Đi sâu thêm:
                          </span>
                          {FOLLOW_UP_ACTIONS.map((act) => (
                            <button
                              key={act.label}
                              type="button"
                              onClick={() => void handleSend(act.prompt)}
                              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200 dark:hover:border-blue-700 dark:hover:bg-blue-950/60 dark:hover:text-blue-200"
                            >
                              {act.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })
          )}

          {streaming && (
            <div className="mx-auto max-w-3xl rounded-2xl border border-teal-200 bg-white p-5 shadow-xs dark:border-teal-900 dark:bg-zinc-900">
              <div className="mb-2 flex items-center justify-between text-xs text-stone-500">
                <span className="inline-flex items-center gap-2 font-semibold text-teal-700 dark:text-teal-400">
                  <GrokBotAvatar size="xs" mood="thinking" />
                  Trợ lý AI · {streamStatus || 'Đang trả lời...'}
                </span>
              </div>
              <div
                className="rich-content text-[15px] text-slate-800 dark:text-slate-200"
                dangerouslySetInnerHTML={{
                  __html: markdownToHtml(streamDraft || `_${streamStatus || 'Đang suy nghĩ câu trả lời...'}_`),
                }}
              />
              {streamCitations.length > 0 && (
                <div className="mt-3 border-t border-slate-100 pt-2 text-xs text-slate-500 dark:border-slate-800">
                  Đang đối chiếu {streamCitations.length} nguồn tham chiếu...
                </div>
              )}
            </div>
          )}

        </div>

        {/* Attached Context Summary + Prompt Input */}
        <div className="border-t border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950">
          {(linkedNoteIds.length > 0 || scopedDocIds.length > 0) && (
            <div className="mx-auto mb-2.5 flex max-w-3xl flex-wrap items-center gap-1.5">
              {linkedNoteIds.map((nid) => {
                const note = noteMap.get(nid);
                if (!note) return null;
                return (
                  <span
                    key={nid}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/80 px-2.5 py-1 text-xs font-medium text-blue-700 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-300"
                  >
                    <FileText className="h-3 w-3 shrink-0" />
                    <span className="max-w-[180px] truncate">{note.title || '(Không có tiêu đề)'}</span>
                    <button
                      type="button"
                      onClick={() => toggleLinkedNote(nid)}
                      className="rounded hover:bg-blue-200/60 dark:hover:bg-blue-900"
                      aria-label={`Bỏ liên kết ghi chú ${note.title}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                );
              })}
              {scopedDocIds.map((did) => {
                const doc = docMap.get(did);
                if (!doc) return null;
                return (
                  <span
                    key={did}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/80 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300"
                  >
                    <BookOpen className="h-3 w-3 shrink-0" />
                    <span className="max-w-[180px] truncate">{doc.title}</span>
                    <button
                      type="button"
                      onClick={() => toggleScopedDoc(did)}
                      className="rounded hover:bg-emerald-200/60 dark:hover:bg-emerald-900"
                      aria-label={`Bỏ liên kết tài liệu ${doc.title}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}

          <div className="mx-auto flex max-w-3xl items-end gap-3">
            <textarea
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder="Nhập câu hỏi tại đây (có thể liên kết ghi chú hoặc tài liệu ở thanh trên)..."
              className="min-h-[48px] flex-1 resize-none rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-600 focus:bg-white dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-500 dark:focus:bg-slate-900"
            />
            {streaming ? (
              <button
                type="button"
                onClick={handleStopStreaming}
                className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-red-600 px-4 text-sm font-medium text-white hover:bg-red-700 whitespace-nowrap shrink-0"
              >
                <SquareStop className="h-4 w-4" />
                Dừng
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={!prompt.trim()}
                className="app-primary-btn inline-flex h-11 items-center gap-1.5 rounded-xl px-4 text-sm font-medium transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Send className="h-4 w-4" />
                Gửi
              </button>
            )}
          </div>
        </div>
      </main>

      {/* Save AI Answer as Note Modal */}
      {saveNoteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Lưu câu trả lời vào Quản lý Ghi chú
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Lưu nội dung trả lời thành ghi chú cá nhân để tham khảo lại sau.
            </p>

            <div className="mt-4 space-y-3">
              <div className="flex gap-2 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() =>
                    setSaveNoteModal({ ...saveNoteModal, targetMode: 'new' })
                  }
                  className={`flex-1 rounded-md py-1.5 text-xs font-medium ${
                    saveNoteModal.targetMode === 'new'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Tạo ghi chú mới
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSaveNoteModal({ ...saveNoteModal, targetMode: 'existing' })
                  }
                  disabled={existingNotes.length === 0}
                  className={`flex-1 rounded-md py-1.5 text-xs font-medium disabled:opacity-40 ${
                    saveNoteModal.targetMode === 'existing'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Cập nhật ghi chú cũ
                </button>
              </div>

              {saveNoteModal.targetMode === 'existing' ? (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Ghi chú đích (sẽ yêu cầu xác nhận ghi đè)
                  </label>
                  <select
                    value={saveNoteModal.overwriteNoteId}
                    onChange={(e) =>
                      setSaveNoteModal({
                        ...saveNoteModal,
                        overwriteNoteId: e.target.value,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    {existingNotes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title || '(Không có tiêu đề)'}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Tiêu đề ghi chú
                </label>
                <input
                  type="text"
                  value={saveNoteModal.title}
                  onChange={(e) =>
                    setSaveNoteModal({ ...saveNoteModal, title: e.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Vùng ghi chú
                </label>
                <select
                  value={saveNoteModal.folderId}
                  onChange={(e) =>
                    setSaveNoteModal({ ...saveNoteModal, folderId: e.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="">Chưa phân loại</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setSaveNoteModal(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => void handleSubmitSaveAsNote(false)}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
              >
                Lưu ghi chú
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmOverwriteNote)}
        title="Xác nhận ghi đè ghi chú hiện có"
        description={`Cập nhật "${confirmOverwriteNote?.existingNoteTitle}" sẽ ghi đè nội dung trước đó của ghi chú này. Bạn chắc chắn muốn tiếp tục?`}
        confirmLabel="Ghi đè ghi chú"
        destructive
        onConfirm={() => void handleSubmitSaveAsNote(true)}
        onCancel={() => setConfirmOverwriteNote(null)}
      />

      <ConfirmDialog
        open={Boolean(confirmDeleteSession)}
        title="Xóa cuộc trò chuyện"
        description={`Xóa cuộc trò chuyện "${confirmDeleteSession?.title}" và toàn bộ tin nhắn đã lưu?`}
        confirmLabel="Xóa cuộc trò chuyện"
        destructive
        onConfirm={() => void handleDeleteSessionConfirm()}
        onCancel={() => setConfirmDeleteSession(null)}
      />
    </div>
  );
}
