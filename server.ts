import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import {
  addChatMessage,
  BACKUPS_DIR,
  createChatSession,
  createDocumentRecord,
  createFolder,
  createLibraryGroup,
  createNote,
  createShareLink,
  createTask,
  createWebShareLink,
  db,
  deleteChatMessage,
  deleteChatSession,
  deleteDocumentRecord,
  deleteFolder,
  deleteLibraryGroup,
  deleteNote,
  deleteShareLink,
  deleteTask,
  deleteWebShareLink,
  findRelevantNotesForQuery,
  findSyncedDocumentForNote,
  getChatSessionById,
  getDashboardSummary,
  getDocumentById,
  getLibraryGroupById,
  getNoteById,
  getSettings,
  getSyncSnapshot,
  listChatMessages,
  listChatSessions,
  listDocuments,
  listFolders,
  listLibraryGroups,
  listNotes,
  listShareLinks,
  listTags,
  listTasks,
  listWebShareLinks,
  nowIso,
  partitionNotesByHashtags,
  reconcileSyncSnapshot,
  renameFolder,
  resolvePublicShare,
  sha256,
  stripHtml,
  syncNoteFts,
  updateChatSession,
  updateDocumentIndexing,
  updateDocumentMeta,
  updateLibraryGroup,
  updateNote,
  updateSettings,
  updateShareLink,
  updateTask,
  updateWebShareLink,
  UPLOADS_DIR,
  verifyWebShareAccess,
} from './server/db.ts';
import {
  deleteGeminiDocument,
  deleteGeminiStore,
  formatGeminiError,
  inferMimeType,
  runNoteAiTool,
  streamKnowledgeAgent,
  testGeminiConnection,
  triggerDocumentIndexing,
  type NoteAiToolAction,
} from './server/gemini.ts';
import type { AgentMode, Note, ReasoningProfile } from './src/types/hub.ts';

const PORT = 3000;

const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.docx',
  '.doc',
  '.xlsx',
  '.xls',
  '.pptx',
  '.ppt',
  '.odt',
  '.ods',
  '.odp',
  '.rtf',
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.json',
  '.html',
  '.htm',
  '.xml',
  '.ts',
  '.tsx',
  '.js',
  '.py',
  '.yaml',
  '.yml',
  '.sql',
  '.log',
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const base = path
      .basename(file.originalname, ext)
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .slice(0, 60);
    cb(null, `${Date.now()}_${crypto.randomUUID().slice(0, 8)}_${base || 'document'}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 100 * 1024 * 1024, // 100 MB Gemini File Search limit
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      cb(
        new Error(
          `Định dạng tệp "${ext || '(không có phần mở rộng)'}" chưa được hỗ trợ. Hỗ trợ: PDF, Word (.docx/.doc), Excel (.xlsx/.xls), PowerPoint (.pptx/.ppt), OpenDocument (.odt/.ods/.odp), RTF, TXT, MD, CSV, JSON, HTML, XML và mã nguồn.`,
        ),
      );
      return;
    }
    cb(null, true);
  },
});

function resumeInterruptedIndexing(): void {
  const docs = listDocuments();
  for (const doc of docs) {
    if (doc.indexingStatus === 'pending' || doc.indexingStatus === 'indexing') {
      if (fs.existsSync(doc.localPath)) {
        triggerDocumentIndexing(doc.id);
      } else {
        updateDocumentIndexing(doc.id, {
          indexingStatus: 'error',
          errorMessage: 'Original local file was not found on disk.',
        });
      }
    }
  }
}

function htmlToMarkdownSnapshot(title: string, tags: string[], contentHtml: string, contentText: string): string {
  const tagLine = tags.length > 0 ? `Tags: ${tags.map((t) => `#${t}`).join(', ')}\n` : '';
  const body = contentText || stripHtml(contentHtml);
  return `# ${title}\n${tagLine}\n---\n\n${body}\n`;
}

