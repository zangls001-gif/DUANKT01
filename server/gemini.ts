import fs from 'node:fs';
import path from 'node:path';
import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type Content,
  type GenerateContentResponse,
  type Tool,
} from '@google/genai';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import {
  getDocumentById,
  getLibraryGroupById,
  updateDocumentIndexing,
  updateLibraryGroupStoreName,
} from './db.ts';
import type {
  AgentMode,
  Citation,
  LibraryDocument,
  Note,
  ReasoningProfile,
} from '../src/types/hub.ts';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY chưa được cấu hình trong tệp .env.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function testGeminiConnection(apiKey: string): Promise<{ ok: boolean; error?: string }> {
  const clean = apiKey.trim();
  if (!clean || clean === 'MY_GEMINI_API_KEY') {
    return { ok: false, error: 'Khóa API Gemini không hợp lệ.' };
  }
  try {
    const client = new GoogleGenAI({ apiKey: clean });
    await client.models.list({ config: { pageSize: 1 } });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: formatGeminiError(err) };
  }
}

function extractRawErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

function unwrapNestedJsonMessage(raw: string): string {
  let current = raw.trim();
  for (let depth = 0; depth < 3; depth++) {
    if (!current.startsWith('{')) break;
    try {
      const parsed = JSON.parse(current) as { error?: { message?: string }; message?: string };
      const next = parsed?.error?.message ?? parsed?.message;
      if (typeof next === 'string' && next.trim()) {
        current = next.trim();
      } else {
        break;
      }
    } catch {
      break;
    }
  }
  return current;
}

function isQuotaOrRateLimitError(err: unknown): boolean {
  const msg = extractRawErrorMessage(err);
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('Too Many Requests') ||
    msg.toLowerCase().includes('quota')
  );
}

function isTokenOrPayloadError(err: unknown): boolean {
  const msg = extractRawErrorMessage(err).toLowerCase();
  return (
    msg.includes('token') ||
    msg.includes('too large') ||
    msg.includes('payload') ||
    msg.includes('exceeds the maximum') ||
    msg.includes('context length') ||
    msg.includes('413')
  );
}

export function formatGeminiError(err: unknown): string {
  const raw = extractRawErrorMessage(err);
  const clean = unwrapNestedJsonMessage(raw);
  if (isQuotaOrRateLimitError(err)) {
    return clean || 'Gemini AI đang tạm chạm giới hạn lượt gọi (429 / Quota).';
  }
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return clean || raw;
  }
  if (raw.includes('NOT_FOUND') || raw.includes('404')) {
    return clean || raw;
  }
  if (isTokenOrPayloadError(err)) {
    return clean || raw;
  }
  if (clean.includes('mime_type') || clean.includes('Unsupported MIME')) {
    return clean || raw;
  }
  return clean || raw || 'Đã xảy ra lỗi khi kết nối Gemini AI.';
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2, baseDelayMs = 600): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = extractRawErrorMessage(err);
      // Do NOT retry 429/quota in a loop (fallback handlers handle 429 without burning quota)
      const isTransient =
        msg.includes('503') ||
        msg.includes('500') ||
        msg.includes('ECONNRESET') ||
        msg.includes('ETIMEDOUT');
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      const delay = baseDelayMs * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

export function inferMimeType(filename: string, providedMime?: string): string {
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  const map: Record<string, string> = {
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    doc: 'application/msword',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    xls: 'application/vnd.ms-excel',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ppt: 'application/vnd.ms-powerpoint',
    odt: 'application/vnd.oasis.opendocument.text',
    ods: 'application/vnd.oasis.opendocument.spreadsheet',
    odp: 'application/vnd.oasis.opendocument.presentation',
    rtf: 'text/rtf',
    txt: 'text/plain',
    md: 'text/markdown',
    markdown: 'text/markdown',
    csv: 'text/csv',
    json: 'application/json',
    html: 'text/html',
    htm: 'text/html',
    xml: 'text/xml',
    ts: 'text/plain',
    tsx: 'text/plain',
    js: 'text/plain',
    py: 'text/plain',
    yaml: 'text/plain',
    yml: 'text/plain',
    sql: 'text/plain',
    log: 'text/plain',
  };
  if (map[ext]) return map[ext];
  if (providedMime && providedMime !== 'application/octet-stream') return providedMime;
  return 'text/plain';
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)));
}

