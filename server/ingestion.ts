import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import * as cheerio from 'cheerio';
import { createRequire } from 'module';
import type {
  DocType,
  EvidenceChunk,
  FlaggedItem,
  IngestionJob,
  SignatureStatus,
  SourcePage,
  SourceRecord,
  SourceVersion,
} from '../src/types/caseleaf.ts';
import { newId, readDb, readPrivateBinaryFile, saveDb } from './store.ts';
import {
  generateTextEmbedding,
  isGeminiConfigured,
  ocrPageWithGeminiVision,
  transcribeMediaWithGemini,
} from './gemini.ts';
import { safeFetchPublicText } from './security.ts';

const WATERMARK_PATTERNS = [
  /\bconfidential\s*[-/]?\s*(draft|copy|internal)?\b/gi,
  /\bdraft\s+for\s+discussion\s+only\b/gi,
  /\bscanned\s+(by|with)\s+(camscanner|adobe\s+scan|tapscanner)[^\n]*/gi,
  /\bpage\s+\d+\s+of\s+\d+\b/gi,
  /\*{3,}|_{4,}|={4,}/g,
];

const PROVISO_REGEX = /\b(provided\s+that|provided\s+further|subject\s+to|except\s+(where|as|that)|notwithstanding|unless|save\s+and\s+except)\b/i;
const NEGATION_REGEX = /\b(shall\s+not|must\s+not|not\s+liable|no\s+obligation|neither|nor|never|excluded|waived|without\s+prejudice)\b/i;
const MISSING_PRICE_REGEX = /\b(tbd|to\s+be\s+decided|to\s+be\s+agreed|amount\s+illegible|rate\s*:\s*\[?blank\]?|price\s*:\s*[_-]{2,}|unit\s+rate\s+blank)\b/i;
const UNSIGNED_REGEX = /\b(unsigned|draft\s+addendum|signature\s*:\s*[_-]{3,}|for\s+[a-z\s]+\s*\(unsigned\)|\[pending\s+signature\]|not\s+executed)\b/i;

