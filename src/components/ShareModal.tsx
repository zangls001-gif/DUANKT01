import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Lock,
  LockOpen,
  Plus,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatRelativeDate } from '../lib/markdown';
import type { Note, ShareLink } from '../types/hub';

interface ShareModalProps {
  open: boolean;
  notes: Note[];
  initialNoteIds?: string[];
  onClose: () => void;
}

export function ShareModal({ open, notes, initialNoteIds = [], onClose }: ShareModalProps) {
  const [shares, setShares] = useState<ShareLink[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedNoteIds, setSelectedNoteIds] = useState<string[]>(initialNoteIds);
  const [label, setLabel] = useState('');
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [expiresInDays, setExpiresInDays] = useState<string>('none');
  const [creating, setCreating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [latestCreatedUrl, setLatestCreatedUrl] = useState<string | null>(null);

  const availableNotes = notes.filter((n) => !n.isTrashed);

  const buildShareUrl = (token: string) => {
    if (typeof window === 'undefined') return `?share=${token}`;
    return `${window.location.origin}/?share=${encodeURIComponent(token)}`;
  };

  const loadShares = async () => {
    setLoading(true);
    try {
      const list = await api.listShares();
      setShares(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tải danh sách liên kết.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setLatestCreatedUrl(null);
    setPasscode('');
    setLabel('');
    setExpiresInDays('none');
    if (initialNoteIds.length > 0) {
      setSelectedNoteIds(initialNoteIds);
    } else if (availableNotes.length > 0) {
      setSelectedNoteIds([availableNotes[0].id]);
    } else {
      setSelectedNoteIds([]);
    }
    void loadShares();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialNoteIds.join(',')]);

  if (!open) return null;

  const toggleNoteSelection = (noteId: string) => {
    setSelectedNoteIds((prev) =>
      prev.includes(noteId) ? prev.filter((id) => id !== noteId) : [...prev, noteId],
    );
  };

  const handleCreateShare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedNoteIds.length === 0) {
      setErrorMsg('Vui lòng chọn ít nhất một ghi chú để tạo link chia sẻ riêng.');
      return;
    }
    setCreating(true);
    setErrorMsg(null);
    try {
      const daysNum = expiresInDays === 'none' ? null : Number(expiresInDays);
      const created = await api.createShare({
        noteIds: selectedNoteIds,
        label: label.trim() || undefined,
        passcode: passcode.trim() || undefined,
        expiresInDays: daysNum,
      });
      setShares((prev) => [created, ...prev]);
      const url = buildShareUrl(created.token);
      setLatestCreatedUrl(url);
      setLabel('');
      setPasscode('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tạo liên kết chia sẻ.');
    } finally {
      setCreating(false);
    }
  };

  const handleCopyUrl = async (id: string, url: string) => {
    await navigator.clipboard.writeText(url);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  const handleToggleRevoke = async (share: ShareLink) => {
    try {
      const updated = await api.updateShare(share.id, { isRevoked: !share.isRevoked });
      setShares((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái liên kết.');
    }
  };

  const handleDeleteShare = async (id: string) => {
    try {
      await api.deleteShare(id);
      setShares((prev) => prev.filter((s) => s.id !== id));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể xóa liên kết.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/70 dark:text-blue-400">
              <Share2 className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                Liên kết chia sẻ riêng
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Chỉ người có đúng đường link (và mật mã nếu bật) mới xem được các ghi chú đã chọn ở chế độ chỉ đọc.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300">
              {errorMsg}
            </div>
          )}

          {latestCreatedUrl && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 dark:border-emerald-900/70 dark:bg-emerald-950/40">
              <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                Đã tạo liên kết chia sẻ riêng mới:
              </div>
              <div className="mt-2 flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={latestCreatedUrl}
                  onFocus={(e) => e.target.select()}
                  className="min-w-0 flex-1 rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800 outline-none dark:border-emerald-800 dark:bg-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => void handleCopyUrl('latest', latestCreatedUrl)}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
                >
                  {copiedId === 'latest' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedId === 'latest' ? 'Đã chép' : 'Sao chép'}
                </button>
              </div>
            </div>
          )}

          {/* Create New Share Link */}
          <form
            onSubmit={(e) => void handleCreateShare(e)}
            className="space-y-3.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50"
          >
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Tạo liên kết chia sẻ mới
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                Chọn ghi chú muốn chia sẻ ({selectedNoteIds.length} đã chọn)
              </span>
              <div className="mt-1.5 max-h-36 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
                {availableNotes.length === 0 ? (
                  <p className="py-2 text-center text-xs text-slate-500">Chưa có ghi chú nào.</p>
                ) : (
                  availableNotes.map((n) => {
                    const checked = selectedNoteIds.includes(n.id);
                    return (
                      <label
                        key={n.id}
                        className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleNoteSelection(n.id)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                        />
                        <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                          {n.title || '(Không có tiêu đề)'}
                        </span>
                        {n.folderName && (
                          <span className="ml-auto shrink-0 text-[11px] text-slate-400">
                            {n.folderName}
                          </span>
                        )}
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Tên gợi nhớ (tuỳ chọn)
                </label>
                <input
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="Ví dụ: Gửi nhóm dự án"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Mật mã bảo vệ (tuỳ chọn)
                </label>
                <div className="relative mt-1">
                  <input
                    type={showPasscode ? 'text' : 'password'}
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Để trống nếu không cần"
                    className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-2.5 pr-8 text-xs text-slate-900 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPasscode((v) => !v)}
                    className="absolute right-2 top-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    aria-label={showPasscode ? 'Ẩn mật mã' : 'Hiện mật mã'}
                  >
                    {showPasscode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Thời hạn truy cập
                </label>
                <select
                  value={expiresInDays}
                  onChange={(e) => setExpiresInDays(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <option value="none">Không giới hạn</option>
                  <option value="1">1 ngày</option>
                  <option value="7">7 ngày</option>
                  <option value="30">30 ngày</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={creating || selectedNoteIds.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <Plus className="h-3.5 w-3.5" />
                {creating ? 'Đang tạo link...' : 'Tạo link chia sẻ riêng'}
              </button>
            </div>
          </form>

          {/* Existing Share Links */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Các đường link đã tạo ({shares.length})
              </h3>
            </div>

            {loading ? (
              <div className="py-6 text-center text-xs text-slate-500">Đang tải...</div>
            ) : shares.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                Chưa có liên kết chia sẻ riêng nào.
              </div>
            ) : (
              <div className="space-y-2.5">
                {shares.map((share) => {
                  const shareUrl = buildShareUrl(share.token);
                  const isExpired =
                    Boolean(share.expiresAt) && new Date(share.expiresAt!).getTime() <= Date.now();
                  return (
                    <div
                      key={share.id}
                      className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {share.label}
                            </span>
                            {share.hasPasscode && (
                              <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                                <Lock className="h-3 w-3" />
                                Có mật mã
                              </span>
                            )}
                            {share.isRevoked ? (
                              <span className="rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-medium text-red-700 dark:bg-red-950/60 dark:text-red-300">
                                Đã tạm khóa
                              </span>
                            ) : isExpired ? (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                                Đã hết hạn
                              </span>
                            ) : (
                              <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                                Đang hoạt động
                              </span>
                            )}
                          </div>

                          <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
                            Ghi chú: {share.noteTitles.join(', ') || 'Không có ghi chú khả dụng'}
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                            {share.viewCount} lượt xem · Tạo lúc {formatRelativeDate(share.createdAt)}
                            {share.expiresAt ? ` · Hạn: ${formatRelativeDate(share.expiresAt)}` : ''}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleCopyUrl(share.id, shareUrl)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                          >
                            {copiedId === share.id ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                                Đã chép
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                Sao chép
                              </>
                            )}
                          </button>

                          {!share.isRevoked && !isExpired && (
                            <a
                              href={shareUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              Mở
                            </a>
                          )}

                          <button
                            type="button"
                            onClick={() => void handleToggleRevoke(share)}
                            title={share.isRevoked ? 'Kích hoạt lại liên kết' : 'Tạm khóa liên kết'}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                          >
                            {share.isRevoked ? (
                              <>
                                <LockOpen className="h-3.5 w-3.5" />
                                Mở lại
                              </>
                            ) : (
                              <>
                                <Lock className="h-3.5 w-3.5" />
                                Khóa
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleDeleteShare(share.id)}
                            title="Xóa vĩnh viễn liên kết"
                            className="rounded-lg border border-red-200 bg-white p-1.5 text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:bg-slate-800 dark:text-red-400 dark:hover:bg-red-950/60"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