function extractReadableTextFromLegacyBinary(buffer: Buffer): string {
  const utf8Matches = buffer.toString('utf8').match(/[\p{L}\p{N}\s.,;:!?()[\]"'/-]{6,}/gu) ?? [];
  const utf16Matches =
    buffer.toString('utf16le').match(/[\p{L}\p{N}\s.,;:!?()[\]"'/-]{6,}/gu) ?? [];
  const combined = [...utf8Matches, ...utf16Matches]
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 6 && !/^[\x00-\x1F]+$/.test(s));
  return Array.from(new Set(combined)).join('\n');
}

async function extractTextForFileSearch(
  localPath: string,
  originalFilename: string,
  title: string,
): Promise<string | null> {
  const ext = path.extname(originalFilename).toLowerCase();

  try {
    if (ext === '.docx') {
      const res = await mammoth.extractRawText({ path: localPath });
      const clean = res.value?.trim();
      return clean ? `# ${title}\n\n${clean}` : null;
    }

    if (ext === '.xlsx' || ext === '.xls' || ext === '.ods') {
      const workbook = XLSX.readFile(localPath);
      const sections: string[] = [];
      for (const sheetName of workbook.SheetNames) {
        const sheet = workbook.Sheets[sheetName];
        if (!sheet) continue;
        const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false }).trim();
        if (csv) {
          sections.push(`## Sheet: ${sheetName}\n${csv}`);
        }
      }
      const joined = sections.join('\n\n').trim();
      return joined ? `# ${title}\n\n${joined}` : null;
    }

    if (ext === '.pptx' || ext === '.odp' || ext === '.odt') {
      const zip = await JSZip.loadAsync(fs.readFileSync(localPath));
      if (ext === '.pptx') {
        const slideNames = Object.keys(zip.files)
          .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
          .sort((a, b) => {
            const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
            const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
            return na - nb;
          });
        const slides: string[] = [];
        for (let i = 0; i < slideNames.length; i++) {
          const xml = await zip.files[slideNames[i]].async('string');
          const matches = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)).map((m) =>
            decodeXmlEntities(m[1]).trim(),
          );
          const slideText = matches.filter(Boolean).join(' ');
          if (slideText) slides.push(`## Slide ${i + 1}\n${slideText}`);
        }
        const joined = slides.join('\n\n').trim();
        return joined ? `# ${title}\n\n${joined}` : null;
      }

      const contentXml = zip.files['content.xml'];
      if (contentXml) {
        const xml = await contentXml.async('string');
        const stripped = decodeXmlEntities(
          xml
            .replace(/<\/text:p>/g, '\n')
            .replace(/<\/text:h>/g, '\n')
            .replace(/<[^>]+>/g, ' '),
        )
          .replace(/[ \t]+/g, ' ')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
        return stripped ? `# ${title}\n\n${stripped}` : null;
      }
    }

    if (ext === '.rtf') {
      const raw = fs.readFileSync(localPath, 'utf8');
      const stripped = raw
        .replace(/\\par[d]?/g, '\n')
        .replace(/\{\*?\\[^{}]+\}|[{}]|\\[a-z]+\d*\s?/gi, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      return stripped ? `# ${title}\n\n${stripped}` : null;
    }

    if (ext === '.doc' || ext === '.ppt') {
      const text = extractReadableTextFromLegacyBinary(fs.readFileSync(localPath));
      return text.length >= 20 ? `# ${title}\n\n${text}` : null;
    }
  } catch (err) {
    console.warn(`Text extraction warning for ${originalFilename}:`, err);
  }
  return null;
}

const DIRECT_FILE_SEARCH_MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/plain',
  '.markdown': 'text/plain',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.xml': 'text/xml',
  '.ts': 'text/plain',
  '.tsx': 'text/plain',
  '.js': 'text/plain',
  '.py': 'text/plain',
  '.yaml': 'text/plain',
  '.yml': 'text/plain',
  '.sql': 'text/plain',
  '.log': 'text/plain',
};

export async function ensureFileSearchStore(groupId: string): Promise<string> {
  const group = getLibraryGroupById(groupId);
  if (!group) {
    throw new Error(`Không tìm thấy nhóm thư viện: ${groupId}`);
  }
  if (group.geminiStoreName) {
    return group.geminiStoreName;
  }

  const ai = getAiClient();
  const store = await withRetry(() =>
    ai.fileSearchStores.create({
      config: {
        displayName: group.name,
      },
    }),
  );

  if (!store.name) {
    throw new Error('Không nhận được tên Store từ Gemini File Search.');
  }

  updateLibraryGroupStoreName(groupId, store.name);
  return store.name;
}

const activeIndexingTasks = new Set<string>();