export function classifyDocType(title: string, text: string, mimeType: string, originKind: string): DocType {
  const combined = `${title} ${text.slice(0, 2000)}`.toLowerCase();
  if (originKind === 'web' || originKind === 'sitemap') return 'web_snapshot';
  if (mimeType.startsWith('audio/') || mimeType.startsWith('video/') || /\b(hearing transcript|cross-examination|\[00:\d{2}\])/.test(combined)) {
    return 'transcript';
  }
  if (mimeType.includes('spreadsheet') || mimeType.includes('excel') || mimeType === 'text/csv') {
    return 'spreadsheet';
  }
  if (/\b(act,?\s*\d{4}|section\s+\d+|article\s+\d+|indian contract act|arbitration and conciliation act|bharatiya|constitution of india)\b/.test(combined) && /\b(statute|enactment|legislation|bare act)\b/.test(combined)) {
    return 'legislation';
  }
  if (/\b(hon'ble|supreme court|high court|vs\.|v\.\s|judgment|order dated|coram|appellant|respondent|writ petition|citation:\s*\d{4})\b/.test(combined)) {
    return 'judgment';
  }
  if (/\b(agreement|memorandum of understanding|mou|lease deed|addendum|master supply|non-disclosure|indemnity|clauses?|whereas)\b/.test(combined)) {
    return 'agreement';
  }
  return 'case_record';
}

export function detectSignatureStatus(text: string): SignatureStatus {
  const lower = text.toLowerCase();
  if (UNSIGNED_REGEX.test(lower) || /_{5,}\s*\n\s*(authorised|authorized)\s+signatory/i.test(text)) {
    return 'unsigned';
  }
  if (/\b(signed\s+and\s+delivered|digitally\s+signed\s+by|duly\s+executed\s+by|\/s\/)\b/i.test(lower)) {
    return 'signed_verified';
  }
  if (/\b(signature|signatory|executed)\b/i.test(lower)) {
    return 'unclear';
  }
  return 'not_applicable';
}

export function cleanExtractedPageText(
  rawText: string,
  repeatedHeaders: Set<string>
): { cleanedText: string; suppressedItems: string[]; flaggedItems: FlaggedItem[] } {
  const suppressedItems: string[] = [];
  const flaggedItems: FlaggedItem[] = [];
  const lines = rawText.split(/\r?\n/);
  const kept: string[] = [];

  for (const originalLine of lines) {
    let line = originalLine.trim();
    if (!line) {
      kept.push('');
      continue;
    }

    const norm = line.toLowerCase().replace(/\s+/g, ' ');
    if (repeatedHeaders.has(norm) && norm.length < 110) {
      suppressedItems.push(`Repeated header/footer: "${line.slice(0, 80)}"`);
      continue;
    }

    let suppressedWatermark = false;
    for (const pat of WATERMARK_PATTERNS) {
      if (pat.test(line)) {
        const matches = line.match(pat) || [];
        for (const m of matches) {
          if (m.trim().length >= 3) suppressedItems.push(`Watermark/noise: "${m.trim().slice(0, 60)}"`);
        }
        line = line.replace(pat, ' ').replace(/\s+/g, ' ').trim();
        suppressedWatermark = true;
      }
      pat.lastIndex = 0;
    }

    if (!line || (suppressedWatermark && line.length < 4)) continue;

    // Suppress broken single-character OCR garbage lines
    const alphaNum = (line.match(/[a-zA-Z0-9\u0900-\u097F]/g) || []).length;
    if (line.length > 5 && alphaNum / line.length < 0.35) {
      suppressedItems.push(`Garbled OCR fragment: "${line.slice(0, 50)}"`);
      continue;
    }

    kept.push(line);
  }

  const cleanedText = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();

  // Flag missing prices, uncertain amounts/names, and unsigned signature blocks
  if (MISSING_PRICE_REGEX.test(cleanedText)) {
    const match = cleanedText.match(MISSING_PRICE_REGEX);
    flaggedItems.push({
      kind: 'missing_price',
      text: match?.[0] || 'Missing price',
      note: 'Price or unit rate appears blank/TBD. Caseleaf will never guess missing figures.',
    });
  }
  const uncertainAmount = cleanedText.match(/\[\s*(?:illegible|unclear|blurred|\?{2,})[^\]]*\]/gi);
  if (uncertainAmount) {
    for (const u of uncertainAmount.slice(0, 4)) {
      flaggedItems.push({
        kind: 'uncertain_amount',
        text: u,
        note: 'Unclear scanned amount or name flagged for manual review before relying on it.',
      });
    }
  }
  if (UNSIGNED_REGEX.test(rawText) || /_{5,}\s*\n\s*(authorised|authorized)\s+signatory/i.test(rawText)) {
    flaggedItems.push({
      kind: 'unsigned_block',
      text: 'Signature block',
      note: 'Document appears unsigned or contains a blank signature line. Do not assume execution.',
    });
  }

  return {
    cleanedText,
    suppressedItems: Array.from(new Set(suppressedItems)).slice(0, 16),
    flaggedItems,
  };
}

function findRepeatedHeaders(pageRawTexts: string[]): Set<string> {
  if (pageRawTexts.length < 2) return new Set();
  const counts = new Map<string, number>();
  for (const raw of pageRawTexts) {
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim().toLowerCase().replace(/\s+/g, ' '))
      .filter((l) => l.length > 4 && l.length < 110);
    const edgeLines = new Set([...lines.slice(0, 2), ...lines.slice(-2)]);
    for (const l of edgeLines) {
      counts.set(l, (counts.get(l) || 0) + 1);
    }
  }
  const repeated = new Set<string>();
  const threshold = Math.max(2, Math.ceil(pageRawTexts.length * 0.6));
  for (const [line, count] of counts.entries()) {
    if (count >= threshold) repeated.add(line);
  }
  return repeated;
}

