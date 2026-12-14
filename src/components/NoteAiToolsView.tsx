import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ListChecks,
  Loader2,
  Pencil,
  Plus,
  Send,
  Sparkles,
} from 'lucide-react';
import { api } from '../lib/api';
import { markdownToHtml } from '../lib/markdown';
import type { Citation, Folder, Note } from '../types/hub';
import { ConfirmDialog } from './ConfirmDialog';
import { EditableTitle } from './EditableTitle';
import { GrokBotAvatar } from './GrokBotAvatar';

interface NoteAiToolsViewProps {
  initialNoteId?: string | null;
  titleLabel: string;
  onUpdateTitle: (nextTitle: string) => void;
  onBack: () => void;
  onEditNote: (noteId: string) => void;
  onOpenInAssistant?: (noteId: string, sessionId?: string) => void;
  onDataChanged: () => void;
}

type ToolResultState =
  | { type: 'summarize'; summary: string }
  | {
      type: 'agent_answer';
      answer: string;
      sessionId: string;
      prompt: string;
      citations: Citation[];
    }
  | { type: 'extract_tasks'; tasks: string[] }
  | null;

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(
    2,
    '0',
  )}/${d.getFullYear()}`;
}

export function NoteAiToolsView({
  initialNoteId,
  titleLabel,
  onUpdateTitle,
  onBack,
  onEditNote,
  onOpenInAssistant,
  onDataChanged,
}: NoteAiToolsViewProps) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [tags, setTags] = useState<Array<{ name: string; count: number }>>([]);
  const [loading, setLoading] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFolderId, setSelectedFolderId] = useState<string>('all');
  const [selectedTag, setSelectedTag] = useState<string>('all');
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(initialNoteId ?? null);

  const [semanticMatches, setSemanticMatches] = useState<Map<string, string> | null>(null);
  const [runningAction, setRunningAction] = useState<string | null>(null);
  const [toolResult, setToolResult] = useState<ToolResultState>(null);
  const [agentPrompt, setAgentPrompt] = useState('');
  const [agentStreamText, setAgentStreamText] = useState('');
  const [agentStatusText, setAgentStatusText] = useState('');
  const [selectedTasksToSave, setSelectedTasksToSave] = useState<Record<number, boolean>>({});
  const [statusBanner, setStatusBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );

  const [confirmApply, setConfirmApply] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [applyingEdit, setApplyingEdit] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const [noteList, folderList, tagList] = await Promise.all([
        api.listNotes({ trashed: false }),
        api.listFolders(),
        api.listTags(),
      ]);
      setNotes(noteList);
      setFolders(folderList);
      setTags(tagList);
      if (initialNoteId && noteList.some((n) => n.id === initialNoteId)) {
        setSelectedNoteId(initialNoteId);
      } else if (!selectedNoteId && noteList.length > 0) {
        setSelectedNoteId(noteList[0].id);
      }
    } catch (err) {
      setStatusBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Không thể tải danh sách ghi chú.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialNoteId]);

  const filteredNotes = useMemo(() => {
    let list = notes.filter((n) => {
      if (selectedFolderId !== 'all' && n.folderId !== selectedFolderId) return false;
      if (selectedTag !== 'all' && !n.tags.includes(selectedTag)) return false;
      if (semanticMatches) {
        return semanticMatches.has(n.id);
      }
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        return (
          n.title.toLowerCase().includes(q) ||
          n.contentText.toLowerCase().includes(q) ||
          n.tags.some((t) => t.toLowerCase().includes(q))
        );
      }
      return true;
    });
    if (semanticMatches) {
      const order = Array.from(semanticMatches.keys());
      list = [...list].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    }
    return list;
  }, [notes, selectedFolderId, selectedTag, searchQuery, semanticMatches]);

  const selectedNote =
    notes.find((n) => n.id === selectedNoteId) ?? filteredNotes[0] ?? null;

  const handleSemanticSearch = async () => {
    const q = searchQuery.trim();
    if (!q) {
      setStatusBanner({
        kind: 'err',
        text: 'Hãy nhập từ khóa hoặc câu mô tả ý nghĩa vào ô tìm kiếm trước.',
      });
      return;
    }
    setRunningAction('semantic_search');
    setStatusBanner(null);
    try {
      const res = await api.runNoteAiTool({ action: 'semantic_search', query: q });
      if (res.action === 'semantic_search') {
        const map = new Map(res.matches.map((m) => [m.noteId, m.reason]));
        setSemanticMatches(map);
        if (res.matches.length > 0) {
          setSelectedNoteId(res.matches[0].noteId);
        } else {
          setStatusBanner({
            kind: 'err',
            text: 'Không tìm thấy ghi chú nào phù hợp về mặt ngữ nghĩa.',
          });
        }
      }
    } catch (err) {
      setStatusBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Tìm kiếm theo ý nghĩa thất bại.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleRunTool = async (action: 'summarize' | 'extract_tasks') => {
    if (!selectedNote) {
      setStatusBanner({ kind: 'err', text: 'Vui lòng chọn một ghi chú ở cột bên trái.' });
      return;
    }
    setRunningAction(action);
    setStatusBanner(null);
    try {
      const res = await api.runNoteAiTool({ action, noteId: selectedNote.id });
      if (res.action === 'summarize') {
        setToolResult({ type: 'summarize', summary: res.summary });
      } else if (res.action === 'extract_tasks') {
        setToolResult({ type: 'extract_tasks', tasks: res.tasks });
        const initChecked: Record<number, boolean> = {};
        res.tasks.forEach((_, idx) => {
          initChecked[idx] = true;
        });
        setSelectedTasksToSave(initChecked);
      }
    } catch (err) {
      setStatusBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Không thể thực thi công cụ AI.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleRunAgentAnswer = async (customPrompt?: string) => {
    if (!selectedNote) {
      setStatusBanner({ kind: 'err', text: 'Vui lòng chọn một ghi chú ở cột bên trái.' });
      return;
    }
    const finalPrompt =
      (customPrompt ?? agentPrompt).trim() ||
      'Hãy đọc kỹ ghi chú này, giải đáp các câu hỏi/vấn đề bên trong và đưa ra câu trả lời chi tiết, hữu ích nhất.';

    setRunningAction('agent_answer');
    setStatusBanner(null);
    setAgentStreamText('');
    setAgentStatusText('Đang kết nối Agent AI...');
    setToolResult(null);

    try {
      const session = await api.createSession(
        `Agent AI: ${selectedNote.title || 'Ghi chú'}`,
        'qa',
        false,
      );

      let fullAnswer = '';
      let collectedCitations: Citation[] = [];
      await api.askAgentStream(
        session.id,
        {
          prompt: finalPrompt,
          mode: 'qa',
          reasoningProfile: 'balanced',
          strictMode: false,
          scopedDocIds: [],
          linkedNoteIds: [selectedNote.id],
        },
        {
          onStatus: (statusText) => setAgentStatusText(statusText),
          onDelta: (chunk) => {
            fullAnswer += chunk;
            setAgentStreamText(fullAnswer);
          },
          onCitations: (citations) => {
            collectedCitations = citations;
          },
          onDone: (message) => {
            setToolResult({
              type: 'agent_answer',
              answer: message.content || fullAnswer,
              sessionId: session.id,
              prompt: finalPrompt,
              citations: message.citations ?? collectedCitations,
            });
            setAgentStreamText('');
            setAgentStatusText('');
            onDataChanged();
          },
          onError: (errMsg) => {
            setStatusBanner({ kind: 'err', text: errMsg });
          },
        },
      );
    } catch (err) {
      setStatusBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Không thể kết nối Agent AI.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleConfirmApplyAction = async () => {
    if (!confirmApply) return;
    setApplyingEdit(true);
    try {
      await confirmApply.onConfirm();
      setConfirmApply(null);
      await loadData();
      onDataChanged();
    } catch (err) {
      setStatusBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Không thể áp dụng thay đổi.',
      });
    } finally {
      setApplyingEdit(false);
    }
  };

  const handleSaveExtractedTasks = async () => {
    if (toolResult?.type !== 'extract_tasks' || !selectedNote) return;
    const chosen = toolResult.tasks.filter((_, idx) => selectedTasksToSave[idx]);
    if (chosen.length === 0) return;

    setRunningAction('save_tasks');
    try {
      for (const taskTitle of chosen) {
        await api.createTask(taskTitle, selectedNote.id);
      }
      onDataChanged();
      setStatusBanner({
        kind: 'ok',
        text: `Đã lưu ${chosen.length} đầu việc vào danh sách Đầu việc chưa xong.`,
      });
    } catch (err) {
      setStatusBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Không thể lưu đầu việc.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-6 py-6">
      {/* Top Header matching Screenshot 3 */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5 dark:border-slate-800">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Quay lại
            </button>
            <EditableTitle
              as="h1"
              value={titleLabel}
              onSave={onUpdateTitle}
              alwaysShowIcon
              className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100"
              inputClassName="text-lg font-bold"
              titleHint="Đổi tên tiêu đề Công cụ Ghi chú AI"
            />
          </div>
          <p className="mt-2 max-w-3xl text-sm text-slate-600 dark:text-slate-400">
            Lọc theo chủ đề, tìm ghi chú theo từ khóa hoặc ý nghĩa rồi chọn công cụ Gemini AI. Hệ
            thống chỉ áp dụng khi bạn xác nhận, không tự ý ghi đè nội dung gốc.
          </p>
        </div>

        <button
          type="button"
          disabled={!selectedNote}
          onClick={() => selectedNote && onEditNote(selectedNote.id)}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap shrink-0"
        >
          <Pencil className="h-3.5 w-3.5" />
          Chỉnh sửa ghi chú đang chọn
        </button>
      </div>

      {statusBanner && (
        <div
          className={`flex items-center justify-between rounded-xl border px-4 py-2.5 text-xs font-medium ${
            statusBanner.kind === 'err'
              ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300'
              : 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300'
          }`}
        >
          <span>{statusBanner.text}</span>
          <button type="button" onClick={() => setStatusBanner(null)} className="ml-4 underline">
            Đóng
          </button>
        </div>
      )}

      {/* Main 2-column Workspace matching Screenshot 3 */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Panel: Note Selector & Preview */}
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Chọn chủ đề & ghi chú
            </h2>
            <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {filteredNotes.length}/{notes.length} ghi chú
            </span>
          </div>

          <input
            type="search"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (semanticMatches) setSemanticMatches(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleSemanticSearch();
            }}
            placeholder="Tìm theo từ khóa, nội dung hoặc ý nghĩa..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-600 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-500 dark:focus:bg-slate-900"
          />

          <div className="grid grid-cols-2 gap-2.5">
            <select
              value={selectedFolderId}
              onChange={(e) => setSelectedFolderId(e.target.value)}
              aria-label="Lọc theo chủ đề"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-800 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <option value="all">Tất cả chủ đề</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>

            <select
              value={selectedTag}
              onChange={(e) => setSelectedTag(e.target.value)}
              aria-label="Lọc theo tag"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-800 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <option value="all">Tất cả tags</option>
              {tags.map((t) => (
                <option key={t.name} value={t.name}>
                  #{t.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={runningAction === 'semantic_search'}
              onClick={() => void handleSemanticSearch()}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs font-semibold text-blue-600 transition-colors hover:bg-blue-100 disabled:opacity-50 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/70 dark:hover:text-blue-200"
            >
              {runningAction === 'semantic_search' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              Tìm theo ý nghĩa (AI)
            </button>
            {semanticMatches && (
              <button
                type="button"
                onClick={() => setSemanticMatches(null)}
                className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap"
              >
                Xóa lọc AI
              </button>
            )}
          </div>

          {/* Selectable notes list */}
          <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
            {loading ? (
              <div className="h-16 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
            ) : filteredNotes.length > 0 ? (
              filteredNotes.map((note) => {
                const isSelected = selectedNote?.id === note.id;
                const aiReason = semanticMatches?.get(note.id);
                return (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => {
                      setSelectedNoteId(note.id);
                      setToolResult(null);
                    }}
                    className={`w-full rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                      isSelected
                        ? 'border-blue-200 bg-blue-50/80 dark:border-blue-800 dark:bg-blue-950/50'
                        : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div
                      className={`truncate text-sm font-semibold ${
                        isSelected
                          ? 'text-blue-700 dark:text-blue-300'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {note.title || '(Không có tiêu đề)'}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {note.folderName || 'Chưa phân loại'}
                    </div>
                    {aiReason && (
                      <div className="mt-1 text-[11px] text-blue-600 dark:text-blue-400">
                        Lý do phù hợp: {aiReason}
                      </div>
                    )}
                  </button>
                );
              })
            ) : (
              <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Không có ghi chú phù hợp với bộ lọc hiện tại.
              </div>
            )}
          </div>

          {/* Selected Note Preview */}
          {selectedNote && (
            <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <div className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                  {selectedNote.title || '(Không có tiêu đề)'}
                </div>
                <button
                  type="button"
                  onClick={() => onEditNote(selectedNote.id)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400 whitespace-nowrap shrink-0"
                >
                  <Pencil className="h-3 w-3" />
                  Quay lại sửa
                </button>
              </div>
              <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>{selectedNote.folderName || 'Chưa phân loại'}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {formatDate(selectedNote.updatedAt)}
                </span>
              </div>
              <div className="mt-2.5 max-h-40 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs leading-relaxed whitespace-pre-wrap text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                {selectedNote.contentText || '(Ghi chú trống)'}
              </div>
            </div>
          )}
        </section>

        {/* Right Panel: 3 AI Tools + Result Panel */}
        <section className="space-y-4 lg:col-span-7">
          {/* 1. Summarize */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-start gap-3.5">
              <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-zinc-700 dark:text-zinc-300" />
              <div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  1. Tóm tắt nội dung
                </h3>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  Tạo đoạn tóm tắt và các ý chính nổi bật.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={!selectedNote || runningAction !== null}
              onClick={() => void handleRunTool('summarize')}
              className="app-primary-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              {runningAction === 'summarize' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Tóm tắt ngay
            </button>
          </div>

          {/* 2. Extract Tasks */}
          <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-start gap-3.5">
              <ListChecks className="mt-0.5 h-5 w-5 shrink-0 text-zinc-700 dark:text-zinc-300" />
              <div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  2. Trích xuất công việc
                </h3>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  Chuyển các hành động, mục tiêu trong ghi chú thành danh sách việc cần làm.
                </p>
                <button
                  type="button"
                  disabled={!selectedNote || runningAction !== null}
                  onClick={() => void handleRunTool('extract_tasks')}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-4 py-2 text-xs font-semibold text-zinc-700 transition-colors hover:bg-zinc-50 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:hover:text-white whitespace-nowrap"
                >
                  {runningAction === 'extract_tasks' && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  Trích xuất công việc
                </button>
              </div>
            </div>
          </div>

          {/* 3. Agent AI (2 lines only: input + Kết nối Agent AI button) */}
          <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
            <h3 className="mb-3 text-sm font-bold text-zinc-900 dark:text-zinc-100">
              3. Agent AI
            </h3>
            <div className="space-y-2.5">
              <input
                type="text"
                value={agentPrompt}
                onChange={(e) => setAgentPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && selectedNote && runningAction === null) {
                    void handleRunAgentAnswer();
                  }
                }}
                placeholder="Nhập nội dung cần hỏi Agent AI về ghi chú đang chọn..."
                className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 outline-none focus:border-zinc-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500"
              />
              <div>
                <button
                  type="button"
                  disabled={!selectedNote || runningAction !== null}
                  onClick={() => void handleRunAgentAnswer()}
                  className="app-primary-btn inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold shadow-xs hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
                >
                  {runningAction === 'agent_answer' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  Kết nối Agent AI
                </button>
              </div>
            </div>
          </div>

          {/* Live Agent Streaming Preview */}
          {runningAction === 'agent_answer' && (
            <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-5 dark:border-zinc-800 dark:bg-zinc-900/60">
              <div className="mb-3 flex items-center gap-2.5">
                <GrokBotAvatar size="xs" mood="thinking" />
                <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  Agent AI · {agentStatusText || 'Đang phân tích ghi chú...'}
                </span>
              </div>
              {agentStreamText && (
                <div
                  className="rich-content rounded-xl border border-zinc-200 bg-white p-4 text-sm text-zinc-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                  dangerouslySetInnerHTML={{ __html: markdownToHtml(agentStreamText) }}
                />
              )}
            </div>
          )}

          {/* Interactive Tool Output Card */}
          {toolResult && selectedNote && (
            <div className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-5 dark:border-zinc-800 dark:bg-zinc-900/50">
              <div className="mb-3 flex items-center justify-between">
                <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {toolResult.type === 'agent_answer'
                    ? 'Phản hồi từ Agent AI'
                    : 'Kết quả từ Gemini AI — Chờ bạn xác nhận'}
                </h4>
                <button
                  type="button"
                  onClick={() => setToolResult(null)}
                  className="text-xs text-zinc-500 hover:text-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-200"
                >
                  Đóng
                </button>
              </div>

              {toolResult.type === 'summarize' && (
                <div className="space-y-4">
                  <div
                    className="rich-content rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
                    dangerouslySetInnerHTML={{ __html: markdownToHtml(toolResult.summary) }}
                  />
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmApply({
                          title: 'Chèn tóm tắt vào đầu ghi chú',
                          description: `Thao tác này sẽ chèn phần tóm tắt AI vào đầu ghi chú "${selectedNote.title}" (giữ nguyên toàn bộ nội dung cũ bên dưới).`,
                          confirmLabel: 'Xác nhận chèn vào ghi chú',
                          onConfirm: async () => {
                            const summaryHtml = `<blockquote>${markdownToHtml(
                              toolResult.summary,
                            )}</blockquote><hr />${selectedNote.contentHtml}`;
                            await api.updateNote(selectedNote.id, { contentHtml: summaryHtml });
                            setStatusBanner({
                              kind: 'ok',
                              text: 'Đã chèn bản tóm tắt vào đầu ghi chú.',
                            });
                          },
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Chèn tóm tắt vào ghi chú gốc
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        await api.createNote({
                          title: `Tóm tắt: ${selectedNote.title || 'Ghi chú'}`,
                          contentHtml: markdownToHtml(toolResult.summary),
                          folderId: selectedNote.folderId,
                          tags: Array.from(new Set([...selectedNote.tags, 'tom-tat-ai'])),
                        });
                        await loadData();
                        onDataChanged();
                        setStatusBanner({
                          kind: 'ok',
                          text: 'Đã tạo một ghi chú tóm tắt mới mà không làm thay đổi ghi chú gốc.',
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Lưu thành ghi chú tóm tắt mới
                    </button>
                  </div>
                </div>
              )}

              {toolResult.type === 'agent_answer' && (
                <div className="space-y-4">
                  <div
                    className="rich-content rounded-xl border border-stone-200 bg-white p-4 text-sm text-stone-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                    dangerouslySetInnerHTML={{ __html: markdownToHtml(toolResult.answer) }}
                  />
                  <div className="flex flex-wrap items-center gap-2.5">
                    {onOpenInAssistant && (
                      <button
                        type="button"
                        onClick={() => onOpenInAssistant(selectedNote.id, toolResult.sessionId)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700"
                      >
                        <ArrowUpRight className="h-3.5 w-3.5" />
                        Tiếp tục trao đổi với Agent AI
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        setConfirmApply({
                          title: 'Chèn câu trả lời Agent AI vào ghi chú',
                          description: `Thao tác này sẽ chèn phản hồi từ Agent AI vào cuối ghi chú "${selectedNote.title}".`,
                          confirmLabel: 'Xác nhận chèn vào ghi chú',
                          onConfirm: async () => {
                            const updatedHtml = `${selectedNote.contentHtml}<hr /><blockquote><strong>Phản hồi Agent AI:</strong></blockquote>${markdownToHtml(
                              toolResult.answer,
                            )}`;
                            await api.updateNote(selectedNote.id, { contentHtml: updatedHtml });
                            setStatusBanner({
                              kind: 'ok',
                              text: 'Đã chèn phản hồi của Agent AI vào ghi chú.',
                            });
                          },
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Chèn vào ghi chú gốc
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        await api.createNote({
                          title: `Agent AI: ${selectedNote.title || 'Ghi chú'}`,
                          contentHtml: markdownToHtml(toolResult.answer),
                          folderId: selectedNote.folderId,
                          tags: Array.from(new Set([...selectedNote.tags, 'agent-ai'])),
                        });
                        await loadData();
                        onDataChanged();
                        setStatusBanner({
                          kind: 'ok',
                          text: 'Đã lưu phản hồi Agent AI thành một ghi chú mới.',
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Lưu thành ghi chú mới
                    </button>
                  </div>
                </div>
              )}

              {toolResult.type === 'extract_tasks' && (
                <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="space-y-2">
                    {toolResult.tasks.map((taskText, idx) => (
                      <label key={idx} className="flex items-start gap-2.5 text-sm">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedTasksToSave[idx])}
                          onChange={(e) =>
                            setSelectedTasksToSave((prev) => ({
                              ...prev,
                              [idx]: e.target.checked,
                            }))
                          }
                          className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-600"
                        />
                        <span className="text-slate-800 dark:text-slate-200">{taskText}</span>
                      </label>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={runningAction === 'save_tasks'}
                    onClick={() => void handleSaveExtractedTasks()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
                  >
                    <ListChecks className="h-3.5 w-3.5" />
                    Lưu vào Đầu việc chưa xong
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={Boolean(confirmApply)}
        title={confirmApply?.title || ''}
        description={confirmApply?.description || ''}
        confirmLabel={confirmApply?.confirmLabel || 'Xác nhận'}
        busy={applyingEdit}
        onConfirm={() => void handleConfirmApplyAction()}
        onCancel={() => setConfirmApply(null)}
      />
    </div>
  );
}
