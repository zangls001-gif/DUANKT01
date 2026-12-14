export type ThemeMode = 'light' | 'dark';

export type NavSection =
  | 'dashboard'
  | 'notes'
  | 'note_ai_tools'
  | 'library'
  | 'assistant'
  | 'settings';

export type NotesFilter = {
  type: 'all' | 'pinned' | 'favorite' | 'archived' | 'trashed' | 'unfiled' | 'folder' | 'tag';
  value?: string;
};

export type AgentMode = 'qa' | 'explain' | 'compare' | 'synthesize';

export type ReasoningProfile = 'fast' | 'balanced' | 'deep';

export type IndexingStatus = 'pending' | 'indexing' | 'ready' | 'error';

export type DocumentSourceType = 'upload' | 'note_sync';

export interface Folder {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  noteCount?: number;
}

export interface NoteSourceLink {
  id: string;
  noteId: string;
  documentId: string | null;
  documentTitle: string;
  excerpt: string;
  createdAt: string;
}

export interface Note {
  id: string;
  folderId: string | null;
  folderName?: string | null;
  title: string;
  contentHtml: string;
  contentText: string;
  tags: string[];
  isPinned: boolean;
  isFavorite: boolean;
  isArchived: boolean;
  isTrashed: boolean;
  contentHash: string;
  syncedDocumentId?: string | null;
  syncedGroupId?: string | null;
  syncedHash?: string | null;
  sourceLinks?: NoteSourceLink[];
  createdAt: string;
  updatedAt: string;
}

export interface NoteTask {
  id: string;
  noteId: string | null;
  noteTitle?: string | null;
  title: string;
  isCompleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LibraryGroup {
  id: string;
  name: string;
  description: string;
  geminiStoreName: string | null;
  documentCount?: number;
  readyCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface LibraryDocument {
  id: string;
  groupId: string;
  groupName?: string;
  title: string;
  originalFilename: string;
  mimeType: string;
  fileSize: number;
  localPath: string;
  contentHash: string;
  geminiDocName: string | null;
  indexingStatus: IndexingStatus;
  errorMessage: string | null;
  isActiveForAi: boolean;
  sourceType: DocumentSourceType;
  sourceNoteId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Citation {
  index: number;
  title: string;
  excerpt: string;
  url?: string | null;
  sourceKind?: 'document' | 'note' | 'web';
  documentId?: string | null;
  fileSearchStore?: string | null;
  pageNumber?: number | null;
}

export interface ChatSession {
  id: string;
  title: string;
  mode: AgentMode;
  strictMode: boolean;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
}

export interface ChatMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  mode: AgentMode;
  citations: Citation[];
  scopedDocIds: string[];
  linkedNoteIds?: string[];
  createdAt: string;
}

export interface CustomLabels {
  appTitle: string;
  dashboardTitle: string;
  dashboardHeroTitle: string;
  notesAllTitle: string;
  notesPinnedTitle: string;
  notesFavoriteTitle: string;
  notesArchivedTitle: string;
  notesTrashedTitle: string;
  libraryTitle: string;
  assistantTitle: string;
  noteAiToolsTitle: string;
  noteAiToolsButton: string;
  settingsTitle: string;
  categoriesTitle: string;
}

export type HoverHighlightStyle = 'both' | 'border' | 'fill';
export type FontCrispness = 'bold' | 'standard';

export interface ThemeColors {
  primaryColor?: string;
  buttonColor?: string;
  sidebarColor?: string;
  bgColor?: string;
  activeItemColor?: string;
}

export interface AppSettings {
  theme: ThemeMode;
  defaultAgentMode: AgentMode;
  strictSourceMode: boolean;
  autoSyncLinkedNotes: boolean;
  hoverColor?: string;
  activeColor?: string;
  hoverStyle?: HoverHighlightStyle;
  fontCrispness?: FontCrispness;
  themeColors?: ThemeColors;
  customLabels?: Partial<CustomLabels>;
}

export interface DashboardSummary {
  totalNotes: number;
  pinnedNotes: number;
  favoriteNotes: number;
  archivedNotes: number;
  trashedNotes: number;
  pendingTasks: number;
  totalFolders: number;
  totalGroups: number;
  totalDocuments: number;
  readyDocuments: number;
  indexingDocuments: number;
  errorDocuments: number;
  activeDocumentsForAi: number;
  totalChatSessions: number;
  recentNotes: Note[];
  recentDocuments: LibraryDocument[];
  recentSessions: ChatSession[];
  recentTasks: NoteTask[];
}

export interface SyncTombstones {
  notes: Record<string, string>;
  folders: Record<string, string>;
  tasks: Record<string, string>;
  sessions: Record<string, string>;
  webShares?: Record<string, string>;
  shares?: Record<string, string>;
}

export interface SyncWebShareRecord {
  id: string;
  token: string;
  label: string;
  passcodeHash: string | null;
  expiresAt: string | null;
  isRevoked: boolean;
  visitCount: number;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SyncNoteShareRecord {
  id: string;
  token: string;
  label: string;
  noteIds: string[];
  passcodeHash: string | null;
  expiresAt: string | null;
  isRevoked: boolean;
  viewCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceSyncSnapshot {
  version: number;
  updatedAt: string;
  settings: AppSettings;
  folders: Folder[];
  notes: Note[];
  tasks: NoteTask[];
  chatSessions: ChatSession[];
  chatMessages: ChatMessage[];
  webShares?: SyncWebShareRecord[];
  noteShares?: SyncNoteShareRecord[];
  tombstones: SyncTombstones;
}

export interface ShareLink {
  id: string;
  token: string;
  label: string;
  noteIds: string[];
  noteTitles: string[];
  hasPasscode: boolean;
  expiresAt: string | null;
  isRevoked: boolean;
  viewCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SharedNoteItem {
  title: string;
  folderName: string | null;
  tags: string[];
  contentHtml: string;
  contentText: string;
  updatedAt: string;
}

export interface PublicSharePayload {
  label: string;
  createdAt: string;
  expiresAt: string | null;
  viewCount: number;
  notes: SharedNoteItem[];
}

export type PublicShareLookupResult =
  | {
      status: 'ok';
      share: PublicSharePayload;
    }
  | {
      status: 'passcode_required';
      label: string;
      noteCount: number;
      expiresAt: string | null;
    };

export interface WebShareLink {
  id: string;
  token: string;
  label: string;
  hasPasscode: boolean;
  expiresAt: string | null;
  isRevoked: boolean;
  visitCount: number;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type WebAccessLookupResult =
  | {
      status: 'ok';
      label: string;
      expiresAt: string | null;
      visitCount: number;
    }
  | {
      status: 'passcode_required';
      label: string;
      expiresAt: string | null;
    };