function scorePageQuality(rawText: string): number {
  const trimmed = rawText.trim();
  if (!trimmed) return 0.1;
  if (trimmed.length < 40) return 0.25;
  const weirdChars = (trimmed.match(/[\uFFFD\x00-\x08\x0B\x0C\x0E-\x1F]/g) || []).length;
  const penalty = Math.min(0.6, weirdChars / Math.max(10, trimmed.length) * 5);
  return Math.max(0.1, Math.min(1, 1 - penalty));
}

export function chunkLegalPages(
  source: SourceRecord,
  pages: SourcePage[]
): EvidenceChunk[] {
  const chunks: EvidenceChunk[] = [];
  let chunkIndex = 0;

  for (const page of pages) {
    const text = page.cleanedText || '';
    if (!text.trim()) continue;

    // Split on legal clauses, sections, or double newlines while keeping provisos attached!
    const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    let buffer = '';
    let charStart = 0;
    let currentClause = '';

    const flush = (endOffset: number) => {
      if (!buffer.trim()) return;
      const chunkText = buffer.trim();
      chunks.push({
        id: newId(),
        caseId: source.caseId,
        sourceId: source.id,
        sourceTitle: source.title,
        versionNumber: source.currentVersion,
        pageNumber: page.pageNumber,
        chunkIndex: chunkIndex++,
        clauseLabel: currentClause,
        docType: source.docType,
        jurisdiction: source.jurisdiction,
        docDate: source.docDate,
        cleanedText: chunkText,
        rawText: page.rawText.slice(0, 1200),
        charStart,
        charEnd: endOffset,
        timestampStartSec: page.timestampStartSec,
        timestampEndSec: page.timestampEndSec,
        hasProvisoOrException: PROVISO_REGEX.test(chunkText),
        hasNegation: NEGATION_REGEX.test(chunkText),
        uncertainFlags: page.flaggedItems.filter((f) =>
          chunkText.toLowerCase().includes(f.text.toLowerCase()) ||
          f.kind === 'unsigned_block' ||
          f.kind === 'missing_price'
        ),
      });
      buffer = '';
    };

    let runningOffset = 0;
    for (const para of paragraphs) {
      const clauseMatch = para.match(/^(Clause\s+\d+(?:\.\d+)*|Section\s+\d+[A-Z]?|Article\s+\d+|\d+\.\d+\s+[A-Z][^\n:]{2,40}|ITEM\s+\d+|Addendum\s+\d+)/i);
      const isProvisoContinuation = PROVISO_REGEX.test(para.slice(0, 60));

      if (buffer && !isProvisoContinuation && buffer.length + para.length > 1100) {
        flush(runningOffset);
        charStart = runningOffset;
      }
      if (clauseMatch && !buffer) {
        currentClause = clauseMatch[0].slice(0, 50);
      } else if (clauseMatch && !isProvisoContinuation && buffer.length > 350) {
        flush(runningOffset);
        charStart = runningOffset;
        currentClause = clauseMatch[0].slice(0, 50);
      }

      buffer = buffer ? `${buffer}\n\n${para}` : para;
      runningOffset += para.length + 2;
    }
    flush(runningOffset);
  }

  return chunks;
}

async function extractPagesFromPdfBuffer(buffer: Buffer): Promise<{ pages: string[]; pageCount: number }> {
  // Dynamically load pdfjs-dist legacy build safely for Node runtime
  try {
    const req = createRequire(import.meta.url);
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs').catch(() => req('pdfjs-dist/legacy/build/pdf.mjs'));
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      disableFontFace: true,
      verbosity: 0,
    });
    const doc = await loadingTask.promise;
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const lines: Array<{ y: number; text: string }> = [];
      let currentY: number | null = null;
      let lineBuf = '';
      for (const item of content.items as Array<{ str?: string; transform?: number[] }>) {
        const str = item.str || '';
        const y = item.transform ? Math.round(item.transform[5] / 4) : 0;
        if (currentY !== null && Math.abs(y - currentY) > 2) {
          if (lineBuf.trim()) lines.push({ y: currentY, text: lineBuf.trim() });
          lineBuf = str;
          currentY = y;
        } else {
          lineBuf += (lineBuf && str && !str.startsWith(' ') ? ' ' : '') + str;
          currentY = y;
        }
      }
      if (lineBuf.trim()) lines.push({ y: currentY || 0, text: lineBuf.trim() });
      pages.push(lines.map((l) => l.text).join('\n'));
    }
    return { pages, pageCount: doc.numPages };
  } catch {
    return { pages: [''], pageCount: 1 };
  }
}

