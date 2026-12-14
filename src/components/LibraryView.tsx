import { useEffect, useRef, useState } from 'react';
import {
  CheckSquare,
  Download,
  FileText,
  FolderPlus,
  RefreshCw,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatBytes, formatRelativeDate } from '../lib/markdown';
import type { LibraryDocument, LibraryGroup } from '../types/hub';
import { ConfirmDialog } from './ConfirmDialog';
import { EditableTitle } from './EditableTitle';

interface LibraryViewProps {
  titleLabel: string;
  onUpdateTitle: (next: string) => void;
  onDataChanged: () => void;
}

export function LibraryView({ titleLabel, onUpdateTitle, onDataChanged }: LibraryViewProps) {
  const [groups, setGroups] = useState<LibraryGroup[]>([]);
  const [documents, setDocuments] = useState<LibraryDocument[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [showNewGroup, setShowNewGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');

  const [confirmDeleteDoc, setConfirmDeleteDoc] = useState<LibraryDocument | null>(null);
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState<LibraryGroup | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadLibrary = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [groupList, docList] = await Promise.all([
        api.listGroups(),
        api.listDocuments(selectedGroupId),
      ]);
      setGroups(groupList);
      setDocuments(docList);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tải thư viện tài liệu.');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadLibrary(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedGroupId]);

  useEffect(() => {
    const hasPending = documents.some(
      (d) => d.indexingStatus === 'pending' || d.indexingStatus === 'indexing',
    );
    if (!hasPending) return;
    const timer = window.setInterval(() => {
      void loadLibrary(true);
      onDataChanged();
    }, 2500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documents, selectedGroupId]);

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const targetGroupId =
      selectedGroupId !== 'all' ? selectedGroupId : groups[0]?.id;
    if (!targetGroupId) {
      setErrorMsg('Hãy tạo một Nhóm tài liệu trước khi tải tệp lên.');
      return;
    }

    setUploading(true);
    setErrorMsg(null);
    try {
      for (const file of Array.from(fileList)) {
        await api.uploadDocument(file, targetGroupId);
      }
      await loadLibrary(true);
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Tải tài liệu lên thất bại.');
    } finally {
      setUploading(false);
    }
  };

  const handleToggleActive = async (doc: LibraryDocument) => {
    try {
      const updated = await api.updateDocument(doc.id, { isActiveForAi: !doc.isActiveForAi });
      setDocuments((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể cập nhật phạm vi AI.');
    }
  };

  const handleRetryIndexing = async (doc: LibraryDocument) => {
    try {
      const updated = await api.retryDocument(doc.id);
      setDocuments((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể thử lập chỉ mục lại.');
    }
  };

  const handleDeleteDocConfirm = async () => {
    if (!confirmDeleteDoc) return;
    setBusyAction(true);
    try {
      await api.deleteDocument(confirmDeleteDoc.id);
      setConfirmDeleteDoc(null);
      await loadLibrary(true);
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Xóa tài liệu thất bại.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateGroup = async () => {
    if (!newGroupName.trim()) return;
    try {
      const created = await api.createGroup(newGroupName.trim(), newGroupDesc.trim());
      setNewGroupName('');
      setNewGroupDesc('');
      setShowNewGroup(false);
      setSelectedGroupId(created.id);
      await loadLibrary(true);
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tạo nhóm tài liệu.');
    }
  };

  const handleDeleteGroupConfirm = async () => {
    if (!confirmDeleteGroup) return;
    setBusyAction(true);
    try {
      await api.deleteGroup(confirmDeleteGroup.id);
      setConfirmDeleteGroup(null);
      if (selectedGroupId === confirmDeleteGroup.id) {
        setSelectedGroupId('all');
      } else {
        await loadLibrary(true);
      }
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Xóa nhóm tài liệu thất bại.');
    } finally {
      setBusyAction(false);
    }
  };

  const activeGroup = groups.find((g) => g.id === selectedGroupId) ?? null;

  return (
    <div className="flex h-full flex-col lg:flex-row">
      {/* Library Groups Rail */}
      <aside className="w-full shrink-0 border-b border-slate-200 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-900/40 lg:w-68 lg:border-b-0 lg:border-r lg:overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Nhóm tài liệu
          </h2>
          <button
            type="button"
            onClick={() => setShowNewGroup((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/60 whitespace-nowrap shrink-0"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            Nhóm mới
          </button>
        </div>

        {showNewGroup && (
          <div className="mt-3 space-y-2 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            <input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="Tên nhóm (vd: Tài liệu Luật, AI Papers)"
              className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
            <input
              type="text"
              value={newGroupDesc}
              onChange={(e) => setNewGroupDesc(e.target.value)}
              placeholder="Mô tả ngắn (không bắt buộc)"
              className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewGroup(false)}
                className="rounded-md px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => void handleCreateGroup()}
                className="rounded-md bg-blue-700 px-3 py-1 text-xs font-medium text-white hover:bg-blue-800 dark:bg-blue-600"
              >
                Tạo nhóm
              </button>
            </div>
          </div>
        )}

        <div className="mt-3 space-y-1">
          <button
            type="button"
            onClick={() => setSelectedGroupId('all')}
            className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              selectedGroupId === 'all'
                ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                : 'text-slate-700 hover:bg-slate-200/50 dark:text-slate-300 dark:hover:bg-slate-800/70'
            }`}
          >
            <span>Tất cả tài liệu</span>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              {groups.reduce((acc, g) => acc + (g.documentCount ?? 0), 0)}
            </span>
          </button>

          {groups.map((group) => {
            const active = selectedGroupId === group.id;
            return (
              <div
                key={group.id}
                onClick={() => setSelectedGroupId(group.id)}
                className={`btn-fx-row group rounded-lg p-2.5 ${
                  active
                    ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'text-slate-700 hover:bg-slate-200/50 dark:text-slate-300 dark:hover:bg-slate-800/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedGroupId(group.id);
                    }}
                    className="min-w-0 flex-1 truncate text-left text-sm font-medium"
                  >
                    {group.name}
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="font-mono text-xs opacity-70 tabular-nums">
                      {group.readyCount ?? 0}/{group.documentCount ?? 0}
                    </span>
                    {groups.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteGroup(group);
                        }}
                        className="hidden rounded p-0.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60 dark:hover:text-red-400 group-hover:inline-flex"
                        aria-label={`Xóa nhóm ${group.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                {group.geminiStoreName && (
                  <div className="mt-1 truncate font-mono text-[10px] text-slate-400 dark:text-slate-500">
                    {group.geminiStoreName}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </aside>

      {/* Documents Main Pane */}
      <main className="flex min-w-0 flex-1 flex-col overflow-y-auto p-6">
        <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 dark:border-slate-800 md:flex-row md:items-center">
          <div>
            {activeGroup ? (
              <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                {activeGroup.name}
              </h1>
            ) : (
              <EditableTitle
                as="h1"
                value={titleLabel}
                onSave={onUpdateTitle}
                alwaysShowIcon
                className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100"
                inputClassName="text-lg font-bold min-w-[220px]"
                titleHint="Đổi tiêu đề Thư viện tài liệu"
              />
            )}
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              {activeGroup?.description ||
                'Bản gốc tài liệu được lưu an toàn trên máy và lập chỉ mục vào các Gemini File Search Store tái sử dụng theo từng nhóm.'}
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadLibrary(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-4 w-4" />
              Làm mới
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="app-primary-btn inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Upload className="h-4 w-4" />
              {uploading ? 'Đang tải lên...' : 'Tải tài liệu lên'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.doc,.xlsx,.xls,.pptx,.ppt,.odt,.ods,.odp,.rtf,.txt,.md,.markdown,.csv,.json,.html,.htm,.xml,.ts,.tsx,.js,.py,.yaml,.yml,.sql,.log"
              className="hidden"
              onChange={(e) => {
                void handleUploadFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {errorMsg && (
          <div className="mt-4 flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300">
            <span>{errorMsg}</span>
            <button type="button" onClick={() => setErrorMsg(null)} className="underline">
              Đóng
            </button>
          </div>
        )}

        {/* Drag & Drop Upload Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            void handleUploadFiles(e.dataTransfer.files);
          }}
          className={`mt-5 flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-5 text-center transition-colors ${
            dragOver
              ? 'border-blue-600 bg-blue-50/70 dark:border-blue-400 dark:bg-blue-950/40'
              : 'border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900/60'
          }`}
        >
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
            Kéo thả tệp Word (.docx/.doc), Excel (.xlsx/.xls), PowerPoint (.pptx/.ppt), PDF,
            Markdown, TXT, CSV, JSON hoặc HTML vào đây để thêm vào{' '}
            <span className="font-semibold text-blue-700 dark:text-blue-400">
              {activeGroup?.name || groups[0]?.name || 'Kho Tri Thức Chính'}
            </span>
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Tối đa 100 MB mỗi tệp · Tự động trích xuất nội dung văn bản cho các định dạng Office để
            lập chỉ mục Gemini File Search
          </p>
        </div>

        {/* Documents Table */}
        <div className="mt-6 overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 w-12">AI</th>
                  <th className="px-4 py-3">Tài liệu</th>
                  <th className="px-4 py-3">Nhóm / Nguồn</th>
                  <th className="px-4 py-3 text-right">Dung lượng</th>
                  <th className="px-4 py-3">Trạng thái chỉ mục</th>
                  <th className="px-4 py-3">Cập nhật</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      Đang tải danh sách tài liệu...
                    </td>
                  </tr>
                ) : documents.length > 0 ? (
                  documents.map((doc) => (
                    <tr
                      key={doc.id}
                      className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => void handleToggleActive(doc)}
                          disabled={doc.indexingStatus !== 'ready'}
                          title={
                            doc.indexingStatus !== 'ready'
                              ? 'Chờ lập chỉ mục hoàn tất trước khi bật cho AI'
                              : doc.isActiveForAi
                                ? 'Đang bật trong phạm vi AI'
                                : 'Đã tắt khỏi phạm vi AI'
                          }
                          className="flex h-6 w-6 items-center justify-center rounded text-blue-700 disabled:opacity-40 dark:text-blue-400"
                        >
                          {doc.isActiveForAi ? (
                            <CheckSquare className="h-4 w-4" />
                          ) : (
                            <Square className="h-4 w-4 text-slate-400" />
                          )}
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <FileText className="h-4 w-4 shrink-0 text-slate-400" />
                          <div className="min-w-0">
                            <div className="max-w-xs truncate font-medium text-slate-900 dark:text-slate-100">
                              {doc.title}
                            </div>
                            <div className="max-w-xs truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {doc.originalFilename}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                        <div>{doc.groupName}</div>
                        <div className="text-slate-400">Tệp tải lên</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-slate-600 tabular-nums dark:text-slate-300">
                        {formatBytes(doc.fileSize)}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {doc.indexingStatus === 'ready' && (
                          <span className="font-medium text-emerald-700 dark:text-emerald-400">
                            Sẵn sàng cho AI
                          </span>
                        )}
                        {(doc.indexingStatus === 'pending' || doc.indexingStatus === 'indexing') && (
                          <span className="font-medium text-amber-700 dark:text-amber-400">
                            Đang lập chỉ mục...
                          </span>
                        )}
                        {doc.indexingStatus === 'error' && (
                          <div className="space-y-1">
                            <div className="font-medium text-red-700 dark:text-red-400">
                              Lỗi
                            </div>
                            {doc.errorMessage && (
                              <div className="max-w-[200px] truncate text-[11px] text-red-600 dark:text-red-400" title={doc.errorMessage}>
                                {doc.errorMessage}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                        {formatRelativeDate(doc.updatedAt)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          {doc.indexingStatus === 'error' && (
                            <button
                              type="button"
                              onClick={() => void handleRetryIndexing(doc)}
                              className="rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              Thử lại
                            </button>
                          )}
                          <a
                            href={`/api/library/documents/${doc.id}/download`}
                            title="Tải xuống bản gốc trên máy"
                            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                          >
                            <Download className="h-4 w-4" />
                          </a>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteDoc(doc)}
                            title="Xóa tài liệu khỏi Gemini File Search và đĩa cục bộ"
                            className="rounded-md p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:text-slate-400 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                      Chưa có tài liệu nào trong nhóm này. Hãy kéo thả hoặc nhấn "Tải tài liệu lên"
                      để thêm tài liệu mới.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </main>

      <ConfirmDialog
        open={Boolean(confirmDeleteDoc)}
        title="Xóa tài liệu"
        description={`Xóa "${confirmDeleteDoc?.title}" khỏi Gemini File Search, bộ nhớ đĩa cục bộ và danh mục thư viện?`}
        confirmLabel="Xóa tài liệu"
        destructive
        busy={busyAction}
        onConfirm={() => void handleDeleteDocConfirm()}
        onCancel={() => setConfirmDeleteDoc(null)}
      />

      <ConfirmDialog
        open={Boolean(confirmDeleteGroup)}
        title="Xóa nhóm tài liệu"
        description={`Xóa nhóm "${confirmDeleteGroup?.name}" cùng với Gemini File Search Store tương ứng và toàn bộ ${confirmDeleteGroup?.documentCount ?? 0} tài liệu bên trong?`}
        confirmLabel="Xóa nhóm"
        destructive
        busy={busyAction}
        onConfirm={() => void handleDeleteGroupConfirm()}
        onCancel={() => setConfirmDeleteGroup(null)}
      />
    </div>
  );
}