async function syncSingleNoteToGroup(
  noteId: string,
  groupId: string,
): Promise<{ status: 'created' | 'updated' | 'unchanged'; documentId: string }> {
  const note = getNoteById(noteId);
  if (!note) {
    throw new Error(`Note not found: ${noteId}`);
  }
  const group = getLibraryGroupById(groupId);
  if (!group) {
    throw new Error(`Library group not found: ${groupId}`);
  }

  const snapshot = htmlToMarkdownSnapshot(note.title, note.tags, note.contentHtml, note.contentText);
  const snapshotBuffer = Buffer.from(snapshot, 'utf8');
  const contentHash = sha256(snapshotBuffer);
  const filename = `note_${note.id}.md`;
  const filePath = path.join(UPLOADS_DIR, filename);

  const existingDoc = findSyncedDocumentForNote(note.id, groupId);
  if (existingDoc) {
    if (existingDoc.contentHash === contentHash && existingDoc.indexingStatus === 'ready') {
      return { status: 'unchanged', documentId: existingDoc.id };
    }
    // Delete previous Gemini File Search document so there are never duplicates
    if (existingDoc.geminiDocName) {
      await deleteGeminiDocument(existingDoc.geminiDocName);
    }
    fs.writeFileSync(filePath, snapshotBuffer);
    updateDocumentIndexing(existingDoc.id, {
      indexingStatus: 'pending',
      geminiDocName: null,
      errorMessage: null,
      title: note.title,
      localPath: filePath,
      fileSize: snapshotBuffer.length,
      contentHash,
    });
    triggerDocumentIndexing(existingDoc.id);
    return { status: 'updated', documentId: existingDoc.id };
  }

  fs.writeFileSync(filePath, snapshotBuffer);
  const doc = createDocumentRecord({
    groupId,
    title: note.title,
    originalFilename: `${note.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48) || 'note'}.md`,
    mimeType: 'text/markdown',
    fileSize: snapshotBuffer.length,
    localPath: filePath,
    contentHash,
    sourceType: 'note_sync',
    sourceNoteId: note.id,
  });
  triggerDocumentIndexing(doc.id);
  return { status: 'created', documentId: doc.id };
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  resumeInterruptedIndexing();

  // Health & Dashboard
  app.get('/api/health', (_req: Request, res: Response) => {
    const hasApiKey =
      Boolean(process.env.GEMINI_API_KEY?.trim()) &&
      process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY';
    res.json({
      ok: true,
      hasGeminiKey: hasApiKey,
      database: 'sqlite',
      timestamp: nowIso(),
    });
  });

  app.get('/api/dashboard', (_req: Request, res: Response) => {
    res.json(getDashboardSummary());
  });

  // Settings
  app.get('/api/settings', (_req: Request, res: Response) => {
    res.json(getSettings());
  });

  app.patch('/api/settings', (req: Request, res: Response) => {
    const updated = updateSettings(req.body ?? {});
    res.json(updated);
  });

  // Gemini API Key Management (persists to .env + process.env)
  const envFilePath = path.resolve(process.cwd(), '.env');

  function getMaskedGeminiKey(): { configured: boolean; maskedKey: string | null } {
    const raw = process.env.GEMINI_API_KEY?.trim() || '';
    if (!raw || raw === 'MY_GEMINI_API_KEY') {
      return { configured: false, maskedKey: null };
    }
    const masked =
      raw.length <= 10 ? `${raw.slice(0, 3)}***` : `${raw.slice(0, 6)}...${raw.slice(-4)}`;
    return { configured: true, maskedKey: masked };
  }

  function writeGeminiKeyToEnvFile(nextKey: string | null): void {
    let lines: string[] = [];
    if (fs.existsSync(envFilePath)) {
      lines = fs.readFileSync(envFilePath, 'utf8').split(/\r?\n/);
    }
    const filtered = lines.filter((line) => !/^\s*GEMINI_API_KEY\s*=/.test(line));
    if (nextKey) {
      filtered.push(`GEMINI_API_KEY="${nextKey}"`);
    }
    const content = filtered.filter((l, i, arr) => i < arr.length - 1 || l !== '').join('\n');
    fs.writeFileSync(envFilePath, content ? `${content}\n` : '', 'utf8');
  }

  app.get('/api/gemini/status', (_req: Request, res: Response) => {
    res.json(getMaskedGeminiKey());
  });

  app.post('/api/gemini/key', async (req: Request, res: Response) => {
    const rawKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
    if (!rawKey) {
      res.status(400).json({ error: 'Vui lòng nhập GEMINI_API_KEY.' });
      return;
    }
    const check = await testGeminiConnection(rawKey);
    if (!check.ok) {
      res.status(400).json({ error: check.error || 'Không thể kết nối với Gemini API.' });
      return;
    }
    process.env.GEMINI_API_KEY = rawKey;
    writeGeminiKeyToEnvFile(rawKey);
    res.json({ ok: true, ...getMaskedGeminiKey() });
  });

  app.delete('/api/gemini/key', (_req: Request, res: Response) => {
    delete process.env.GEMINI_API_KEY;
    writeGeminiKeyToEnvFile(null);
    res.json({ ok: true, configured: false, maskedKey: null });
  });

  // Bidirectional Persistence Sync
  app.get('/api/sync/snapshot', (_req: Request, res: Response) => {
    res.json(getSyncSnapshot());
  });

  app.post('/api/sync/reconcile', (req: Request, res: Response) => {
    try {
      const merged = reconcileSyncSnapshot(req.body ?? {});
      res.json(merged);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Folders & Tags
  app.get('/api/folders', (_req: Request, res: Response) => {
    res.json(listFolders());
  });

  app.post('/api/folders', (req: Request, res: Response) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) {
      res.status(400).json({ error: 'Folder name is required.' });
      return;
    }
    res.status(201).json(createFolder(name));
  });

  app.patch('/api/folders/:id', (req: Request, res: Response) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) {
      res.status(400).json({ error: 'Folder name is required.' });
      return;
    }
    const updated = renameFolder(String(req.params.id), name);
    if (!updated) {
      res.status(404).json({ error: 'Folder not found.' });
      return;
    }
    res.json(updated);
  });

  app.delete('/api/folders/:id', (req: Request, res: Response) => {
    const ok = deleteFolder(String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: 'Folder not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/tags', (_req: Request, res: Response) => {
    res.json(listTags());
  });

  // Notes Export & Import (before /api/notes/:id)
  app.get('/api/notes/export', (req: Request, res: Response) => {
    const noteId = typeof req.query.noteId === 'string' ? req.query.noteId : null;
    const format = typeof req.query.format === 'string' ? req.query.format : 'json';

    if (noteId) {
      const note = getNoteById(noteId);
      if (!note) {
        res.status(404).json({ error: 'Note not found.' });
        return;
      }
      if (format === 'md') {
        const md = htmlToMarkdownSnapshot(note.title, note.tags, note.contentHtml, note.contentText);
        res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${encodeURIComponent(note.title || 'note')}.md"`,
        );
        res.send(md);
        return;
      }
      res.json({ exportedAt: nowIso(), note });
      return;
    }

    const payload = {
      exportedAt: nowIso(),
      folders: listFolders(),
      notes: listNotes(),
    };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="notes-export.json"');
    res.json(payload);
  });

  app.post('/api/notes/import', (req: Request, res: Response) => {
    const items = Array.isArray(req.body?.notes) ? req.body.notes : [];
    const folderId = typeof req.body?.folderId === 'string' ? req.body.folderId : null;
    if (items.length === 0) {
      res.status(400).json({ error: 'No notes provided for import.' });
      return;
    }
    const created = items.map(
      (item: { title?: string; contentHtml?: string; contentText?: string; tags?: string[]; isPinned?: boolean }) => {
        const html =
          item.contentHtml ||
          (item.contentText
            ? item.contentText
                .split('\n')
                .map((line) => `<p>${line.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
                .join('')
            : '<p></p>');
        return createNote({
          title: item.title || 'Imported Note',
          contentHtml: html,
          folderId: folderId ?? null,
          tags: Array.isArray(item.tags) ? item.tags : [],
          isPinned: Boolean(item.isPinned),
        });
      },
    );
    res.status(201).json({ importedCount: created.length, notes: created });
  });

  // Notes CRUD
  app.get('/api/notes', (req: Request, res: Response) => {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const folderId = typeof req.query.folderId === 'string' ? req.query.folderId : undefined;
    const tag = typeof req.query.tag === 'string' ? req.query.tag : undefined;
    const archived =
      req.query.archived === 'true' ? true : req.query.archived === 'false' ? false : undefined;
    const trashed =
      req.query.trashed === 'true' ? true : req.query.trashed === 'false' ? false : undefined;
    const pinnedOnly = req.query.pinned === 'true';
    const favoriteOnly = req.query.favorite === 'true';
    res.json(listNotes({ search, folderId, tag, archived, trashed, pinnedOnly, favoriteOnly }));
  });

  app.post('/api/notes/partition-by-hashtags', (_req: Request, res: Response) => {
    const result = partitionNotesByHashtags();
    res.json(result);
  });

  app.post('/api/notes/empty-trash', (_req: Request, res: Response) => {
    const trashedNotes = listNotes({ trashed: true });
    for (const n of trashedNotes) {
      deleteNote(n.id);
    }
    res.json({ ok: true, deletedCount: trashedNotes.length });
  });

  app.get('/api/notes/:id', (req: Request, res: Response) => {
    const note = getNoteById(String(req.params.id));
    if (!note) {
      res.status(404).json({ error: 'Note not found.' });
      return;
    }
    res.json(note);
  });

  app.post('/api/notes', (req: Request, res: Response) => {
    const note = createNote({
      title: typeof req.body?.title === 'string' ? req.body.title : '',
      contentHtml: typeof req.body?.contentHtml === 'string' ? req.body.contentHtml : '<p></p>',
      folderId: req.body?.folderId ?? null,
      tags: Array.isArray(req.body?.tags) ? req.body.tags : [],
      isPinned: Boolean(req.body?.isPinned),
      isFavorite: Boolean(req.body?.isFavorite),
    });
    res.status(201).json(note);
  });

  app.patch('/api/notes/:id', (req: Request, res: Response) => {
    const noteId = String(req.params.id);
    const updated = updateNote(noteId, req.body ?? {});
    if (!updated) {
      res.status(404).json({ error: 'Note not found.' });
      return;
    }

    res.json(updated);
  });

  app.delete('/api/notes/:id', (req: Request, res: Response) => {
    const noteId = String(req.params.id);
    const existing = getNoteById(noteId);
    if (!existing) {
      res.status(404).json({ error: 'Note not found.' });
      return;
    }
    const permanent = req.query.permanent === 'true' || existing.isTrashed;
    if (permanent) {
      const ok = deleteNote(noteId);
      res.json({ ok, deletedPermanently: true });
      return;
    }
    const trashed = updateNote(noteId, { isTrashed: true, isPinned: false });
    res.json({ ok: true, deletedPermanently: false, note: trashed });
  });

  // Private Share Links (Management + Isolated Public Lookup)
  app.get('/api/shares', (_req: Request, res: Response) => {
    res.json(listShareLinks());
  });

  app.post('/api/shares', (req: Request, res: Response) => {
    const rawNoteIds = Array.isArray(req.body?.noteIds) ? req.body.noteIds : [];
    const noteIds = rawNoteIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0);
    if (noteIds.length === 0) {
      res.status(400).json({ error: 'Vui lòng chọn ít nhất một ghi chú để chia sẻ.' });
      return;
    }
    const label = typeof req.body?.label === 'string' ? req.body.label : undefined;
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : undefined;
    if (passcode && passcode.trim().length > 64) {
      res.status(400).json({ error: 'Mật mã tối đa 64 ký tự.' });
      return;
    }
    const expiresInDays =
      typeof req.body?.expiresInDays === 'number' && Number.isFinite(req.body.expiresInDays)
        ? req.body.expiresInDays
        : null;

    try {
      const created = createShareLink({ noteIds, label, passcode, expiresInDays });
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch('/api/shares/:id', (req: Request, res: Response) => {
    const updated = updateShareLink(String(req.params.id), {
      label: typeof req.body?.label === 'string' ? req.body.label : undefined,
      isRevoked: typeof req.body?.isRevoked === 'boolean' ? req.body.isRevoked : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: 'Không tìm thấy liên kết chia sẻ.' });
      return;
    }
    res.json(updated);
  });

  app.delete('/api/shares/:id', (req: Request, res: Response) => {
    const ok = deleteShareLink(String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: 'Không tìm thấy liên kết chia sẻ.' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/share/:token', (req: Request, res: Response) => {
    const outcome = resolvePublicShare(String(req.params.token));
    if (outcome.state === 'not_found') {
      res.status(404).json({ error: 'Liên kết chia sẻ không tồn tại hoặc ghi chú không còn khả dụng.' });
      return;
    }
    if (outcome.state === 'revoked') {
      res.status(410).json({ error: 'Liên kết chia sẻ này đã bị chủ sở hữu tạm khóa hoặc thu hồi.' });
      return;
    }
    if (outcome.state === 'expired') {
      res.status(410).json({ error: 'Liên kết chia sẻ này đã hết hạn truy cập.' });
      return;
    }
    if (outcome.state === 'invalid_passcode') {
      res.status(401).json({ error: 'Mật mã không đúng.' });
      return;
    }
    res.json(outcome.payload);
  });

  app.post('/api/share/:token/unlock', (req: Request, res: Response) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    if (!passcode.trim()) {
      res.status(400).json({ error: 'Vui lòng nhập mật mã.' });
      return;
    }
    const outcome = resolvePublicShare(String(req.params.token), passcode);
    if (outcome.state === 'not_found') {
      res.status(404).json({ error: 'Liên kết chia sẻ không tồn tại hoặc ghi chú không còn khả dụng.' });
      return;
    }
    if (outcome.state === 'revoked') {
      res.status(410).json({ error: 'Liên kết chia sẻ này đã bị chủ sở hữu tạm khóa hoặc thu hồi.' });
      return;
    }
    if (outcome.state === 'expired') {
      res.status(410).json({ error: 'Liên kết chia sẻ này đã hết hạn truy cập.' });
      return;
    }
    if (outcome.state === 'invalid_passcode') {
      res.status(401).json({ error: 'Mật mã không chính xác. Vui lòng thử lại.' });
      return;
    }
    res.json(outcome.payload);
  });

  // Private Web Share Links (for sharing access to the web app itself)
  app.get('/api/web-shares', (_req: Request, res: Response) => {
    res.json(listWebShareLinks());
  });

  app.post('/api/web-shares', (req: Request, res: Response) => {
    const label = typeof req.body?.label === 'string' ? req.body.label : undefined;
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : undefined;
    if (passcode && passcode.trim().length > 64) {
      res.status(400).json({ error: 'Mật mã tối đa 64 ký tự.' });
      return;
    }
    const expiresInDays =
      typeof req.body?.expiresInDays === 'number' && Number.isFinite(req.body.expiresInDays)
        ? req.body.expiresInDays
        : null;
    const created = createWebShareLink({ label, passcode, expiresInDays });
    res.status(201).json(created);
  });

  app.patch('/api/web-shares/:id', (req: Request, res: Response) => {
    const updated = updateWebShareLink(String(req.params.id), {
      label: typeof req.body?.label === 'string' ? req.body.label : undefined,
      isRevoked: typeof req.body?.isRevoked === 'boolean' ? req.body.isRevoked : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: 'Không tìm thấy liên kết chia sẻ web.' });
      return;
    }
    res.json(updated);
  });

  app.delete('/api/web-shares/:id', (req: Request, res: Response) => {
    const ok = deleteWebShareLink(String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: 'Không tìm thấy liên kết chia sẻ web.' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/web-access/:token', (req: Request, res: Response) => {
    const outcome = verifyWebShareAccess(String(req.params.token));
    if (outcome.state === 'not_found') {
      res.status(404).json({ error: 'Liên kết truy cập web không tồn tại hoặc đã bị xóa.' });
      return;
    }
    if (outcome.state === 'revoked') {
      res.status(410).json({ error: 'Liên kết truy cập web này đã bị chủ sở hữu tạm khóa.' });
      return;
    }
    if (outcome.state === 'expired') {
      res.status(410).json({ error: 'Liên kết truy cập web này đã hết hạn sử dụng.' });
      return;
    }
    if (outcome.state === 'invalid_passcode') {
      res.status(401).json({ error: 'Mật mã không đúng.' });
      return;
    }
    res.json(outcome.payload);
  });

  app.post('/api/web-access/:token/unlock', (req: Request, res: Response) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    if (!passcode.trim()) {
      res.status(400).json({ error: 'Vui lòng nhập mật mã.' });
      return;
    }
    const outcome = verifyWebShareAccess(String(req.params.token), passcode);
    if (outcome.state === 'not_found') {
      res.status(404).json({ error: 'Liên kết truy cập web không tồn tại hoặc đã bị xóa.' });
      return;
    }
    if (outcome.state === 'revoked') {
      res.status(410).json({ error: 'Liên kết truy cập web này đã bị chủ sở hữu tạm khóa.' });
      return;
    }
    if (outcome.state === 'expired') {
      res.status(410).json({ error: 'Liên kết truy cập web này đã hết hạn sử dụng.' });
      return;
    }
    if (outcome.state === 'invalid_passcode') {
      res.status(401).json({ error: 'Mật mã không chính xác. Vui lòng thử lại.' });
      return;
    }
    res.json(outcome.payload);
  });

  // Note Tasks
  app.get('/api/tasks', (_req: Request, res: Response) => {
    res.json(listTasks());
  });

  app.post('/api/tasks', (req: Request, res: Response) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const noteId = typeof req.body?.noteId === 'string' ? req.body.noteId : null;
    if (!title) {
      res.status(400).json({ error: 'Nội dung đầu việc không được để trống.' });
      return;
    }
    res.status(201).json(createTask(title, noteId));
  });

  app.patch('/api/tasks/:id', (req: Request, res: Response) => {
    const updated = updateTask(String(req.params.id), {
      title: typeof req.body?.title === 'string' ? req.body.title : undefined,
      isCompleted: typeof req.body?.isCompleted === 'boolean' ? req.body.isCompleted : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    res.json(updated);
  });

  app.delete('/api/tasks/:id', (req: Request, res: Response) => {
    const ok = deleteTask(String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // AI Note Tools
  app.post('/api/ai/note-tools', async (req: Request, res: Response) => {
    const action = req.body?.action as NoteAiToolAction;
    const validActions: NoteAiToolAction[] = [
      'semantic_search',
      'summarize',
      'smart_title',
      'smart_categorize',
      'extract_tasks',
    ];
    if (!validActions.includes(action)) {
      res.status(400).json({ error: 'Công cụ AI không hợp lệ.' });
      return;
    }

    try {
      if (action === 'semantic_search') {
        const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
        if (!query) {
          res.status(400).json({ error: 'Vui lòng nhập nội dung cần tìm kiếm theo ý nghĩa.' });
          return;
        }
        const allNotes = listNotes({ trashed: false });
        const result = await runNoteAiTool({ action, query, allNotes });
        res.json(result);
        return;
      }

      const noteId = typeof req.body?.noteId === 'string' ? req.body.noteId : '';
      const note = noteId ? getNoteById(noteId) : null;
      if (!note) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú được chọn.' });
        return;
      }

      const availableCategories = listFolders().map((f) => f.name);
      const result = await runNoteAiTool({ action, note, availableCategories });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: formatGeminiError(err) });
    }
  });

  // Knowledge Library Groups
  app.get('/api/library/groups', (_req: Request, res: Response) => {
    res.json(listLibraryGroups());
  });

  app.post('/api/library/groups', (req: Request, res: Response) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description : '';
    if (!name) {
      res.status(400).json({ error: 'Group name is required.' });
      return;
    }
    res.status(201).json(createLibraryGroup(name, description));
  });

  app.patch('/api/library/groups/:id', (req: Request, res: Response) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description : '';
    if (!name) {
      res.status(400).json({ error: 'Group name is required.' });
      return;
    }
    const updated = updateLibraryGroup(String(req.params.id), name, description);
    if (!updated) {
      res.status(404).json({ error: 'Library group not found.' });
      return;
    }
    res.json(updated);
  });

  app.delete('/api/library/groups/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const group = getLibraryGroupById(id);
    if (!group) {
      res.status(404).json({ error: 'Library group not found.' });
      return;
    }
    const docs = listDocuments(id);
    try {
      if (group.geminiStoreName) {
        await deleteGeminiStore(group.geminiStoreName);
      }
      for (const doc of docs) {
        if (doc.localPath && fs.existsSync(doc.localPath)) {
          fs.unlinkSync(doc.localPath);
        }
        const extractedTemp = doc.localPath ? `${doc.localPath}.extracted.txt` : null;
        if (extractedTemp && fs.existsSync(extractedTemp)) {
          fs.unlinkSync(extractedTemp);
        }
      }
      deleteLibraryGroup(id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Knowledge Library Documents
  app.get('/api/library/documents', (req: Request, res: Response) => {
    const groupId = typeof req.query.groupId === 'string' ? req.query.groupId : undefined;
    res.json(listDocuments(groupId));
  });

  app.post('/api/library/documents/upload', (req: Request, res: Response) => {
    upload.single('file')(req, res, (uploadErr) => {
      if (uploadErr) {
        res.status(400).json({ error: uploadErr.message || 'Tải tệp lên thất bại.' });
        return;
      }
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Vui lòng chọn tệp để tải lên.' });
        return;
      }

      const groupId =
        typeof req.body?.groupId === 'string' && req.body.groupId.trim()
          ? req.body.groupId.trim()
          : listLibraryGroups()[0]?.id;

      if (!groupId || !getLibraryGroupById(groupId)) {
        if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
        res.status(400).json({ error: 'Invalid library group selected.' });
        return;
      }

      const decodedName = Buffer.from(file.originalname, 'latin1').toString('utf8');
      const safeOriginalName = decodedName.includes('\ufffd') ? file.originalname : decodedName;
      const fileBuffer = fs.readFileSync(file.path);
      const contentHash = sha256(fileBuffer);
      const title =
        typeof req.body?.title === 'string' && req.body.title.trim()
          ? req.body.title.trim()
          : safeOriginalName;

      const doc = createDocumentRecord({
        groupId,
        title,
        originalFilename: safeOriginalName,
        mimeType: inferMimeType(safeOriginalName, file.mimetype),
        fileSize: file.size,
        localPath: file.path,
        contentHash,
        sourceType: 'upload',
        sourceNoteId: null,
      });

      triggerDocumentIndexing(doc.id);
      res.status(201).json(doc);
    });
  });

  app.get('/api/library/documents/:id/download', (req: Request, res: Response) => {
    const doc = getDocumentById(String(req.params.id));
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    if (!fs.existsSync(doc.localPath)) {
      res.status(404).json({ error: 'Original file missing from local disk.' });
      return;
    }
    res.download(doc.localPath, doc.originalFilename);
  });

  app.patch('/api/library/documents/:id', (req: Request, res: Response) => {
    const updated = updateDocumentMeta(String(req.params.id), {
      title: typeof req.body?.title === 'string' ? req.body.title : undefined,
      isActiveForAi:
        typeof req.body?.isActiveForAi === 'boolean' ? req.body.isActiveForAi : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    res.json(updated);
  });

  app.post('/api/library/documents/:id/retry', (req: Request, res: Response) => {
    const doc = getDocumentById(String(req.params.id));
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    if (!fs.existsSync(doc.localPath)) {
      res.status(400).json({ error: 'Original file missing from disk; cannot re-index.' });
      return;
    }
    const updated = updateDocumentIndexing(doc.id, {
      indexingStatus: 'pending',
      errorMessage: null,
    });
    triggerDocumentIndexing(doc.id);
    res.json(updated);
  });

  app.delete('/api/library/documents/:id', async (req: Request, res: Response) => {
    const doc = getDocumentById(String(req.params.id));
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    try {
      await deleteGeminiDocument(doc.geminiDocName);
      if (doc.localPath && fs.existsSync(doc.localPath)) {
        fs.unlinkSync(doc.localPath);
      }
      const extractedTemp = doc.localPath ? `${doc.localPath}.extracted.txt` : null;
      if (extractedTemp && fs.existsSync(extractedTemp)) {
        fs.unlinkSync(extractedTemp);
      }
      deleteDocumentRecord(doc.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Knowledge Connection Routes
  app.post('/api/connections/sync-notes', async (req: Request, res: Response) => {
    const noteIds: string[] = Array.isArray(req.body?.noteIds) ? req.body.noteIds : [];
    const groupId = typeof req.body?.groupId === 'string' ? req.body.groupId : '';
    const confirmOverwrite = Boolean(req.body?.confirmOverwrite);

    if (noteIds.length === 0 || !groupId) {
      res.status(400).json({ error: 'noteIds and groupId are required.' });
      return;
    }

    try {
      // Check if any selected notes already exist in this group with changed content
      if (!confirmOverwrite) {
        const pendingOverwrites: Array<{ noteId: string; title: string }> = [];
        for (const nid of noteIds) {
          const note = getNoteById(nid);
          if (!note) continue;
          const existing = findSyncedDocumentForNote(nid, groupId);
          if (existing) {
            const snap = htmlToMarkdownSnapshot(note.title, note.tags, note.contentHtml, note.contentText);
            const newHash = sha256(Buffer.from(snap, 'utf8'));
            if (existing.contentHash !== newHash) {
              pendingOverwrites.push({ noteId: nid, title: note.title });
            }
          }
        }
        if (pendingOverwrites.length > 0) {
          res.status(409).json({
            requiresConfirmation: true,
            changedNotes: pendingOverwrites,
          });
          return;
        }
      }

      const results = [];
      for (const nid of noteIds) {
        const outcome = await syncSingleNoteToGroup(nid, groupId);
        results.push({ noteId: nid, ...outcome });
      }
      res.json({ ok: true, results });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/connections/create-note-from-ai', (req: Request, res: Response) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : 'AI Synthesis Note';
    const contentHtml = typeof req.body?.contentHtml === 'string' ? req.body.contentHtml : '<p></p>';
    const folderId = typeof req.body?.folderId === 'string' ? req.body.folderId : null;
    const tags = Array.isArray(req.body?.tags) ? req.body.tags : ['ai-note'];
    const sourceLinks = Array.isArray(req.body?.sourceLinks) ? req.body.sourceLinks : [];
    const overwriteNoteId =
      typeof req.body?.overwriteNoteId === 'string' ? req.body.overwriteNoteId : null;
    const confirmed = Boolean(req.body?.confirmed);

    if (overwriteNoteId) {
      const existing = getNoteById(overwriteNoteId);
      if (!existing) {
        res.status(404).json({ error: 'Target note to update was not found.' });
        return;
      }
      if (!confirmed) {
        res.status(409).json({
          requiresConfirmation: true,
          existingNoteId: existing.id,
          existingNoteTitle: existing.title,
        });
        return;
      }
      const updated = updateNote(overwriteNoteId, { title, contentHtml, folderId, tags });
      res.json(updated);
      return;
    }

    const created = createNote({
      title,
      contentHtml,
      folderId,
      tags,
      sourceLinks,
    });
    res.status(201).json(created);
  });

  // Chat Sessions & AI Agent Streaming
  app.get('/api/chat/sessions', (_req: Request, res: Response) => {
    res.json(listChatSessions());
  });

  app.post('/api/chat/sessions', (req: Request, res: Response) => {
    const settings = getSettings();
    const title = typeof req.body?.title === 'string' ? req.body.title : 'New Research Thread';
    const mode = (['qa', 'explain', 'compare', 'synthesize'].includes(req.body?.mode)
      ? req.body.mode
      : settings.defaultAgentMode) as AgentMode;
    const strictMode =
      typeof req.body?.strictMode === 'boolean' ? req.body.strictMode : settings.strictSourceMode;
    res.status(201).json(createChatSession(title, mode, strictMode));
  });

  app.patch('/api/chat/sessions/:id', (req: Request, res: Response) => {
    const updated = updateChatSession(String(req.params.id), {
      title: typeof req.body?.title === 'string' ? req.body.title : undefined,
      mode: req.body?.mode,
      strictMode: typeof req.body?.strictMode === 'boolean' ? req.body.strictMode : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: 'Chat session not found.' });
      return;
    }
    res.json(updated);
  });

  app.delete('/api/chat/sessions/:id', (req: Request, res: Response) => {
    const ok = deleteChatSession(String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: 'Chat session not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/chat/sessions/:id/messages', (req: Request, res: Response) => {
    const session = getChatSessionById(String(req.params.id));
    if (!session) {
      res.status(404).json({ error: 'Chat session not found.' });
      return;
    }
    res.json(listChatMessages(session.id));
  });

  app.post('/api/chat/sessions/:id/ask', async (req: Request, res: Response) => {
    const sessionId = String(req.params.id);
    const session = getChatSessionById(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Chat session not found.' });
      return;
    }

    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ error: 'Question prompt is required.' });
      return;
    }

    const mode = (['qa', 'explain', 'compare', 'synthesize'].includes(req.body?.mode)
      ? req.body.mode
      : session.mode) as AgentMode;
    const reasoningProfile = (['fast', 'balanced', 'deep'].includes(req.body?.reasoningProfile)
      ? req.body.reasoningProfile
      : 'balanced') as ReasoningProfile;
    const useWebSearch = Boolean(req.body?.useWebSearch);
    const autoSearchNotes = Boolean(req.body?.autoSearchNotes);
    const strictMode =
      typeof req.body?.strictMode === 'boolean' ? req.body.strictMode : session.strictMode;

    const allReadyDocs = listDocuments().filter((d) => d.indexingStatus === 'ready');
    const scopedDocIdsInput: string[] = Array.isArray(req.body?.scopedDocIds)
      ? req.body.scopedDocIds
      : [];
    const linkedNoteIdsInput: string[] = Array.isArray(req.body?.linkedNoteIds)
      ? req.body.linkedNoteIds
      : [];

    const selectedDocs =
      scopedDocIdsInput.length > 0
        ? allReadyDocs.filter((d) => scopedDocIdsInput.includes(d.id))
        : [];

    const manualNotes = linkedNoteIdsInput
      .map((id) => getNoteById(id))
      .filter((n): n is Note => n !== null && !n.isTrashed);

    const autoNotes = autoSearchNotes ? findRelevantNotesForQuery(prompt, 4) : [];
    const mergedNoteMap = new Map<string, Note>();
    for (const n of manualNotes) mergedNoteMap.set(n.id, n);
    for (const n of autoNotes) {
      if (!mergedNoteMap.has(n.id)) mergedNoteMap.set(n.id, n);
    }
    const linkedNotes = Array.from(mergedNoteMap.values());

    const priorHistory = listChatMessages(sessionId).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    // Auto-title first message if still generic
    if (
      priorHistory.length === 0 &&
      (session.title === 'New Research Thread' ||
        session.title === 'Untitled Thread' ||
        session.title === 'Luồng nghiên cứu mới' ||
        session.title === 'Cuộc trò chuyện mới')
    ) {
      updateChatSession(sessionId, {
        title: prompt.slice(0, 60) + (prompt.length > 60 ? '...' : ''),
        mode,
        strictMode,
      });
    } else {
      updateChatSession(sessionId, { mode, strictMode });
    }

    const scopedIds = selectedDocs.map((d) => d.id);
    const linkedIds = linkedNotes.map((n) => n.id);
    const userMsg = addChatMessage({
      sessionId,
      role: 'user',
      content: prompt,
      mode,
      scopedDocIds: scopedIds,
      linkedNoteIds: linkedIds,
    });

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeEvent = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    const statusLabel =
      selectedDocs.length > 0
        ? `Đang truy xuất ${selectedDocs.length} tài liệu Thư viện...`
        : useWebSearch && linkedNotes.length > 0
          ? `Đang đối chiếu ${linkedNotes.length} ghi chú & tìm kiếm Web...`
          : useWebSearch
            ? 'Đang tra cứu Google Search & tổng hợp câu trả lời...'
            : linkedNotes.length > 0
              ? `Đang đọc ${linkedNotes.length} ghi chú liên kết...`
              : reasoningProfile === 'deep'
                ? 'Đang phân tích chuyên sâu...'
                : 'Đang tạo câu trả lời...';
    writeEvent({ type: 'status', text: statusLabel });

    try {
      const { fullText, citations } = await streamKnowledgeAgent({
        history: priorHistory,
        userPrompt: prompt,
        mode,
        reasoningProfile,
        useWebSearch,
        strictMode,
        selectedDocs,
        linkedNotes,
        onStatus: (text) => {
          writeEvent({ type: 'status', text });
        },
        onChunk: (textDelta) => {
          writeEvent({ type: 'delta', text: textDelta });
        },
      });

      const assistantMsg = addChatMessage({
        sessionId,
        role: 'assistant',
        content: fullText || 'Không có phản hồi nào được tạo.',
        mode,
        citations,
        scopedDocIds: scopedIds,
        linkedNoteIds: linkedIds,
      });

      writeEvent({ type: 'citations', citations });
      writeEvent({ type: 'done', message: assistantMsg });
      res.end();
    } catch (err) {
      deleteChatMessage(userMsg.id);
      writeEvent({ type: 'error', error: formatGeminiError(err) });
      res.end();
    }
  });

  // Full Backup & Restore
  app.get('/api/backup/export', (_req: Request, res: Response) => {
    const activeNotes = listNotes({ trashed: false });
    const trashedNotes = listNotes({ trashed: true });
    const snapshot = {
      version: 2,
      exportedAt: nowIso(),
      settings: getSettings(),
      folders: listFolders(),
      notes: [...activeNotes, ...trashedNotes],
      tasks: listTasks(),
      libraryGroups: listLibraryGroups(),
      documents: listDocuments(),
      chatSessions: listChatSessions(),
      chatMessages: listChatSessions().flatMap((s) => listChatMessages(s.id)),
    };

    const backupFile = path.join(BACKUPS_DIR, `backup_${Date.now()}.json`);
    fs.writeFileSync(backupFile, JSON.stringify(snapshot, null, 2), 'utf8');

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="knowledge-hub-backup-${new Date().toISOString().slice(0, 10)}.json"`,
    );
    res.json(snapshot);
  });

  app.post('/api/backup/restore', (req: Request, res: Response) => {
    const confirmed = Boolean(req.body?.confirmed);
    const backup = req.body?.backup;
    if (!backup || typeof backup !== 'object') {
      res.status(400).json({ error: 'Invalid backup payload.' });
      return;
    }
    if (!confirmed) {
      res.status(409).json({
        requiresConfirmation: true,
        message: 'Restoring a backup replaces current notes, folders, and chat history.',
      });
      return;
    }

    try {
      db.exec('BEGIN');
      db.exec(`
        DELETE FROM note_tasks;
        DELETE FROM note_source_links;
        DELETE FROM note_tags;
        DELETE FROM tags;
        DELETE FROM notes_fts;
        DELETE FROM notes;
        DELETE FROM folders;
        DELETE FROM chat_messages;
        DELETE FROM chat_sessions;
        DELETE FROM sync_tombstones;
      `);

      const folders = Array.isArray(backup.folders) ? backup.folders : [];
      const insertFolder = db.prepare(
        'INSERT INTO folders (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)',
      );
      for (const f of folders) {
        insertFolder.run(f.id, f.name, f.createdAt || nowIso(), f.updatedAt || nowIso());
      }

      const notes = Array.isArray(backup.notes) ? backup.notes : [];
      const insertNote = db.prepare(
        `INSERT INTO notes (id, folder_id, title, content_html, content_text, is_pinned, is_favorite, is_archived, is_trashed, content_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const n of notes) {
        const text = n.contentText || stripHtml(n.contentHtml || '');
        insertNote.run(
          n.id,
          n.folderId ?? null,
          typeof n.title === 'string' ? n.title.trim() : '',
          n.contentHtml || '<p></p>',
          text,
          n.isPinned ? 1 : 0,
          n.isFavorite ? 1 : 0,
          n.isArchived ? 1 : 0,
          n.isTrashed ? 1 : 0,
          n.contentHash || sha256(`${n.title}\n${text}`),
          n.createdAt || nowIso(),
          n.updatedAt || nowIso(),
        );
        const noteTags: string[] = Array.isArray(n.tags) ? n.tags : [];
        for (const tagName of noteTags) {
          const clean = String(tagName).trim().toLowerCase();
          if (!clean) continue;
          let tRow = db.prepare('SELECT id FROM tags WHERE name = ?').get(clean) as { id: string } | undefined;
          if (!tRow) {
            const tid = `tag-${crypto.randomUUID()}`;
            db.prepare('INSERT INTO tags (id, name) VALUES (?, ?)').run(tid, clean);
            tRow = { id: tid };
          }
          db.prepare('INSERT OR IGNORE INTO note_tags (note_id, tag_id) VALUES (?, ?)').run(n.id, tRow.id);
        }
        syncNoteFts(n.id);
      }

      const tasks = Array.isArray(backup.tasks) ? backup.tasks : [];
      const insertTask = db.prepare(
        `INSERT INTO note_tasks (id, note_id, title, is_completed, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const t of tasks) {
        insertTask.run(
          t.id,
          t.noteId ?? null,
          t.title || '',
          t.isCompleted ? 1 : 0,
          t.createdAt || nowIso(),
          t.updatedAt || nowIso(),
        );
      }

      const sessions = Array.isArray(backup.chatSessions) ? backup.chatSessions : [];
      const insertSession = db.prepare(
        `INSERT INTO chat_sessions (id, title, mode, strict_mode, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const s of sessions) {
        insertSession.run(
          s.id,
          s.title || 'Restored Thread',
          s.mode || 'qa',
          s.strictMode ? 1 : 0,
          s.createdAt || nowIso(),
          s.updatedAt || nowIso(),
        );
      }

      const messages = Array.isArray(backup.chatMessages) ? backup.chatMessages : [];
      const insertMsg = db.prepare(
        `INSERT INTO chat_messages (id, session_id, role, content, mode, citations_json, scoped_doc_ids_json, linked_note_ids_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const m of messages) {
        insertMsg.run(
          m.id,
          m.sessionId,
          m.role === 'assistant' ? 'assistant' : 'user',
          m.content || '',
          m.mode || 'qa',
          JSON.stringify(m.citations || []),
          JSON.stringify(m.scopedDocIds || []),
          JSON.stringify(m.linkedNoteIds || []),
          m.createdAt || nowIso(),
        );
      }

      if (backup.settings) {
        updateSettings(backup.settings);
      }

      db.exec('COMMIT');
      res.json({ ok: true, restoredNotes: notes.length, restoredSessions: sessions.length });
    } catch (err) {
      db.exec('ROLLBACK');
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Vite middleware in development, static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Personal Knowledge Hub server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