export async function extractRawPagesFromFile(
  source: SourceRecord,
  buffer: Buffer,
  modelId: string
): Promise<{
  rawPages: Array<{
    text: string;
    method: SourcePage['ocrMethod'];
    timestampStartSec?: number;
    timestampEndSec?: number;
    geminiFlags?: FlaggedItem[];
    geminiSuppressed?: string[];
  }>;
  signatureOverride?: SignatureStatus;
}> {
  const mime = source.mimeType.toLowerCase();

  if (mime === 'application/pdf') {
    const { pages } = await extractPagesFromPdfBuffer(buffer);
    return {
      rawPages: (pages.length ? pages : ['']).map((text) => ({
        text,
        method: 'native' as const,
      })),
    };
  }

  if (mime.includes('wordprocessingml')) {
    const res = await mammoth.extractRawText({ buffer });
    return { rawPages: [{ text: res.value || '', method: 'native' }] };
  }

  if (mime.includes('spreadsheet') || mime.includes('excel') || mime === 'text/csv') {
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const rawPages = workbook.SheetNames.map((sheetName) => {
      const sheet = workbook.Sheets[sheetName];
      const csv = XLSX.utils.sheet_to_csv(sheet);
      return { text: `Sheet: ${sheetName}\n\n${csv}`, method: 'native' as const };
    });
    return { rawPages: rawPages.length ? rawPages : [{ text: '', method: 'native' }] };
  }

  if (mime.startsWith('image/')) {
    if (isGeminiConfigured()) {
      const base64 = buffer.toString('base64');
      const ocr = await ocrPageWithGeminiVision(base64, mime, 1, modelId);
      return {
        rawPages: [
          {
            text: ocr.rawText,
            method: 'gemini_vision',
            geminiFlags: ocr.flaggedItems,
            geminiSuppressed: ocr.suppressedItems,
          },
        ],
        signatureOverride: ocr.signatureStatus,
      };
    }
    return {
      rawPages: [
        {
          text: '[Scanned image uploaded while Gemini Vision OCR is unavailable. Connect GEMINI_API_KEY and click Reprocess, or paste verified transcript text in the Source Viewer.]',
          method: 'native',
          geminiFlags: [
            {
              kind: 'ocr_noise',
              text: 'Image OCR pending',
              note: 'Gemini Vision OCR is unavailable right now. Reprocess once connected or enter text manually.',
            },
          ],
        },
      ],
    };
  }

  if (mime.startsWith('audio/') || mime.startsWith('video/')) {
    if (isGeminiConfigured()) {
      const segments = await transcribeMediaWithGemini(buffer.toString('base64'), mime);
      if (segments.length > 0) {
        return {
          rawPages: segments.map((s) => ({
            text: s.text,
            method: 'transcribe' as const,
            timestampStartSec: s.startSec,
            timestampEndSec: s.endSec,
          })),
        };
      }
    }
    return {
      rawPages: [
        {
          text: '[Audio/video uploaded while transcription model is unavailable. Connect GEMINI_API_KEY and click Reprocess to transcribe with timestamps.]',
          method: 'transcribe',
          timestampStartSec: 0,
          timestampEndSec: 0,
        },
      ],
    };
  }

  // Plain text / Markdown
  return { rawPages: [{ text: buffer.toString('utf8'), method: 'native' }] };
}

export function extractTextFromHtml(html: string): { title: string; text: string } {
  const $ = cheerio.load(html);
  $('script, style, noscript, nav, footer, header, iframe, svg').remove();
  const title = $('title').first().text().trim() || $('h1').first().text().trim() || 'Web Snapshot';
  const lines: string[] = [];
  $('h1, h2, h3, h4, p, li, tr').each((_, el) => {
    const t = $(el).text().replace(/\s+/g, ' ').trim();
    if (t.length > 1) lines.push(t);
  });
  return { title, text: lines.join('\n\n') };
}

