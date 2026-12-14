import { createElement, Fragment, useEffect, useState, type ReactNode } from 'react';
import {
  Check,
  Clock,
  Copy,
  Download,
  FileText,
  Folder as FolderIcon,
  Lock,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatRelativeDate } from '../lib/markdown';
import type { PublicSharePayload, SharedNoteItem } from '../types/hub';

interface SharedNoteViewProps {
  token: string;
}

const SAFE_HTML_TAGS = new Set([
  'p',
  'br',
  'div',
  'span',
  'h1',
  'h2',
  'h3',
  'h4',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'mark',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'hr',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'a',
]);

function convertNodeToReact(node: ChildNode, key: string): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }

  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  if (
    tag === 'script' ||
    tag === 'style' ||
    tag === 'iframe' ||
    tag === 'object' ||
    tag === 'embed' ||
    tag === 'svg' ||
    tag === 'form'
  ) {
    return null;
  }

  const children = Array.from(el.childNodes).map((child, idx) =>
    convertNodeToReact(child, `${key}-${idx}`),
  );

  if (!SAFE_HTML_TAGS.has(tag)) {
    return createElement(Fragment, { key }, ...children);
  }

  if (tag === 'br' || tag === 'hr') {
    return createElement(tag, { key });
  }

  if (tag === 'a') {
    const rawHref = (el.getAttribute('href') || '').trim();
    if (/^https?:\/\//i.test(rawHref)) {
      return createElement(
        'a',
        {
          key,
          href: rawHref,
          target: '_blank',
          rel: 'noopener noreferrer',
          className: 'text-blue-600 underline hover:text-blue-700 dark:text-blue-400',
        },
        ...children,
      );
    }
    return createElement('span', { key }, ...children);
  }

  return createElement(tag, { key }, ...children);
}

function SafeRichNoteContent({ html }: { html: string }) {
  const [nodes, setNodes] = useState<ReactNode[]>([]);

  useEffect(() => {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(html || '<p></p>', 'text/html');
      const rendered = Array.from(doc.body.childNodes).map((child, idx) =>
        convertNodeToReact(child, `n-${idx}`),
      );
      setNodes(rendered);
    } catch {
      setNodes([]);
    }
  }, [html]);

  return (
    <div className="prose prose-slate max-w-none text-sm leading-relaxed text-slate-800 dark:prose-invert dark:text-slate-200 [&_blockquote]:border-l-2 [&_blockquote]:border-blue-500 [&_blockquote]:pl-3 [&_blockquote]:italic [&_code]:rounded [&_code]:bg-slate-100 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-xs dark:[&_code]:bg-slate-800 [&_h1]:mb-3 [&_h1]:text-xl [&_h1]:font-bold [&_h2]:mb-2.5 [&_h2]:mt-5 [&_h2]:text-lg [&_h2]:font-bold [&_h3]:mb-2 [&_h3]:mt-4 [&_h3]:text-base [&_h3]:font-semibold [&_hr]:my-4 [&_hr]:border-slate-200 dark:[&_hr]:border-slate-800 [&_ol]:my-2.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-slate-900 [&_pre]:p-3 [&_pre]:text-xs [&_pre]:text-slate-100 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-slate-200 [&_td]:px-2.5 [&_td]:py-1.5 dark:[&_td]:border-slate-700 [&_th]:border [&_th]:border-slate-200 [&_th]:bg-slate-50 [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left dark:[&_th]:border-slate-700 dark:[&_th]:bg-slate-800 [&_ul]:my-2.5 [&_ul]:list-disc [&_ul]:pl-5">
      {nodes}
    </div>
  );
}

