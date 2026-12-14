import type {
  AppSettings,
  ChatSession,
  Folder,
  Note,
  NoteTask,
  SyncTombstones,
  WorkspaceSyncSnapshot,
} from '../types/hub';

const IDB_NAME = 'pkh_local_vault_v1';
const IDB_STORE = 'vault';
const IDB_KEY = 'workspace_snapshot';
const LS_MIRROR_KEY = 'pkh_vault_mirror_v1';

let persistRequested = false;

export async function ensurePersistentStorage(): Promise<boolean | null> {
  try {
    if (!persistRequested && typeof navigator !== 'undefined' && navigator.storage?.persist) {
      persistRequested = true;
      return await navigator.storage.persist();
    }
    if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
      return await navigator.storage.persisted();
    }
  } catch {
    // ignore storage permission errors
  }
  return null;
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

function readLocalStorageMirror(): WorkspaceSyncSnapshot | null {
  try {
    const raw = localStorage.getItem(LS_MIRROR_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as WorkspaceSyncSnapshot;
  } catch {
    return null;
  }
}

function writeLocalStorageMirror(snapshot: WorkspaceSyncSnapshot): void {
  try {
    localStorage.setItem(LS_MIRROR_KEY, JSON.stringify(snapshot));
  } catch {
    // ignore quota errors for large payloads; IndexedDB handles larger storage
  }
}

export async function readVaultSnapshot(): Promise<WorkspaceSyncSnapshot | null> {
  try {
    const db = await openVaultDb();
    const val = await new Promise<WorkspaceSyncSnapshot | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(IDB_KEY);
      req.onsuccess = () => resolve((req.result as WorkspaceSyncSnapshot | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Failed to read IndexedDB'));
    });
    db.close();
    if (val) return val;
  } catch {
    // fall back to localStorage mirror
  }
  return readLocalStorageMirror();
}

export async function writeVaultSnapshot(snapshot: WorkspaceSyncSnapshot): Promise<void> {
  writeLocalStorageMirror(snapshot);
  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const req = store.put(snapshot, IDB_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error('Failed to write IndexedDB'));
    });
    db.close();
  } catch {
    // localStorage mirror already attempted
  }
}

function createEmptySnapshot(): WorkspaceSyncSnapshot {
  return {
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    settings: {
      theme: 'light',
      defaultAgentMode: 'qa',
      strictSourceMode: true,
      autoSyncLinkedNotes: false,
      customLabels: {},
    },
    folders: [],
    notes: [],
    tasks: [],
    chatSessions: [],
    chatMessages: [],
    webShares: [],
    noteShares: [],
    tombstones: { notes: {}, folders: {}, tasks: {}, sessions: {}, webShares: {}, shares: {} },
  };
}

export async function mutateVault(
  updater: (snap: WorkspaceSyncSnapshot) => WorkspaceSyncSnapshot,
): Promise<void> {
  const current = (await readVaultSnapshot()) ?? createEmptySnapshot();
  const next = updater(current);
  await writeVaultSnapshot(next);
}

export async function upsertLocalNote(note: Note): Promise<void> {
  await mutateVault((snap) => {
    const notes = [note, ...snap.notes.filter((n) => n.id !== note.id)];
    const noteTombstones = { ...snap.tombstones.notes };
    delete noteTombstones[note.id];
    return {
      ...snap,
      notes,
      tombstones: { ...snap.tombstones, notes: noteTombstones },
    };
  });
}

export async function upsertLocalFolder(folder: Folder): Promise<void> {
  await mutateVault((snap) => {
    const folders = [...snap.folders.filter((f) => f.id !== folder.id), folder];
    const folderTombstones = { ...snap.tombstones.folders };
    delete folderTombstones[folder.id];
    return {
      ...snap,
      folders,
      tombstones: { ...snap.tombstones, folders: folderTombstones },
    };
  });
}

export async function upsertLocalTask(task: NoteTask): Promise<void> {
  await mutateVault((snap) => {
    const tasks = [task, ...snap.tasks.filter((t) => t.id !== task.id)];
    const taskTombstones = { ...snap.tombstones.tasks };
    delete taskTombstones[task.id];
    return {
      ...snap,
      tasks,
      tombstones: { ...snap.tombstones, tasks: taskTombstones },
    };
  });
}

export async function upsertLocalSession(session: ChatSession): Promise<void> {
  await mutateVault((snap) => {
    const chatSessions = [session, ...snap.chatSessions.filter((s) => s.id !== session.id)];
    const sessionTombstones = { ...snap.tombstones.sessions };
    delete sessionTombstones[session.id];
    return {
      ...snap,
      chatSessions,
      tombstones: { ...snap.tombstones, sessions: sessionTombstones },
    };
  });
}

export async function upsertLocalSettings(settings: AppSettings): Promise<void> {
  await mutateVault((snap) => ({
    ...snap,
    updatedAt: new Date().toISOString(),
    settings,
  }));
}

export async function recordLocalTombstone(
  kind: keyof SyncTombstones,
  id: string,
): Promise<void> {
  const deletedAt = new Date().toISOString();
  await mutateVault((snap) => {
    const existingBucket = snap.tombstones[kind] ?? {};
    const bucket = { ...existingBucket, [id]: deletedAt };
    return {
      ...snap,
      notes: kind === 'notes' ? snap.notes.filter((n) => n.id !== id) : snap.notes,
      folders: kind === 'folders' ? snap.folders.filter((f) => f.id !== id) : snap.folders,
      tasks: kind === 'tasks' ? snap.tasks.filter((t) => t.id !== id) : snap.tasks,
      chatSessions:
        kind === 'sessions'
          ? snap.chatSessions.filter((s) => s.id !== id)
          : snap.chatSessions,
      webShares:
        kind === 'webShares'
          ? (snap.webShares ?? []).filter((w) => w.id !== id)
          : snap.webShares,
      noteShares:
        kind === 'shares'
          ? (snap.noteShares ?? []).filter((s) => s.id !== id)
          : snap.noteShares,
      tombstones: { ...snap.tombstones, [kind]: bucket },
    };
  });
}

export async function syncSnapshotFromServer(): Promise<WorkspaceSyncSnapshot | null> {
  try {
    const res = await fetch('/api/sync/snapshot');
    if (!res.ok) return null;
    const serverSnap = (await res.json()) as WorkspaceSyncSnapshot;
    await writeVaultSnapshot(serverSnap);
    return serverSnap;
  } catch {
    return null;
  }
}

export async function reconcileVaultWithServer(): Promise<WorkspaceSyncSnapshot | null> {
  void ensurePersistentStorage();
  const localSnap = await readVaultSnapshot();
  try {
    if (localSnap) {
      const res = await fetch('/api/sync/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(localSnap),
      });
      if (res.ok) {
        const merged = (await res.json()) as WorkspaceSyncSnapshot;
        await writeVaultSnapshot(merged);
        return merged;
      }
    }
    return await syncSnapshotFromServer();
  } catch {
    return localSnap;
  }
}

export async function getVaultStatus(): Promise<{
  persisted: boolean | null;
  noteCount: number;
  folderCount: number;
  updatedAt: string | null;
}> {
  const [persisted, snap] = await Promise.all([
    ensurePersistentStorage(),
    readVaultSnapshot(),
  ]);
  return {
    persisted,
    noteCount: snap?.notes.length ?? 0,
    folderCount: snap?.folders.length ?? 0,
    updatedAt: snap?.updatedAt ?? null,
  };
}