export async function runIngestionJob(jobId: string, modelId = 'gemini-helium'): Promise<void> {
  const db = readDb();
  const job = db.ingestionJobs.find((j) => j.id === jobId);
  if (!job) return;
  const source = db.sources.find((s) => s.id === job.sourceId);
  if (!source || source.status === 'deleted') {
    job.status = 'cancelled';
    job.stage = 'Source deleted';
    job.updatedAt = new Date().toISOString();
    saveDb(db);
    return;
  }

  job.status = 'running';
  job.attempts += 1;
  job.progressPct = 15;
  job.stage = 'Reading original document';
  job.updatedAt = new Date().toISOString();
  source.status = 'processing';
  source.errorMessage = undefined;
  saveDb(db);

  try {
    let rawPages: Array<{
      text: string;
      method: SourcePage['ocrMethod'];
      timestampStartSec?: number;
      timestampEndSec?: number;
      geminiFlags?: FlaggedItem[];
      geminiSuppressed?: string[];
    }> = [];
    let signatureOverride: SignatureStatus | undefined;

    if (source.originKind === 'web' && source.sourceUrl && job.jobType === 'web_refresh') {
      job.stage = 'Fetching public web page';
      job.progressPct = 30;
      saveDb(db);
      const fetched = await safeFetchPublicText(source.sourceUrl);
      const parsed = extractTextFromHtml(fetched.body);
      rawPages = [{ text: parsed.text, method: 'html_parse' }];
      source.lastFetchedAt = new Date().toISOString();
    } else if (source.hasBinaryFile) {
      const buf = readPrivateBinaryFile(source.caseId, source.id, source.currentVersion, source.fileName);
      if (!buf) {
        throw new Error('Stored file could not be read for indexing.');
      }
      const extracted = await extractRawPagesFromFile(source, buf, modelId);
      rawPages = extracted.rawPages;
      signatureOverride = extracted.signatureOverride;
    } else {
      // Paste / note / existing manual edit version
      const latestVersion = db.sourceVersions
        .filter((v) => v.sourceId === source.id)
        .sort((a, b) => b.versionNumber - a.versionNumber)[0];
      rawPages = [{ text: latestVersion?.rawText || latestVersion?.cleanedText || '', method: 'native' }];
    }

    // Re-check if source was deleted mid-job
    const freshDb = readDb();
    const freshSource = freshDb.sources.find((s) => s.id === source.id);
    const freshJob = freshDb.ingestionJobs.find((j) => j.id === jobId);
    if (!freshSource || freshSource.status === 'deleted' || !freshJob) return;

    freshJob.progressPct = 45;
    freshJob.stage = 'Checking scan quality & suppressing noise';
    freshJob.batchTotal = Math.max(1, rawPages.length);
    saveDb(freshDb);

    const repeatedHeaders = findRepeatedHeaders(rawPages.map((p) => p.text));
    const newPages: SourcePage[] = [];
    let needsOcrReview = false;

    for (let idx = 0; idx < rawPages.length; idx++) {
      const rp = rawPages[idx];
      const cleaned = cleanExtractedPageText(rp.text, repeatedHeaders);
      const qualityScore = scorePageQuality(rp.text);
      if (qualityScore < 0.35 || cleaned.flaggedItems.length > 0) {
        needsOcrReview = needsOcrReview || qualityScore < 0.35;
      }

      newPages.push({
        id: newId(),
        sourceId: freshSource.id,
        versionNumber: freshSource.currentVersion,
        pageNumber: idx + 1,
        rawText: rp.text,
        cleanedText: cleaned.cleanedText,
        ocrMethod: rp.method,
        qualityScore,
        suppressedItems: Array.from(new Set([...cleaned.suppressedItems, ...(rp.geminiSuppressed || [])])),
        flaggedItems: [...cleaned.flaggedItems, ...(rp.geminiFlags || [])],
        boxes: [],
        timestampStartSec: rp.timestampStartSec,
        timestampEndSec: rp.timestampEndSec,
      });
    }

    const fullCleaned = newPages.map((p) => p.cleanedText).join('\n\n');
    const fullRaw = newPages.map((p) => p.rawText).join('\n\n');

    freshSource.pageCount = newPages.length;
    freshSource.docType =
      freshSource.docType || classifyDocType(freshSource.title, fullCleaned, freshSource.mimeType, freshSource.originKind);
    freshSource.signatureStatus = signatureOverride || detectSignatureStatus(fullRaw);

    // Replace pages & chunks for current version
    freshDb.sourcePages = freshDb.sourcePages.filter(
      (p) => !(p.sourceId === freshSource.id && p.versionNumber === freshSource.currentVersion)
    );
    freshDb.sourcePages.push(...newPages);

    freshDb.evidenceChunks = freshDb.evidenceChunks.filter(
      (c) => !(c.sourceId === freshSource.id && c.versionNumber === freshSource.currentVersion)
    );
    const chunks = chunkLegalPages(freshSource, newPages);

    freshJob.progressPct = 70;
    freshJob.stage = `Indexing ${chunks.length} legal evidence passages`;
    saveDb(freshDb);

    // Generate embeddings in bounded batches (max 8 chunks per document in local mode to keep latency & quotas friendly)
    const maxEmbed = Math.min(chunks.length, 8);
    if (isGeminiConfigured() && maxEmbed > 0) {
      for (let i = 0; i < maxEmbed; i++) {
        const emb = await generateTextEmbedding(chunks[i].cleanedText);
        if (emb) chunks[i].embedding = emb;
      }
    }

    // Store version snapshot if refreshing or first version
    const existsVersion = freshDb.sourceVersions.some(
      (v) => v.sourceId === freshSource.id && v.versionNumber === freshSource.currentVersion
    );
    if (!existsVersion) {
      const ver: SourceVersion = {
        id: newId(),
        sourceId: freshSource.id,
        versionNumber: freshSource.currentVersion,
        cleanedText: fullCleaned,
        rawText: fullRaw,
        changeSummary: job.jobType === 'web_refresh' ? 'Refreshed web snapshot' : 'Initial indexed version',
        createdAt: new Date().toISOString(),
      };
      freshDb.sourceVersions.push(ver);
    }

    freshDb.evidenceChunks.push(...chunks);

    // Mark Ready ONLY after indexing completes
    freshSource.status = needsOcrReview ? 'ocr_review' : 'ready';
    freshSource.updatedAt = new Date().toISOString();
    freshJob.status = 'completed';
    freshJob.progressPct = 100;
    freshJob.batchCursor = freshJob.batchTotal;
    freshJob.stage = needsOcrReview ? 'Indexed — review flagged scans' : 'Ready';
    freshJob.updatedAt = new Date().toISOString();
    saveDb(freshDb);
  } catch (err) {
    const errDb = readDb();
    const s = errDb.sources.find((item) => item.id === source.id);
    const j = errDb.ingestionJobs.find((item) => item.id === jobId);
    const msg = err instanceof Error ? err.message : 'Unexpected ingestion error';
    if (j) {
      j.lastError = msg;
      j.status = j.attempts >= j.maxAttempts ? 'failed' : 'queued';
      j.stage = j.status === 'failed' ? 'Failed — retry available' : 'Queued for retry';
      j.updatedAt = new Date().toISOString();
    }
    if (s && s.status !== 'deleted') {
      s.status = 'failed';
      s.errorMessage = msg;
      s.updatedAt = new Date().toISOString();
    }
    saveDb(errDb);
  }
}

