import { useEffect, useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';

interface EditableTitleProps {
  value: string;
  onSave: (nextValue: string) => void;
  as?: 'h1' | 'h2' | 'span';
  className?: string;
  inputClassName?: string;
  alwaysShowIcon?: boolean;
  showText?: boolean;
  titleHint?: string;
  onEditingChange?: (editing: boolean) => void;
}

export function EditableTitle({
  value,
  onSave,
  as = 'span',
  className = '',
  inputClassName = '',
  alwaysShowIcon = false,
  showText = true,
  titleHint = 'Đổi tên tiêu đề',
  onEditingChange,
}: EditableTitleProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  const setEditingState = (next: boolean) => {
    setEditing(next);
    onEditingChange?.(next);
  };

  const commit = () => {
    const clean = draft.trim();
    if (clean && clean !== value) {
      onSave(clean);
    } else {
      setDraft(value);
    }
    setEditingState(false);
  };

  if (editing) {
    return (
      <span
        className="inline-flex max-w-full min-w-0 items-center gap-1.5"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          type="text"
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            }
            if (e.key === 'Escape') {
              setDraft(value);
              setEditingState(false);
            }
          }}
          className={`min-w-0 max-w-full rounded-lg border border-blue-500 bg-white px-2.5 py-1 text-slate-900 outline-none dark:bg-slate-900 dark:text-slate-100 ${inputClassName}`}
        />
        <button
          type="button"
          onClick={commit}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-blue-600 text-white hover:bg-blue-700"
          aria-label="Lưu tiêu đề"
        >
          <Check className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            setDraft(value);
            setEditingState(false);
          }}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
          aria-label="Hủy đổi tiêu đề"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </span>
    );
  }

  const Tag = as;

  return (
    <span className="group/edit inline-flex max-w-full items-center gap-1.5 min-w-0">
      {showText && <Tag className={className}>{value}</Tag>}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setDraft(value);
          setEditingState(true);
        }}
        title={titleHint}
        aria-label={titleHint}
        className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition-opacity hover:bg-slate-100 hover:text-blue-600 dark:hover:bg-slate-800 dark:hover:text-blue-400 ${
          alwaysShowIcon
            ? 'opacity-80 hover:opacity-100'
            : 'opacity-0 group-hover/edit:opacity-100 focus:opacity-100'
        }`}
      >
        <Pencil className="h-3.5 w-3.5" />
      </button>
    </span>
  );
}
