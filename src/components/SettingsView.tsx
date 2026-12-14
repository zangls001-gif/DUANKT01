import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  HardDrive,
  Lock,
  LockOpen,
  Moon,
  MousePointerClick,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Share2,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import { api } from '../lib/api';
import { CUSTOM_LABEL_FIELDS } from '../lib/labels';
import { formatRelativeDate } from '../lib/markdown';
import { getVaultStatus, reconcileVaultWithServer } from '../lib/localVault';
import {
  getContrastText,
  resolveThemeColors,
} from '../lib/themeColors';
import type {
  AgentMode,
  AppSettings,
  CustomLabels,
  FontCrispness,
  HoverHighlightStyle,
  ThemeColors,
  WebShareLink,
} from '../types/hub';
import { ConfirmDialog } from './ConfirmDialog';
import { EditableTitle } from './EditableTitle';

interface SettingsViewProps {
  settings: AppSettings;
  labels: CustomLabels;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onUpdateLabel: (key: keyof CustomLabels, value: string) => void;
  onResetLabels: () => void;
  onDataRestored: () => void;
}

const HOVER_COLOR_PRESETS = [
  { label: 'Xanh dương sáng', hex: '#0284c7' },
  { label: 'Xanh hoàng gia', hex: '#2563eb' },
  { label: 'Tím chàm', hex: '#7c3aed' },
  { label: 'Ngọc lục bảo', hex: '#059669' },
  { label: 'Cam hổ phách', hex: '#d97706' },
  { label: 'Hồng Ruby', hex: '#e11d48' },
];

const ACTIVE_COLOR_PRESETS = [
  { label: 'Chàm đậm', hex: '#4f46e5' },
  { label: 'Xanh biển sâu', hex: '#0369a1' },
  { label: 'Tím đậm', hex: '#6d28d9' },
  { label: 'Lục đậm', hex: '#047857' },
  { label: 'Cam đậm', hex: '#b45309' },
  { label: 'Đỏ thẫm', hex: '#be123c' },
];