export function enqueueIngestionJob(
  caseId: string,
  sourceId: string,
  sourceTitle: string,
  jobType: IngestionJob['jobType'] = 'ingest'
): IngestionJob {
  const db = readDb();
  const job: IngestionJob = {
    id: newId(),
    caseId,
    sourceId,
    sourceTitle,
    jobType,
    status: 'queued',
    progressPct: 5,
    stage: 'Queued',
    batchCursor: 0,
    batchTotal: 1,
    attempts: 0,
    maxAttempts: 3,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  db.ingestionJobs.unshift(job);
  saveDb(db);
  return job;
}

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom ? dot / denom : 0;
}

function keywordScore(query: string, text: string): number {
  const qTokens = query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2);
  if (!qTokens.length) return 0;
  const tLower = text.toLowerCase();
  let matched = 0;
  for (const tok of qTokens) {
    if (tLower.includes(tok)) matched += 1;
  }
  return matched / qTokens.length;
}

export async function retrieveEvidenceChunks(params: {
  caseId: string;
  selectedSourceIds: string[];
  query: string;
  jurisdiction?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  broadSummary?: boolean;
}): Promise<{
  chunks: EvidenceChunk[];
  sourcesById: Map<string, SourceRecord>;
  totalPermittedChunks: number;
  usedEmbeddings: boolean;
}> {
  const db = readDb();
  const limit = params.broadSummary ? 28 : params.limit || 14;

  // HARD FILTER BEFORE RETRIEVAL: permission (caseId already checked in route), ready/ocr_review, approved, current version, selected sources, jurisdiction & dates
  const allowedSources = db.sources.filter((s) => {
    if (s.caseId !== params.caseId) return false;
    if (s.status !== 'ready' && s.status !== 'ocr_review') return false;
    if (s.approvalStatus !== 'approved') return false;
    if (params.selectedSourceIds.length > 0 && !params.selectedSourceIds.includes(s.id)) return false;
    if (params.jurisdiction && s.jurisdiction && !s.jurisdiction.toLowerCase().includes(params.jurisdiction.toLowerCase())) {
      return false;
    }
    if (params.dateFrom && s.docDate && s.docDate < params.dateFrom) return false;
    if (params.dateTo && s.docDate && s.docDate > params.dateTo) return false;
    return true;
  });

  const sourcesById = new Map(allowedSources.map((s) => [s.id, s]));

  const permittedChunks = db.evidenceChunks.filter((c) => {
    const s = sourcesById.get(c.sourceId);
    return Boolean(s && c.versionNumber === s.currentVersion);
  });

  if (permittedChunks.length === 0) {
    return { chunks: [], sourcesById, totalPermittedChunks: 0, usedEmbeddings: false };
  }

  // Broad summaries sample across every selected source so nothing is missed
  if (params.broadSummary) {
    return {
      chunks: permittedChunks.slice(0, limit),
      sourcesById,
      totalPermittedChunks: permittedChunks.length,
      usedEmbeddings: false,
    };
  }

  const queryEmbedding = await generateTextEmbedding(params.query);
  const usedEmbeddings = Boolean(queryEmbedding);

  const scored = permittedChunks.map((chunk) => {
    const kw = keywordScore(params.query, `${chunk.clauseLabel} ${chunk.cleanedText}`);
    const sem =
      queryEmbedding && chunk.embedding ? Math.max(0, cosineSimilarity(queryEmbedding, chunk.embedding)) : 0;
    // Boost provisos, negations, and uncertain/contrary flagged passages slightly so exceptions aren't missed
    const exceptionBoost = chunk.hasProvisoOrException ? 0.08 : 0;
    const conflictBoost = chunk.uncertainFlags.length > 0 ? 0.05 : 0;
    const combined = usedEmbeddings ? 0.6 * sem + 0.4 * kw + exceptionBoost + conflictBoost : kw + exceptionBoost + conflictBoost;
    return { chunk, kw, sem, combined };
  });

  scored.sort((a, b) => b.combined - a.combined);

  // IMPORTANT: Zero keyword matches alone must NEVER block Gemini!
  // Always supply top chunks across the selected sources when permitted chunks exist.
  let chosen = scored.slice(0, limit).map((s) => s.chunk);
  if (chosen.length === 0) {
    chosen = permittedChunks.slice(0, limit);
  }

  return {
    chunks: chosen,
    sourcesById,
    totalPermittedChunks: permittedChunks.length,
    usedEmbeddings,
  };
}