export function triggerDocumentIndexing(docId: string): void {
  if (activeIndexingTasks.has(docId)) return;
  activeIndexingTasks.add(docId);

  void indexDocumentInGemini(docId).finally(() => {
    activeIndexingTasks.delete(docId);
  });
}

export async function indexDocumentInGemini(docId: string): Promise<void> {
  const doc = getDocumentById(docId);
  if (!doc) return;

  let tempExtractedPath: string | null = null;

  try {
    updateDocumentIndexing(docId, {
      indexingStatus: 'indexing',
      errorMessage: null,
    });

    const storeName = await ensureFileSearchStore(doc.groupId);
    const ai = getAiClient();

    const ext = path.extname(doc.originalFilename).toLowerCase();
    let uploadFilePath = doc.localPath;
    let uploadMimeType: string | undefined = DIRECT_FILE_SEARCH_MIME_BY_EXT[ext];

    if (!uploadMimeType) {
      const extractedText = await extractTextForFileSearch(
        doc.localPath,
        doc.originalFilename,
        doc.title,
      );
      if (extractedText) {
        tempExtractedPath = `${doc.localPath}.extracted.txt`;
        fs.writeFileSync(tempExtractedPath, extractedText, 'utf8');
        uploadFilePath = tempExtractedPath;
        uploadMimeType = 'text/plain';
      } else {
        // Fallback: omit mimeType so Gemini API auto-detects instead of rejecting long Office MIME strings
        uploadMimeType = undefined;
      }
    }

    let operation = await withRetry(() =>
      ai.fileSearchStores.uploadToFileSearchStore({
        fileSearchStoreName: storeName,
        file: uploadFilePath,
        config: {
          ...(uploadMimeType ? { mimeType: uploadMimeType } : {}),
          displayName: doc.title,
          customMetadata: [
            { key: 'doc_id', stringValue: doc.id },
            { key: 'group_id', stringValue: doc.groupId },
            { key: 'source_type', stringValue: doc.sourceType },
          ],
        },
      }),
    );

    const maxPolls = 90;
    let pollCount = 0;
    while (!operation.done && pollCount < maxPolls) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      operation = await withRetry(() => ai.operations.get({ operation }));
      pollCount++;
    }

    if (!operation.done) {
      updateDocumentIndexing(docId, {
        indexingStatus: 'error',
        errorMessage: 'Quá thời gian chờ lập chỉ mục trên Gemini File Search.',
      });
      return;
    }

    if (operation.error) {
      const rawErr =
        typeof operation.error.message === 'string'
          ? operation.error.message
          : JSON.stringify(operation.error);
      updateDocumentIndexing(docId, {
        indexingStatus: 'error',
        errorMessage: formatGeminiError(rawErr),
      });
      return;
    }

    const geminiDocName = operation.response?.documentName ?? null;
    updateDocumentIndexing(docId, {
      indexingStatus: 'ready',
      geminiDocName,
      errorMessage: null,
    });
  } catch (err) {
    updateDocumentIndexing(docId, {
      indexingStatus: 'error',
      errorMessage: formatGeminiError(err),
    });
  } finally {
    if (tempExtractedPath && fs.existsSync(tempExtractedPath)) {
      try {
        fs.unlinkSync(tempExtractedPath);
      } catch {
        // ignore cleanup error
      }
    }
  }
}

export async function deleteGeminiDocument(geminiDocName: string | null): Promise<void> {
  if (!geminiDocName) return;
  try {
    const ai = getAiClient();
    await withRetry(() =>
      ai.fileSearchStores.documents.delete({
        name: geminiDocName,
        config: { force: true },
      }),
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes('404') && !msg.includes('NOT_FOUND')) {
      throw err;
    }
  }
}

export async function deleteGeminiStore(storeName: string | null): Promise<void> {
  if (!storeName) return;
  try {
    const ai = getAiClient();
    await withRetry(() =>
      ai.fileSearchStores.delete({
        name: storeName,
        config: { force: true },
      }),
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes('404') && !msg.includes('NOT_FOUND')) {
      throw err;
    }
  }
}

function resolveThinkingLevel(profile?: ReasoningProfile): ThinkingLevel {
  if (profile === 'fast') return ThinkingLevel.LOW;
  if (profile === 'deep') return ThinkingLevel.XHIGH;
  return ThinkingLevel.MEDIUM;
}

