import { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Circle,
  FileText,
  FolderOpen,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatBytes, formatRelativeDate } from '../lib/markdown';
import type {
  CustomLabels,
  DashboardSummary,
  NavSection,
  NoteTask,
  NotesFilter,
} from '../types/hub';
import { EditableTitle } from './EditableTitle';
import { GrokBotAvatar } from './GrokBotAvatar';

interface DashboardViewProps {
  summary: DashboardSummary | null;
  loading: boolean;
  labels: CustomLabels;
  onUpdateLabel: (key: keyof CustomLabels, value: string) => void;
  onNavigate: (section: NavSection) => void;
  onOpenNotesFilter: (filter: NotesFilter) => void;
  onCreateNewNote: () => void;
  onStartNewChat: () => void;
  onOpenNote: (noteId: string) => void;
  onOpenChat: (sessionId: string) => void;
  onDataChanged: () => void;
}

const MODE_NAMES: Record<string, string> = {
  qa: 'Hỏi đáp',
  explain: 'Giải thích',
  compare: 'So sánh',
  synthesize: 'Tổng hợp',
};

export function DashboardView({
  summary,
  loading,
  labels,
  onUpdateLabel,
  onNavigate,
  onOpenNotesFilter,
  onCreateNewNote,
  onStartNewChat,
  onOpenNote,
  onOpenChat,
  onDataChanged,
}: DashboardViewProps) {
  const [tasks, setTasks] = useState<NoteTask[]>(summary?.recentTasks ?? []);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [showTasksPanel, setShowTasksPanel] = useState(true);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  useEffect(() => {
    if (summary?.recentTasks) {
      setTasks(summary.recentTasks);
    }
  }, [summary?.recentTasks]);

  const handleAddTask = async () => {
    const clean = newTaskTitle.trim();
    if (!clean) return;
    try {
      const created = await api.createTask(clean);
      setTasks((prev) => [created, ...prev]);
      setNewTaskTitle('');
      onDataChanged();
    } catch (err) {
      console.error('Không thể thêm đầu việc:', err);
    }
  };

  const handleToggleTask = async (task: NoteTask) => {
    setBusyTaskId(task.id);
    try {
      const updated = await api.updateTask(task.id, { isCompleted: !task.isCompleted });
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      onDataChanged();
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    setBusyTaskId(taskId);
    try {
      await api.deleteTask(taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
      onDataChanged();
    } finally {
      setBusyTaskId(null);
    }
  };

  if (loading && !summary) {
    return (
      <div className="mx-auto max-w-5xl space-y-8 px-6 py-10">
        <div className="mx-auto h-10 w-80 animate-pulse rounded-lg bg-slate-200 dark:bg-slate-800" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
            />
          ))}
        </div>
      </div>
    );
  }

  const pendingTaskCount = tasks.filter((t) => !t.isCompleted).length || summary?.pendingTasks || 0;

  const kpis = [
    {
      id: 'open',
      label: 'Ghi chú đang mở',
      value: summary?.totalNotes ?? 0,
      highlight: false,
      onClick: () => onOpenNotesFilter({ type: 'all' }),
    },
    {
      id: 'favorite',
      label: labels.notesFavoriteTitle,
      value: summary?.favoriteNotes ?? 0,
      highlight: true,
      onClick: () => onOpenNotesFilter({ type: 'favorite' }),
    },
    {
      id: 'tasks',
      label: 'Đầu việc chưa xong',
      value: pendingTaskCount,
      highlight: false,
      onClick: () => {
        setShowTasksPanel(true);
        document.getElementById('dashboard-tasks-section')?.scrollIntoView({ behavior: 'smooth' });
      },
    },
  ];

  const aiToolsBtnLabel =
    labels.noteAiToolsButton ===
    'Công cụ Ghi chú AI (Tóm tắt, Tiêu đề, Phân loại, Việc cần làm)'
      ? 'Công cụ ghi chú AI'
      : labels.noteAiToolsButton;

  return (
    <div className="mx-auto max-w-5xl space-y-7 px-6 py-8">
      {/* Neutral Minimalist Hero Card */}
      <section className="relative overflow-hidden rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900 sm:p-8">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-zinc-200 bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950">
              <GrokBotAvatar size="md" />
            </div>
            <div className="min-w-0">
              <EditableTitle
                as="h1"
                value={labels.dashboardHeroTitle}
                onSave={(next) => onUpdateLabel('dashboardHeroTitle', next)}
                alwaysShowIcon
                className="font-display text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100 sm:text-3xl"
                inputClassName="text-xl font-bold sm:text-2xl w-64 sm:w-80 max-w-full"
                titleHint="Đổi tiêu đề trang Tổng quan"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onCreateNewNote}
              className="app-primary-btn inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold shadow-xs transition-opacity hover:opacity-90 whitespace-nowrap"
            >
              <Plus className="h-4 w-4 shrink-0" />
              Tạo ghi chú mới
            </button>

            <button
              type="button"
              onClick={onStartNewChat}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-zinc-200 bg-white px-5 py-2.5 text-sm font-semibold text-zinc-800 transition-colors hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800 whitespace-nowrap"
            >
              <GrokBotAvatar size="xs" />
              Mở {labels.assistantTitle}
            </button>
          </div>
        </div>

        {/* Action Pills Row: Công cụ ghi chú AI & Thư viện */}
        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <div
            onClick={() => onNavigate('note_ai_tools')}
            className="btn-fx-row inline-flex max-w-full cursor-pointer items-center gap-1 rounded-xl border border-zinc-300 bg-zinc-100 px-3 py-1.5 dark:border-zinc-700 dark:bg-zinc-800"
            title={`Mở ${labels.noteAiToolsTitle}`}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onNavigate('note_ai_tools');
              }}
              className="no-btn-fx inline-flex min-w-0 items-center gap-2 px-1 py-0.5 text-left text-xs font-semibold text-zinc-900 dark:text-zinc-100 sm:whitespace-nowrap"
            >
              <Wand2 className="h-3.5 w-3.5 shrink-0" />
              <span className="break-words">{aiToolsBtnLabel}</span>
            </button>
            <EditableTitle
              value={aiToolsBtnLabel}
              onSave={(next) => onUpdateLabel('noteAiToolsButton', next)}
              alwaysShowIcon
              showText={false}
              inputClassName="text-xs w-52 sm:w-64"
              titleHint="Đổi tên nút Công cụ ghi chú AI"
            />
          </div>

          <button
            type="button"
            onClick={() => onNavigate('library')}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 py-2 text-xs font-semibold text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:hover:text-white whitespace-nowrap shrink-0"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            {labels.libraryTitle} ({summary?.readyDocuments ?? 0}/{summary?.totalDocuments ?? 0})
          </button>
        </div>
      </section>

      {/* 3 KPI Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {kpis.map((card) => (
          <button
            key={card.id}
            type="button"
            onClick={card.onClick}
            className={`rounded-2xl border bg-white px-5 py-5 text-left shadow-xs transition-colors dark:bg-zinc-900 ${
              card.highlight
                ? 'border-zinc-400 hover:border-zinc-500 dark:border-zinc-600 dark:hover:border-zinc-500'
                : 'border-zinc-200 hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700'
            }`}
          >
            <div className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              {card.label}
            </div>
            <div className="mt-2 font-mono text-3xl font-bold tracking-tight text-zinc-950 tabular-nums dark:text-white">
              {card.value}
            </div>
          </button>
        ))}
      </section>

      {/* Interactive Tasks Checklist */}
      {showTasksPanel && (
        <section
          id="dashboard-tasks-section"
          className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Đầu việc chưa xong & Ghi chú hành động
              </h2>
              <span className="font-mono text-xs font-semibold text-slate-600 tabular-nums dark:text-slate-300">
                ({pendingTaskCount} chưa xong)
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('note_ai_tools')}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40 whitespace-nowrap shrink-0"
            >
              <Wand2 className="h-3.5 w-3.5" />
              Trích xuất việc từ ghi chú bằng AI
            </button>
          </div>

          <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3 dark:border-slate-800">
            <input
              type="text"
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleAddTask();
              }}
              placeholder="Thêm đầu việc mới cần thực hiện..."
              className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-600 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-500 dark:focus:bg-slate-900"
            />
            <button
              type="button"
              onClick={() => void handleAddTask()}
              disabled={!newTaskTitle.trim()}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Thêm việc
            </button>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {tasks.length > 0 ? (
              tasks.map((task) => (
                <div
                  key={task.id}
                  className="flex items-center justify-between gap-3 px-5 py-2.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                >
                  <button
                    type="button"
                    disabled={busyTaskId === task.id}
                    onClick={() => void handleToggleTask(task)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    {task.isCompleted ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Circle className="h-4 w-4 shrink-0 text-slate-400" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div
                        className={`truncate text-sm ${
                          task.isCompleted
                            ? 'text-slate-400 line-through dark:text-slate-500'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {task.title}
                      </div>
                      {task.noteId && task.noteTitle && (
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          Từ ghi chú: {task.noteTitle}
                        </div>
                      )}
                    </div>
                  </button>
                  <div className="flex items-center gap-2 shrink-0">
                    {task.noteId && (
                      <button
                        type="button"
                        onClick={() => onOpenNote(task.noteId!)}
                        className="rounded-md px-2 py-1 text-xs font-semibold text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40 whitespace-nowrap"
                      >
                        Mở ghi chú
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyTaskId === task.id}
                      onClick={() => void handleDeleteTask(task.id)}
                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                      aria-label="Xóa đầu việc"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            ) : (
              <div className="px-5 py-6 text-center text-sm font-medium text-slate-600 dark:text-slate-300">
                Chưa có đầu việc nào. Hãy thêm nhanh ở trên hoặc dùng Công cụ Ghi chú AI để trích
                xuất đầu việc từ ghi chú.
              </div>
            )}
          </div>
        </section>
      )}

      {/* Below-the-fold Recent Activity */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Recent Notes */}
        <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Ghi chú gần đây
            </h2>
            <button
              type="button"
              onClick={() => onOpenNotesFilter({ type: 'all' })}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40 whitespace-nowrap shrink-0"
            >
              Xem tất cả vùng
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {summary && summary.recentNotes.length > 0 ? (
              summary.recentNotes.map((note) => (
                <button
                  key={note.id}
                  type="button"
                  onClick={() => onOpenNote(note.id)}
                  className="flex w-full items-start justify-between gap-4 px-5 py-3.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {note.title || '(Không có tiêu đề)'}
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-400">
                      <span>{note.folderName || 'Chưa phân loại'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatRelativeDate(note.updatedAt)}
                      </span>
                    </div>
                  </div>
                  <FileText className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                </button>
              ))
            ) : (
              <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                Chưa có ghi chú nào.
              </div>
            )}
          </div>
        </section>

        {/* Recent AI Sessions & Library */}
        <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Trợ lý AI & Tài liệu
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('assistant')}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40 whitespace-nowrap shrink-0"
            >
              Mở Trợ lý AI
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {summary && summary.recentSessions.length > 0 ? (
              summary.recentSessions.slice(0, 3).map((session) => (
                <button
                  key={session.id}
                  type="button"
                  onClick={() => onOpenChat(session.id)}
                  className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                      {session.title}
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span>{MODE_NAMES[session.mode] || session.mode}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {session.messageCount ?? 0} tin nhắn
                      </span>
                    </div>
                  </div>
                  <GrokBotAvatar size="xs" />
                </button>
              ))
            ) : (
              <div className="p-5 text-center text-sm text-slate-500 dark:text-slate-400">
                Chưa có cuộc trò chuyện AI nào.
              </div>
            )}

            {summary && summary.recentDocuments.length > 0 && (
              <div className="px-5 py-3 text-xs text-slate-500 dark:text-slate-400">
                Tài liệu mới nhất:{' '}
                <button
                  type="button"
                  onClick={() => onNavigate('library')}
                  className="font-medium text-slate-700 hover:underline dark:text-slate-200"
                >
                  {summary.recentDocuments[0].title}
                </button>{' '}
                ({formatBytes(summary.recentDocuments[0].fileSize)})
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
