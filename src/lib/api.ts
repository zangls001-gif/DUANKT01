import type {
  AgentMode,
  AppSettings,
  ChatMessage,
  ChatSession,
  Citation,
  DashboardSummary,
  Folder,
  LibraryDocument,
  LibraryGroup,
  Note,
  NoteTask,
  PublicShareLookupResult,
  ReasoningProfile,
  ShareLink,
  WebAccessLookupResult,
  WebShareLink,
  WorkspaceSyncSnapshot,
} from '../types/hub';
import {
  reconcileVaultWithServer,
  recordLocalTombstone,
  syncSnapshotFromServer,
  upsertLocalFolder,
  upsertLocalNote,
  upsertLocalSession,
  upsertLocalSettings,
  upsertLocalTask,
} from './localVault';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const errObj = data as { error?: string; requiresConfirmation?: boolean } | null;
    const err = new Error(errObj?.error || `Request failed with status ${res.status}`) as Error & {
      status?: number;
      payload?: unknown;
    };
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return data as T;
}

export const api = {
  health: () =>
    requestJson<{ ok: boolean; hasGeminiKey: boolean; database: string; timestamp: string }>(
      '/api/health',
    ),

  dashboard: () => requestJson<DashboardSummary>('/api/dashboard'),

  getSettings: () => requestJson<AppSettings>('/api/settings'),
  updateSettings: async (patch: Partial<AppSettings>) => {
    const saved = await requestJson<AppSettings>('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    void upsertLocalSettings(saved);
    return saved;
  },

  // Folders & Tags
  listFolders: () => requestJson<Folder[]>('/api/folders'),
  createFolder: async (name: string) => {
    const created = await requestJson<Folder>('/api/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    void upsertLocalFolder(created);
    return created;
  },
  renameFolder: async (id: string, name: string) => {
    const updated = await requestJson<Folder>(`/api/folders/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    void upsertLocalFolder(updated);
    return updated;
  },
  deleteFolder: async (id: string) => {
    const res = await requestJson<{ ok: boolean }>(`/api/folders/${id}`, { method: 'DELETE' });
    void recordLocalTombstone('folders', id);
    return res;
  },
  listTags: () => requestJson<Array<{ name: string; count: number }>>('/api/tags'),

  // Notes
  listNotes: (params?: {
    search?: string;
    folderId?: string;
    tag?: string;
    archived?: boolean;
    trashed?: boolean;
    pinned?: boolean;
    favorite?: boolean;
  }) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.folderId) qs.set('folderId', params.folderId);
    if (params?.tag) qs.set('tag', params.tag);
    if (params?.archived !== undefined) qs.set('archived', String(params.archived));
    if (params?.trashed !== undefined) qs.set('trashed', String(params.trashed));
    if (params?.pinned) qs.set('pinned', 'true');
    if (params?.favorite) qs.set('favorite', 'true');
    const query = qs.toString();
    return requestJson<Note[]>(`/api/notes${query ? `?${query}` : ''}`);
  },
  getNote: (id: string) => requestJson<Note>(`/api/notes/${id}`),
  createNote: async (input: {
    title: string;
    contentHtml: string;
    folderId?: string | null;
    tags?: string[];
    isPinned?: boolean;
    isFavorite?: boolean;
  }) => {
    const created = await requestJson<Note>('/api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    void upsertLocalNote(created);
    return created;
  },
  updateNote: async (
    id: string,
    patch: {
      title?: string;
      contentHtml?: string;
      folderId?: string | null;
      tags?: string[];
      isPinned?: boolean;
      isFavorite?: boolean;
      isArchived?: boolean;
      isTrashed?: boolean;
    },
  ) => {
    try {
      const updated = await requestJson<Note>(`/api/notes/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      void upsertLocalNote(updated);
      return updated;
    } catch (err) {
      const e = err as Error & { status?: number };
      if (e.status === 404) {
        await reconcileVaultWithServer();
        const retried = await requestJson<Note>(`/api/notes/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        void upsertLocalNote(retried);
        return retried;
      }
      throw err;
    }
  },
  deleteNote: async (id: string, permanent = false) => {
    const res = await requestJson<{ ok: boolean; deletedPermanently?: boolean; note?: Note }>(
      `/api/notes/${id}${permanent ? '?permanent=true' : ''}`,
      { method: 'DELETE' },
    );
    if (res.deletedPermanently) {
      void recordLocalTombstone('notes', id);
    } else if (res.note) {
      void upsertLocalNote(res.note);
    } else {
      void syncSnapshotFromServer();
    }
    return res;
  },
  emptyTrash: async () => {
    const res = await requestJson<{ ok: boolean; deletedCount: number }>('/api/notes/empty-trash', {
      method: 'POST',
    });
    void syncSnapshotFromServer();
    return res;
  },
  partitionByHashtags: async () => {
    const res = await requestJson<{ updatedCount: number; createdFolders: string[] }>(
      '/api/notes/partition-by-hashtags',
      { method: 'POST' },
    );
    void syncSnapshotFromServer();
    return res;
  },
  importNotes: async (notes: Array<{ title: string; contentHtml?: string; contentText?: string; tags?: string[] }>, folderId?: string | null) => {
    const res = await requestJson<{ importedCount: number; notes: Note[] }>('/api/notes/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes, folderId }),
    });
    void syncSnapshotFromServer();
    return res;
  },

  // Tasks
  listTasks: () => requestJson<NoteTask[]>('/api/tasks'),
  createTask: async (title: string, noteId?: string | null) => {
    const created = await requestJson<NoteTask>('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, noteId }),
    });
    void upsertLocalTask(created);
    return created;
  },
  updateTask: async (id: string, patch: { title?: string; isCompleted?: boolean }) => {
    const updated = await requestJson<NoteTask>(`/api/tasks/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    void upsertLocalTask(updated);
    return updated;
  },
  deleteTask: async (id: string) => {
    const res = await requestJson<{ ok: boolean }>(`/api/tasks/${id}`, { method: 'DELETE' });
    void recordLocalTombstone('tasks', id);
    return res;
  },

  // Note AI Tools
  runNoteAiTool: (payload: {
    action: 'semantic_search' | 'summarize' | 'smart_title' | 'smart_categorize' | 'extract_tasks';
    noteId?: string;
    query?: string;
  }) =>
    requestJson<
      | { action: 'semantic_search'; matches: Array<{ noteId: string; reason: string }> }
      | { action: 'summarize'; summary: string }
      | { action: 'smart_title'; titles: string[] }
      | { action: 'smart_categorize'; category: string; tags: string[] }
      | { action: 'extract_tasks'; tasks: string[] }
    >('/api/ai/note-tools', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  // Library Groups & Documents
  listGroups: () => requestJson<LibraryGroup[]>('/api/library/groups'),
  createGroup: (name: string, description: string) =>
    requestJson<LibraryGroup>('/api/library/groups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description }),
    }),
  updateGroup: (id: string, name: string, description: string) =>
    requestJson<LibraryGroup>(`/api/library/groups/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description }),
    }),
  deleteGroup: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/library/groups/${id}`, { method: 'DELETE' }),

  listDocuments: (groupId?: string) => {
    const qs = groupId && groupId !== 'all' ? `?groupId=${encodeURIComponent(groupId)}` : '';
    return requestJson<LibraryDocument[]>(`/api/library/documents${qs}`);
  },
  uploadDocument: async (file: File, groupId: string, title?: string): Promise<LibraryDocument> => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('groupId', groupId);
    if (title?.trim()) formData.append('title', title.trim());
    return requestJson<LibraryDocument>('/api/library/documents/upload', {
      method: 'POST',
      body: formData,
    });
  },
  updateDocument: (id: string, patch: { title?: string; isActiveForAi?: boolean }) =>
    requestJson<LibraryDocument>(`/api/library/documents/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  retryDocument: (id: string) =>
    requestJson<LibraryDocument>(`/api/library/documents/${id}/retry`, { method: 'POST' }),
  deleteDocument: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/library/documents/${id}`, { method: 'DELETE' }),

  // Knowledge Connection
  syncNotesToLibrary: (noteIds: string[], groupId: string, confirmOverwrite = false) =>
    requestJson<{
      ok: boolean;
      results: Array<{ noteId: string; status: 'created' | 'updated' | 'unchanged'; documentId: string }>;
    }>('/api/connections/sync-notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ noteIds, groupId, confirmOverwrite }),
    }),

  createNoteFromAi: async (input: {
    title: string;
    contentHtml: string;
    folderId?: string | null;
    tags?: string[];
    sourceLinks?: Array<{ documentId?: string | null; documentTitle: string; excerpt?: string }>;
    overwriteNoteId?: string | null;
    confirmed?: boolean;
  }) => {
    const note = await requestJson<Note>('/api/connections/create-note-from-ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    void upsertLocalNote(note);
    return note;
  },

  // Chat Sessions & Streaming
  listSessions: () => requestJson<ChatSession[]>('/api/chat/sessions'),
  createSession: async (title?: string, mode?: AgentMode, strictMode?: boolean) => {
    const created = await requestJson<ChatSession>('/api/chat/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, mode, strictMode }),
    });
    void upsertLocalSession(created);
    return created;
  },
  updateSession: async (id: string, patch: { title?: string; mode?: AgentMode; strictMode?: boolean }) => {
    const updated = await requestJson<ChatSession>(`/api/chat/sessions/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    void upsertLocalSession(updated);
    return updated;
  },
  deleteSession: async (id: string) => {
    const res = await requestJson<{ ok: boolean }>(`/api/chat/sessions/${id}`, { method: 'DELETE' });
    void recordLocalTombstone('sessions', id);
    return res;
  },
  listMessages: (sessionId: string) =>
    requestJson<ChatMessage[]>(`/api/chat/sessions/${sessionId}/messages`),

  askAgentStream: async (
    sessionId: string,
    payload: {
      prompt: string;
      mode: AgentMode;
      reasoningProfile?: ReasoningProfile;
      useWebSearch?: boolean;
      autoSearchNotes?: boolean;
      strictMode: boolean;
      scopedDocIds: string[];
      linkedNoteIds?: string[];
    },
    handlers: {
      onStatus?: (statusText: string) => void;
      onDelta: (text: string) => void;
      onCitations: (citations: Citation[]) => void;
      onDone: (message: ChatMessage) => void;
      onError: (error: string) => void;
    },
    signal?: AbortSignal,
  ): Promise<void> => {
    const res = await fetch(`/api/chat/sessions/${sessionId}/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });

    if (!res.ok || !res.body) {
      const msg = await res.text();
      throw new Error(msg || `Streaming failed with status ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const events = buffer.split('\n\n');
      buffer = events.pop() ?? '';

      for (const rawEvent of events) {
        const line = rawEvent
          .split('\n')
          .find((l) => l.startsWith('data: '));
        if (!line) continue;
        const jsonStr = line.slice(6).trim();
        if (!jsonStr) continue;
        try {
          const parsed = JSON.parse(jsonStr) as
            | { type: 'status'; text: string }
            | { type: 'delta'; text: string }
            | { type: 'citations'; citations: Citation[] }
            | { type: 'done'; message: ChatMessage }
            | { type: 'error'; error: string };

          if (parsed.type === 'status') handlers.onStatus?.(parsed.text);
          else if (parsed.type === 'delta') handlers.onDelta(parsed.text);
          else if (parsed.type === 'citations') handlers.onCitations(parsed.citations);
          else if (parsed.type === 'done') {
            void syncSnapshotFromServer();
            handlers.onDone(parsed.message);
          } else if (parsed.type === 'error') handlers.onError(parsed.error);
        } catch {
          // ignore partial JSON frames
        }
      }
    }
  },

  // Sync & Backup / Restore
  getSyncSnapshot: () => requestJson<WorkspaceSyncSnapshot>('/api/sync/snapshot'),
  reconcileSync: (snapshot: WorkspaceSyncSnapshot) =>
    requestJson<WorkspaceSyncSnapshot>('/api/sync/reconcile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(snapshot),
    }),
  restoreBackup: async (backup: unknown, confirmed = false) => {
    const res = await requestJson<{ ok: boolean; restoredNotes: number; restoredSessions: number }>(
      '/api/backup/restore',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backup, confirmed }),
      },
    );
    void syncSnapshotFromServer();
    return res;
  },

  // Private Share Links
  listShares: () => requestJson<ShareLink[]>('/api/shares'),
  createShare: async (input: {
    noteIds: string[];
    label?: string;
    passcode?: string;
    expiresInDays?: number | null;
  }) => {
    const created = await requestJson<ShareLink>('/api/shares', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    void syncSnapshotFromServer();
    return created;
  },
  updateShare: async (id: string, patch: { label?: string; isRevoked?: boolean }) => {
    const updated = await requestJson<ShareLink>(`/api/shares/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    void syncSnapshotFromServer();
    return updated;
  },
  deleteShare: async (id: string) => {
    const res = await requestJson<{ ok: boolean }>(`/api/shares/${id}`, { method: 'DELETE' });
    await recordLocalTombstone('shares', id);
    return res;
  },
  getPublicShare: (token: string) =>
    requestJson<PublicShareLookupResult>(`/api/share/${encodeURIComponent(token)}`),
  unlockPublicShare: (token: string, passcode: string) =>
    requestJson<PublicShareLookupResult>(`/api/share/${encodeURIComponent(token)}/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode }),
    }),

  // Private Web Share Links
  listWebShares: () => requestJson<WebShareLink[]>('/api/web-shares'),
  createWebShare: async (input: {
    label?: string;
    passcode?: string;
    expiresInDays?: number | null;
  }) => {
    const created = await requestJson<WebShareLink>('/api/web-shares', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    void syncSnapshotFromServer();
    return created;
  },
  updateWebShare: async (id: string, patch: { label?: string; isRevoked?: boolean }) => {
    const updated = await requestJson<WebShareLink>(`/api/web-shares/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    void syncSnapshotFromServer();
    return updated;
  },
  deleteWebShare: async (id: string) => {
    const res = await requestJson<{ ok: boolean }>(`/api/web-shares/${id}`, { method: 'DELETE' });
    await recordLocalTombstone('webShares', id);
    return res;
  },
  verifyWebAccess: (token: string) =>
    requestJson<WebAccessLookupResult>(`/api/web-access/${encodeURIComponent(token)}`),
  unlockWebAccess: (token: string, passcode: string) =>
    requestJson<WebAccessLookupResult>(`/api/web-access/${encodeURIComponent(token)}/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode }),
    }),

  // Gemini API Key
  getGeminiStatus: () =>
    requestJson<{ configured: boolean; maskedKey: string | null }>('/api/gemini/status'),
  saveGeminiKey: (apiKey: string) =>
    requestJson<{ ok: boolean; configured: boolean; maskedKey: string | null }>('/api/gemini/key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey }),
    }),
  deleteGeminiKey: () =>
    requestJson<{ ok: boolean; configured: boolean; maskedKey: string | null }>('/api/gemini/key', {
      method: 'DELETE',
    }),
};