export function SharedNoteView({ token }: SharedNoteViewProps) {
  const [darkMode, setDarkMode] = useState(
    () => typeof window !== 'undefined' && localStorage.getItem('pkh_theme') === 'dark',
  );
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [passcodeMeta, setPasscodeMeta] = useState<{
    label: string;
    noteCount: number;
    expiresAt: string | null;
  } | null>(null);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [shareData, setShareData] = useState<PublicSharePayload | null>(null);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMsg(null);
    setPasscodeMeta(null);
    setShareData(null);

    api
      .getPublicShare(token)
      .then((res) => {
        if (!active) return;
        if (res.status === 'passcode_required') {
          setPasscodeMeta({
            label: res.label,
            noteCount: res.noteCount,
            expiresAt: res.expiresAt,
          });
        } else {
          setShareData(res.share);
        }
      })
      .catch((err) => {
        if (!active) return;
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Không thể mở liên kết chia sẻ này.',
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcodeInput.trim() || unlocking) return;
    setUnlocking(true);
    setUnlockError(null);
    try {
      const res = await api.unlockPublicShare(token, passcodeInput.trim());
      if (res.status === 'ok') {
        setPasscodeMeta(null);
        setShareData(res.share);
      }
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : 'Mật mã không chính xác.');
    } finally {
      setUnlocking(false);
    }
  };

  const handleCopyText = async (note: SharedNoteItem, idx: number) => {
    const payload = `${note.title}\n\n${note.contentText}`;
    await navigator.clipboard.writeText(payload);
    setCopiedIndex(idx);
    window.setTimeout(() => setCopiedIndex(null), 1800);
  };

  const handleDownloadMarkdown = (note: SharedNoteItem) => {
    const tagLine = note.tags.length > 0 ? `Tags: ${note.tags.map((t) => `#${t}`).join(', ')}\n\n` : '';
    const md = `# ${note.title}\n\n${tagLine}${note.contentText}\n`;
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${note.title.replace(/[^a-zA-Z0-9À-ỹ_-]+/g, '_').slice(0, 60) || 'ghi-chu'}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                Chia sẻ ghi chú riêng
              </p>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                Chế độ chỉ đọc · Kho Tri Thức
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setDarkMode((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
          >
            {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            <span>{darkMode ? 'Sáng' : 'Tối'}</span>
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        {loading && (
          <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            Đang tải nội dung được chia sẻ...
          </div>
        )}

        {!loading && errorMsg && (
          <div className="mx-auto max-w-lg rounded-2xl border border-red-200 bg-white p-8 text-center shadow-xs dark:border-red-900/60 dark:bg-slate-900">
            <Lock className="mx-auto h-10 w-10 text-red-500 dark:text-red-400" />
            <h1 className="mt-4 font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              Không thể truy cập liên kết
            </h1>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{errorMsg}</p>
          </div>
        )}

        {!loading && passcodeMeta && (
          <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
              <Lock className="h-5 w-5" />
            </div>
            <h1 className="mt-4 font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              {passcodeMeta.label || 'Liên kết chia sẻ được bảo vệ'}
            </h1>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              Liên kết này gồm {passcodeMeta.noteCount} ghi chú và yêu cầu mật mã để xem.
            </p>

            <form onSubmit={(e) => void handleUnlock(e)} className="mt-5 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Mật mã truy cập
                </label>
                <input
                  type="password"
                  autoFocus
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder="Nhập mật mã..."
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-600 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-500 dark:focus:bg-slate-900"
                />
              </div>

              {unlockError && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400">{unlockError}</p>
              )}

              <button
                type="submit"
                disabled={unlocking || !passcodeInput.trim()}
                className="w-full rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                {unlocking ? 'Đang kiểm tra...' : 'Mở xem ghi chú'}
              </button>
            </form>
          </div>
        )}

        {!loading && shareData && (
          <div className="space-y-6">
            <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-semibold uppercase tracking-wide text-blue-600 dark:text-blue-400">
                    Liên kết chia sẻ riêng ({shareData.notes.length} ghi chú)
                  </span>
                  <h1 className="mt-0.5 font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                    {shareData.label}
                  </h1>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                  {shareData.expiresAt && (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      Hết hạn: {formatRelativeDate(shareData.expiresAt)}
                    </span>
                  )}
                  <span className="font-mono tabular-nums">
                    Lượt xem: {shareData.viewCount}
                  </span>
                </div>
              </div>
            </div>

            {shareData.notes.map((note, idx) => (
              <article
                key={`${note.title}-${idx}`}
                className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      {note.folderName && (
                        <span className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300">
                          <FolderIcon className="h-3.5 w-3.5" />
                          {note.folderName}
                        </span>
                      )}
                      <span>·</span>
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                        <FileText className="h-3.5 w-3.5" />
                        Cập nhật {formatRelativeDate(note.updatedAt)}
                      </span>
                    </div>

                    <h2 className="mt-1.5 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                      {note.title}
                    </h2>

                    {note.tags.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2 text-xs font-medium text-blue-600 dark:text-blue-400">
                        {note.tags.map((t) => (
                          <span key={t}>#{t}</span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopyText(note, idx)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                    >
                      {copiedIndex === idx ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          Đã sao chép
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Sao chép
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDownloadMarkdown(note)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Tải MD
                    </button>
                  </div>
                </div>

                <div className="mt-5">
                  <SafeRichNoteContent html={note.contentHtml} />
                </div>
              </article>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
