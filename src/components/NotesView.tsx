import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  BookOpen,
  Briefcase,
  ChevronDown,
  ChevronRight,
  Download,
  Folder as FolderIcon,
  FolderKanban,
  FolderPlus,
  LayoutGrid,
  Lightbulb,
  Link2,
  List,
  MessageSquarePlus,
  Plus,
  RotateCcw,
  Save,
  Share2,
  Sparkles,
  Star,
  Tag,
  Trash2,
  Upload,
  User,
  Wand2,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatRelativeDate } from '../lib/markdown';
import type { CustomLabels, Folder, Note, NotesFilter } from '../types/hub';
import { ConfirmDialog } from './ConfirmDialog';
import { EditableTitle } from './EditableTitle';
import { RichTextEditor } from './RichTextEditor';
import { ShareModal } from './ShareModal';

interface NotesViewProps {
  initialSelectedNoteId?: string | null;
  newDraftSignal?: number;
  closeEditorSignal?: number;
  onDirtyChange?: (dirty: boolean) => void;
  activeFilter: NotesFilter;
  onFilterChange: (filter: NotesFilter) => void;
  globalSearch: string;
  scrollToZoneId?: string | null;
  onZoneScrolled?: () => void;
  labels: CustomLabels;
  onUpdateLabel: (key: keyof CustomLabels, value: string) => void;
  onBackDashboard: () => void;
  onOpenAiTools: (noteId?: string) => void;
  onAskAiWithNote: (noteId: string) => void;
  onDataChanged: () => void;
}

type SortOrder = 'newest' | 'oldest' | 'title';
type ViewMode = 'grid' | 'list';

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function getZoneIcon(name: string) {
  const lower = name.toLowerCase();
  if (lower.includes('công việc') || lower.includes('work')) return Briefcase;
  if (lower.includes('cá nhân') || lower.includes('personal')) return User;
  if (lower.includes('học') || lower.includes('study')) return BookOpen;
  if (lower.includes('ý tưởng') || lower.includes('idea')) return Lightbulb;
  if (lower.includes('dự án') || lower.includes('project')) return FolderKanban;
  return FolderIcon;
}

