export type DocType =
  | 'agreement'
  | 'legislation'
  | 'judgment'
  | 'case_record'
  | 'transcript'
  | 'web_snapshot'
  | 'spreadsheet'
  | 'note';

export type OriginKind = 'upload' | 'paste' | 'web' | 'sitemap' | 'sample';

export type SignatureStatus =
  | 'signed_verified'
  | 'unsigned'
  | 'unclear'
  | 'not_applicable'
  | 'unknown';

export type SourceStatus =
  | 'queued'
  | 'processing'
  | 'ocr_review'
  | 'ready'
  | 'failed'
  | 'deleted';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export type ResearchLanguage = 'en' | 'hi' | 'hinglish';

export type ResearchMode =
  | 'research'
  | 'agreement_review'
  | 'legal_risks'
  | 'student_explanation'
  | 'timeline'
  | 'opposing_arguments'
  | 'summary'
  | 'custom';

export type ClaimCategory =
  | 'allegation'
  | 'finding'
  | 'obligation'
  | 'optional_service'
  | 'target'
  | 'proposal'
  | 'fact'
  | 'exception';

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: 'lawyer' | 'student' | 'researcher' | 'admin';
  barOrInstitution?: string;
  createdAt: string;
}

export interface UserSettings {
  preferredModel: string;
  preferredLanguage: ResearchLanguage;
  citationStrictness: 'strict' | 'balanced';
  includeContraryEvidence: boolean;
}

export interface CaseRecord {
  id: string;
  ownerId: string;
  title: string;
  matterNumber: string;
  jurisdiction: string;
  courtOrForum: string;
  description: string;
  dateFrom?: string;
  dateTo?: string;
  isSample?: boolean;
  sourceCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CollectionRecord {
  id: string;
  caseId: string;
  name: string;
  description: string;
  createdAt: string;
}

export interface HighlightBox {
  x: number; // normalized 0..1
  y: number;
  w: number;
  h: number;
  label?: string;
}

export interface FlaggedItem {
  kind: 'uncertain_name' | 'uncertain_amount' | 'missing_price' | 'unsigned_block' | 'ocr_noise' | 'date_conflict' | 'contrary_clause';
  text: string;
  note: string;
}

export interface SourcePage {
  id: string;
  sourceId: string;
  versionNumber: number;
  pageNumber: number;
  rawText: string;
  cleanedText: string;
  ocrMethod: 'native' | 'gemini_vision' | 'manual_edit' | 'transcribe' | 'html_parse';
  qualityScore: number;
  suppressedItems: string[];
  flaggedItems: FlaggedItem[];
  boxes: HighlightBox[];
  timestampStartSec?: number;
  timestampEndSec?: number;
}

export interface SourceVersion {
  id: string;
  sourceId: string;
  versionNumber: number;
  cleanedText: string;
  rawText: string;
  changeSummary: string;
  createdAt: string;
  approvedBy?: string;
}

export interface SourceRecord {
  id: string;
  caseId: string;
  collectionId?: string | null;
  uploadedBy: string;
  title: string;
  fileName: string;
  docType: DocType;
  originKind: OriginKind;
  sourceUrl?: string;
  jurisdiction: string;
  docDate?: string;
  tags: string[];
  mimeType: string;
  fileSizeBytes: number;
  sha256Hash: string;
  duplicateOfSourceId?: string | null;
  currentVersion: number;
  pageCount: number;
  signatureStatus: SignatureStatus;
  status: SourceStatus;
  errorMessage?: string;
  approvalStatus: ApprovalStatus;
  selectedForChat: boolean;
  refreshIntervalHours?: number | null;
  lastFetchedAt?: string;
  createdAt: string;
  updatedAt: string;
  hasBinaryFile: boolean;
}

export interface EvidenceChunk {
  id: string;
  caseId: string;
  sourceId: string;
  sourceTitle: string;
  versionNumber: number;
  pageNumber: number;
  chunkIndex: number;
  clauseLabel: string;
  docType: DocType;
  jurisdiction: string;
  docDate?: string;
  cleanedText: string;
  rawText: string;
  charStart: number;
  charEnd: number;
  timestampStartSec?: number;
  timestampEndSec?: number;
  hasProvisoOrException: boolean;
  hasNegation: boolean;
  uncertainFlags: FlaggedItem[];
  embedding?: number[];
}

export interface IngestionJob {
  id: string;
  caseId: string;
  sourceId: string;
  sourceTitle: string;
  jobType: 'ingest' | 'reprocess' | 'ocr_retry' | 'web_refresh' | 'transcribe';
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  progressPct: number;
  stage: string;
  batchCursor: number;
  batchTotal: number;
  attempts: number;
  maxAttempts: number;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface VerifiedCitation {
  number: number;
  claimText: string;
  category: ClaimCategory;
  evidenceId: string;
  sourceId: string;
  sourceTitle: string;
  docType: DocType;
  versionNumber: number;
  pageNumber: number;
  clauseLabel: string;
  quote: string;
  charStart: number;
  charEnd: number;
  precisionLevel: 'exact_text' | 'page_level' | 'timestamp' | 'web_snapshot' | 'unverified';
  timestampStartSec?: number;
  timestampEndSec?: number;
  sourceUrl?: string;
  highlightBox?: HighlightBox;
  confidenceNote?: string;
  verified: boolean;
}

export interface ResearchMessage {
  id: string;
  threadId: string;
  caseId: string;
  role: 'user' | 'assistant';
  contentMarkdown: string;
  language: ResearchLanguage;
  mode: ResearchMode;
  engine: 'gemini' | 'local_search' | 'error';
  modelUsed?: string;
  citations: VerifiedCitation[];
  gaps: string[];
  contraryNotes: string[];
  suggestedQuestions: string[];
  verificationStats?: {
    totalClaims: number;
    verifiedClaims: number;
    omittedClaims: number;
    retriedOnce: boolean;
  };
  createdAt: string;
}

export interface ResearchThread {
  id: string;
  caseId: string;
  userId: string;
  title: string;
  mode: ResearchMode;
  language: ResearchLanguage;
  selectedSourceIds: string[];
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
  lastSnippet?: string;
}

export interface SavedAnswer {
  id: string;
  caseId: string;
  userId: string;
  messageId?: string;
  title: string;
  contentMarkdown: string;
  citations: VerifiedCitation[];
  tags: string[];
  createdAt: string;
}

export interface ResearchTemplate {
  id: string;
  caseId?: string | null;
  userId: string;
  name: string;
  mode: ResearchMode;
  promptBody: string;
  createdAt: string;
}

export interface ModelInfo {
  id: string;
  label: string;
  description: string;
  tier: 'standard' | 'paid';
  capabilities: string[];
}

export interface RuntimeConfig {
  mode: 'supabase' | 'local_sandbox';
  supabaseConfigured: boolean;
  supabaseUrl?: string;
  supabasePublishableKey?: string;
  geminiConfigured: boolean;
  defaultModel: string;
  missingVars: string[];
}

export interface ActiveCitationFocus {
  sourceId: string;
  pageNumber: number;
  quote?: string;
  clauseLabel?: string;
  charStart?: number;
  charEnd?: number;
  precisionLevel?: VerifiedCitation['precisionLevel'];
  timestampStartSec?: number;
  sourceUrl?: string;
  highlightBox?: HighlightBox;
}
