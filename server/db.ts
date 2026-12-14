import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AgentMode,
  AppSettings,
  ChatMessage,
  ChatSession,
  Citation,
  DashboardSummary,
  Folder,
  IndexingStatus,
  LibraryDocument,
  LibraryGroup,
  Note,
  NoteSourceLink,
  NoteTask,
  PublicShareLookupResult,
  ShareLink,
  SharedNoteItem,
  SyncNoteShareRecord,
  SyncTombstones,
  SyncWebShareRecord,
  ThemeMode,
  WebAccessLookupResult,
  WebShareLink,
  WorkspaceSyncSnapshot,
} from '../src/types/hub.ts';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
export const DB_PATH = path.join(DATA_DIR, 'knowledge_hub.db');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(BACKUPS_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS folders (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    content_html TEXT NOT NULL,
    content_text TEXT NOT NULL,
    is_pinned INTEGER NOT NULL DEFAULT 0,
    is_favorite INTEGER NOT NULL DEFAULT 0,
    is_archived INTEGER NOT NULL DEFAULT 0,
    is_trashed INTEGER NOT NULL DEFAULT 0,
    content_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS note_tasks (
    id TEXT PRIMARY KEY,
    note_id TEXT REFERENCES notes(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    is_completed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tags (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  );

  CREATE TABLE IF NOT EXISTS note_tags (
    note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (note_id, tag_id)
  );

  CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
    note_id UNINDEXED,
    title,
    content_text,
    tags_text
  );

  CREATE TABLE IF NOT EXISTS library_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    gemini_store_name TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES library_groups(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    original_filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_size INTEGER NOT NULL DEFAULT 0,
    local_path TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    gemini_doc_name TEXT,
    indexing_status TEXT NOT NULL DEFAULT 'pending',
    error_message TEXT,
    is_active_for_ai INTEGER NOT NULL DEFAULT 1,
    source_type TEXT NOT NULL DEFAULT 'upload',
    source_note_id TEXT REFERENCES notes(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS note_source_links (
    id TEXT PRIMARY KEY,
    note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
    document_title TEXT NOT NULL,
    excerpt TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS chat_sessions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'qa',
    strict_mode INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'qa',
    citations_json TEXT NOT NULL DEFAULT '[]',
    scoped_doc_ids_json TEXT NOT NULL DEFAULT '[]',
    linked_note_ids_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sync_tombstones (
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    deleted_at TEXT NOT NULL,
    PRIMARY KEY (entity_type, entity_id)
  );

  CREATE TABLE IF NOT EXISTS share_links (
    id TEXT PRIMARY KEY,
    token TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL DEFAULT '',
    note_ids_json TEXT NOT NULL DEFAULT '[]',
    passcode_hash TEXT,
    expires_at TEXT,
    is_revoked INTEGER NOT NULL DEFAULT 0,
    view_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS web_share_links (
    id TEXT PRIMARY KEY,
    token TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL DEFAULT '',
    passcode_hash TEXT,
    expires_at TEXT,
    is_revoked INTEGER NOT NULL DEFAULT 0,
    visit_count INTEGER NOT NULL DEFAULT 0,
    last_used_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

function runMigrations(): void {
  const noteCols = (db.prepare('PRAGMA table_info(notes)').all() as Array<{ name: string }>).map(
    (c) => c.name,
  );
  if (!noteCols.includes('is_favorite')) {
    db.exec('ALTER TABLE notes ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0');
  }
  if (!noteCols.includes('is_trashed')) {
    db.exec('ALTER TABLE notes ADD COLUMN is_trashed INTEGER NOT NULL DEFAULT 0');
  }

  const msgCols = (
    db.prepare('PRAGMA table_info(chat_messages)').all() as Array<{ name: string }>
  ).map((c) => c.name);
  if (!msgCols.includes('linked_note_ids_json')) {
    db.exec("ALTER TABLE chat_messages ADD COLUMN linked_note_ids_json TEXT NOT NULL DEFAULT '[]'");
  }
}

runMigrations();

export function nowIso(): string {
  return new Date().toISOString();
}

export function sha256(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function stripHtml(html: string): string {
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<\/(p|div|h1|h2|h3|h4|li|blockquote|tr|pre)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const SEED_TS = '2026-01-01T00:00:00.000Z';

function seedDefaults(): void {
  const folderCount = (db.prepare('SELECT COUNT(*) as c FROM folders').get() as { c: number }).c;
  if (folderCount === 0) {
    const defaultZones = [
      { id: 'folder-work', name: 'Công việc' },
      { id: 'folder-personal', name: 'Cá nhân' },
      { id: 'folder-study', name: 'Học tập' },
      { id: 'folder-ideas', name: 'Ý tưởng' },
      { id: 'folder-projects', name: 'Dự án' },
    ];
    for (const z of defaultZones) {
      db.prepare('INSERT INTO folders (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(
        z.id,
        z.name,
        SEED_TS,
        SEED_TS,
      );
    }
  } else {
    const existingFolders = db.prepare('SELECT id, name FROM folders').all() as Array<{
      id: string;
      name: string;
    }>;
    const onlyLegacyDefaults =
      existingFolders.length === 2 &&
      existingFolders.some((f) => f.id === 'folder-general') &&
      existingFolders.some((f) => f.id === 'folder-research');
    if (onlyLegacyDefaults) {
      db.prepare('UPDATE folders SET name = ?, updated_at = ? WHERE id = ?').run(
        'Công việc',
        SEED_TS,
        'folder-general',
      );
      db.prepare('UPDATE folders SET name = ?, updated_at = ? WHERE id = ?').run(
        'Học tập',
        SEED_TS,
        'folder-research',
      );
      const extras = [
        { id: 'folder-personal', name: 'Cá nhân' },
        { id: 'folder-ideas', name: 'Ý tưởng' },
        { id: 'folder-projects', name: 'Dự án' },
      ];
      for (const z of extras) {
        db.prepare(
          'INSERT OR IGNORE INTO folders (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)',
        ).run(z.id, z.name, SEED_TS, SEED_TS);
      }
    }
  }

  const groupCount = (db.prepare('SELECT COUNT(*) as c FROM library_groups').get() as { c: number }).c;
  if (groupCount === 0) {
    db.prepare(
      'INSERT INTO library_groups (id, name, description, gemini_store_name, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?)',
    ).run(
      'group-core',
      'Kho Tri Thức Chính',
      'Nhóm lưu trữ chính cho tài liệu nghiên cứu, hướng dẫn và ghi chú tham khảo.',
      SEED_TS,
      SEED_TS,
    );
  }

  const noteCount = (db.prepare('SELECT COUNT(*) as c FROM notes').get() as { c: number }).c;
  if (noteCount === 0) {
    const firstFolder = (
      db.prepare('SELECT id FROM folders ORDER BY created_at ASC LIMIT 1').get() as
        | { id: string }
        | undefined
    )?.id ?? null;

    const welcomeHtml = `<h2>Chào mừng đến với Không gian Ghi chú Cá nhân</h2>
<p>Ghi chú của bạn được phân chia theo từng <strong>Vùng chủ đề</strong> để dễ tìm kiếm, ghim, yêu thích và kết nối trực tiếp với Trợ lý AI.</p>
<ul>
  <li><strong>Phân vùng linh hoạt:</strong> Chuyển nhanh giữa các vùng bằng thanh kéo tắt bên phải hoặc phân vùng tự động theo <code>#hashtags</code>.</li>
  <li><strong>Công cụ AI cho Ghi chú:</strong> Tóm tắt nội dung, đề xuất tiêu đề, phân loại thông minh và trích xuất công việc cần làm.</li>
  <li><strong>Liên kết ngữ cảnh AI:</strong> Đính kèm ghi chú vào cuộc trò chuyện để AI trả lời dựa trên ghi chú và tài liệu của bạn.</li>
</ul>`;
    const welcomeText = stripHtml(welcomeHtml);
    const id = 'note-welcome';
    db.prepare(
      `INSERT INTO notes (id, folder_id, title, content_html, content_text, is_pinned, is_favorite, is_archived, is_trashed, content_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?)`,
    ).run(
      id,
      firstFolder,
      'Hướng dẫn bắt đầu với Kho Tri Thức',
      welcomeHtml,
      welcomeText,
      sha256(`Hướng dẫn bắt đầu với Kho Tri Thức\n${welcomeText}`),
      SEED_TS,
      SEED_TS,
    );
    setNoteTagsInternal(id, ['huong-dan', 'quy-trinh']);
    syncNoteFts(id);
  }

  const defaults: Record<string, string> = {
    theme: 'light',
    defaultAgentMode: 'qa',
    strictSourceMode: 'false',
    autoSyncLinkedNotes: 'false',
    settingsUpdatedAt: SEED_TS,
  };
  const upsertSetting = db.prepare(
    'INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)',
  );
  for (const [k, v] of Object.entries(defaults)) {
    upsertSetting.run(k, v);
  }
}

function setNoteTagsInternal(noteId: string, tags: string[]): void {
  const cleanTags = Array.from(
    new Set(
      tags
        .map((t) => t.trim().replace(/^#/, '').toLowerCase())
        .filter((t) => t.length > 0 && t.length <= 40),
    ),
  );
  db.prepare('DELETE FROM note_tags WHERE note_id = ?').run(noteId);
  for (const tagName of cleanTags) {
    let row = db.prepare('SELECT id FROM tags WHERE name = ?').get(tagName) as { id: string } | undefined;
    if (!row) {
      const tagId = `tag-${crypto.randomUUID()}`;
      db.prepare('INSERT INTO tags (id, name) VALUES (?, ?)').run(tagId, tagName);
      row = { id: tagId };
    }
    db.prepare('INSERT OR IGNORE INTO note_tags (note_id, tag_id) VALUES (?, ?)').run(noteId, row.id);
  }
}

export function syncNoteFts(noteId: string): void {
  db.prepare('DELETE FROM notes_fts WHERE note_id = ?').run(noteId);
  const note = db
    .prepare('SELECT id, title, content_text FROM notes WHERE id = ?')
    .get(noteId) as { id: string; title: string; content_text: string } | undefined;
  if (!note) return;
  const tagRows = db
    .prepare(
      'SELECT t.name FROM tags t JOIN note_tags nt ON t.id = nt.tag_id WHERE nt.note_id = ? ORDER BY t.name',
    )
    .all(noteId) as { name: string }[];
  const tagsText = tagRows.map((r) => r.name).join(' ');
  db.prepare('INSERT INTO notes_fts (note_id, title, content_text, tags_text) VALUES (?, ?, ?, ?)').run(
    note.id,
    note.title,
    note.content_text,
    tagsText,
  );
}

seedDefaults();

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function normalizeHexColor(val: unknown, fallback: string): string {
  if (typeof val === 'string' && HEX_COLOR_RE.test(val.trim())) {
    return val.trim().toLowerCase();
  }
  return fallback;
}

export function getSettings(): AppSettings {
  const rows = db.prepare('SELECT key, value FROM app_settings').all() as { key: string; value: string }[];
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const rawHoverStyle = map.get('hoverStyle');
  const rawCrispness = map.get('fontCrispness');
  return {
    theme: (map.get('theme') === 'dark' ? 'dark' : 'light') as ThemeMode,
    defaultAgentMode: (['qa', 'explain', 'compare', 'synthesize'].includes(map.get('defaultAgentMode') ?? '')
      ? map.get('defaultAgentMode')
      : 'qa') as AgentMode,
    strictSourceMode: map.get('strictSourceMode') === 'true',
    autoSyncLinkedNotes: map.get('autoSyncLinkedNotes') === 'true',
    hoverColor: normalizeHexColor(map.get('hoverColor'), '#0284c7'),
    activeColor: normalizeHexColor(map.get('activeColor'), '#4f46e5'),
    hoverStyle:
      rawHoverStyle === 'border' || rawHoverStyle === 'fill' || rawHoverStyle === 'both'
        ? rawHoverStyle
        : 'both',
    fontCrispness: rawCrispness === 'standard' ? 'standard' : 'bold',
    customLabels: safeJsonParse<Record<string, string>>(map.get('customLabels') ?? '{}', {}),
  };
}

export function updateSettings(partial: Partial<AppSettings>, timestampOverride?: string): AppSettings {
  const stmt = db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );
  if (partial.theme !== undefined) {
    stmt.run('theme', partial.theme === 'dark' ? 'dark' : 'light');
  }
  if (partial.defaultAgentMode !== undefined) {
    stmt.run('defaultAgentMode', partial.defaultAgentMode);
  }
  if (partial.strictSourceMode !== undefined) {
    stmt.run('strictSourceMode', String(Boolean(partial.strictSourceMode)));
  }
  if (partial.autoSyncLinkedNotes !== undefined) {
    stmt.run('autoSyncLinkedNotes', String(Boolean(partial.autoSyncLinkedNotes)));
  }
  if (partial.hoverColor !== undefined && HEX_COLOR_RE.test(partial.hoverColor.trim())) {
    stmt.run('hoverColor', partial.hoverColor.trim().toLowerCase());
  }
  if (partial.activeColor !== undefined && HEX_COLOR_RE.test(partial.activeColor.trim())) {
    stmt.run('activeColor', partial.activeColor.trim().toLowerCase());
  }
  if (
    partial.hoverStyle === 'both' ||
    partial.hoverStyle === 'border' ||
    partial.hoverStyle === 'fill'
  ) {
    stmt.run('hoverStyle', partial.hoverStyle);
  }
  if (partial.fontCrispness === 'bold' || partial.fontCrispness === 'standard') {
    stmt.run('fontCrispness', partial.fontCrispness);
  }
  if (partial.customLabels !== undefined) {
    const cleaned: Record<string, string> = {};
    for (const [k, v] of Object.entries(partial.customLabels)) {
      if (typeof v === 'string' && v.trim()) {
        cleaned[k] = v.trim();
      }
    }
    stmt.run('customLabels', JSON.stringify(cleaned));
  }
  stmt.run('settingsUpdatedAt', timestampOverride ?? nowIso());
  return getSettings();
}

export function listFolders(): Folder[] {
  const rows = db
    .prepare(
      `SELECT f.id, f.name, f.created_at, f.updated_at,
              (SELECT COUNT(*) FROM notes n WHERE n.folder_id = f.id AND n.is_archived = 0 AND n.is_trashed = 0) AS note_count
       FROM folders f
       ORDER BY f.created_at ASC`,
    )
    .all() as Array<{
    id: string;
    name: string;
    created_at: string;
    updated_at: string;
    note_count: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    noteCount: r.note_count,
  }));
}

function normalizeZoneKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

const ZONE_ALIASES: Record<string, string[]> = {
  congviec: ['work', 'job', 'office', 'cv', 'task', 'tasks', 'meeting', 'hop'],
  canhan: ['personal', 'life', 'riengtu', 'nhatky', 'diary'],
  hoctap: ['study', 'learning', 'learn', 'hoc', 'ontap', 'tailieu', 'research', 'nghiencuu', 'lab'],
  ytuong: ['idea', 'ideas', 'brainstorm', 'sangtao', 'creative'],
  duan: ['project', 'projects', 'plan', 'kehoach', 'roadmap'],
};

export function findFolderByName(name: string): Folder | null {
  const key = normalizeZoneKey(name);
  if (!key) return null;
  const folders = listFolders();
  const exact = folders.find((f) => normalizeZoneKey(f.name) === key);
  if (exact) return exact;

  for (const [canon, aliases] of Object.entries(ZONE_ALIASES)) {
    if (key === canon || aliases.includes(key)) {
      const match = folders.find((f) => {
        const fk = normalizeZoneKey(f.name);
        return fk === canon || aliases.includes(fk);
      });
      if (match) return match;
    }
  }
  return null;
}

export function createFolder(name: string): Folder {
  const existing = findFolderByName(name);
  if (existing) return existing;
  const ts = nowIso();
  const id = `folder-${crypto.randomUUID()}`;
  db.prepare('INSERT INTO folders (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(
    id,
    name.trim(),
    ts,
    ts,
  );
  return { id, name: name.trim(), createdAt: ts, updatedAt: ts, noteCount: 0 };
}

export function renameFolder(id: string, name: string): Folder | null {
  const ts = nowIso();
  const info = db.prepare('UPDATE folders SET name = ?, updated_at = ? WHERE id = ?').run(name.trim(), ts, id);
  if (info.changes === 0) return null;
  return listFolders().find((f) => f.id === id) ?? null;
}

export function deleteFolder(id: string): boolean {
  const info = db.prepare('DELETE FROM folders WHERE id = ?').run(id);
  if (info.changes > 0) {
    recordTombstone('folders', id, nowIso());
  }
  return info.changes > 0;
}

export function listTags(): Array<{ name: string; count: number }> {
  return db
    .prepare(
      `SELECT t.name, COUNT(nt.note_id) AS count
       FROM tags t
       JOIN note_tags nt ON t.id = nt.tag_id
       JOIN notes n ON n.id = nt.note_id AND n.is_archived = 0 AND n.is_trashed = 0
       GROUP BY t.id, t.name
       ORDER BY count DESC, t.name ASC`,
    )
    .all() as Array<{ name: string; count: number }>;
}

function hydrateNote(row: {
  id: string;
  folder_id: string | null;
  folder_name?: string | null;
  title: string;
  content_html: string;
  content_text: string;
  is_pinned: number;
  is_favorite: number;
  is_archived: number;
  is_trashed: number;
  content_hash: string;
  created_at: string;
  updated_at: string;
}): Note {
  const tagRows = db
    .prepare(
      'SELECT t.name FROM tags t JOIN note_tags nt ON t.id = nt.tag_id WHERE nt.note_id = ? ORDER BY t.name ASC',
    )
    .all(row.id) as { name: string }[];

  const syncedDoc = db
    .prepare(
      `SELECT id, group_id, content_hash FROM documents
       WHERE source_note_id = ? ORDER BY updated_at DESC LIMIT 1`,
    )
    .get(row.id) as { id: string; group_id: string; content_hash: string } | undefined;

  const sourceLinks = db
    .prepare(
      `SELECT id, note_id, document_id, document_title, excerpt, created_at
       FROM note_source_links WHERE note_id = ? ORDER BY created_at DESC`,
    )
    .all(row.id) as Array<{
    id: string;
    note_id: string;
    document_id: string | null;
    document_title: string;
    excerpt: string;
    created_at: string;
  }>;

  return {
    id: row.id,
    folderId: row.folder_id,
    folderName: row.folder_name ?? null,
    title: row.title,
    contentHtml: row.content_html,
    contentText: row.content_text,
    tags: tagRows.map((t) => t.name),
    isPinned: Boolean(row.is_pinned),
    isFavorite: Boolean(row.is_favorite),
    isArchived: Boolean(row.is_archived),
    isTrashed: Boolean(row.is_trashed),
    contentHash: row.content_hash,
    syncedDocumentId: syncedDoc?.id ?? null,
    syncedGroupId: syncedDoc?.group_id ?? null,
    syncedHash: syncedDoc?.content_hash ?? null,
    sourceLinks: sourceLinks.map(
      (l): NoteSourceLink => ({
        id: l.id,
        noteId: l.note_id,
        documentId: l.document_id,
        documentTitle: l.document_title,
        excerpt: l.excerpt,
        createdAt: l.created_at,
      }),
    ),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listNotes(filters?: {
  search?: string;
  folderId?: string;
  tag?: string;
  archived?: boolean;
  trashed?: boolean;
  pinnedOnly?: boolean;
  favoriteOnly?: boolean;
}): Note[] {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filters?.trashed !== undefined) {
    conditions.push('n.is_trashed = ?');
    params.push(filters.trashed ? 1 : 0);
  } else {
    conditions.push('n.is_trashed = 0');
  }

  if (filters?.archived !== undefined) {
    conditions.push('n.is_archived = ?');
    params.push(filters.archived ? 1 : 0);
  }
  if (filters?.pinnedOnly) {
    conditions.push('n.is_pinned = 1');
  }
  if (filters?.favoriteOnly) {
    conditions.push('n.is_favorite = 1');
  }
  if (filters?.folderId && filters.folderId !== 'all') {
    if (filters.folderId === 'unfiled') {
      conditions.push('n.folder_id IS NULL');
    } else {
      conditions.push('n.folder_id = ?');
      params.push(filters.folderId);
    }
  }
  if (filters?.tag && filters.tag !== 'all') {
    conditions.push(
      'EXISTS (SELECT 1 FROM note_tags nt JOIN tags t ON t.id = nt.tag_id WHERE nt.note_id = n.id AND t.name = ?)',
    );
    params.push(filters.tag.toLowerCase());
  }

  const search = filters?.search?.trim();
  if (search) {
    const ftsQuery = search
      .split(/\s+/)
      .filter(Boolean)
      .map((term) => `"${term.replace(/"/g, '""')}"*`)
      .join(' ');
    if (ftsQuery) {
      conditions.push(
        `(n.id IN (SELECT note_id FROM notes_fts WHERE notes_fts MATCH ?) OR n.title LIKE ? OR n.content_text LIKE ?)`,
      );
      params.push(ftsQuery, `%${search}%`, `%${search}%`);
    }
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT n.*, f.name AS folder_name
       FROM notes n
       LEFT JOIN folders f ON f.id = n.folder_id
       ${whereClause}
       ORDER BY n.is_pinned DESC, n.updated_at DESC`,
    )
    .all(...params) as Array<Parameters<typeof hydrateNote>[0]>;

  return rows.map(hydrateNote);
}

const VIET_STOP_WORDS = new Set([
  'là',
  'và',
  'của',
  'cho',
  'với',
  'trong',
  'trên',
  'dưới',
  'từ',
  'đến',
  'những',
  'các',
  'một',
  'nhiều',
  'này',
  'kia',
  'đó',
  'nào',
  'gì',
  'sao',
  'như',
  'thế',
  'khi',
  'nếu',
  'thì',
  'vì',
  'tại',
  'theo',
  'về',
  'được',
  'có',
  'không',
  'hãy',
  'giúp',
  'tôi',
  'bạn',
  'mình',
  'hỏi',
  'trả',
  'lời',
  'giải',
  'thích',
  'tóm',
  'tắt',
  'so',
  'sánh',
  'tổng',
  'hợp',
  'ghi',
  'chú',
]);

export function findRelevantNotesForQuery(query: string, limit = 4): Note[] {
  const tokens = Array.from(
    new Set(
      query
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, ' ')
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2 && !VIET_STOP_WORDS.has(t)),
    ),
  ).slice(0, 10);

  if (tokens.length === 0) return [];

  const candidates = listNotes({ archived: false, trashed: false });
  const scored = candidates
    .map((note) => {
      const titleLower = note.title.toLowerCase();
      const folderLower = (note.folderName ?? '').toLowerCase();
      const tagsLower = note.tags.map((t) => t.toLowerCase());
      const bodyLower = note.contentText.toLowerCase();

      let score = 0;
      for (const tok of tokens) {
        if (titleLower.includes(tok)) score += 5;
        if (tagsLower.some((t) => t.includes(tok))) score += 4;
        if (folderLower.includes(tok)) score += 3;
        if (bodyLower.includes(tok)) score += 2;
      }
      return { note, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, limit).map((item) => item.note);
}

export function getNoteById(id: string): Note | null {
  const row = db
    .prepare(
      `SELECT n.*, f.name AS folder_name
       FROM notes n
       LEFT JOIN folders f ON f.id = n.folder_id
       WHERE n.id = ?`,
    )
    .get(id) as Parameters<typeof hydrateNote>[0] | undefined;
  return row ? hydrateNote(row) : null;
}

export function createNote(input: {
  title: string;
  contentHtml: string;
  folderId?: string | null;
  tags?: string[];
  isPinned?: boolean;
  isFavorite?: boolean;
  sourceLinks?: Array<{ documentId?: string | null; documentTitle: string; excerpt?: string }>;
}): Note {
  const ts = nowIso();
  const id = `note-${crypto.randomUUID()}`;
  const title = input.title.trim();
  const contentHtml = input.contentHtml || '<p></p>';
  const contentText = stripHtml(contentHtml);
  const contentHash = sha256(`${title}\n${contentText}`);

  db.prepare(
    `INSERT INTO notes (id, folder_id, title, content_html, content_text, is_pinned, is_favorite, is_archived, is_trashed, content_hash, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`,
  ).run(
    id,
    input.folderId ?? null,
    title,
    contentHtml,
    contentText,
    input.isPinned ? 1 : 0,
    input.isFavorite ? 1 : 0,
    contentHash,
    ts,
    ts,
  );

  if (input.tags && input.tags.length > 0) {
    setNoteTagsInternal(id, input.tags);
  }
  if (input.sourceLinks && input.sourceLinks.length > 0) {
    const insertLink = db.prepare(
      `INSERT INTO note_source_links (id, note_id, document_id, document_title, excerpt, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const link of input.sourceLinks) {
      insertLink.run(
        `link-${crypto.randomUUID()}`,
        id,
        link.documentId ?? null,
        link.documentTitle,
        link.excerpt ?? '',
        ts,
      );
    }
  }
  syncNoteFts(id);
  return getNoteById(id)!;
}

export function updateNote(
  id: string,
  input: {
    title?: string;
    contentHtml?: string;
    folderId?: string | null;
    tags?: string[];
    isPinned?: boolean;
    isFavorite?: boolean;
    isArchived?: boolean;
    isTrashed?: boolean;
  },
): Note | null {
  const existing = getNoteById(id);
  if (!existing) return null;

  const title = input.title !== undefined ? input.title.trim() : existing.title;
  const contentHtml = input.contentHtml !== undefined ? input.contentHtml : existing.contentHtml;
  const contentText = stripHtml(contentHtml);
  const contentHash = sha256(`${title}\n${contentText}`);
  const folderId = input.folderId !== undefined ? input.folderId : existing.folderId;
  const isPinned = input.isPinned !== undefined ? (input.isPinned ? 1 : 0) : existing.isPinned ? 1 : 0;
  const isFavorite =
    input.isFavorite !== undefined ? (input.isFavorite ? 1 : 0) : existing.isFavorite ? 1 : 0;
  const isArchived =
    input.isArchived !== undefined ? (input.isArchived ? 1 : 0) : existing.isArchived ? 1 : 0;
  const isTrashed =
    input.isTrashed !== undefined ? (input.isTrashed ? 1 : 0) : existing.isTrashed ? 1 : 0;
  const ts = nowIso();

  db.prepare(
    `UPDATE notes
     SET folder_id = ?, title = ?, content_html = ?, content_text = ?, is_pinned = ?, is_favorite = ?, is_archived = ?, is_trashed = ?, content_hash = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    folderId,
    title,
    contentHtml,
    contentText,
    isPinned,
    isFavorite,
    isArchived,
    isTrashed,
    contentHash,
    ts,
    id,
  );

  if (input.tags !== undefined) {
    setNoteTagsInternal(id, input.tags);
  }
  syncNoteFts(id);
  return getNoteById(id);
}

export function deleteNote(id: string): boolean {
  db.prepare('DELETE FROM notes_fts WHERE note_id = ?').run(id);
  const info = db.prepare('DELETE FROM notes WHERE id = ?').run(id);
  if (info.changes > 0) {
    recordTombstone('notes', id, nowIso());
  }
  return info.changes > 0;
}

export function partitionNotesByHashtags(): { updatedCount: number; createdFolders: string[] } {
  const activeNotes = listNotes({ archived: false, trashed: false });
  let updatedCount = 0;
  const createdFolders: string[] = [];

  for (const note of activeNotes) {
    // Prefer explicit #hashtags inside contentText; fallback to tags[0] only if unfiled
    const hashMatches = Array.from(note.contentText.matchAll(/#([a-zA-Z0-9À-ỹ_-]+)/g)).map(
      (m) => m[1],
    );
    const candidate = hashMatches[0] || (!note.folderId ? note.tags[0] : undefined);
    if (!candidate) continue;

    const cleanName = candidate.charAt(0).toUpperCase() + candidate.slice(1).replace(/[-_]+/g, ' ');
    let folder = findFolderByName(candidate) || findFolderByName(cleanName);
    if (!folder) {
      folder = createFolder(cleanName);
      createdFolders.push(folder.name);
    }

    const mergedTags = Array.from(new Set([...note.tags, ...hashMatches.map((t) => t.toLowerCase())]));
    if (note.folderId !== folder.id || mergedTags.length !== note.tags.length) {
      updateNote(note.id, { folderId: folder.id, tags: mergedTags });
      updatedCount++;
    }
  }

  return { updatedCount, createdFolders };
}

// Note Tasks
export function listTasks(): NoteTask[] {
  const rows = db
    .prepare(
      `SELECT t.*, n.title AS note_title
       FROM note_tasks t
       LEFT JOIN notes n ON n.id = t.note_id
       ORDER BY t.is_completed ASC, t.updated_at DESC`,
    )
    .all() as Array<{
    id: string;
    note_id: string | null;
    note_title: string | null;
    title: string;
    is_completed: number;
    created_at: string;
    updated_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    noteId: r.note_id,
    noteTitle: r.note_title,
    title: r.title,
    isCompleted: Boolean(r.is_completed),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function createTask(title: string, noteId?: string | null): NoteTask {
  const ts = nowIso();
  const id = `task-${crypto.randomUUID()}`;
  db.prepare(
    'INSERT INTO note_tasks (id, note_id, title, is_completed, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)',
  ).run(id, noteId ?? null, title.trim(), ts, ts);
  return listTasks().find((t) => t.id === id)!;
}

export function updateTask(
  id: string,
  patch: { title?: string; isCompleted?: boolean },
): NoteTask | null {
  const existing = listTasks().find((t) => t.id === id);
  if (!existing) return null;
  db.prepare('UPDATE note_tasks SET title = ?, is_completed = ?, updated_at = ? WHERE id = ?').run(
    patch.title !== undefined ? patch.title.trim() || existing.title : existing.title,
    patch.isCompleted !== undefined
      ? patch.isCompleted
        ? 1
        : 0
      : existing.isCompleted
        ? 1
        : 0,
    nowIso(),
    id,
  );
  return listTasks().find((t) => t.id === id) ?? null;
}

export function deleteTask(id: string): boolean {
  const info = db.prepare('DELETE FROM note_tasks WHERE id = ?').run(id);
  if (info.changes > 0) {
    recordTombstone('tasks', id, nowIso());
  }
  return info.changes > 0;
}

export function listLibraryGroups(): LibraryGroup[] {
  const rows = db
    .prepare(
      `SELECT g.*,
        (SELECT COUNT(*) FROM documents d WHERE d.group_id = g.id) AS doc_count,
        (SELECT COUNT(*) FROM documents d WHERE d.group_id = g.id AND d.indexing_status = 'ready') AS ready_count
       FROM library_groups g
       ORDER BY g.created_at ASC`,
    )
    .all() as Array<{
    id: string;
    name: string;
    description: string;
    gemini_store_name: string | null;
    created_at: string;
    updated_at: string;
    doc_count: number;
    ready_count: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    geminiStoreName: r.gemini_store_name,
    documentCount: r.doc_count,
    readyCount: r.ready_count,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function getLibraryGroupById(id: string): LibraryGroup | null {
  return listLibraryGroups().find((g) => g.id === id) ?? null;
}

export function createLibraryGroup(name: string, description = ''): LibraryGroup {
  const ts = nowIso();
  const id = `group-${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO library_groups (id, name, description, gemini_store_name, created_at, updated_at)
     VALUES (?, ?, ?, NULL, ?, ?)`,
  ).run(id, name.trim(), description.trim(), ts, ts);
  return getLibraryGroupById(id)!;
}

export function updateLibraryGroupStoreName(id: string, geminiStoreName: string): void {
  db.prepare('UPDATE library_groups SET gemini_store_name = ?, updated_at = ? WHERE id = ?').run(
    geminiStoreName,
    nowIso(),
    id,
  );
}

export function updateLibraryGroup(id: string, name: string, description: string): LibraryGroup | null {
  const info = db
    .prepare('UPDATE library_groups SET name = ?, description = ?, updated_at = ? WHERE id = ?')
    .run(name.trim(), description.trim(), nowIso(), id);
  if (info.changes === 0) return null;
  return getLibraryGroupById(id);
}

export function deleteLibraryGroup(id: string): boolean {
  const info = db.prepare('DELETE FROM library_groups WHERE id = ?').run(id);
  return info.changes > 0;
}

function mapDocumentRow(r: {
  id: string;
  group_id: string;
  group_name?: string;
  title: string;
  original_filename: string;
  mime_type: string;
  file_size: number;
  local_path: string;
  content_hash: string;
  gemini_doc_name: string | null;
  indexing_status: string;
  error_message: string | null;
  is_active_for_ai: number;
  source_type: string;
  source_note_id: string | null;
  created_at: string;
  updated_at: string;
}): LibraryDocument {
  return {
    id: r.id,
    groupId: r.group_id,
    groupName: r.group_name,
    title: r.title,
    originalFilename: r.original_filename,
    mimeType: r.mime_type,
    fileSize: r.file_size,
    localPath: r.local_path,
    contentHash: r.content_hash,
    geminiDocName: r.gemini_doc_name,
    indexingStatus: r.indexing_status as IndexingStatus,
    errorMessage: r.error_message,
    isActiveForAi: Boolean(r.is_active_for_ai),
    sourceType: r.source_type === 'note_sync' ? 'note_sync' : 'upload',
    sourceNoteId: r.source_note_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function listDocuments(groupId?: string): LibraryDocument[] {
  const conditions = ["d.source_type != 'note_sync'"];
  const params: string[] = [];
  if (groupId && groupId !== 'all') {
    conditions.push('d.group_id = ?');
    params.push(groupId);
  }
  const where = `WHERE ${conditions.join(' AND ')}`;
  const rows = db
    .prepare(
      `SELECT d.*, g.name AS group_name
       FROM documents d
       JOIN library_groups g ON g.id = d.group_id
       ${where}
       ORDER BY d.updated_at DESC`,
    )
    .all(...params) as Array<Parameters<typeof mapDocumentRow>[0]>;
  return rows.map(mapDocumentRow);
}

export function getDocumentById(id: string): LibraryDocument | null {
  const row = db
    .prepare(
      `SELECT d.*, g.name AS group_name
       FROM documents d
       JOIN library_groups g ON g.id = d.group_id
       WHERE d.id = ?`,
    )
    .get(id) as Parameters<typeof mapDocumentRow>[0] | undefined;
  return row ? mapDocumentRow(row) : null;
}

export function findSyncedDocumentForNote(noteId: string, groupId: string): LibraryDocument | null {
  const row = db
    .prepare(
      `SELECT d.*, g.name AS group_name
       FROM documents d
       JOIN library_groups g ON g.id = d.group_id
       WHERE d.source_note_id = ? AND d.group_id = ?
       LIMIT 1`,
    )
    .get(noteId, groupId) as Parameters<typeof mapDocumentRow>[0] | undefined;
  return row ? mapDocumentRow(row) : null;
}

export function createDocumentRecord(input: {
  id?: string;
  groupId: string;
  title: string;
  originalFilename: string;
  mimeType: string;
  fileSize: number;
  localPath: string;
  contentHash: string;
  sourceType?: 'upload' | 'note_sync';
  sourceNoteId?: string | null;
}): LibraryDocument {
  const ts = nowIso();
  const id = input.id ?? `doc-${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO documents (
      id, group_id, title, original_filename, mime_type, file_size, local_path,
      content_hash, gemini_doc_name, indexing_status, error_message, is_active_for_ai,
      source_type, source_note_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 'pending', NULL, 1, ?, ?, ?, ?)`,
  ).run(
    id,
    input.groupId,
    input.title,
    input.originalFilename,
    input.mimeType,
    input.fileSize,
    input.localPath,
    input.contentHash,
    input.sourceType ?? 'upload',
    input.sourceNoteId ?? null,
    ts,
    ts,
  );
  return getDocumentById(id)!;
}

export function updateDocumentIndexing(
  id: string,
  patch: {
    indexingStatus: IndexingStatus;
    geminiDocName?: string | null;
    errorMessage?: string | null;
    title?: string;
    localPath?: string;
    fileSize?: number;
    contentHash?: string;
  },
): LibraryDocument | null {
  const existing = getDocumentById(id);
  if (!existing) return null;
  db.prepare(
    `UPDATE documents
     SET indexing_status = ?,
         gemini_doc_name = ?,
         error_message = ?,
         title = ?,
         local_path = ?,
         file_size = ?,
         content_hash = ?,
         updated_at = ?
     WHERE id = ?`,
  ).run(
    patch.indexingStatus,
    patch.geminiDocName !== undefined ? patch.geminiDocName : existing.geminiDocName,
    patch.errorMessage !== undefined ? patch.errorMessage : existing.errorMessage,
    patch.title ?? existing.title,
    patch.localPath ?? existing.localPath,
    patch.fileSize ?? existing.fileSize,
    patch.contentHash ?? existing.contentHash,
    nowIso(),
    id,
  );
  return getDocumentById(id);
}

export function updateDocumentMeta(
  id: string,
  patch: { title?: string; isActiveForAi?: boolean },
): LibraryDocument | null {
  const existing = getDocumentById(id);
  if (!existing) return null;
  db.prepare(
    `UPDATE documents SET title = ?, is_active_for_ai = ?, updated_at = ? WHERE id = ?`,
  ).run(
    patch.title !== undefined ? patch.title.trim() || existing.title : existing.title,
    patch.isActiveForAi !== undefined ? (patch.isActiveForAi ? 1 : 0) : existing.isActiveForAi ? 1 : 0,
    nowIso(),
    id,
  );
  return getDocumentById(id);
}

export function deleteDocumentRecord(id: string): boolean {
  const info = db.prepare('DELETE FROM documents WHERE id = ?').run(id);
  return info.changes > 0;
}

export function listChatSessions(): ChatSession[] {
  const rows = db
    .prepare(
      `SELECT s.*,
        (SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.id) AS message_count
       FROM chat_sessions s
       ORDER BY s.updated_at DESC`,
    )
    .all() as Array<{
    id: string;
    title: string;
    mode: string;
    strict_mode: number;
    created_at: string;
    updated_at: string;
    message_count: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    mode: r.mode as AgentMode,
    strictMode: Boolean(r.strict_mode),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    messageCount: r.message_count,
  }));
}

export function getChatSessionById(id: string): ChatSession | null {
  return listChatSessions().find((s) => s.id === id) ?? null;
}

export function createChatSession(title: string, mode: AgentMode, strictMode: boolean): ChatSession {
  const ts = nowIso();
  const id = `chat-${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO chat_sessions (id, title, mode, strict_mode, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, title.trim() || 'Cuộc trò chuyện mới', mode, strictMode ? 1 : 0, ts, ts);
  return getChatSessionById(id)!;
}

export function updateChatSession(
  id: string,
  patch: { title?: string; mode?: AgentMode; strictMode?: boolean },
): ChatSession | null {
  const existing = getChatSessionById(id);
  if (!existing) return null;
  db.prepare(
    `UPDATE chat_sessions SET title = ?, mode = ?, strict_mode = ?, updated_at = ? WHERE id = ?`,
  ).run(
    patch.title !== undefined ? patch.title.trim() || existing.title : existing.title,
    patch.mode ?? existing.mode,
    patch.strictMode !== undefined ? (patch.strictMode ? 1 : 0) : existing.strictMode ? 1 : 0,
    nowIso(),
    id,
  );
  return getChatSessionById(id);
}

export function deleteChatSession(id: string): boolean {
  const info = db.prepare('DELETE FROM chat_sessions WHERE id = ?').run(id);
  if (info.changes > 0) {
    recordTombstone('sessions', id, nowIso());
  }
  return info.changes > 0;
}

export function listChatMessages(sessionId: string): ChatMessage[] {
  const rows = db
    .prepare('SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC')
    .all(sessionId) as Array<{
    id: string;
    session_id: string;
    role: string;
    content: string;
    mode: string;
    citations_json: string;
    scoped_doc_ids_json: string;
    linked_note_ids_json?: string;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    sessionId: r.session_id,
    role: r.role === 'assistant' ? 'assistant' : 'user',
    content: r.content,
    mode: r.mode as AgentMode,
    citations: safeJsonParse<Citation[]>(r.citations_json, []),
    scopedDocIds: safeJsonParse<string[]>(r.scoped_doc_ids_json, []),
    linkedNoteIds: safeJsonParse<string[]>(r.linked_note_ids_json ?? '[]', []),
    createdAt: r.created_at,
  }));
}

export function addChatMessage(input: {
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  mode: AgentMode;
  citations?: Citation[];
  scopedDocIds?: string[];
  linkedNoteIds?: string[];
}): ChatMessage {
  const ts = nowIso();
  const id = `msg-${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO chat_messages (id, session_id, role, content, mode, citations_json, scoped_doc_ids_json, linked_note_ids_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.sessionId,
    input.role,
    input.content,
    input.mode,
    JSON.stringify(input.citations ?? []),
    JSON.stringify(input.scopedDocIds ?? []),
    JSON.stringify(input.linkedNoteIds ?? []),
    ts,
  );
  db.prepare('UPDATE chat_sessions SET updated_at = ? WHERE id = ?').run(ts, input.sessionId);
  return {
    id,
    sessionId: input.sessionId,
    role: input.role,
    content: input.content,
    mode: input.mode,
    citations: input.citations ?? [],
    scopedDocIds: input.scopedDocIds ?? [],
    linkedNoteIds: input.linkedNoteIds ?? [],
    createdAt: ts,
  };
}

export function deleteChatMessage(id: string): void {
  db.prepare('DELETE FROM chat_messages WHERE id = ?').run(id);
}

export function getDashboardSummary(): DashboardSummary {
  const activeNotes = listNotes({ archived: false, trashed: false });
  const archivedNotes = listNotes({ archived: true, trashed: false });
  const trashedNotes = listNotes({ trashed: true });
  const allDocs = listDocuments();
  const allGroups = listLibraryGroups();
  const allFolders = listFolders();
  const allSessions = listChatSessions();
  const allTasks = listTasks();

  return {
    totalNotes: activeNotes.length,
    pinnedNotes: activeNotes.filter((n) => n.isPinned).length,
    favoriteNotes: activeNotes.filter((n) => n.isFavorite).length,
    archivedNotes: archivedNotes.length,
    trashedNotes: trashedNotes.length,
    pendingTasks: allTasks.filter((t) => !t.isCompleted).length,
    totalFolders: allFolders.length,
    totalGroups: allGroups.length,
    totalDocuments: allDocs.length,
    readyDocuments: allDocs.filter((d) => d.indexingStatus === 'ready').length,
    indexingDocuments: allDocs.filter(
      (d) => d.indexingStatus === 'pending' || d.indexingStatus === 'indexing',
    ).length,
    errorDocuments: allDocs.filter((d) => d.indexingStatus === 'error').length,
    activeDocumentsForAi: allDocs.filter((d) => d.indexingStatus === 'ready' && d.isActiveForAi).length,
    totalChatSessions: allSessions.length,
    recentNotes: activeNotes.slice(0, 6),
    recentDocuments: allDocs.slice(0, 5),
    recentSessions: allSessions.slice(0, 5),
    recentTasks: allTasks.slice(0, 8),
  };
}

function recordTombstone(
  entityType: keyof SyncTombstones,
  entityId: string,
  deletedAt: string,
): void {
  db.prepare(
    `INSERT INTO sync_tombstones (entity_type, entity_id, deleted_at)
     VALUES (?, ?, ?)
     ON CONFLICT(entity_type, entity_id) DO UPDATE SET
       deleted_at = CASE WHEN excluded.deleted_at > sync_tombstones.deleted_at THEN excluded.deleted_at ELSE sync_tombstones.deleted_at END`,
  ).run(entityType, entityId, deletedAt);
}

function getTombstones(): SyncTombstones {
  const rows = db.prepare('SELECT entity_type, entity_id, deleted_at FROM sync_tombstones').all() as Array<{
    entity_type: string;
    entity_id: string;
    deleted_at: string;
  }>;
  const result: SyncTombstones = {
    notes: {},
    folders: {},
    tasks: {},
    sessions: {},
    webShares: {},
    shares: {},
  };
  for (const r of rows) {
    if (
      r.entity_type === 'notes' ||
      r.entity_type === 'folders' ||
      r.entity_type === 'tasks' ||
      r.entity_type === 'sessions' ||
      r.entity_type === 'webShares' ||
      r.entity_type === 'shares'
    ) {
      result[r.entity_type]![r.entity_id] = r.deleted_at;
    }
  }
  return result;
}

function listSyncWebShareRecords(): SyncWebShareRecord[] {
  const rows = db
    .prepare('SELECT * FROM web_share_links ORDER BY created_at DESC')
    .all() as unknown as WebShareLinkRow[];
  return rows.map((r) => ({
    id: r.id,
    token: r.token,
    label: r.label,
    passcodeHash: r.passcode_hash,
    expiresAt: r.expires_at,
    isRevoked: Boolean(r.is_revoked),
    visitCount: r.visit_count,
    lastUsedAt: r.last_used_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

function listSyncNoteShareRecords(): SyncNoteShareRecord[] {
  const rows = db
    .prepare('SELECT * FROM share_links ORDER BY created_at DESC')
    .all() as unknown as ShareLinkRow[];
  return rows.map((r) => ({
    id: r.id,
    token: r.token,
    label: r.label,
    noteIds: safeJsonParse<string[]>(r.note_ids_json, []).filter(
      (id): id is string => typeof id === 'string' && id.length > 0,
    ),
    passcodeHash: r.passcode_hash,
    expiresAt: r.expires_at,
    isRevoked: Boolean(r.is_revoked),
    viewCount: r.view_count,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function getSyncSnapshot(): WorkspaceSyncSnapshot {
  const activeNotes = listNotes({ trashed: false });
  const trashedNotes = listNotes({ trashed: true });
  const sessions = listChatSessions();
  const settingsUpdatedAtRow = db
    .prepare("SELECT value FROM app_settings WHERE key = 'settingsUpdatedAt'")
    .get() as { value: string } | undefined;

  return {
    version: 1,
    updatedAt: settingsUpdatedAtRow?.value ?? SEED_TS,
    settings: getSettings(),
    folders: listFolders(),
    notes: [...activeNotes, ...trashedNotes],
    tasks: listTasks(),
    chatSessions: sessions,
    chatMessages: sessions.flatMap((s) => listChatMessages(s.id)),
    webShares: listSyncWebShareRecords(),
    noteShares: listSyncNoteShareRecords(),
    tombstones: getTombstones(),
  };
}

export function reconcileSyncSnapshot(incoming: Partial<WorkspaceSyncSnapshot>): WorkspaceSyncSnapshot {
  const serverSnap = getSyncSnapshot();

  const mergedTombstones: SyncTombstones = {
    notes: { ...serverSnap.tombstones.notes },
    folders: { ...serverSnap.tombstones.folders },
    tasks: { ...serverSnap.tombstones.tasks },
    sessions: { ...serverSnap.tombstones.sessions },
    webShares: { ...(serverSnap.tombstones.webShares ?? {}) },
    shares: { ...(serverSnap.tombstones.shares ?? {}) },
  };
  const incTomb = incoming.tombstones;
  if (incTomb) {
    for (const kind of ['notes', 'folders', 'tasks', 'sessions', 'webShares', 'shares'] as const) {
      const bucket = incTomb[kind];
      if (!bucket || typeof bucket !== 'object') continue;
      for (const [id, deletedAt] of Object.entries(bucket)) {
        if (typeof deletedAt !== 'string') continue;
        const target = mergedTombstones[kind]!;
        if (!target[id] || deletedAt > target[id]) {
          target[id] = deletedAt;
        }
      }
    }
  }

  db.exec('BEGIN');
  try {
    // 1. Persist merged tombstones
    for (const kind of ['notes', 'folders', 'tasks', 'sessions', 'webShares', 'shares'] as const) {
      const bucket = mergedTombstones[kind] ?? {};
      for (const [id, deletedAt] of Object.entries(bucket)) {
        recordTombstone(kind, id, deletedAt);
      }
    }

    // 2. Reconcile folders
    const folderMap = new Map<string, Folder>();
    for (const f of serverSnap.folders) folderMap.set(f.id, f);
    for (const f of Array.isArray(incoming.folders) ? incoming.folders : []) {
      if (!f || typeof f.id !== 'string' || typeof f.name !== 'string') continue;
      const existing = folderMap.get(f.id);
      if (!existing || (f.updatedAt || '') > (existing.updatedAt || '')) {
        folderMap.set(f.id, f);
      }
    }
    for (const [id, f] of folderMap.entries()) {
      const deletedAt = mergedTombstones.folders[id];
      if (deletedAt && deletedAt >= (f.updatedAt || '')) {
        db.prepare('DELETE FROM folders WHERE id = ?').run(id);
        folderMap.delete(id);
      } else {
        db.prepare(
          `INSERT INTO folders (id, name, created_at, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`,
        ).run(id, f.name.trim() || 'Vùng ghi chú', f.createdAt || nowIso(), f.updatedAt || nowIso());
      }
    }

    // 3. Reconcile notes
    const noteMap = new Map<string, Note>();
    for (const n of serverSnap.notes) noteMap.set(n.id, n);
    for (const n of Array.isArray(incoming.notes) ? incoming.notes : []) {
      if (!n || typeof n.id !== 'string') continue;
      const existing = noteMap.get(n.id);
      if (!existing || (n.updatedAt || '') > (existing.updatedAt || '')) {
        noteMap.set(n.id, n);
      }
    }
    for (const [id, n] of noteMap.entries()) {
      const deletedAt = mergedTombstones.notes[id];
      if (deletedAt && deletedAt >= (n.updatedAt || '')) {
        db.prepare('DELETE FROM notes_fts WHERE note_id = ?').run(id);
        db.prepare('DELETE FROM notes WHERE id = ?').run(id);
        noteMap.delete(id);
      } else {
        const validFolderId = n.folderId && folderMap.has(n.folderId) ? n.folderId : null;
        const contentHtml = n.contentHtml || '<p></p>';
        const contentText = n.contentText || stripHtml(contentHtml);
        const title = typeof n.title === 'string' ? n.title.trim() : '';
        const contentHash = n.contentHash || sha256(`${title}\n${contentText}`);
        db.prepare(
          `INSERT INTO notes (id, folder_id, title, content_html, content_text, is_pinned, is_favorite, is_archived, is_trashed, content_hash, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             folder_id = excluded.folder_id,
             title = excluded.title,
             content_html = excluded.content_html,
             content_text = excluded.content_text,
             is_pinned = excluded.is_pinned,
             is_favorite = excluded.is_favorite,
             is_archived = excluded.is_archived,
             is_trashed = excluded.is_trashed,
             content_hash = excluded.content_hash,
             updated_at = excluded.updated_at`,
        ).run(
          id,
          validFolderId,
          title,
          contentHtml,
          contentText,
          n.isPinned ? 1 : 0,
          n.isFavorite ? 1 : 0,
          n.isArchived ? 1 : 0,
          n.isTrashed ? 1 : 0,
          contentHash,
          n.createdAt || nowIso(),
          n.updatedAt || nowIso(),
        );
        setNoteTagsInternal(id, Array.isArray(n.tags) ? n.tags : []);
        syncNoteFts(id);
      }
    }

    // 4. Reconcile tasks
    const taskMap = new Map<string, NoteTask>();
    for (const t of serverSnap.tasks) taskMap.set(t.id, t);
    for (const t of Array.isArray(incoming.tasks) ? incoming.tasks : []) {
      if (!t || typeof t.id !== 'string') continue;
      const existing = taskMap.get(t.id);
      if (!existing || (t.updatedAt || '') > (existing.updatedAt || '')) {
        taskMap.set(t.id, t);
      }
    }
    for (const [id, t] of taskMap.entries()) {
      const deletedAt = mergedTombstones.tasks[id];
      if (deletedAt && deletedAt >= (t.updatedAt || '')) {
        db.prepare('DELETE FROM note_tasks WHERE id = ?').run(id);
      } else {
        const validNoteId = t.noteId && noteMap.has(t.noteId) ? t.noteId : null;
        db.prepare(
          `INSERT INTO note_tasks (id, note_id, title, is_completed, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             note_id = excluded.note_id,
             title = excluded.title,
             is_completed = excluded.is_completed,
             updated_at = excluded.updated_at`,
        ).run(
          id,
          validNoteId,
          t.title || '',
          t.isCompleted ? 1 : 0,
          t.createdAt || nowIso(),
          t.updatedAt || nowIso(),
        );
      }
    }

    // 5. Reconcile chat sessions & messages
    const sessionMap = new Map<string, ChatSession>();
    for (const s of serverSnap.chatSessions) sessionMap.set(s.id, s);
    for (const s of Array.isArray(incoming.chatSessions) ? incoming.chatSessions : []) {
      if (!s || typeof s.id !== 'string') continue;
      const existing = sessionMap.get(s.id);
      if (!existing || (s.updatedAt || '') > (existing.updatedAt || '')) {
        sessionMap.set(s.id, s);
      }
    }
    for (const [id, s] of sessionMap.entries()) {
      const deletedAt = mergedTombstones.sessions[id];
      if (deletedAt && deletedAt >= (s.updatedAt || '')) {
        db.prepare('DELETE FROM chat_sessions WHERE id = ?').run(id);
        sessionMap.delete(id);
      } else {
        db.prepare(
          `INSERT INTO chat_sessions (id, title, mode, strict_mode, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             title = excluded.title,
             mode = excluded.mode,
             strict_mode = excluded.strict_mode,
             updated_at = excluded.updated_at`,
        ).run(
          id,
          s.title || 'Cuộc trò chuyện mới',
          s.mode || 'qa',
          s.strictMode ? 1 : 0,
          s.createdAt || nowIso(),
          s.updatedAt || nowIso(),
        );
      }
    }

    const insertMsg = db.prepare(
      `INSERT OR IGNORE INTO chat_messages (id, session_id, role, content, mode, citations_json, scoped_doc_ids_json, linked_note_ids_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const m of Array.isArray(incoming.chatMessages) ? incoming.chatMessages : []) {
      if (!m || typeof m.id !== 'string' || !sessionMap.has(m.sessionId)) continue;
      insertMsg.run(
        m.id,
        m.sessionId,
        m.role === 'assistant' ? 'assistant' : 'user',
        m.content || '',
        m.mode || 'qa',
        JSON.stringify(m.citations ?? []),
        JSON.stringify(m.scopedDocIds ?? []),
        JSON.stringify(m.linkedNoteIds ?? []),
        m.createdAt || nowIso(),
      );
    }

    // 6. Reconcile settings if incoming snapshot is newer
    if (incoming.settings && incoming.updatedAt && incoming.updatedAt > serverSnap.updatedAt) {
      updateSettings(incoming.settings, incoming.updatedAt);
    }

    // 7. Reconcile private web share links
    const webShareMap = new Map<string, SyncWebShareRecord>();
    for (const ws of serverSnap.webShares ?? []) webShareMap.set(ws.id, ws);
    for (const ws of Array.isArray(incoming.webShares) ? incoming.webShares : []) {
      if (!ws || typeof ws.id !== 'string' || typeof ws.token !== 'string') continue;
      const existing = webShareMap.get(ws.id);
      if (!existing || (ws.updatedAt || '') > (existing.updatedAt || '')) {
        webShareMap.set(ws.id, ws);
      }
    }
    for (const [id, ws] of webShareMap.entries()) {
      const deletedAt = mergedTombstones.webShares?.[id];
      if (deletedAt && deletedAt >= (ws.updatedAt || '')) {
        db.prepare('DELETE FROM web_share_links WHERE id = ?').run(id);
      } else {
        db.prepare(
          `INSERT INTO web_share_links (id, token, label, passcode_hash, expires_at, is_revoked, visit_count, last_used_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             label = excluded.label,
             passcode_hash = excluded.passcode_hash,
             expires_at = excluded.expires_at,
             is_revoked = excluded.is_revoked,
             visit_count = CASE WHEN excluded.visit_count > web_share_links.visit_count THEN excluded.visit_count ELSE web_share_links.visit_count END,
             last_used_at = COALESCE(excluded.last_used_at, web_share_links.last_used_at),
             updated_at = excluded.updated_at`,
        ).run(
          id,
          ws.token,
          ws.label || 'Liên kết chia sẻ Web',
          ws.passcodeHash ?? null,
          ws.expiresAt ?? null,
          ws.isRevoked ? 1 : 0,
          Number.isFinite(ws.visitCount) ? ws.visitCount : 0,
          ws.lastUsedAt ?? null,
          ws.createdAt || nowIso(),
          ws.updatedAt || nowIso(),
        );
      }
    }

    // 8. Reconcile private note share links
    const noteShareMap = new Map<string, SyncNoteShareRecord>();
    for (const ns of serverSnap.noteShares ?? []) noteShareMap.set(ns.id, ns);
    for (const ns of Array.isArray(incoming.noteShares) ? incoming.noteShares : []) {
      if (!ns || typeof ns.id !== 'string' || typeof ns.token !== 'string') continue;
      const existing = noteShareMap.get(ns.id);
      if (!existing || (ns.updatedAt || '') > (existing.updatedAt || '')) {
        noteShareMap.set(ns.id, ns);
      }
    }
    for (const [id, ns] of noteShareMap.entries()) {
      const deletedAt = mergedTombstones.shares?.[id];
      if (deletedAt && deletedAt >= (ns.updatedAt || '')) {
        db.prepare('DELETE FROM share_links WHERE id = ?').run(id);
      } else {
        const validNoteIds = (Array.isArray(ns.noteIds) ? ns.noteIds : []).filter((nid) =>
          noteMap.has(nid),
        );
        db.prepare(
          `INSERT INTO share_links (id, token, label, note_ids_json, passcode_hash, expires_at, is_revoked, view_count, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             label = excluded.label,
             note_ids_json = excluded.note_ids_json,
             passcode_hash = excluded.passcode_hash,
             expires_at = excluded.expires_at,
             is_revoked = excluded.is_revoked,
             view_count = CASE WHEN excluded.view_count > share_links.view_count THEN excluded.view_count ELSE share_links.view_count END,
             updated_at = excluded.updated_at`,
        ).run(
          id,
          ns.token,
          ns.label || 'Ghi chú chia sẻ riêng',
          JSON.stringify(validNoteIds),
          ns.passcodeHash ?? null,
          ns.expiresAt ?? null,
          ns.isRevoked ? 1 : 0,
          Number.isFinite(ns.viewCount) ? ns.viewCount : 0,
          ns.createdAt || nowIso(),
          ns.updatedAt || nowIso(),
        );
      }
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return getSyncSnapshot();
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const ALLOWED_SHARE_TAGS = new Set([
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

export function sanitizeShareHtml(html: string): string {
  if (!html) return '<p></p>';
  // Remove dangerous elements and their entire inner content
  let clean = html
    .replace(/<(script|style|iframe|object|embed|svg|math|form|textarea|select|option|template)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|svg|math|form|input|button|meta|link|base)\b[^>]*\/?>/gi, '');

  clean = clean.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (full, rawTag: string, rawAttrs: string) => {
    const tag = rawTag.toLowerCase();
    if (!ALLOWED_SHARE_TAGS.has(tag)) {
      return '';
    }
    const isClosing = full.startsWith('</');
    if (isClosing) {
      return `</${tag}>`;
    }
    if (tag === 'br' || tag === 'hr') {
      return `<${tag} />`;
    }
    if (tag === 'a') {
      const hrefMatch = rawAttrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const rawHref = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '').trim();
      if (/^https?:\/\//i.test(rawHref)) {
        const escapedHref = rawHref
          .replace(/&/g, '&amp;')
          .replace(/"/g, '&quot;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
        return `<a href="${escapedHref}" target="_blank" rel="noopener noreferrer">`;
      }
      return '<a>';
    }
    return `<${tag}>`;
  });

  return clean.trim() || '<p></p>';
}

function hashSharePasscode(passcode: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifySharePasscode(passcode: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const expected = Buffer.from(hexHash, 'hex');
    const actual = crypto.scryptSync(passcode, salt, expected.length);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

interface ShareLinkRow {
  id: string;
  token: string;
  label: string;
  note_ids_json: string;
  passcode_hash: string | null;
  expires_at: string | null;
  is_revoked: number;
  view_count: number;
  created_at: string;
  updated_at: string;
}

function mapShareLinkRow(row: ShareLinkRow): ShareLink {
  const noteIds = safeJsonParse<string[]>(row.note_ids_json, []).filter(
    (id): id is string => typeof id === 'string' && id.length > 0,
  );
  const noteTitles = noteIds
    .map((id) => getNoteById(id))
    .filter((n): n is Note => Boolean(n && !n.isTrashed))
    .map((n) => n.title || '(Không có tiêu đề)');

  return {
    id: row.id,
    token: row.token,
    label: row.label,
    noteIds,
    noteTitles,
    hasPasscode: Boolean(row.passcode_hash),
    expiresAt: row.expires_at,
    isRevoked: Boolean(row.is_revoked),
    viewCount: row.view_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listShareLinks(): ShareLink[] {
  const rows = db
    .prepare('SELECT * FROM share_links ORDER BY created_at DESC')
    .all() as unknown as ShareLinkRow[];
  return rows.map(mapShareLinkRow);
}

export function createShareLink(input: {
  noteIds: string[];
  label?: string;
  passcode?: string;
  expiresInDays?: number | null;
}): ShareLink {
  const uniqueNoteIds = Array.from(
    new Set(input.noteIds.map((id) => String(id).trim()).filter(Boolean)),
  ).slice(0, 20);

  const validNotes = uniqueNoteIds
    .map((id) => getNoteById(id))
    .filter((n): n is Note => Boolean(n && !n.isTrashed));

  if (validNotes.length === 0) {
    throw new Error('Cần chọn ít nhất một ghi chú hợp lệ để tạo liên kết chia sẻ.');
  }

  const now = nowIso();
  const id = `share-${crypto.randomUUID()}`;
  const token = crypto.randomBytes(24).toString('base64url');
  const label =
    typeof input.label === 'string' && input.label.trim()
      ? input.label.trim().slice(0, 120)
      : validNotes.length === 1
        ? validNotes[0].title || 'Ghi chú chia sẻ riêng'
        : `Bộ ${validNotes.length} ghi chú chia sẻ`;

  const cleanPasscode = typeof input.passcode === 'string' ? input.passcode.trim() : '';
  const passcodeHash = cleanPasscode ? hashSharePasscode(cleanPasscode) : null;

  let expiresAt: string | null = null;
  if (typeof input.expiresInDays === 'number' && Number.isFinite(input.expiresInDays) && input.expiresInDays > 0) {
    const clampedDays = Math.min(Math.max(Math.round(input.expiresInDays), 1), 365);
    expiresAt = new Date(Date.now() + clampedDays * 24 * 60 * 60 * 1000).toISOString();
  }

  db.prepare(
    `INSERT INTO share_links (id, token, label, note_ids_json, passcode_hash, expires_at, is_revoked, view_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
  ).run(
    id,
    token,
    label,
    JSON.stringify(validNotes.map((n) => n.id)),
    passcodeHash,
    expiresAt,
    now,
    now,
  );

  const created = db.prepare('SELECT * FROM share_links WHERE id = ?').get(id) as unknown as ShareLinkRow;
  return mapShareLinkRow(created);
}

export function updateShareLink(
  id: string,
  patch: { label?: string; isRevoked?: boolean },
): ShareLink | null {
  const existing = db.prepare('SELECT * FROM share_links WHERE id = ?').get(id) as unknown as ShareLinkRow | undefined;
  if (!existing) return null;

  const nextLabel =
    typeof patch.label === 'string' ? patch.label.trim().slice(0, 120) || existing.label : existing.label;
  const nextRevoked =
    patch.isRevoked !== undefined ? (patch.isRevoked ? 1 : 0) : existing.is_revoked;
  const now = nowIso();

  db.prepare(
    `UPDATE share_links SET label = ?, is_revoked = ?, updated_at = ? WHERE id = ?`,
  ).run(nextLabel, nextRevoked, now, id);

  const updated = db.prepare('SELECT * FROM share_links WHERE id = ?').get(id) as unknown as ShareLinkRow;
  return mapShareLinkRow(updated);
}

export function deleteShareLink(id: string): boolean {
  const res = db.prepare('DELETE FROM share_links WHERE id = ?').run(id);
  return res.changes > 0;
}

export function resolvePublicShare(
  token: string,
  passcode?: string,
):
  | { state: 'not_found' }
  | { state: 'revoked' }
  | { state: 'expired' }
  | { state: 'invalid_passcode' }
  | { state: 'result'; payload: PublicShareLookupResult } {
  const cleanToken = token.trim();
  if (!cleanToken || cleanToken.length < 16 || cleanToken.length > 128) {
    return { state: 'not_found' };
  }

  const row = db
    .prepare('SELECT * FROM share_links WHERE token = ?')
    .get(cleanToken) as unknown as ShareLinkRow | undefined;

  if (!row) return { state: 'not_found' };
  if (row.is_revoked) return { state: 'revoked' };
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    return { state: 'expired' };
  }

  const noteIds = safeJsonParse<string[]>(row.note_ids_json, []).filter(
    (id): id is string => typeof id === 'string' && id.length > 0,
  );

  if (row.passcode_hash) {
    if (!passcode) {
      return {
        state: 'result',
        payload: {
          status: 'passcode_required',
          label: row.label,
          noteCount: noteIds.length,
          expiresAt: row.expires_at,
        },
      };
    }
    if (!verifySharePasscode(passcode.trim(), row.passcode_hash)) {
      return { state: 'invalid_passcode' };
    }
  }

  const sharedNotes: SharedNoteItem[] = noteIds
    .map((id) => getNoteById(id))
    .filter((n): n is Note => Boolean(n && !n.isTrashed))
    .map((n) => ({
      title: n.title || '(Không có tiêu đề)',
      folderName: n.folderName ?? null,
      tags: n.tags,
      contentHtml: sanitizeShareHtml(n.contentHtml),
      contentText: n.contentText,
      updatedAt: n.updatedAt,
    }));

  if (sharedNotes.length === 0) {
    return { state: 'not_found' };
  }

  db.prepare('UPDATE share_links SET view_count = view_count + 1 WHERE id = ?').run(row.id);

  return {
    state: 'result',
    payload: {
      status: 'ok',
      share: {
        label: row.label,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        viewCount: row.view_count + 1,
        notes: sharedNotes,
      },
    },
  };
}

interface WebShareLinkRow {
  id: string;
  token: string;
  label: string;
  passcode_hash: string | null;
  expires_at: string | null;
  is_revoked: number;
  visit_count: number;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapWebShareLinkRow(row: WebShareLinkRow): WebShareLink {
  return {
    id: row.id,
    token: row.token,
    label: row.label,
    hasPasscode: Boolean(row.passcode_hash),
    expiresAt: row.expires_at,
    isRevoked: Boolean(row.is_revoked),
    visitCount: row.visit_count,
    lastUsedAt: row.last_used_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listWebShareLinks(): WebShareLink[] {
  const rows = db
    .prepare('SELECT * FROM web_share_links ORDER BY created_at DESC')
    .all() as unknown as WebShareLinkRow[];
  return rows.map(mapWebShareLinkRow);
}

export function createWebShareLink(input: {
  label?: string;
  passcode?: string;
  expiresInDays?: number | null;
}): WebShareLink {
  const now = nowIso();
  const id = `webshare-${crypto.randomUUID()}`;
  const token = crypto.randomBytes(24).toString('base64url');
  const existingCount = (
    db.prepare('SELECT COUNT(*) as c FROM web_share_links').get() as { c: number }
  ).c;
  const label =
    typeof input.label === 'string' && input.label.trim()
      ? input.label.trim().slice(0, 120)
      : `Liên kết chia sẻ Web #${existingCount + 1}`;

  const cleanPasscode = typeof input.passcode === 'string' ? input.passcode.trim() : '';
  const passcodeHash = cleanPasscode ? hashSharePasscode(cleanPasscode) : null;

  let expiresAt: string | null = null;
  if (
    typeof input.expiresInDays === 'number' &&
    Number.isFinite(input.expiresInDays) &&
    input.expiresInDays > 0
  ) {
    const clampedDays = Math.min(Math.max(Math.round(input.expiresInDays), 1), 365);
    expiresAt = new Date(Date.now() + clampedDays * 24 * 60 * 60 * 1000).toISOString();
  }

  db.prepare(
    `INSERT INTO web_share_links (id, token, label, passcode_hash, expires_at, is_revoked, visit_count, last_used_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, 0, NULL, ?, ?)`,
  ).run(id, token, label, passcodeHash, expiresAt, now, now);

  const created = db
    .prepare('SELECT * FROM web_share_links WHERE id = ?')
    .get(id) as unknown as WebShareLinkRow;
  return mapWebShareLinkRow(created);
}

export function updateWebShareLink(
  id: string,
  patch: { label?: string; isRevoked?: boolean },
): WebShareLink | null {
  const existing = db
    .prepare('SELECT * FROM web_share_links WHERE id = ?')
    .get(id) as unknown as WebShareLinkRow | undefined;
  if (!existing) return null;

  const nextLabel =
    typeof patch.label === 'string'
      ? patch.label.trim().slice(0, 120) || existing.label
      : existing.label;
  const nextRevoked =
    patch.isRevoked !== undefined ? (patch.isRevoked ? 1 : 0) : existing.is_revoked;
  const now = nowIso();

  db.prepare(
    `UPDATE web_share_links SET label = ?, is_revoked = ?, updated_at = ? WHERE id = ?`,
  ).run(nextLabel, nextRevoked, now, id);

  const updated = db
    .prepare('SELECT * FROM web_share_links WHERE id = ?')
    .get(id) as unknown as WebShareLinkRow;
  return mapWebShareLinkRow(updated);
}

export function deleteWebShareLink(id: string): boolean {
  const res = db.prepare('DELETE FROM web_share_links WHERE id = ?').run(id);
  return res.changes > 0;
}

export function verifyWebShareAccess(
  token: string,
  passcode?: string,
):
  | { state: 'not_found' }
  | { state: 'revoked' }
  | { state: 'expired' }
  | { state: 'invalid_passcode' }
  | { state: 'result'; payload: WebAccessLookupResult } {
  const cleanToken = token.trim();
  if (!cleanToken || cleanToken.length < 16 || cleanToken.length > 128) {
    return { state: 'not_found' };
  }

  const row = db
    .prepare('SELECT * FROM web_share_links WHERE token = ?')
    .get(cleanToken) as unknown as WebShareLinkRow | undefined;

  if (!row) return { state: 'not_found' };
  if (row.is_revoked) return { state: 'revoked' };
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    return { state: 'expired' };
  }

  if (row.passcode_hash) {
    if (!passcode) {
      return {
        state: 'result',
        payload: {
          status: 'passcode_required',
          label: row.label,
          expiresAt: row.expires_at,
        },
      };
    }
    if (!verifySharePasscode(passcode.trim(), row.passcode_hash)) {
      return { state: 'invalid_passcode' };
    }
  }

  const now = nowIso();
  db.prepare(
    'UPDATE web_share_links SET visit_count = visit_count + 1, last_used_at = ? WHERE id = ?',
  ).run(now, row.id);

  return {
    state: 'result',
    payload: {
      status: 'ok',
      label: row.label,
      expiresAt: row.expires_at,
      visitCount: row.visit_count + 1,
    },
  };
}