function buildSystemInstruction(
  mode: AgentMode,
  linkedNotes: Note[],
  hasLibraryDocs: boolean,
  hasWebSearch: boolean,
  strictMode: boolean,
): string {
  const modeGuidance: Record<AgentMode, string> = {
    qa: 'Chế độ Hỏi đáp: Trả lời trực diện, đúng trọng tâm ngay từ câu đầu tiên, sau đó nêu ngắn gọn các ý hỗ trợ quan trọng nhất.',
    explain:
      'Chế độ Giải thích: Diễn giải từng bước từ bản chất đến chi tiết, dùng ngôn ngữ dễ hiểu kèm ví dụ thực tế hoặc phép ẩn dụ trực quan.',
    compare:
      'Chế độ So sánh: Luôn dùng bảng so sánh Markdown (tiêu chí, ưu điểm, nhược điểm, trường hợp nên dùng) kết hợp khuyến nghị lựa chọn cụ thể.',
    synthesize:
      'Chế độ Tổng hợp: Chắt lọc thông tin từ mọi nguồn thành cấu trúc rõ ràng: Tổng quan nhanh -> Các luận điểm cốt lõi -> Điểm cần lưu ý / Hành động tiếp theo.',
  };

  const todayStr = new Date().toLocaleDateString('vi-VN', {
    weekday: 'long',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

  let linkedNotesBlock = '';
  if (linkedNotes.length > 0) {
    const formatted = linkedNotes
      .map((n, idx) => {
        const zone = n.folderName || 'Chưa phân loại';
        const tags = n.tags.length > 0 ? n.tags.map((t) => `#${t}`).join(', ') : 'Không có';
        const body = (n.contentText || '').slice(0, 6000);
        return `--- Ghi chú liên kết ${idx + 1}: "${n.title}" (Vùng: ${zone} | Tags: ${tags}) ---\n${body}`;
      })
      .join('\n\n');
    linkedNotesBlock = `\n\nNGỮ CẢNH GHI CHÚ CÁ NHÂN ĐƯỢC LIÊN KẾT:\nNgười dùng cung cấp các ghi chú sau để làm ngữ cảnh trả lời hoặc đối chiếu:\n${formatted}\nKhi sử dụng thông tin từ ghi chú trên, hãy nêu rõ tên ghi chú (ví dụ: theo ghi chú *"Tên ghi chú"*).`;
  }

  const groundingParts: string[] = [];
  if (hasLibraryDocs) {
    groundingParts.push(
      strictMode
        ? 'Người dùng có đính kèm tài liệu Thư viện (Gemini File Search). Bắt buộc bám sát dữ kiện từ tài liệu và ghi chú liên kết; tách biệt rõ phần có nguồn trích dẫn và phần phân tích suy luận.'
        : 'Người dùng có đính kèm tài liệu Thư viện (Gemini File Search). Hãy kết hợp truy xuất tài liệu cùng ghi chú liên kết (nếu có) và ghi rõ nguồn tham chiếu.',
    );
  }
  if (hasWebSearch) {
    groundingParts.push(
      'Bạn có quyền dùng Google Search / đọc URL để kiểm chứng thông tin mới nhất và dữ kiện thực tế. Hãy tận dụng khi câu hỏi liên quan kiến thức cập nhật, số liệu hoặc sự kiện thực tế.',
    );
  }

  const groundingGuidance = groundingParts.length > 0 ? `\n${groundingParts.join('\n')}` : '';

  return `Bạn là Trợ lý AI Cá nhân cao cấp — sắc bén, đáng tin cậy và thực chiến.
Ngày hiện tại: ${todayStr}.
Luôn trả lời bằng tiếng Việt tự nhiên, mạch lạc (trừ khi người dùng chủ động yêu cầu ngôn ngữ khác).

${modeGuidance[mode]}

Tiêu chuẩn chất lượng câu trả lời:
1. Mở đầu trực diện: Đi thẳng vào câu trả lời hoặc kết luận chính ngay trong 1-2 câu đầu, không chào hỏi sáo rỗng hay lặp lại câu hỏi.
2. Cấu trúc dễ đọc lướt: Chia mục rõ ràng bằng tiêu đề nhỏ (###), gạch đầu dòng súc tích, bảng Markdown hoặc khối code có chú thích khi cần.
3. Tư duy sâu & thực tế: Đưa ra lập luận logic, ví dụ cụ thể, cảnh báo bẫy thường gặp (nếu có) và 1-2 gợi ý bước tiếp theo hữu ích khi phù hợp.
4. Trung thực tuyệt đối: Phân biệt rõ dữ kiện từ nguồn (tài liệu, ghi chú, web) với nhận định bổ sung; nếu thiếu dữ liệu thì nói thẳng thay vì suy đoán bừa.${groundingGuidance}${linkedNotesBlock}`;
}

function extractCitationsFromResponse(
  chunk: GenerateContentResponse,
  selectedDocs: LibraryDocument[],
): Citation[] {
  const candidates = chunk.candidates ?? [];
  const citations: Citation[] = [];
  const seen = new Set<string>();

  for (const cand of candidates) {
    const groundingChunks = cand.groundingMetadata?.groundingChunks ?? [];
    for (const gc of groundingChunks) {
      if (gc.retrievedContext) {
        const ctx = gc.retrievedContext;
        const title = ctx.title || 'Tài liệu Thư viện';
        const excerpt = ctx.text || '';
        const key = `doc::${title}::${excerpt.slice(0, 80)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const matchedDoc = selectedDocs.find(
          (d) =>
            d.title.toLowerCase() === title.toLowerCase() ||
            d.originalFilename.toLowerCase() === title.toLowerCase(),
        );
        citations.push({
          index: citations.length + 1,
          title,
          excerpt,
          sourceKind: 'document',
          documentId: matchedDoc?.id ?? null,
          fileSearchStore: ctx.uri ?? null,
        });
      } else if (gc.web?.uri) {
        const uri = gc.web.uri;
        const title = gc.web.title || uri;
        const key = `web::${uri}`;
        if (seen.has(key)) continue;
        seen.add(key);
        citations.push({
          index: citations.length + 1,
          title,
          excerpt: '',
          url: uri,
          sourceKind: 'web',
          documentId: null,
        });
      }
    }
  }
  return citations;
}

function compactLongText(text: string, maxChars: number): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  const headLen = Math.floor(maxChars * 0.55);
  const midLen = Math.floor(maxChars * 0.2);
  const tailLen = Math.max(200, maxChars - headLen - midLen);
  const midStart = Math.max(headLen, Math.floor((clean.length - midLen) / 2));
  return [
    clean.slice(0, headLen).trimEnd(),
    '\n[... phần giữa đã được rút gọn tự động để vừa giới hạn xử lý ...]\n',
    clean.slice(midStart, midStart + midLen).trim(),
    '\n[... phần cuối ...]\n',
    clean.slice(-tailLen).trimStart(),
  ].join('');
}

function splitTextIntoChunks(text: string, chunkChars: number, maxChunks: number): string[] {
  const clean = text.trim();
  if (clean.length <= chunkChars) return [clean];
  const chunks: string[] = [];
  const step = Math.ceil(clean.length / Math.min(maxChunks, Math.ceil(clean.length / chunkChars)));
  for (let i = 0; i < clean.length && chunks.length < maxChunks; i += step) {
    chunks.push(clean.slice(i, i + step).trim());
  }
  return chunks.filter(Boolean);
}

export async function streamKnowledgeAgent(params: {
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  userPrompt: string;
  mode: AgentMode;
  reasoningProfile?: ReasoningProfile;
  useWebSearch?: boolean;
  strictMode?: boolean;
  selectedDocs?: LibraryDocument[];
  linkedNotes?: Note[];
  onStatus?: (statusText: string) => void;
  onChunk: (textDelta: string) => void;
}): Promise<{ fullText: string; citations: Citation[] }> {
  const ai = getAiClient();
  const rawLinkedNotes = params.linkedNotes ?? [];
  const selectedDocs = params.selectedDocs ?? [];

  const isVeryLongPrompt = params.userPrompt.length > 8000;
  const effectivePrompt = compactLongText(params.userPrompt, 36000);
  const historySlice = params.history.slice(isVeryLongPrompt ? -6 : -12);
  const historyCharCap = isVeryLongPrompt ? 1400 : 3500;
  const noteCharCap = isVeryLongPrompt ? 2200 : 4500;

  const linkedNotes = rawLinkedNotes.map((n) => ({
    ...n,
    contentText: compactLongText(n.contentText || '', noteCharCap),
  }));

  const storeNames = Array.from(
    new Set(
      selectedDocs
        .map((d) => getLibraryGroupById(d.groupId)?.geminiStoreName)
        .filter((name): name is string => Boolean(name)),
    ),
  );

  const hasFileSearch = storeNames.length > 0 && selectedDocs.length > 0;
  const hasUrlsInPrompt = !isVeryLongPrompt && /https?:\/\/[^\s]+/i.test(effectivePrompt);
  const enableWebSearch = !hasFileSearch && Boolean(params.useWebSearch);
  const enableUrlContext = !hasFileSearch && hasUrlsInPrompt;

  const tools: Tool[] = [];
  if (hasFileSearch) {
    tools.push({
      fileSearch: {
        fileSearchStoreNames: storeNames,
        metadataFilter: selectedDocs.map((d) => `doc_id = "${d.id}"`).join(' OR '),
      },
    });
  } else {
    if (enableWebSearch) {
      tools.push({ googleSearch: {} });
    }
    if (enableUrlContext) {
      tools.push({ urlContext: {} });
    }
  }

  const buildContents = (promptCap: number, histCap: number): Content[] => [
    ...historySlice.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: compactLongText(m.content, histCap) }],
    })),
    {
      role: 'user',
      parts: [{ text: compactLongText(effectivePrompt, promptCap) }],
    },
  ];

  const thinkingLevel = resolveThinkingLevel(params.reasoningProfile);
  const preferLitePrimary = params.reasoningProfile === 'fast';

  let fullText = '';
  const allCitations: Citation[] = [];
  const citationKeys = new Set<string>();

  const runStreamAttempt = async (
    model: 'gemini-3.8-flash' | 'gemini-3.5-flash-lite',
    activeTools: Tool[],
    useThinking: boolean,
    promptCap = 36000,
    histCap = historyCharCap,
  ): Promise<void> => {
    const stream = await withRetry(() =>
      ai.models.generateContentStream({
        model,
        contents: buildContents(promptCap, histCap),
        config: {
          systemInstruction: buildSystemInstruction(
            params.mode,
            linkedNotes,
            hasFileSearch,
            activeTools.some((t) => 'googleSearch' in t),
            Boolean(params.strictMode),
          ),
          ...(useThinking ? { thinkingConfig: { thinkingLevel } } : {}),
          tools: activeTools.length > 0 ? activeTools : undefined,
        },
      }),
    );

    for await (const chunk of stream) {
      const c = chunk as GenerateContentResponse;
      if (c.text) {
        fullText += c.text;
        params.onChunk(c.text);
      }
      const chunkCitations = extractCitationsFromResponse(c, selectedDocs);
      for (const cit of chunkCitations) {
        const key = cit.url
          ? `web::${cit.url}`
          : `doc::${cit.title}::${cit.excerpt.slice(0, 80)}`;
        if (!citationKeys.has(key)) {
          citationKeys.add(key);
          allCitations.push({ ...cit, index: allCitations.length + 1 });
        }
      }
    }
  };

  const primaryModel: 'gemini-3.8-flash' | 'gemini-3.5-flash-lite' = preferLitePrimary
    ? 'gemini-3.5-flash-lite'
    : 'gemini-3.8-flash';
  const fallbackModel: 'gemini-3.8-flash' | 'gemini-3.5-flash-lite' =
    primaryModel === 'gemini-3.8-flash' ? 'gemini-3.5-flash-lite' : 'gemini-3.8-flash';

  try {
    await runStreamAttempt(primaryModel, tools, primaryModel === 'gemini-3.8-flash');
  } catch (primaryErr) {
    if (fullText.length > 0) {
      throw new Error(formatGeminiError(primaryErr));
    }

    const canDropWebTools = !hasFileSearch && tools.length > 0;
    const recoverable = isQuotaOrRateLimitError(primaryErr) || isTokenOrPayloadError(primaryErr);

    if (canDropWebTools) {
      params.onStatus?.('Tìm Web tạm hết hạn mức — đang chuyển sang trả lời trực tiếp bằng AI...');
      try {
        await runStreamAttempt(primaryModel, [], primaryModel === 'gemini-3.8-flash', 24000, 1200);
      } catch (noWebErr) {
        if (
          fullText.length === 0 &&
          (isQuotaOrRateLimitError(noWebErr) || isTokenOrPayloadError(noWebErr))
        ) {
          params.onStatus?.('Đang chuyển sang mô hình dự phòng tối ưu...');
          try {
            await runStreamAttempt(fallbackModel, [], fallbackModel === 'gemini-3.8-flash', 18000, 900);
          } catch (liteErr) {
            throw new Error(formatGeminiError(liteErr));
          }
        } else {
          throw new Error(formatGeminiError(noWebErr));
        }
      }
    } else if (recoverable) {
      params.onStatus?.('Đang chuyển sang mô hình dự phòng tối ưu...');
      try {
        await runStreamAttempt(
          fallbackModel,
          hasFileSearch ? tools : [],
          fallbackModel === 'gemini-3.8-flash',
          18000,
          900,
        );
      } catch (liteErr) {
        throw new Error(formatGeminiError(liteErr));
      }
    } else {
      throw new Error(formatGeminiError(primaryErr));
    }
  }

  if (linkedNotes.length > 0) {
    for (const n of linkedNotes) {
      const key = `note::${n.id}`;
      if (!citationKeys.has(key)) {
        citationKeys.add(key);
        allCitations.push({
          index: allCitations.length + 1,
          title: `Ghi chú: ${n.title || '(Không có tiêu đề)'}`,
          excerpt: (n.contentText || '').slice(0, 180),
          sourceKind: 'note',
          documentId: null,
        });
      }
    }
  }

  return {
    fullText,
    citations: allCitations,
  };
}

export type NoteAiToolAction =
  | 'semantic_search'
  | 'summarize'
  | 'smart_title'
  | 'smart_categorize'
  | 'extract_tasks';

export type NoteAiToolResult =
  | { action: 'semantic_search'; matches: Array<{ noteId: string; reason: string }> }
  | { action: 'summarize'; summary: string }
  | { action: 'smart_title'; titles: string[] }
  | { action: 'smart_categorize'; category: string; tags: string[] }
  | { action: 'extract_tasks'; tasks: string[] };

async function generateNoteToolContent(
  ai: GoogleGenAI,
  contents: string,
  config?: {
    responseMimeType?: string;
    responseSchema?: unknown;
  },
): Promise<GenerateContentResponse> {
  // Use gemini-3.5-flash-lite first (fast, higher free-tier RPD limit) and fall back to gemini-3.8-flash
  try {
    return await withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents,
        config: config ? { ...config } : undefined,
      }),
    );
  } catch (err) {
    if (isQuotaOrRateLimitError(err) || isTokenOrPayloadError(err)) {
      return await withRetry(() =>
        ai.models.generateContent({
          model: 'gemini-3.8-flash',
          contents: compactLongText(contents, 14000),
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            ...(config ?? {}),
          },
        }),
      );
    }
    throw err;
  }
}

export async function runNoteAiTool(params: {
  action: NoteAiToolAction;
  note?: Note | null;
  allNotes?: Note[];
  availableCategories?: string[];
  query?: string;
}): Promise<NoteAiToolResult> {
  const ai = getAiClient();

  if (params.action === 'semantic_search') {
    const query = compactLongText((params.query || '').trim(), 600);
    const notes = params.allNotes ?? [];
    if (!query || notes.length === 0) {
      return { action: 'semantic_search', matches: [] };
    }

    const catalog = notes
      .slice(0, 60)
      .map(
        (n) =>
          `ID: ${n.id}\nTiêu đề: ${n.title || '(Không có tiêu đề)'}\nVùng: ${n.folderName || 'Chưa phân loại'}\nTags: ${n.tags.join(', ')}\nNội dung: ${n.contentText.slice(0, 260)}`,
      )
      .join('\n---\n');

    const response = await generateNoteToolContent(
      ai,
      `Truy vấn tìm kiếm theo ý nghĩa: "${query}"\n\nDanh sách ghi chú:\n${catalog}\n\nHãy chọn các ghi chú liên quan nhất về mặt ngữ nghĩa (tối đa 10) và giải thích ngắn gọn bằng tiếng Việt lý do phù hợp.`,
      {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            matches: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  noteId: { type: Type.STRING },
                  reason: { type: Type.STRING },
                },
                required: ['noteId', 'reason'],
              },
            },
          },
          required: ['matches'],
        },
      },
    );

    const parsed = JSON.parse(response.text || '{"matches":[]}') as {
      matches?: Array<{ noteId: string; reason: string }>;
    };
    const validIds = new Set(notes.map((n) => n.id));
    return {
      action: 'semantic_search',
      matches: (parsed.matches ?? []).filter((m) => validIds.has(m.noteId)),
    };
  }

  const note = params.note;
  if (!note) {
    throw new Error('Vui lòng chọn một ghi chú trước khi chạy công cụ AI.');
  }

  const rawBody = (note.contentText || '').trim();
  const compactBody = compactLongText(rawBody || '(Ghi chú trống)', 14000);
  const noteContext = `Tiêu đề hiện tại: ${note.title || '(Không có tiêu đề)'}\nVùng hiện tại: ${note.folderName || 'Chưa phân loại'}\nTags hiện tại: ${note.tags.join(', ') || 'Chưa có'}\n\nNội dung ghi chú:\n${compactBody}`;

  if (params.action === 'summarize') {
    if (rawBody.length > 18000) {
      const chunks = splitTextIntoChunks(rawBody, 12000, 3);
      try {
        const partSummaries: string[] = [];
        for (let i = 0; i < chunks.length; i++) {
          const partRes = await generateNoteToolContent(
            ai,
            `Tóm tắt ngắn gọn các luận điểm chính của phần ${i + 1}/${chunks.length} trong ghi chú "${note.title || 'Không tiêu đề'}" bằng tiếng Việt:\n\n${chunks[i]}`,
          );
          if (partRes.text?.trim()) {
            partSummaries.push(`### Phần ${i + 1}\n${partRes.text.trim()}`);
          }
        }
        if (partSummaries.length > 0) {
          const mergedRes = await generateNoteToolContent(
            ai,
            `Hãy tổng hợp các phần tóm tắt dưới đây thành một bản tóm tắt hoàn chỉnh, sắc nét bằng tiếng Việt theo cấu trúc:\n- **Tóm tắt tổng quan** (1-2 câu trọng tâm)\n- **Các ý chính nổi bật** (gạch đầu dòng súc tích)\n- **Điểm cần hành động** (nếu có)\n\n${partSummaries.join('\n\n')}`,
          );
          return {
            action: 'summarize',
            summary: (mergedRes.text || partSummaries.join('\n\n')).trim(),
          };
        }
      } catch {
        // Fall through to single-shot compacted summary if chunking hits rate limit
      }
    }

    const response = await generateNoteToolContent(
      ai,
      `Hãy tóm tắt ngắn gọn, sắc nét nội dung ghi chú dưới đây bằng tiếng Việt theo cấu trúc:\n- **Tóm tắt tổng quan** (1-2 câu trọng tâm)\n- **Các ý chính nổi bật** (gạch đầu dòng súc tích)\n- **Điểm cần hành động** (nếu có trong ghi chú)\n\n${noteContext}`,
    );
    return {
      action: 'summarize',
      summary: (response.text || '').trim(),
    };
  }

  if (params.action === 'smart_title') {
    const response = await generateNoteToolContent(
      ai,
      `Dựa trên nội dung ghi chú sau, hãy đề xuất đúng 3 phương án tiêu đề tiếng Việt ngắn gọn, rõ ràng và sát nội dung nhất:\n\n${noteContext}`,
      {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            titles: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: ['titles'],
        },
      },
    );
    const parsed = JSON.parse(response.text || '{"titles":[]}') as { titles?: string[] };
    return {
      action: 'smart_title',
      titles: (parsed.titles ?? []).slice(0, 3),
    };
  }

  if (params.action === 'smart_categorize') {
    const categoriesList =
      (params.availableCategories ?? []).join(', ') ||
      'Công việc, Cá nhân, Học tập, Ý tưởng, Dự án';
    const response = await generateNoteToolContent(
      ai,
      `Phân tích ghi chú sau và đề xuất:\n1. Một tên danh mục/vùng phù hợp nhất (ưu tiên chọn trong danh sách có sẵn: [${categoriesList}] nếu phù hợp, hoặc đề xuất tên vùng ngắn gọn).\n2. Tối đa 5 tags tiếng Việt không dấu viết liền bằng dấu gạch ngang (ví dụ: ke-hoach, nghien-cuu, hop-tuan), không chứa ký tự #.\n\n${noteContext}`,
      {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            category: { type: Type.STRING },
            tags: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: ['category', 'tags'],
        },
      },
    );
    const parsed = JSON.parse(response.text || '{"category":"Công việc","tags":[]}') as {
      category?: string;
      tags?: string[];
    };
    return {
      action: 'smart_categorize',
      category: (parsed.category || 'Công việc').trim(),
      tags: (parsed.tags ?? [])
        .map((t) => t.trim().replace(/^#/, '').toLowerCase())
        .filter(Boolean)
        .slice(0, 5),
    };
  }

  // extract_tasks
  const response = await generateNoteToolContent(
    ai,
    `Trích xuất danh sách các đầu việc, hành động hoặc mục tiêu cụ thể cần thực hiện từ ghi chú dưới đây bằng tiếng Việt ngắn gọn, rõ ràng. Nếu không có hành động rõ ràng, gợi ý 1-3 bước hành động hợp lý dựa trên ghi chú.\n\n${noteContext}`,
    {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          tasks: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ['tasks'],
      },
    },
  );
  const parsed = JSON.parse(response.text || '{"tasks":[]}') as { tasks?: string[] };
  return {
    action: 'extract_tasks',
    tasks: (parsed.tasks ?? []).map((t) => t.trim()).filter(Boolean),
  };
}


