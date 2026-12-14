import { useEffect, useRef, useState } from 'react';
import {
  Bold,
  Code,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Quote,
  RemoveFormatting,
  Underline,
} from 'lucide-react';

interface RichTextEditorProps {
  noteId: string;
  initialHtml: string;
  onChange: (html: string) => void;
  placeholder?: string;
}

function isEditorHtmlEmpty(html: string): boolean {
  const stripped = html
    .replace(/<br\s*\/?>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .trim();
  return stripped.length === 0;
}

export function RichTextEditor({
  noteId,
  initialHtml,
  onChange,
  placeholder = 'Bắt đầu viết ghi chú có cấu trúc...',
}: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const lastLoadedIdRef = useRef<string>('');
  const [isEmpty, setIsEmpty] = useState(() => isEditorHtmlEmpty(initialHtml));

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (lastLoadedIdRef.current !== noteId) {
      const nextHtml = initialHtml || '<p></p>';
      el.innerHTML = nextHtml;
      lastLoadedIdRef.current = noteId;
      setIsEmpty(isEditorHtmlEmpty(nextHtml));
    }
  }, [noteId, initialHtml]);

  const emitChange = () => {
    const el = editorRef.current;
    if (!el) return;
    const html = el.innerHTML;
    setIsEmpty(isEditorHtmlEmpty(html));
    onChange(html);
  };

  const exec = (command: string, value?: string) => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    document.execCommand(command, false, value);
    emitChange();
  };

  const insertCodeBlock = () => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    const selectedText = sel?.toString() || 'đoạn mã';
    document.execCommand(
      'insertHTML',
      false,
      `<pre><code>${selectedText.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</code></pre><p><br></p>`,
    );
    emitChange();
  };

  const buttons = [
    { icon: Heading2, label: 'Tiêu đề 2', action: () => exec('formatBlock', 'H2') },
    { icon: Heading3, label: 'Tiêu đề 3', action: () => exec('formatBlock', 'H3') },
    { icon: Bold, label: 'In đậm', action: () => exec('bold') },
    { icon: Italic, label: 'In nghiêng', action: () => exec('italic') },
    { icon: Underline, label: 'Gạch chân', action: () => exec('underline') },
    { icon: List, label: 'Danh sách gạch đầu dòng', action: () => exec('insertUnorderedList') },
    { icon: ListOrdered, label: 'Danh sách đánh số', action: () => exec('insertOrderedList') },
    { icon: Quote, label: 'Trích dẫn', action: () => exec('formatBlock', 'BLOCKQUOTE') },
    { icon: Code, label: 'Khối mã', action: insertCodeBlock },
    { icon: RemoveFormatting, label: 'Xóa định dạng', action: () => exec('removeFormat') },
  ];

  return (
    <div className="flex min-h-[360px] flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <div
        className="flex shrink-0 flex-wrap items-center gap-1 border-b border-slate-200 bg-slate-50/80 px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-900/80"
        role="toolbar"
        aria-label="Thanh công cụ định dạng"
      >
        {buttons.map((btn) => {
          const Icon = btn.icon;
          return (
            <button
              key={btn.label}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                btn.action();
              }}
              title={btn.label}
              aria-label={btn.label}
              className="flex h-8 w-8 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <Icon className="h-4 w-4" />
            </button>
          );
        })}
      </div>

      <div className="relative min-h-0 flex-1 overflow-y-auto p-5">
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          onInput={emitChange}
          data-placeholder={placeholder}
          data-empty={isEmpty ? 'true' : 'false'}
          className="rich-content rich-editor-surface relative min-h-[300px] max-w-[72ch] text-[15px] leading-relaxed text-slate-800 outline-none dark:text-slate-200"
        />
      </div>
    </div>
  );
}