function normalizeZoneKeyClient(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

const CLIENT_ZONE_ALIASES: Record<string, string[]> = {
  congviec: ['work', 'job', 'office', 'cv', 'task', 'tasks', 'meeting', 'hop'],
  canhan: ['personal', 'life', 'riengtu', 'nhatky', 'diary'],
  hoctap: ['study', 'learning', 'learn', 'hoc', 'ontap', 'tailieu', 'research', 'nghiencuu', 'lab'],
  ytuong: ['idea', 'ideas', 'brainstorm', 'sangtao', 'creative'],
  duan: ['project', 'projects', 'plan', 'kehoach', 'roadmap'],
};

function findMatchingFolderClient(folders: Folder[], rawName: string): Folder | null {
  const key = normalizeZoneKeyClient(rawName);
  if (!key) return null;
  const exact = folders.find((f) => normalizeZoneKeyClient(f.name) === key);
  if (exact) return exact;
  for (const [canon, aliases] of Object.entries(CLIENT_ZONE_ALIASES)) {
    if (key === canon || aliases.includes(key)) {
      const matched = folders.find((f) => {
        const fk = normalizeZoneKeyClient(f.name);
        return fk === canon || aliases.includes(fk);
      });
      if (matched) return matched;
    }
  }
  return null;
}

function htmlToPlainTextClient(html: string): string {
  return html
    .replace(/<\/(p|div|h1|h2|h3|h4|li|blockquote|tr|pre)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

interface DraftSnapshot {
  title: string;
  html: string;
  folderId: string | null;
  tagsInput: string;
  favorite: boolean;
}

export function NotesView({
  initialSelectedNoteId,
  newDraftSignal = 0,
  closeEditorSignal = 0,
  onDirtyChange,
  activeFilter,
  onFilterChange,
  globalSearch,
  scrollToZoneId,
  onZoneScrolled,
  labels,
  onUpdateLabel,
  onBackDashboard,
  onOpenAiTools,
  onAskAiWithNote,
  onDataChanged,
}: NotesViewProps) {
  const [folders, setFolders] = useState<Folder[]>([]);
  const [tags, setTags] = useState<Array<{ name: string; count: number }>>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);

  const [zoneDropdown, setZoneDropdown] = useState<string>('all');
  const [tagDropdown, setTagDropdown] = useState<string>('all');
  const [sortOrder, setSortOrder] = useState<SortOrder>('newest');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [collapsedZones, setCollapsedZones] = useState<Record<string, boolean>>({});
  const [activeJumpZoneId, setActiveJumpZoneId] = useState<string | null>(null);
  const [draggingJumpBar, setDraggingJumpBar] = useState(false);

  // Inline create zone & inline add tag on card
  const [showNewZoneInput, setShowNewZoneInput] = useState(false);
  const [newZoneName, setNewZoneName] = useState('');
  const [inlineTagNoteId, setInlineTagNoteId] = useState<string | null>(null);
  const [inlineTagText, setInlineTagText] = useState('');

  // Editor state (opens when editingNoteId != null; '__new__' for brand-new unsaved draft)
  const [editingNoteId, setEditingNoteId] = useState<string | null>(initialSelectedNoteId ?? null);
  const [externalNoteFallback, setExternalNoteFallback] = useState<Note | null>(null);
  const [editorSessionNonce, setEditorSessionNonce] = useState(0);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftHtml, setDraftHtml] = useState('<p></p>');
  const [draftFolderId, setDraftFolderId] = useState<string | null>(null);
  const [draftTagsInput, setDraftTagsInput] = useState('');
  const [draftFavorite, setDraftFavorite] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [isDirty, setIsDirty] = useState(false);
  const [confirmExitUnsaved, setConfirmExitUnsaved] = useState(false);
  const savedSnapshotRef = useRef<DraftSnapshot | null>(null);
  const prevNewDraftSignalRef = useRef(0);
  const prevCloseEditorSignalRef = useRef(closeEditorSignal);

  const [bannerMsg, setBannerMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [confirmDeleteNote, setConfirmDeleteNote] = useState<{
    note: Note;
    permanent: boolean;
  } | null>(null);
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<Folder | null>(null);
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);
  const [shareModalConfig, setShareModalConfig] = useState<{
    open: boolean;
    noteIds: string[];
  }>({ open: false, noteIds: [] });

  const importInputRef = useRef<HTMLInputElement>(null);
  const zoneSectionRefs = useRef<Record<string, HTMLElement | null>>({});

  const selectNoteIntoDraft = (note: Note) => {
    const tagsJoined = note.tags.join(', ');
    setExternalNoteFallback(note);
    setEditingNoteId(note.id);
    setEditorSessionNonce((n) => n + 1);
    setDraftTitle(note.title);
    setDraftHtml(note.contentHtml || '<p></p>');
    setDraftFolderId(note.folderId);
    setDraftTagsInput(tagsJoined);
    setDraftFavorite(note.isFavorite);
    savedSnapshotRef.current = {
      title: note.title,
      html: note.contentHtml || '<p></p>',
      folderId: note.folderId,
      tagsInput: tagsJoined,
      favorite: note.isFavorite,
    };
    setIsDirty(false);
    setSaveState('idle');
    setBannerMsg(null);
  };

  const startNewDraft = (targetFolderId?: string | null, availFolders?: Folder[]) => {
    const folderList = availFolders ?? folders;
    const folderId =
      targetFolderId !== undefined
        ? targetFolderId
        : activeFilter.type === 'folder' && activeFilter.value
          ? activeFilter.value
          : zoneDropdown !== 'all' && zoneDropdown !== 'unfiled'
            ? zoneDropdown
            : folderList[0]?.id ?? null;

    const initTags = activeFilter.type === 'tag' && activeFilter.value ? activeFilter.value : '';
    const initFavorite = activeFilter.type === 'favorite';

    if (activeFilter.type === 'archived' || activeFilter.type === 'trashed') {
      onFilterChange({ type: 'all' });
    }

    setExternalNoteFallback(null);
    setEditingNoteId('__new__');
    setEditorSessionNonce((n) => n + 1);
    setDraftTitle('');
    setDraftHtml('<p></p>');
    setDraftFolderId(folderId);
    setDraftTagsInput(initTags);
    setDraftFavorite(initFavorite);
    savedSnapshotRef.current = {
      title: '',
      html: '<p></p>',
      folderId,
      tagsInput: initTags,
      favorite: initFavorite,
    };
    setIsDirty(false);
    setSaveState('idle');
    setBannerMsg(null);
  };

  const loadMetaAndNotes = async () => {
    setLoading(true);
    try {
      const [folderList, tagList] = await Promise.all([
        api.listFolders(),
        api.listTags(),
      ]);
      setFolders(folderList);
      setTags(tagList);

      const params: Parameters<typeof api.listNotes>[0] = {
        search: globalSearch || undefined,
      };
      if (activeFilter.type === 'trashed') {
        params.trashed = true;
      } else if (activeFilter.type === 'archived') {
        params.trashed = false;
        params.archived = true;
      } else {
        params.trashed = false;
        params.archived = false;
        if (activeFilter.type === 'favorite') params.favorite = true;
        else if (activeFilter.type === 'unfiled') params.folderId = 'unfiled';
        else if (activeFilter.type === 'folder' && activeFilter.value) {
          params.folderId = activeFilter.value;
        } else if (activeFilter.type === 'tag' && activeFilter.value) {
          params.tag = activeFilter.value;
        }
      }

      const noteList = await api.listNotes(params);
      setNotes(noteList);

      if (initialSelectedNoteId) {
        const match = noteList.find((n) => n.id === initialSelectedNoteId);
        if (match) {
          selectNoteIntoDraft(match);
        } else {
          const fetched = await api.getNote(initialSelectedNoteId).catch(() => null);
          if (fetched) selectNoteIntoDraft(fetched);
        }
      }
    } catch (err) {
      setBannerMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Không thể tải danh sách ghi chú.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setZoneDropdown('all');
    setTagDropdown('all');
    void loadMetaAndNotes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFilter, globalSearch]);

  useEffect(() => {
    if (initialSelectedNoteId) {
      const found = notes.find((n) => n.id === initialSelectedNoteId);
      if (found) {
        selectNoteIntoDraft(found);
      } else {
        void api
          .getNote(initialSelectedNoteId)
          .then((n) => selectNoteIntoDraft(n))
          .catch(() => {});
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSelectedNoteId]);

  useEffect(() => {
    if (newDraftSignal === 0) {
      prevNewDraftSignalRef.current = 0;
      return;
    }
    if (newDraftSignal !== prevNewDraftSignalRef.current) {
      prevNewDraftSignalRef.current = newDraftSignal;
      startNewDraft(undefined, folders);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newDraftSignal]);

  useEffect(() => {
    if (closeEditorSignal !== prevCloseEditorSignalRef.current) {
      prevCloseEditorSignalRef.current = closeEditorSignal;
      savedSnapshotRef.current = null;
      setIsDirty(false);
      setExternalNoteFallback(null);
      setEditingNoteId(null);
      setBannerMsg(null);
    }
  }, [closeEditorSignal]);

  // Compute dirty state reactively and notify App shell
  useEffect(() => {
    if (!editingNoteId || !savedSnapshotRef.current) {
      setIsDirty(false);
      onDirtyChange?.(false);
      return;
    }
    const snap = savedSnapshotRef.current;
    const normalizeHtml = (h: string) => {
      const clean = h.trim();
      return clean === '' || clean === '<p></p>' || clean === '<p><br></p>' ? '<p></p>' : clean;
    };
    const dirty =
      draftTitle !== snap.title ||
      normalizeHtml(draftHtml) !== normalizeHtml(snap.html) ||
      draftFolderId !== snap.folderId ||
      draftTagsInput !== snap.tagsInput ||
      draftFavorite !== snap.favorite;

    setIsDirty(dirty);
    onDirtyChange?.(dirty);
  }, [
    editingNoteId,
    draftTitle,
    draftHtml,
    draftFolderId,
    draftTagsInput,
    draftFavorite,
    onDirtyChange,
  ]);

  useEffect(() => {
    return () => {
      onDirtyChange?.(false);
    };
  }, [onDirtyChange]);

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  const jumpToZone = (zoneId: string, behavior: ScrollBehavior = 'smooth') => {
    setCollapsedZones((prev) => ({ ...prev, [zoneId]: false }));
    setActiveJumpZoneId(zoneId);
    window.requestAnimationFrame(() => {
      const el = zoneSectionRefs.current[zoneId];
      if (el) {
        el.scrollIntoView({ behavior, block: 'start' });
      }
    });
  };

  useEffect(() => {
    if (scrollToZoneId && !loading) {
      setEditingNoteId(null);
      jumpToZone(scrollToZoneId, 'smooth');
      onZoneScrolled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollToZoneId, loading]);

  const filteredAndSortedNotes = useMemo(() => {
    let list = [...notes];
    if (tagDropdown !== 'all') {
      list = list.filter((n) => n.tags.includes(tagDropdown));
    }
    if (zoneDropdown !== 'all') {
      if (zoneDropdown === 'unfiled') {
        list = list.filter((n) => !n.folderId);
      } else {
        list = list.filter((n) => n.folderId === zoneDropdown);
      }
    }
    list.sort((a, b) => {
      if (sortOrder === 'title') {
        return a.title.localeCompare(b.title, 'vi');
      }
      if (sortOrder === 'oldest') {
        return new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime();
      }
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
    return list;
  }, [notes, tagDropdown, zoneDropdown, sortOrder]);

  const displayedZones = useMemo(() => {
    if (activeFilter.type === 'folder' && activeFilter.value) {
      return folders.filter((f) => f.id === activeFilter.value);
    }
    if (zoneDropdown !== 'all' && zoneDropdown !== 'unfiled') {
      return folders.filter((f) => f.id === zoneDropdown);
    }
    if (zoneDropdown === 'unfiled' || activeFilter.type === 'unfiled') {
      return [];
    }
    return folders;
  }, [folders, activeFilter, zoneDropdown]);

  const unfiledNotes = useMemo(
    () => filteredAndSortedNotes.filter((n) => !n.folderId),
    [filteredAndSortedNotes],
  );

  const allExpandedZonesCollapsed = useMemo(() => {
    if (displayedZones.length === 0) return false;
    return displayedZones.every((z) => collapsedZones[z.id]);
  }, [displayedZones, collapsedZones]);

  const activeNote =
    editingNoteId && editingNoteId !== '__new__'
      ? notes.find((n) => n.id === editingNoteId) ??
        (externalNoteFallback?.id === editingNoteId ? externalNoteFallback : null)
      : null;
  const isEditingOpen = editingNoteId === '__new__' || Boolean(activeNote);

  const handleSaveDraft = async (): Promise<Note | null> => {
    if (!editingNoteId) return null;
    setSaveState('saving');
    try {
      const parsedTags = draftTagsInput
        .split(',')
        .map((t) => t.trim().replace(/^#/, ''))
        .filter(Boolean);

      let savedNote: Note;
      if (editingNoteId === '__new__') {
        savedNote = await api.createNote({
          title: draftTitle.trim(),
          contentHtml: draftHtml,
          folderId: draftFolderId,
          tags: parsedTags,
          isFavorite: draftFavorite,
        });
        setNotes((prev) => [savedNote, ...prev]);
        setEditingNoteId(savedNote.id);
      } else {
        savedNote = await api.updateNote(editingNoteId, {
          title: draftTitle.trim(),
          contentHtml: draftHtml,
          folderId: draftFolderId,
          tags: parsedTags,
          isFavorite: draftFavorite,
        });
        setNotes((prev) => prev.map((n) => (n.id === savedNote.id ? savedNote : n)));
      }

      const tagsJoined = savedNote.tags.join(', ');
      setDraftTitle(savedNote.title);
      setDraftTagsInput(tagsJoined);
      savedSnapshotRef.current = {
        title: savedNote.title,
        html: draftHtml,
        folderId: savedNote.folderId,
        tagsInput: tagsJoined,
        favorite: savedNote.isFavorite,
      };
      setIsDirty(false);
      onDirtyChange?.(false);
      setSaveState('saved');
      const [tagList, folderList] = await Promise.all([api.listTags(), api.listFolders()]);
      setTags(tagList);
      setFolders(folderList);
      onDataChanged();
      return savedNote;
    } catch (err) {
      setSaveState('error');
      setBannerMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Không thể lưu ghi chú.',
      });
      return null;
    }
  };

  useEffect(() => {
    if (!isEditingOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSaveDraft();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditingOpen, editingNoteId, draftTitle, draftHtml, draftFolderId, draftTagsInput, draftFavorite]);

  const performExitEditor = async () => {
    savedSnapshotRef.current = null;
    setIsDirty(false);
    onDirtyChange?.(false);
    setConfirmExitUnsaved(false);
    setExternalNoteFallback(null);
    setEditingNoteId(null);
    setBannerMsg(null);
    await loadMetaAndNotes();
  };

  const handleRequestCloseEditor = () => {
    if (isDirty) {
      setConfirmExitUnsaved(true);
      return;
    }
    void performExitEditor();
  };

  const handleCreateNote = (targetFolderId?: string | null) => {
    startNewDraft(targetFolderId, folders);
  };

  const handleToggleFavorite = async (note: Note) => {
    const updated = await api.updateNote(note.id, { isFavorite: !note.isFavorite });
    setNotes((prev) => {
      if (activeFilter.type === 'favorite' && !updated.isFavorite) {
        return prev.filter((n) => n.id !== updated.id);
      }
      return prev.map((n) => (n.id === updated.id ? updated : n));
    });
    onDataChanged();
  };

  const handleMoveZone = async (note: Note, newFolderId: string | null) => {
    const updated = await api.updateNote(note.id, { folderId: newFolderId });
    setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
    const folderList = await api.listFolders();
    setFolders(folderList);
    onDataChanged();
  };

  const handleAddInlineTag = async (note: Note) => {
    const clean = inlineTagText.trim().replace(/^#/, '').toLowerCase();
    if (!clean) {
      setInlineTagNoteId(null);
      return;
    }
    const merged = Array.from(new Set([...note.tags, clean]));
    const updated = await api.updateNote(note.id, { tags: merged });
    setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
    setInlineTagText('');
    setInlineTagNoteId(null);
    const tagList = await api.listTags();
    setTags(tagList);
    onDataChanged();
  };

  const handleToggleArchive = async (note: Note) => {
    await api.updateNote(note.id, { isArchived: !note.isArchived });
    if (editingNoteId === note.id) setEditingNoteId(null);
    await loadMetaAndNotes();
    onDataChanged();
  };

  const handleRestoreFromTrash = async (note: Note) => {
    await api.updateNote(note.id, { isTrashed: false });
    if (editingNoteId === note.id) setEditingNoteId(null);
    await loadMetaAndNotes();
    onDataChanged();
  };

  const handleDeleteNoteConfirm = async () => {
    if (!confirmDeleteNote) return;
    await api.deleteNote(confirmDeleteNote.note.id, confirmDeleteNote.permanent);
    if (editingNoteId === confirmDeleteNote.note.id) {
      savedSnapshotRef.current = null;
      setIsDirty(false);
      onDirtyChange?.(false);
      setEditingNoteId(null);
    }
    setConfirmDeleteNote(null);
    await loadMetaAndNotes();
    onDataChanged();
  };

  const handleEmptyTrashConfirm = async () => {
    await api.emptyTrash();
    setConfirmEmptyTrash(false);
    await loadMetaAndNotes();
    onDataChanged();
  };

  const handleCreateZone = async () => {
    const name = newZoneName.trim();
    if (!name) return;
    const created = await api.createFolder(name);
    setNewZoneName('');
    setShowNewZoneInput(false);
    await loadMetaAndNotes();
    onDataChanged();
    jumpToZone(created.id);
  };

  const handleDeleteFolderConfirm = async () => {
    if (!confirmDeleteFolder) return;
    await api.deleteFolder(confirmDeleteFolder.id);
    setConfirmDeleteFolder(null);
    if (activeFilter.type === 'folder' && activeFilter.value === confirmDeleteFolder.id) {
      onFilterChange({ type: 'all' });
    } else {
      await loadMetaAndNotes();
    }
    onDataChanged();
  };

  const handlePartitionDraftByHashtag = async () => {
    try {
      const plainText = `${draftTitle} ${htmlToPlainTextClient(draftHtml)}`;
      const hashMatches = Array.from(plainText.matchAll(/#([a-zA-Z0-9À-ỹ_-]+)/g)).map(
        (m) => m[1],
      );
      const inputTags = draftTagsInput
        .split(/[\s,]+/)
        .map((t) => t.trim().replace(/^#/, ''))
        .filter(Boolean);

      const primaryCandidate = hashMatches[0] || inputTags[0];
      if (!primaryCandidate) {
        setBannerMsg({
          kind: 'err',
          text: 'Hãy thêm ít nhất một #hashtag trong nội dung hoặc ô thẻ (ví dụ: #hoctap, #congviec) rồi nhấn lại.',
        });
        return;
      }

      const cleanName =
        primaryCandidate.charAt(0).toUpperCase() +
        primaryCandidate.slice(1).replace(/[-_]+/g, ' ');
      let targetFolder =
        findMatchingFolderClient(folders, primaryCandidate) ||
        findMatchingFolderClient(folders, cleanName);

      let createdNewFolder = false;
      if (!targetFolder) {
        targetFolder = await api.createFolder(cleanName);
        createdNewFolder = true;
        const folderList = await api.listFolders();
        setFolders(folderList);
        onDataChanged();
      }

      const mergedTags = Array.from(
        new Set([
          ...inputTags.map((t) => t.toLowerCase()),
          ...hashMatches.map((t) => t.toLowerCase()),
        ]),
      );

      setDraftFolderId(targetFolder.id);
      setDraftTagsInput(mergedTags.join(', '));
      setSaveState('idle');
      setBannerMsg({
        kind: 'ok',
        text: `Đã chuyển vùng sang "${targetFolder.name}"${
          createdNewFolder ? ' (vùng mới tạo)' : ''
        } theo #${primaryCandidate}. Nhấn "Lưu" để cập nhật ghi chú.`,
      });
    } catch (err) {
      setBannerMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Không thể phân vùng theo #hashtags.',
      });
    }
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      if (file.name.endsWith('.json')) {
        const parsed = JSON.parse(text) as
          | { notes?: Array<{ title: string; contentHtml?: string; contentText?: string; tags?: string[] }> }
          | Array<{ title: string; contentHtml?: string; contentText?: string; tags?: string[] }>;
        const items = Array.isArray(parsed) ? parsed : parsed.notes ?? [];
        const result = await api.importNotes(
          items,
          activeFilter.type === 'folder' ? activeFilter.value : null,
        );
        setBannerMsg({ kind: 'ok', text: `Đã nhập ${result.importedCount} ghi chú.` });
      } else {
        const title = file.name.replace(/\.(md|markdown|txt)$/i, '');
        const result = await api.importNotes(
          [{ title, contentText: text }],
          activeFilter.type === 'folder' ? activeFilter.value : null,
        );
        setBannerMsg({
          kind: 'ok',
          text: `Đã nhập "${title}" (${result.importedCount} ghi chú).`,
        });
      }
      await loadMetaAndNotes();
      onDataChanged();
    } catch (err) {
      setBannerMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Không thể nhập tệp ghi chú.',
      });
    }
  };

  const handleJumpBarScrub = (clientX: number, clientY: number) => {
    const elements = document.elementsFromPoint(clientX, clientY);
    for (const el of elements) {
      const zoneId = el.getAttribute('data-jump-zone-id');
      if (zoneId) {
        if (zoneId !== activeJumpZoneId) {
          jumpToZone(zoneId, 'auto');
        }
        return;
      }
    }
  };

  const isCollectionView =
    activeFilter.type === 'favorite' ||
    activeFilter.type === 'archived' ||
    activeFilter.type === 'trashed';

  const editableLabelKey: keyof CustomLabels | null = useMemo(() => {
    if (activeFilter.type === 'favorite') return 'notesFavoriteTitle';
    if (activeFilter.type === 'archived') return 'notesArchivedTitle';
    if (activeFilter.type === 'trashed') return 'notesTrashedTitle';
    if (activeFilter.type === 'all') return 'notesAllTitle';
    return null;
  }, [activeFilter.type]);

  const viewTitle = useMemo(() => {
    if (activeFilter.type === 'favorite') return labels.notesFavoriteTitle;
    if (activeFilter.type === 'archived') return labels.notesArchivedTitle;
    if (activeFilter.type === 'trashed') return labels.notesTrashedTitle;
    if (activeFilter.type === 'unfiled') return 'Chưa phân loại';
    if (activeFilter.type === 'tag' && activeFilter.value) return `Thẻ #${activeFilter.value}`;
    if (activeFilter.type === 'folder' && activeFilter.value) {
      return folders.find((f) => f.id === activeFilter.value)?.name || 'Vùng ghi chú';
    }
    return labels.notesAllTitle;
  }, [activeFilter, folders, labels]);

  const collectionEmptyInfo = useMemo(() => {
    if (activeFilter.type === 'favorite') {
      return {
        icon: Star,
        title: `${viewTitle} đang trống`,
        description: `Các ghi chú được đánh dấu vào "${viewTitle}" sẽ hiển thị tại đây để bạn mở lại bất cứ lúc nào.`,
      };
    }
    if (activeFilter.type === 'archived') {
      return {
        icon: Archive,
        title: `${viewTitle} đang trống`,
        description: `Các ghi chú chuyển vào "${viewTitle}" sẽ được cất giữ gọn gàng tại đây và có thể khôi phục khi cần.`,
      };
    }
    return {
      icon: Trash2,
      title: `${viewTitle} đang trống`,
      description: `Các ghi chú bị xóa vào "${viewTitle}" sẽ được giữ tại đây cho đến khi bạn khôi phục hoặc xóa vĩnh viễn.`,
    };
  }, [activeFilter.type, viewTitle]);

  // Full Rich-Text Editor View when a note or new draft is open
  if (isEditingOpen) {
    const editorKeyId =
      editingNoteId === '__new__' ? `__new__-${editorSessionNonce}` : activeNote!.id;

    return (
      <div className="mx-auto flex min-h-full max-w-5xl flex-col px-4 py-5 sm:px-6">
        {bannerMsg && (
          <div
            className={`mb-4 flex items-center justify-between rounded-lg border px-4 py-2.5 text-xs font-medium ${
              bannerMsg.kind === 'err'
                ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300'
                : 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300'
            }`}
          >
            <span>{bannerMsg.text}</span>
            <button type="button" onClick={() => setBannerMsg(null)} className="ml-4 underline">
              Đóng
            </button>
          </div>
        )}

        <div className="space-y-2.5 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <button
                type="button"
                onClick={handleRequestCloseEditor}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Quay lại danh sách vùng
              </button>

              <select
                value={draftFolderId ?? ''}
                onChange={(e) => {
                  setDraftFolderId(e.target.value || null);
                  setSaveState('idle');
                }}
                aria-label="Vùng của ghi chú"
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <option value="">Chưa phân loại</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>

              <span aria-hidden="true">·</span>
              <span
                className={`font-mono tabular-nums ${
                  saveState === 'error'
                    ? 'text-red-600 dark:text-red-400'
                    : isDirty
                      ? 'font-semibold text-amber-600 dark:text-amber-400'
                      : saveState === 'saved'
                        ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                        : ''
                }`}
              >
                {saveState === 'saving'
                  ? 'Đang lưu...'
                  : isDirty
                    ? 'Chưa lưu'
                    : saveState === 'saved'
                      ? 'Đã lưu'
                      : saveState === 'error'
                        ? 'Lỗi khi lưu'
                        : activeNote
                          ? `Cập nhật ${formatRelativeDate(activeNote.updatedAt)}`
                          : 'Bản nháp mới'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleSaveDraft()}
                disabled={saveState === 'saving'}
                title="Lưu ghi chú (Ctrl+S)"
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 ${
                  isDirty || editingNoteId === '__new__'
                    ? 'bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-600 dark:hover:bg-blue-500'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white'
                }`}
              >
                <Save className="h-3.5 w-3.5" />
                {saveState === 'saving' ? 'Đang lưu...' : 'Lưu'}
              </button>

              <button
                type="button"
                onClick={() => void handlePartitionDraftByHashtag()}
                title="Tự động chuyển vùng ghi chú này dựa trên #hashtag trong nội dung hoặc thẻ"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                Phân vùng theo #hashtags
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setDraftFavorite((v) => !v);
                setSaveState('idle');
              }}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                draftFavorite
                  ? 'border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300 dark:hover:bg-amber-900/70'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white'
              }`}
            >
              <Star className={`h-3.5 w-3.5 ${draftFavorite ? 'fill-amber-500' : ''}`} />
              Yêu thích
            </button>

            <button
              type="button"
              onClick={() => {
                if (!activeNote) {
                  setBannerMsg({
                    kind: 'err',
                    text: 'Vui lòng nhấn "Lưu" ghi chú trước khi mở Công cụ Ghi chú AI.',
                  });
                  return;
                }
                if (isDirty) {
                  setBannerMsg({
                    kind: 'err',
                    text: 'Vui lòng nhấn "Lưu" các thay đổi trước khi chuyển sang Công cụ Ghi chú AI.',
                  });
                  return;
                }
                onOpenAiTools(activeNote.id);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/70 dark:hover:text-blue-200 whitespace-nowrap shrink-0"
            >
              <Wand2 className="h-3.5 w-3.5" />
              {labels.noteAiToolsTitle}
            </button>

            <button
              type="button"
              onClick={() => {
                if (!activeNote || isDirty) {
                  setBannerMsg({
                    kind: 'err',
                    text: 'Vui lòng nhấn "Lưu" ghi chú trước khi liên kết với Trợ lý AI.',
                  });
                  return;
                }
                onAskAiWithNote(activeNote.id);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              Hỏi AI với ghi chú này
            </button>

            {activeNote && (
              <>
                <button
                  type="button"
                  onClick={() => setShareModalConfig({ open: true, noteIds: [activeNote.id] })}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap shrink-0"
                >
                  <Share2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  Chia sẻ riêng
                </button>

                <a
                  href={`/api/notes/export?noteId=${encodeURIComponent(activeNote.id)}&format=md`}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  Xuất MD
                </a>

                <button
                  type="button"
                  onClick={() => void handleToggleArchive(activeNote)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap shrink-0"
                >
                  <Archive className="h-3.5 w-3.5" />
                  {activeNote.isArchived ? 'Khôi phục' : 'Lưu trữ'}
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setConfirmDeleteNote({ note: activeNote, permanent: activeNote.isTrashed })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 transition-colors hover:bg-red-50 dark:border-red-900/60 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/60 dark:hover:text-red-300 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {activeNote.isTrashed ? 'Xóa vĩnh viễn' : 'Thùng rác'}
                </button>
              </>
            )}
          </div>
        </div>

        <div className="my-4 space-y-2">
          <input
            type="text"
            value={draftTitle}
            onChange={(e) => {
              setDraftTitle(e.target.value);
              setSaveState('idle');
            }}
            placeholder="Nhập tiêu đề ghi chú..."
            className="w-full bg-transparent font-display text-2xl font-bold tracking-tight text-slate-900 outline-none placeholder:text-slate-400 dark:text-slate-100"
          />
          <div className="flex items-center gap-2">
            <Tag className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <input
              type="text"
              value={draftTagsInput}
              onChange={(e) => {
                setDraftTagsInput(e.target.value);
                setSaveState('idle');
              }}
              placeholder="Nhập các thẻ hoặc #hashtag cách nhau bởi dấu phẩy (ví dụ: ke-hoach, #hoctap)"
              className="w-full bg-transparent text-xs text-slate-600 outline-none placeholder:text-slate-400 dark:text-slate-300"
            />
          </div>
        </div>

        <RichTextEditor
          noteId={editorKeyId}
          initialHtml={draftHtml}
          onChange={(html) => {
            setDraftHtml(html);
            setSaveState('idle');
          }}
        />

        {activeNote?.sourceLinks && activeNote.sourceLinks.length > 0 && (
          <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <Link2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              Tài liệu nguồn đã liên kết ({activeNote.sourceLinks.length})
            </div>
            <div className="mt-2 space-y-1.5">
              {activeNote.sourceLinks.map((link) => (
                <div key={link.id} className="text-xs text-slate-600 dark:text-slate-400">
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    {link.documentTitle}
                  </span>
                  {link.excerpt && (
                    <span className="ml-2 text-slate-500 dark:text-slate-400">
                      — “{link.excerpt.slice(0, 140)}
                      {link.excerpt.length > 140 ? '...' : ''}”
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        <ConfirmDialog
          open={confirmExitUnsaved}
          title="Bạn chưa lưu thay đổi"
          description="Nội dung ghi chú đang chỉnh sửa chưa được lưu. Bạn muốn thoát mà không lưu hay ở lại?"
          confirmLabel="Thoát"
          cancelLabel="Không thoát"
          destructive
          onConfirm={() => void performExitEditor()}
          onCancel={() => setConfirmExitUnsaved(false)}
        />

        <ConfirmDialog
          open={Boolean(confirmDeleteNote)}
          title={confirmDeleteNote?.permanent ? 'Xóa vĩnh viễn ghi chú' : 'Chuyển vào Thùng rác'}
          description={
            confirmDeleteNote?.permanent
              ? `Xóa vĩnh viễn "${confirmDeleteNote.note.title || '(Không có tiêu đề)'}"? Hành động này không thể hoàn tác.`
              : `Chuyển ghi chú "${confirmDeleteNote?.note.title || '(Không có tiêu đề)'}" vào Thùng rác? Bạn có thể khôi phục lại bất cứ lúc nào.`
          }
          confirmLabel={confirmDeleteNote?.permanent ? 'Xóa vĩnh viễn' : 'Chuyển vào thùng rác'}
          destructive
          onConfirm={() => void handleDeleteNoteConfirm()}
          onCancel={() => setConfirmDeleteNote(null)}
        />

        <ShareModal
          open={shareModalConfig.open}
          notes={notes}
          initialNoteIds={shareModalConfig.noteIds}
          onClose={() => setShareModalConfig({ open: false, noteIds: [] })}
        />
      </div>
    );
  }

  const renderNoteCard = (note: Note) => {
    const isList = viewMode === 'list';
    return (
      <article
        key={note.id}
        className={`flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 transition-colors hover:border-blue-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-blue-700 ${
          isList ? 'gap-2' : ''
        }`}
      >
        <div>
          <div className="flex items-start justify-between gap-2">
            <button
              type="button"
              onClick={() => selectNoteIntoDraft(note)}
              className="min-w-0 flex-1 text-left font-display text-sm font-bold text-slate-900 hover:text-blue-600 dark:text-slate-100 dark:hover:text-blue-400"
            >
              <span className={`line-clamp-1 ${!note.title ? 'italic font-medium text-slate-400 dark:text-slate-500' : ''}`}>
                {note.title || '(Không có tiêu đề)'}
              </span>
            </button>

            {!note.isTrashed && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleToggleFavorite(note)}
                  title={note.isFavorite ? 'Bỏ yêu thích' : 'Đánh dấu yêu thích'}
                  className={`rounded p-1 transition-colors ${
                    note.isFavorite
                      ? 'text-amber-500'
                      : 'text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800'
                  }`}
                >
                  <Star className={`h-3.5 w-3.5 ${note.isFavorite ? 'fill-amber-400' : ''}`} />
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => selectNoteIntoDraft(note)}
            className="mt-1.5 block w-full text-left"
          >
            <p className="line-clamp-3 text-sm text-slate-600 dark:text-slate-400">
              {note.contentText || 'Ghi chú trống — nhấn để bắt đầu viết...'}
            </p>
          </button>

          {/* Tags row */}
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            {note.tags.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTagDropdown(tagDropdown === t ? 'all' : t)}
                className="font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                #{t}
              </button>
            ))}

            {!note.isTrashed &&
              (inlineTagNoteId === note.id ? (
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    autoFocus
                    value={inlineTagText}
                    onChange={(e) => setInlineTagText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleAddInlineTag(note);
                      if (e.key === 'Escape') setInlineTagNoteId(null);
                    }}
                    placeholder="Tên tag..."
                    className="w-24 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-xs outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddInlineTag(note)}
                    className="text-xs font-medium text-blue-600 dark:text-blue-400"
                  >
                    Lưu
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setInlineTagNoteId(note.id);
                    setInlineTagText('');
                  }}
                  className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  # Gắn tag
                </button>
              ))}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 dark:border-slate-800">
          <span className="font-mono text-xs text-slate-400 tabular-nums">
            {formatShortDate(note.updatedAt)}
          </span>

          <div className="flex items-center gap-1.5">
            {note.isTrashed ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleRestoreFromTrash(note)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap"
                >
                  <RotateCcw className="h-3 w-3" />
                  Khôi phục
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteNote({ note, permanent: true })}
                  className="inline-flex items-center gap-1 rounded-md border border-red-200 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950/60 dark:hover:text-red-300 whitespace-nowrap"
                >
                  <Trash2 className="h-3 w-3" />
                  Xóa hẳn
                </button>
              </>
            ) : (
              <>
                <select
                  value={note.folderId ?? ''}
                  onChange={(e) => void handleMoveZone(note, e.target.value || null)}
                  aria-label="Chuyển vùng ghi chú"
                  className="max-w-[130px] truncate rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <option value="">Chưa phân loại</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => setShareModalConfig({ open: true, noteIds: [note.id] })}
                  title="Tạo link chia sẻ riêng"
                  className="rounded p-1 text-slate-400 hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-blue-950/60 dark:hover:text-blue-400"
                >
                  <Share2 className="h-3.5 w-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => onAskAiWithNote(note.id)}
                  title="Liên kết ghi chú này vào Trợ lý AI"
                  className="rounded p-1 text-slate-400 hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-blue-950/60 dark:hover:text-blue-400"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => void handleToggleArchive(note)}
                  title={note.isArchived ? 'Khôi phục từ lưu trữ' : 'Lưu trữ'}
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                >
                  {note.isArchived ? (
                    <ArchiveRestore className="h-3.5 w-3.5" />
                  ) : (
                    <Archive className="h-3.5 w-3.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setConfirmDeleteNote({ note, permanent: false })}
                  title="Chuyển vào Thùng rác"
                  className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        </div>
      </article>
    );
  };

  return (
    <div
      className={`relative mx-auto max-w-6xl px-4 py-6 sm:px-6 ${
        displayedZones.length > 1 && !isCollectionView && activeFilter.type !== 'folder'
          ? 'md:pr-24'
          : ''
      }`}
    >
      {bannerMsg && (
        <div
          className={`mb-4 flex items-center justify-between rounded-xl border px-4 py-2.5 text-xs font-medium ${
            bannerMsg.kind === 'err'
              ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300'
              : 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300'
          }`}
        >
          <span>{bannerMsg.text}</span>
          <button type="button" onClick={() => setBannerMsg(null)} className="ml-4 underline">
            Đóng
          </button>
        </div>
      )}

      {/* Top Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onBackDashboard}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
              aria-label="Quay lại Tổng quan"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            {editableLabelKey ? (
              <EditableTitle
                as="h1"
                value={viewTitle}
                onSave={(next) => onUpdateLabel(editableLabelKey, next)}
                alwaysShowIcon
                className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100"
                inputClassName="text-xl font-bold min-w-[200px]"
                titleHint={`Đổi tiêu đề ${viewTitle}`}
              />
            ) : (
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                {viewTitle}
              </h1>
            )}
          </div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {isCollectionView
              ? `Quản lý, tìm kiếm và sắp xếp các ghi chú trong mục ${viewTitle}.`
              : activeFilter.type === 'folder'
                ? `Hiển thị riêng các ghi chú thuộc danh mục ${viewTitle}.`
                : 'Tìm kiếm, lọc theo danh mục hoặc tags và sắp xếp ghi chú linh hoạt theo từng vùng.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <input
            ref={importInputRef}
            type="file"
            accept=".json,.md,.markdown,.txt"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportFile(f);
              e.target.value = '';
            }}
          />

          {!isCollectionView && (
            <>
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5" />
                Nhập tệp
              </button>

              <button
                type="button"
                onClick={() => setShareModalConfig({ open: true, noteIds: notes[0] ? [notes[0].id] : [] })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap shrink-0"
              >
                <Share2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                Chia sẻ riêng
              </button>

              <button
                type="button"
                onClick={() => onOpenAiTools(notes[0]?.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/70 dark:hover:text-blue-200 whitespace-nowrap shrink-0"
              >
                <Wand2 className="h-3.5 w-3.5" />
                {labels.noteAiToolsTitle}
              </button>
            </>
          )}

          {activeFilter.type === 'trashed' && notes.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmEmptyTrash(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300 dark:hover:bg-red-900/60 whitespace-nowrap shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Dọn sạch thùng rác
            </button>
          )}

          {activeFilter.type !== 'archived' && activeFilter.type !== 'trashed' && (
            <button
              type="button"
              onClick={() => handleCreateNote()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Tạo ghi chú mới
            </button>
          )}
        </div>
      </div>

      {/* Zone & Filter Control Bar (shown for All/Zone views, or compact bar when collection has items) */}
      {(!isCollectionView || filteredAndSortedNotes.length > 0) && (
        <section className="mt-5 space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          {!isCollectionView && activeFilter.type !== 'folder' && (
            <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Vùng ghi chú:
          </span>
          {folders.map((folder) => {
            const isHighlighted = activeJumpZoneId === folder.id;
            return (
              <button
                key={folder.id}
                type="button"
                onClick={() => jumpToZone(folder.id)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors tabular-nums whitespace-nowrap shrink-0 ${
                  isHighlighted
                    ? 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {folder.name} ({folder.noteCount ?? 0})
              </button>
            );
          })}

          {showNewZoneInput ? (
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                value={newZoneName}
                onChange={(e) => setNewZoneName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleCreateZone();
                  if (e.key === 'Escape') setShowNewZoneInput(false);
                }}
                placeholder="Tên vùng mới..."
                className="w-36 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => void handleCreateZone()}
                className="rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700"
              >
                Tạo
              </button>
              <button
                type="button"
                onClick={() => setShowNewZoneInput(false)}
                className="text-xs text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
              >
                Hủy
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowNewZoneInput(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-600 hover:border-blue-400 hover:bg-blue-50/50 hover:text-blue-600 dark:border-slate-700 dark:text-slate-300 dark:hover:border-blue-500 dark:hover:bg-slate-800 dark:hover:text-blue-300 whitespace-nowrap shrink-0"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              Tạo vùng mới
            </button>
          )}
            </div>
          )}

          {/* Row 2: Dropdowns + Collapse all + View switcher */}
          <div
            className={`flex flex-wrap items-center justify-between gap-3 ${
              !isCollectionView && activeFilter.type !== 'folder'
                ? 'border-t border-slate-100 pt-3 dark:border-slate-800'
                : ''
            }`}
          >
            <div className="flex flex-wrap items-center gap-3 text-xs">
              {!isCollectionView && activeFilter.type !== 'folder' && (
                <label className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                  <span>Lọc vùng:</span>
                  <select
                    value={zoneDropdown}
                    onChange={(e) => setZoneDropdown(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-800 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <option value="all">Tất cả vùng</option>
                    <option value="unfiled">Chưa phân loại</option>
                    {folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                <span>Tag:</span>
                <select
                  value={tagDropdown}
                  onChange={(e) => setTagDropdown(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-800 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="all">Tất cả tags</option>
                  {tags.map((t) => (
                    <option key={t.name} value={t.name}>
                      #{t.name} ({t.count})
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                <span>Sắp xếp:</span>
                <select
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value as SortOrder)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-800 outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="newest">Mới cập nhật</option>
                  <option value="oldest">Cũ nhất</option>
                  <option value="title">Tiêu đề A-Z</option>
                </select>
              </label>
            </div>

            <div className="flex items-center gap-2.5">
              {!isCollectionView && activeFilter.type !== 'folder' && displayedZones.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const nextState: Record<string, boolean> = {};
                    for (const z of displayedZones) {
                      nextState[z.id] = !allExpandedZonesCollapsed;
                    }
                    setCollapsedZones(nextState);
                  }}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap shrink-0"
                >
                  {allExpandedZonesCollapsed ? 'Mở rộng tất cả' : 'Thu gọn tất cả'}
                </button>
              )}

              <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400 whitespace-nowrap">
                {filteredAndSortedNotes.length} ghi chú
              </span>

              <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  className={`rounded-md p-1.5 ${
                    viewMode === 'grid'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                  aria-label="Hiển thị dạng lưới"
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className={`rounded-md p-1.5 ${
                    viewMode === 'list'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                  aria-label="Hiển thị dạng danh sách"
                >
                  <List className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Zone Sections or Unified Collection View (Pinned / Favorite / Archived / Trashed) */}
      <div className="mt-6 space-y-6">
        {loading ? (
          <div className="space-y-4">
            {[0, 1].map((i) => (
              <div
                key={i}
                className="h-44 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
              />
            ))}
          </div>
        ) : isCollectionView ? (
          filteredAndSortedNotes.length > 0 ? (
            <div
              className={
                viewMode === 'grid'
                  ? 'grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3'
                  : 'space-y-3'
              }
            >
              {filteredAndSortedNotes.map(renderNoteCard)}
            </div>
          ) : (
            (() => {
              const EmptyIcon = collectionEmptyInfo.icon;
              return (
                <div className="rounded-2xl border border-slate-200 bg-white px-6 py-20 text-center dark:border-slate-800 dark:bg-slate-900">
                  <EmptyIcon className="mx-auto h-10 w-10 text-slate-300 dark:text-slate-600" />
                  <h2 className="mt-4 text-sm font-bold text-slate-900 dark:text-slate-100">
                    {collectionEmptyInfo.title}
                  </h2>
                  <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    {collectionEmptyInfo.description}
                  </p>
                </div>
              );
            })()
          )
        ) : (
          <>
            {displayedZones.map((zone) => {
              const zoneNotes = filteredAndSortedNotes.filter((n) => n.folderId === zone.id);
              const collapsed = Boolean(collapsedZones[zone.id]);

              return (
                <section
                  key={zone.id}
                  ref={(el) => {
                    zoneSectionRefs.current[zone.id] = el;
                  }}
                  className="scroll-mt-4 border-b border-slate-200 pb-6 last:border-b-0 dark:border-slate-800"
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedZones((prev) => ({ ...prev, [zone.id]: !prev[zone.id] }))
                      }
                      className="inline-flex items-center gap-2 text-left text-sm font-semibold text-slate-900 hover:text-blue-600 dark:text-slate-100 dark:hover:text-blue-400"
                    >
                      {collapsed ? (
                        <ChevronRight className="h-4 w-4 text-slate-400" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-slate-400" />
                      )}
                      <span>Vùng: {zone.name}</span>
                      <span className="font-mono text-xs font-normal text-slate-400 tabular-nums">
                        ({zoneNotes.length} ghi chú)
                      </span>
                    </button>

                    <div className="flex items-center gap-2">
                      {zoneNotes.length === 0 && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteFolder(zone)}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-red-800 dark:hover:bg-red-950/60 dark:hover:text-red-300 whitespace-nowrap"
                        >
                          Xóa vùng trống
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCreateNote(zone.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Thêm vào vùng
                      </button>
                    </div>
                  </div>

                  {!collapsed &&
                    (zoneNotes.length > 0 ? (
                      <div
                        className={
                          viewMode === 'grid'
                            ? 'grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3'
                            : 'space-y-3'
                        }
                      >
                        {zoneNotes.map(renderNoteCard)}
                      </div>
                    ) : (
                      <div className="rounded-xl border border-dashed border-slate-200 bg-white/60 py-10 text-center dark:border-slate-800 dark:bg-slate-900/40">
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Vùng {zone.name} chưa có ghi chú nào.
                        </p>
                        <button
                          type="button"
                          onClick={() => handleCreateNote(zone.id)}
                          className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white whitespace-nowrap"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Tạo ghi chú trong vùng này
                        </button>
                      </div>
                    ))}
                </section>
              );
            })}

            {/* Unfiled notes if any exist (not shown when isolating a single Danh mục category) */}
            {activeFilter.type !== 'folder' &&
              (unfiledNotes.length > 0 ||
                zoneDropdown === 'unfiled' ||
                activeFilter.type === 'unfiled') && (
              <section
                ref={(el) => {
                  zoneSectionRefs.current['unfiled'] = el;
                }}
                className="scroll-mt-4"
              >
                <div className="mb-3 flex items-center justify-between">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Vùng: Chưa phân loại{' '}
                    <span className="font-mono text-xs font-normal text-slate-400 tabular-nums">
                      ({unfiledNotes.length} ghi chú)
                    </span>
                  </div>
                </div>
                {unfiledNotes.length > 0 ? (
                  <div
                    className={
                      viewMode === 'grid'
                        ? 'grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3'
                        : 'space-y-3'
                    }
                  >
                    {unfiledNotes.map(renderNoteCard)}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    Không có ghi chú nào chưa phân loại.
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>

      {/* Floating Right Quick-Jump Bar (shown only when browsing multi-zone views) */}
      {displayedZones.length > 1 && !isCollectionView && activeFilter.type !== 'folder' && (
          <nav
            aria-label="Thanh chuyển nhanh vùng ghi chú"
            onPointerDown={(e) => {
              setDraggingJumpBar(true);
              e.currentTarget.setPointerCapture(e.pointerId);
              handleJumpBarScrub(e.clientX, e.clientY);
            }}
            onPointerMove={(e) => {
              if (!draggingJumpBar) return;
              handleJumpBarScrub(e.clientX, e.clientY);
            }}
            onPointerUp={(e) => {
              setDraggingJumpBar(false);
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            }}
            onPointerCancel={() => setDraggingJumpBar(false)}
            className="fixed right-5 top-1/2 z-30 hidden -translate-y-1/2 select-none flex-col items-center gap-1 rounded-2xl border border-slate-200 bg-white/95 p-1.5 shadow-lg backdrop-blur-sm touch-none dark:border-slate-800 dark:bg-slate-900/95 md:flex"
          >
            {displayedZones.map((zone) => {
              const Icon = getZoneIcon(zone.name);
              const isActive = activeJumpZoneId === zone.id;
              return (
                <button
                  key={zone.id}
                  type="button"
                  data-jump-zone-id={zone.id}
                  onClick={() => jumpToZone(zone.id)}
                  title={`${zone.name} (${zone.noteCount ?? 0}) — Nhấn hoặc kéo để chuyển vùng`}
                  className={`group relative flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
                    isActive
                      ? 'bg-blue-50 text-blue-600 dark:bg-blue-950/70 dark:text-blue-400'
                      : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="pointer-events-none h-4 w-4" />
                  <span
                    className={`pointer-events-none absolute right-11 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 shadow-md transition-opacity dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 ${
                      draggingJumpBar && isActive
                        ? 'opacity-100'
                        : 'opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    {zone.name} ({zone.noteCount ?? 0})
                  </span>
                </button>
              );
            })}
          </nav>
        )}

      <ConfirmDialog
        open={Boolean(confirmDeleteNote)}
        title={confirmDeleteNote?.permanent ? 'Xóa vĩnh viễn ghi chú' : 'Chuyển vào Thùng rác'}
        description={
          confirmDeleteNote?.permanent
            ? `Xóa vĩnh viễn "${confirmDeleteNote.note.title || '(Không có tiêu đề)'}"?`
            : `Chuyển ghi chú "${confirmDeleteNote?.note.title || '(Không có tiêu đề)'}" vào Thùng rác?`
        }
        confirmLabel={confirmDeleteNote?.permanent ? 'Xóa vĩnh viễn' : 'Chuyển vào thùng rác'}
        destructive
        onConfirm={() => void handleDeleteNoteConfirm()}
        onCancel={() => setConfirmDeleteNote(null)}
      />

      <ConfirmDialog
        open={Boolean(confirmDeleteFolder)}
        title="Xóa vùng trống"
        description={`Xóa vùng "${confirmDeleteFolder?.name}" khỏi danh mục?`}
        confirmLabel="Xóa vùng"
        destructive
        onConfirm={() => void handleDeleteFolderConfirm()}
        onCancel={() => setConfirmDeleteFolder(null)}
      />

      <ConfirmDialog
        open={confirmEmptyTrash}
        title="Dọn sạch Thùng rác"
        description="Xóa vĩnh viễn toàn bộ ghi chú trong Thùng rác? Hành động này không thể hoàn tác."
        confirmLabel="Dọn sạch"
        destructive
        onConfirm={() => void handleEmptyTrashConfirm()}
        onCancel={() => setConfirmEmptyTrash(false)}
      />

      <ShareModal
        open={shareModalConfig.open}
        notes={notes}
        initialNoteIds={shareModalConfig.noteIds}
        onClose={() => setShareModalConfig({ open: false, noteIds: [] })}
      />
    </div>
  );
}