export function SettingsView({
  settings,
  labels,
  onUpdateSettings,
  onUpdateLabel,
  onResetLabels,
  onDataRestored,
}: SettingsViewProps) {
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [pendingRestorePayload, setPendingRestorePayload] = useState<unknown | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [draftLabels, setDraftLabels] = useState<CustomLabels>(labels);
  const [vaultStatus, setVaultStatus] = useState<{
    persisted: boolean | null;
    noteCount: number;
    folderCount: number;
    updatedAt: string | null;
  } | null>(null);
  const [syncingVault, setSyncingVault] = useState(false);
  const [copyingPackage, setCopyingPackage] = useState(false);
  const [pastePanelOpen, setPastePanelOpen] = useState(false);
  const [pastedJson, setPastedJson] = useState('');

  // Private Web Share Links state
  const [webShares, setWebShares] = useState<WebShareLink[]>([]);
  const [webShareLabel, setWebShareLabel] = useState('');
  const [webSharePasscode, setWebSharePasscode] = useState('');
  const [showWebSharePasscode, setShowWebSharePasscode] = useState(false);
  const [webShareExpiry, setWebShareExpiry] = useState('none');
  const [creatingWebShare, setCreatingWebShare] = useState(false);
  const [copiedWebShareId, setCopiedWebShareId] = useState<string | null>(null);

  const refreshVaultStatus = useCallback(async () => {
    const info = await getVaultStatus();
    setVaultStatus(info);
  }, []);

  const refreshWebShares = useCallback(async () => {
    try {
      const list = await api.listWebShares();
      setWebShares(list);
    } catch {
      // ignore initial error
    }
  }, []);

  useEffect(() => {
    setDraftLabels(labels);
  }, [labels]);

  useEffect(() => {
    void refreshVaultStatus();
    void refreshWebShares();
  }, [refreshVaultStatus, refreshWebShares]);

  const buildWebShareUrl = (token: string) => {
    if (typeof window === 'undefined') return `?access=${token}`;
    return `${window.location.origin}/?access=${encodeURIComponent(token)}`;
  };

  const handleCreateWebShare = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingWebShare(true);
    try {
      const daysNum = webShareExpiry === 'none' ? null : Number(webShareExpiry);
      const created = await api.createWebShare({
        label: webShareLabel.trim() || undefined,
        passcode: webSharePasscode.trim() || undefined,
        expiresInDays: daysNum,
      });
      setWebShares((prev) => [created, ...prev]);
      setWebShareLabel('');
      setWebSharePasscode('');
      setWebShareExpiry('none');
      setStatusMsg({ kind: 'ok', text: `Đã tạo liên kết chia sẻ web "${created.label}".` });
    } catch (err) {
      setStatusMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Không thể tạo liên kết chia sẻ web.',
      });
    } finally {
      setCreatingWebShare(false);
    }
  };

  const handleCopyWebShare = async (id: string, url: string) => {
    await navigator.clipboard.writeText(url);
    setCopiedWebShareId(id);
    window.setTimeout(() => setCopiedWebShareId(null), 1800);
  };

  const handleToggleWebShareRevoke = async (share: WebShareLink) => {
    const updated = await api.updateWebShare(share.id, { isRevoked: !share.isRevoked });
    setWebShares((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
  };

  const handleDeleteWebShare = async (id: string) => {
    await api.deleteWebShare(id);
    setWebShares((prev) => prev.filter((s) => s.id !== id));
  };

  const backupInputRef = useRef<HTMLInputElement>(null);
  const importNotesInputRef = useRef<HTMLInputElement>(null);

  const handleSelectRestoreFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      setPendingRestorePayload(parsed);
    } catch {
      setStatusMsg({ kind: 'err', text: 'Tệp sao lưu JSON không hợp lệ.' });
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestorePayload) return;
    setRestoring(true);
    try {
      const res = await api.restoreBackup(pendingRestorePayload, true);
      setPendingRestorePayload(null);
      setPastedJson('');
      setPastePanelOpen(false);
      setStatusMsg({
        kind: 'ok',
        text: `Đã phục hồi ${res.restoredNotes} ghi chú và ${res.restoredSessions} luồng trò chuyện.`,
      });
      await refreshVaultStatus();
      onDataRestored();
    } catch (err) {
      setStatusMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Phục hồi dữ liệu thất bại.',
      });
    } finally {
      setRestoring(false);
    }
  };

  const handleManualSync = async () => {
    setSyncingVault(true);
    try {
      const merged = await reconcileVaultWithServer();
      await refreshVaultStatus();
      onDataRestored();
      setStatusMsg({
        kind: 'ok',
        text: `Đã đồng bộ hai chiều (${merged?.notes.length ?? 0} ghi chú được bảo vệ trên trình duyệt và máy chủ).`,
      });
    } catch (err) {
      setStatusMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Đồng bộ thất bại.',
      });
    } finally {
      setSyncingVault(false);
    }
  };

  const handleCopySyncPackage = async () => {
    setCopyingPackage(true);
    try {
      const res = await fetch('/api/backup/export');
      if (!res.ok) throw new Error('Không thể tạo gói đồng bộ.');
      const text = await res.text();
      await navigator.clipboard.writeText(text);
      setStatusMsg({
        kind: 'ok',
        text: 'Đã sao chép toàn bộ gói dữ liệu vào khay nhớ tạm. Bạn có thể dán sang bản Public hoặc thiết bị khác.',
      });
    } catch (err) {
      setStatusMsg({
        kind: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Không thể sao chép tự động. Hãy dùng nút Tải bản sao lưu bên dưới.',
      });
    } finally {
      setCopyingPackage(false);
    }
  };

  const handleApplyPastedPackage = () => {
    try {
      const parsed = JSON.parse(pastedJson.trim()) as unknown;
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('Dữ liệu không hợp lệ.');
      }
      setPendingRestorePayload(parsed);
    } catch {
      setStatusMsg({
        kind: 'err',
        text: 'Mã JSON gói đồng bộ không hợp lệ. Vui lòng kiểm tra và dán lại đầy đủ.',
      });
    }
  };

  const handleImportNotes = async (file: File) => {
    try {
      const text = await file.text();
      if (file.name.endsWith('.json')) {
        const parsed = JSON.parse(text) as { notes?: Array<{ title: string; contentHtml?: string; contentText?: string; tags?: string[] }> } | Array<{ title: string; contentHtml?: string; contentText?: string; tags?: string[] }>;
        const items = Array.isArray(parsed) ? parsed : parsed.notes ?? [];
        const res = await api.importNotes(items);
        setStatusMsg({ kind: 'ok', text: `Đã nhập thành công ${res.importedCount} ghi chú.` });
      } else {
        const title = file.name.replace(/\.(md|markdown|txt)$/i, '');
        const res = await api.importNotes([{ title, contentText: text }]);
        setStatusMsg({ kind: 'ok', text: `Đã nhập "${title}" (${res.importedCount} ghi chú).` });
      }
      onDataRestored();
    } catch (err) {
      setStatusMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Không thể nhập ghi chú.',
      });
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <EditableTitle
          as="h1"
          value={labels.settingsTitle}
          onSave={(next) => onUpdateLabel('settingsTitle', next)}
          alwaysShowIcon
          className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100"
          inputClassName="text-xl font-bold min-w-[220px]"
          titleHint="Đổi tiêu đề mục Cài đặt"
        />
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Tùy chỉnh tên tiêu đề giao diện, thiết lập AI Knowledge Agent và sao lưu / phục hồi dữ
          liệu SQLite cục bộ.
        </p>
      </div>

      {statusMsg && (
        <div
          className={`flex items-center justify-between rounded-lg border px-4 py-3 text-sm ${
            statusMsg.kind === 'err'
              ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300'
              : 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300'
          }`}
        >
          <span>{statusMsg.text}</span>
          <button type="button" onClick={() => setStatusMsg(null)} className="underline">
            Đóng
          </button>
        </div>
      )}

      {/* Appearance: Giao diện & màu sắc */}
      <section className="space-y-5 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
            Giao diện & màu sắc
          </h2>
          <button
            type="button"
            onClick={() => {
              void onUpdateSettings({
                themeColors: undefined,
                hoverColor: '#52525b',
                activeColor: '#18181b',
                hoverStyle: 'both',
                fontCrispness: 'bold',
              });
              setStatusMsg({ kind: 'ok', text: 'Đã khôi phục giao diện & màu sắc mặc định (tông trung tính).' });
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Khôi phục mặc định
          </button>
        </div>

        {/* 5 Global Theme Color Pickers + Live Preview */}
        {(() => {
          const resolvedColors = resolveThemeColors(settings.theme, settings.themeColors);
          const colorFields: Array<{ key: keyof ThemeColors; label: string }> = [
            { key: 'primaryColor', label: 'Màu chủ đạo' },
            { key: 'buttonColor', label: 'Màu nút' },
            { key: 'sidebarColor', label: 'Màu thanh bên' },
            { key: 'bgColor', label: 'Màu nền' },
            { key: 'activeItemColor', label: 'Màu mục đang chọn' },
          ];
          const handleColorChange = (key: keyof ThemeColors, hex: string) => {
            const nextThemeColors: ThemeColors = {
              ...(settings.themeColors ?? {}),
              [key]: hex.toLowerCase(),
            };
            void onUpdateSettings({ themeColors: nextThemeColors });
          };
          return (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {colorFields.map((field) => {
                  const val = resolvedColors[field.key];
                  return (
                    <label
                      key={field.key}
                      className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-zinc-50/70 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/60"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                          {field.label}
                        </div>
                        <div className="font-mono text-[11px] uppercase text-zinc-500 dark:text-zinc-400">
                          {val}
                        </div>
                      </div>
                      <input
                        type="color"
                        value={val}
                        onChange={(e) => handleColorChange(field.key, e.target.value)}
                        aria-label={field.label}
                        className="h-8 w-10 cursor-pointer rounded-md border border-zinc-300 bg-transparent p-0.5 dark:border-zinc-700"
                      />
                    </label>
                  );
                })}
              </div>

              {/* Live Preview Box */}
              <div
                className="overflow-hidden rounded-xl border border-zinc-200 dark:border-zinc-700"
                style={{ backgroundColor: resolvedColors.bgColor, color: getContrastText(resolvedColors.bgColor) }}
              >
                <div className="flex flex-col sm:flex-row">
                  <div
                    className="flex flex-col gap-1.5 border-b border-zinc-200/60 p-3 sm:w-44 sm:border-r sm:border-b-0 dark:border-zinc-700/60"
                    style={{
                      backgroundColor: resolvedColors.sidebarColor,
                      color: getContrastText(resolvedColors.sidebarColor),
                    }}
                  >
                    <div className="text-[11px] font-semibold opacity-70">Xem trước thanh bên</div>
                    <div
                      className="rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                      style={{
                        backgroundColor: resolvedColors.activeItemColor,
                        color: getContrastText(resolvedColors.activeItemColor),
                      }}
                    >
                      Mục đang chọn
                    </div>
                    <div className="px-2.5 py-1 text-xs opacity-80">Mục thông thường</div>
                  </div>
                  <div className="flex flex-1 flex-wrap items-center justify-between gap-3 p-4">
                    <div>
                      <div className="text-xs font-bold" style={{ color: resolvedColors.primaryColor }}>
                        Xem trước màu chủ đạo & chữ trên nền
                      </div>
                      <div className="mt-0.5 text-[11px] opacity-75">
                        Áp dụng ngay cho toàn bộ ứng dụng và lưu tự động.
                      </div>
                    </div>
                    <span
                      className="inline-flex items-center rounded-lg px-3 py-1.5 text-xs font-semibold"
                      style={{
                        backgroundColor: resolvedColors.buttonColor,
                        color: getContrastText(resolvedColors.buttonColor),
                      }}
                    >
                      Nút chính
                    </span>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              Chế độ màu sắc
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-400">
              Chuyển đổi giữa chế độ Sáng (Light Mode) và chế độ Tối (Dark Mode) trên toàn ứng
              dụng.
            </div>
          </div>
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => void onUpdateSettings({ theme: 'light' })}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                settings.theme === 'light'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Sun className="h-3.5 w-3.5" />
              Sáng
            </button>
            <button
              type="button"
              onClick={() => void onUpdateSettings({ theme: 'dark' })}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                settings.theme === 'dark'
                  ? 'bg-slate-900 text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Moon className="h-3.5 w-3.5" />
              Tối
            </button>
          </div>
        </div>

        {/* Font Crispness */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-4 dark:border-slate-800">
          <div className="flex items-start gap-2.5">
            <Type className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
            <div>
              <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                Độ nét & độ đậm chữ
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-400">
                Làm chữ toàn trang web rõ nét, đậm đà và dễ đọc hơn ở cả chế độ Sáng và Tối.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            {(
              [
                { id: 'bold', label: 'Đậm sắc nét' },
                { id: 'standard', label: 'Tiêu chuẩn' },
              ] as Array<{ id: FontCrispness; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => void onUpdateSettings({ fontCrispness: opt.id })}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                  (settings.fontCrispness ?? 'bold') === opt.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Button Hover / Press Highlight Customizer */}
        <div className="space-y-4 border-t border-slate-200 pt-4 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <MousePointerClick className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
              <div>
                <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  Kiểu viền & vùng màu khi di chuột / nhấn nút
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-400">
                  Chạm hoặc đưa chuột tới nút là hiện nổi bật tức thì (không độ trễ, không nháy
                  viền khi bấm) theo màu bạn chọn.
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {(
                [
                  { id: 'both', label: 'Viền + Vùng màu' },
                  { id: 'border', label: 'Chỉ viền sáng' },
                  { id: 'fill', label: 'Vùng màu nền' },
                ] as Array<{ id: HoverHighlightStyle; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => void onUpdateSettings({ hoverStyle: opt.id })}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
                    (settings.hoverStyle ?? 'both') === opt.id
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Hover Color Picker */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <Palette className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  Màu khi di chuột đến nút
                </span>
                <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                  {(settings.hoverColor || '#0284c7').toUpperCase()}
                </span>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {HOVER_COLOR_PRESETS.map((preset) => {
                  const selected = (settings.hoverColor || '#0284c7').toLowerCase() === preset.hex;
                  return (
                    <button
                      key={preset.hex}
                      type="button"
                      title={preset.label}
                      onClick={() => void onUpdateSettings({ hoverColor: preset.hex })}
                      style={{ backgroundColor: preset.hex }}
                      className={`no-btn-fx h-7 w-7 rounded-full border-2 transition-transform hover:scale-110 ${
                        selected
                          ? 'border-slate-900 ring-2 ring-slate-400 dark:border-white dark:ring-slate-500'
                          : 'border-white dark:border-slate-800'
                      }`}
                      aria-label={preset.label}
                    />
                  );
                })}
                <label
                  title="Tự chọn màu khác"
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <input
                    type="color"
                    value={settings.hoverColor || '#0284c7'}
                    onChange={(e) => void onUpdateSettings({ hoverColor: e.target.value })}
                    className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                  />
                  Tùy chọn
                </label>
              </div>
            </div>

            {/* Active / Press Color Picker */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <Sparkles className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                  Màu khi nhấp / nhấn nút
                </span>
                <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                  {(settings.activeColor || '#4f46e5').toUpperCase()}
                </span>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {ACTIVE_COLOR_PRESETS.map((preset) => {
                  const selected = (settings.activeColor || '#4f46e5').toLowerCase() === preset.hex;
                  return (
                    <button
                      key={preset.hex}
                      type="button"
                      title={preset.label}
                      onClick={() => void onUpdateSettings({ activeColor: preset.hex })}
                      style={{ backgroundColor: preset.hex }}
                      className={`no-btn-fx h-7 w-7 rounded-full border-2 transition-transform hover:scale-110 ${
                        selected
                          ? 'border-slate-900 ring-2 ring-slate-400 dark:border-white dark:ring-slate-500'
                          : 'border-white dark:border-slate-800'
                      }`}
                      aria-label={preset.label}
                    />
                  );
                })}
                <label
                  title="Tự chọn màu khác"
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <input
                    type="color"
                    value={settings.activeColor || '#4f46e5'}
                    onChange={(e) => void onUpdateSettings({ activeColor: e.target.value })}
                    className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                  />
                  Tùy chọn
                </label>
              </div>
            </div>
          </div>

          {/* Live Preview Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-slate-300 bg-white px-4 py-3 dark:border-slate-700 dark:bg-slate-900">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Thử rê chuột và nhấn giữ vào 2 nút bên cạnh để xem hiệu ứng thực tế:
            </span>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                Nút hành động chính
              </button>
              <button
                type="button"
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                Nút viền phụ
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Customizable UI Titles & Labels */}
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Tùy chỉnh tên tiêu đề & nhãn hiển thị
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Bạn có thể đổi tên bất kỳ tiêu đề, nút hoặc mục menu nào (hoặc nhấn biểu tượng cây bút
              trực tiếp trên giao diện).
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                onResetLabels();
                setStatusMsg({ kind: 'ok', text: 'Đã khôi phục tất cả tiêu đề về mặc định.' });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Khôi phục mặc định
            </button>
            <button
              type="button"
              onClick={() => {
                void onUpdateSettings({ customLabels: draftLabels });
                setStatusMsg({ kind: 'ok', text: 'Đã lưu tên tiêu đề tùy chỉnh.' });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <Check className="h-3.5 w-3.5" />
              Lưu thay đổi
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {CUSTOM_LABEL_FIELDS.map((field) => (
            <label key={field.key} className="block space-y-1">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {field.description}
              </span>
              <input
                type="text"
                value={draftLabels[field.key]}
                onChange={(e) =>
                  setDraftLabels((prev) => ({ ...prev, [field.key]: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-600 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-500 dark:focus:bg-slate-900"
              />
            </label>
          ))}
        </div>
      </section>

      {/* AI Behavior */}
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Quy tắc AI Knowledge Agent
        </h2>

        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
              Chế độ phân tích mặc định
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Áp dụng khi tạo một luồng nghiên cứu mới.
            </div>
          </div>
          <select
            value={settings.defaultAgentMode}
            onChange={(e) =>
              void onUpdateSettings({ defaultAgentMode: e.target.value as AgentMode })
            }
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            <option value="qa">Hỏi đáp</option>
            <option value="explain">Giải thích</option>
            <option value="compare">So sánh</option>
            <option value="synthesize">Tổng hợp</option>
          </select>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-slate-200 pt-4 dark:border-slate-800">
          <div>
            <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
              Mặc định bật Chế độ nguồn nghiêm ngặt
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Giới hạn AI chỉ trả lời dựa trên các tài liệu đã chọn, không tự suy đoán thông tin
              bên ngoài.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.strictSourceMode}
            onChange={(e) =>
              void onUpdateSettings({ strictSourceMode: e.target.checked })
            }
            className="h-4 w-4 accent-blue-700"
          />
        </div>
      </section>

      {/* Private Web Share Links */}
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start gap-2.5">
          <Share2 className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Liên kết chia sẻ riêng cho Web
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Tạo các đường link riêng để chia sẻ trang web này cho từng người hoặc nhóm, hỗ trợ đặt
              mật mã, giới hạn ngày sử dụng và tạm khóa bất cứ lúc nào.
            </p>
          </div>
        </div>

        <form
          onSubmit={(e) => void handleCreateWebShare(e)}
          className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-950/60"
        >
          <input
            type="text"
            value={webShareLabel}
            onChange={(e) => setWebShareLabel(e.target.value)}
            placeholder="Tên gợi nhớ (vd: Nhóm A)"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
          <div className="relative">
            <input
              type={showWebSharePasscode ? 'text' : 'password'}
              value={webSharePasscode}
              onChange={(e) => setWebSharePasscode(e.target.value)}
              placeholder="Mật mã (tuỳ chọn)"
              className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-2.5 pr-8 text-xs text-slate-900 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={() => setShowWebSharePasscode((v) => !v)}
              className="absolute right-2 top-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              aria-label={showWebSharePasscode ? 'Ẩn mật mã' : 'Hiện mật mã'}
            >
              {showWebSharePasscode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </div>
          <select
            value={webShareExpiry}
            onChange={(e) => setWebShareExpiry(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          >
            <option value="none">Không giới hạn</option>
            <option value="1">Hết hạn sau 1 ngày</option>
            <option value="7">Hết hạn sau 7 ngày</option>
            <option value="30">Hết hạn sau 30 ngày</option>
          </select>
          <button
            type="submit"
            disabled={creatingWebShare}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            {creatingWebShare ? 'Đang tạo...' : 'Tạo link web'}
          </button>
        </form>

        <div className="space-y-2">
          {webShares.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 py-5 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              Chưa có đường link chia sẻ riêng nào cho web.
            </div>
          ) : (
            webShares.map((ws) => {
              const url = buildWebShareUrl(ws.token);
              const isExpired =
                Boolean(ws.expiresAt) && new Date(ws.expiresAt!).getTime() <= Date.now();
              return (
                <div
                  key={ws.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-950/40"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {ws.label}
                      </span>
                      {ws.hasPasscode && (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                          <Lock className="h-3 w-3" />
                          Có mật mã
                        </span>
                      )}
                      {ws.isRevoked ? (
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
                    <p className="mt-1 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {url}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                      {ws.visitCount} lượt mở · Tạo {formatRelativeDate(ws.createdAt)}
                      {ws.expiresAt ? ` · Hạn ${formatRelativeDate(ws.expiresAt)}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopyWebShare(ws.id, url)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                    >
                      {copiedWebShareId === ws.id ? (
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

                    {!ws.isRevoked && !isExpired && (
                      <a
                        href={url}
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
                      onClick={() => void handleToggleWebShareRevoke(ws)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                    >
                      {ws.isRevoked ? (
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
                      onClick={() => void handleDeleteWebShare(ws.id)}
                      className="rounded-lg border border-red-200 bg-white p-1.5 text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:bg-slate-800 dark:text-red-400 dark:hover:bg-red-950/60"
                      aria-label="Xóa liên kết"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Persistent Vault & Quick Transfer */}
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Bảo vệ dữ liệu bền vững & Đồng bộ nhanh
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Mọi ghi chú, vùng chủ đề, đầu việc và cài đặt được tự động lưu song song vào SQLite
                và bộ nhớ trình duyệt (IndexedDB) để không mất dữ liệu khi máy chủ khởi động lại
                hoặc tắt/mở lại máy.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleManualSync()}
            disabled={syncingVault}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingVault ? 'animate-spin' : ''}`} />
            {syncingVault ? 'Đang đồng bộ...' : 'Đồng bộ lại ngay'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="flex items-center gap-2.5">
            <HardDrive className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Kho dự phòng trình duyệt</div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                {vaultStatus ? `${vaultStatus.noteCount} ghi chú · ${vaultStatus.folderCount} vùng` : 'Đang kiểm tra...'}
              </div>
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Chế độ chống xóa tự động</div>
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              {vaultStatus?.persisted === true
                ? 'Đã bật Persistent Storage'
                : 'IndexedDB + LocalStorage'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Phạm vi đồng bộ tự động</div>
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Theo từng địa chỉ web / trình duyệt
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
          <div>
            <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
              Chuyển nhanh giữa bản Dev & bản Public (hoặc máy khác)
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Vì địa chỉ Phát triển và địa chỉ Public dùng kho trình duyệt riêng, hãy sao chép gói
              dữ liệu ở đây rồi dán vào cài đặt của bản Public.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopySyncPackage()}
              disabled={copyingPackage}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
            >
              <Copy className="h-3.5 w-3.5" />
              {copyingPackage ? 'Đang sao chép...' : 'Sao chép gói đồng bộ'}
            </button>
            <button
              type="button"
              onClick={() => setPastePanelOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              Dán gói đồng bộ
            </button>
          </div>
        </div>

        {pastePanelOpen && (
          <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Dán mã JSON đã sao chép từ bản Dev / bản sao lưu vào đây:
            </label>
            <textarea
              value={pastedJson}
              onChange={(e) => setPastedJson(e.target.value)}
              rows={4}
              placeholder='{"version":2,"notes":[...]}'
              className="w-full rounded-lg border border-slate-200 bg-white p-2.5 font-mono text-xs text-slate-900 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPastePanelOpen(false);
                  setPastedJson('');
                }}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleApplyPastedPackage}
                disabled={!pastedJson.trim()}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                Khôi phục từ mã đã dán
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Export / Import & Full Backup / Restore */}
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Xuất, Nhập & Sao lưu Hệ thống
        </h2>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
              Xuất & Nhập Ghi chú
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Xuất toàn bộ ghi chú ra JSON hoặc nhập ghi chú từ tệp Markdown / JSON.
            </div>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="/api/notes/export"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Xuất Ghi chú JSON
            </a>
            <button
              type="button"
              onClick={() => importNotesInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              Nhập Ghi chú
            </button>
            <input
              ref={importNotesInputRef}
              type="file"
              accept=".json,.md,.markdown,.txt"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportNotes(f);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
          <div>
            <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
              Sao lưu & Phục hồi Toàn bộ Không gian
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Lưu bản sao lưu cục bộ tại <span className="font-mono">data/backups/</span> và tải về
              tệp JSON hoàn chỉnh.
            </div>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="/api/backup/export"
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800 dark:bg-blue-600 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Tải bản sao lưu
            </a>
            <button
              type="button"
              onClick={() => backupInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Phục hồi dữ liệu
            </button>
            <input
              ref={backupInputRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleSelectRestoreFile(f);
                e.target.value = '';
              }}
            />
          </div>
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(pendingRestorePayload)}
        title="Phục hồi Toàn bộ Bản sao lưu"
        description="Thao tác phục hồi sẽ thay thế toàn bộ ghi chú, thư mục, thẻ và lịch sử trò chuyện hiện tại bằng dữ liệu từ tệp sao lưu đã chọn. Bạn chắc chắn muốn tiếp tục?"
        confirmLabel="Phục hồi ngay"
        destructive
        busy={restoring}
        onConfirm={() => void handleConfirmRestore()}
        onCancel={() => setPendingRestorePayload(null)}
      />
    </div>
  );
}
