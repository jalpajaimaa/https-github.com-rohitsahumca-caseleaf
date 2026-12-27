import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import crypto from 'crypto';
import * as cheerio from 'cheerio';
import { z } from 'zod';
import type {
  CaseRecord,
  ResearchMessage,
  ResearchMode,
  ResearchThread,
  SourceRecord,
  UserProfile,
} from '../src/types/caseleaf.ts';
import { getRuntimeEnv } from './env.ts';
import {
  computeSha256,
  createSessionToken,
  createSignedFileToken,
  hashPassword,
  MAX_UPLOAD_BYTES,
  safeFetchPublicText,
  sanitizeFileName,
  validateUploadedFile,
  verifyPassword,
  verifySessionToken,
  verifySignedFileToken,
} from './security.ts';
import {
  deletePrivateSourceFiles,
  getSupabaseAdminClient,
  getUserSettings,
  isUserCaseMember,
  newId,
  readDb,
  readPrivateBinaryFile,
  saveDb,
  savePrivateBinaryFile,
  updateUserSettings,
} from './store.ts';
import {
  AVAILABLE_MODELS,
  formatGeminiError,
  isGeminiConfigured,
  synthesizeAndVerifyWithGemini,
  testGeminiConnection,
} from './gemini.ts';
import {
  chunkLegalPages,
  classifyDocType,
  detectSignatureStatus,
  enqueueIngestionJob,
  extractTextFromHtml,
  retrieveEvidenceChunks,
  runIngestionJob,
} from './ingestion.ts';
import { loadFictionalSampleCaseForUser } from './sampleCase.ts';
import { generateResearchDocx, generateResearchPdf } from './exports.ts';

interface AuthRequest extends Request {
  user?: UserProfile;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

function toPublicUser(u: {
  id: string;
  email: string;
  fullName: string;
  role: UserProfile['role'];
  barOrInstitution?: string;
  createdAt: string;
}): UserProfile {
  return {
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    role: u.role,
    barOrInstitution: u.barOrInstitution,
    createdAt: u.createdAt,
  };
}

async function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Please sign in to access this workspace.' });
    return;
  }

  // Try HMAC session token first
  const payload = verifySessionToken(token);
  if (payload) {
    const db = readDb();
    const user = db.users.find((u) => u.id === payload.userId);
    if (!user) {
      res.status(401).json({ error: 'Session is no longer valid. Please sign in again.' });
      return;
    }
    req.user = toPublicUser(user);
    next();
    return;
  }

  // If Supabase is configured, verify Supabase JWT
  const supabase = getSupabaseAdminClient();
  if (supabase) {
    const { data, error } = await supabase.auth.getUser(token);
    if (!error && data?.user) {
      req.user = {
        id: data.user.id,
        email: data.user.email || '',
        fullName: (data.user.user_metadata?.full_name as string) || data.user.email || 'Member',
        role: ((data.user.user_metadata?.role as UserProfile['role']) || 'lawyer'),
        createdAt: data.user.created_at,
      };
      next();
      return;
    }
  }

  res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
}

function assertMember(req: AuthRequest, res: Response, caseId: string): boolean {
  if (!req.user || !isUserCaseMember(req.user.id, caseId)) {
    res.status(403).json({ error: 'You do not have access to this case matter.' });
    return false;
  }
  return true;
}

function suggestedQuestionsForSources(sources: SourceRecord[]): string[] {
  const titles = sources.map((s) => s.title.toLowerCase()).join(' ');
  if (titles.includes('supply') || titles.includes('kaveri') || titles.includes('invoice')) {
    return [
      'Compare the agreed freight rate with the scanned invoice KL/2024/0892 and flag contradictions.',
      'Is Addendum No. 1 legally executed and signed? Quote the signature block.',
      'What force majeure notice timeline applies, and how does the hearing transcript contradict the pleading?',
      'Explain Section 73 and Section 74 damages in this dispute in plain language for a law student.',
    ];
  }
  if (sources.length === 0) {
    return [
      'What kinds of legal documents can I upload to Caseleaf AI?',
      'Load the fictional Indian sample case to explore citation verification.',
    ];
  }
  return [
    'Summarize the key obligations, exceptions, and provisos across the selected sources.',
    'List any missing prices, unsigned signature blocks, or uncertain scanned figures.',
    'Build a chronological timeline of dates and events with verified citations.',
    'Identify opposing arguments and contradictory evidence across these documents.',
  ];
}

export function createApiRouter() {
  const router = express.Router();

  // ---- Runtime Public Config (NEVER exposes secrets!) ----
  router.get('/config', (_req, res) => {
    const env = getRuntimeEnv();
    res.json({
      mode: env.mode,
      supabaseConfigured: env.supabaseConfigured,
      supabaseUrl: env.supabaseConfigured ? env.supabaseUrl : undefined,
      supabasePublishableKey: env.supabaseConfigured ? env.supabasePublishableKey : undefined,
      geminiConfigured: env.geminiConfigured,
      defaultModel: 'gemini-helium',
      missingVars: env.missingVars,
    });
  });

  // ---- Authentication ----
  const registerSchema = z.object({
    email: z.string().email().max(180),
    password: z.string().min(8).max(128),
    fullName: z.string().min(1).max(120),
    role: z.enum(['lawyer', 'student', 'researcher']).optional(),
    barOrInstitution: z.string().max(160).optional(),
  });

  router.post('/auth/register', async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a valid name, email, and password (at least 8 characters).' });
      return;
    }
    const { email, password, fullName, role, barOrInstitution } = parsed.data;
    const normEmail = email.toLowerCase().trim();
    const env = getRuntimeEnv();

    if (env.supabaseConfigured) {
      const supabase = getSupabaseAdminClient()!;
      const redirectTo = env.appUrl || `${req.protocol}://${req.get('host')}`;
      const { data, error } = await supabase.auth.signUp({
        email: normEmail,
        password,
        options: {
          emailRedirectTo: redirectTo,
          data: { full_name: fullName, role: role || 'lawyer' },
        },
      });
      if (error) {
        res.status(400).json({ error: error.message });
        return;
      }
      if (!data.session) {
        res.json({
          confirmationRequired: true,
          message: 'Registration successful. Please check your email inbox to confirm your account before signing in.',
        });
        return;
      }
      res.json({
        token: data.session.access_token,
        user: {
          id: data.user!.id,
          email: data.user!.email || normEmail,
          fullName,
          role: role || 'lawyer',
          createdAt: data.user!.created_at,
        },
      });
      return;
    }

    const db = readDb();
    if (db.users.some((u) => u.email === normEmail)) {
      res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
      return;
    }
    const now = new Date().toISOString();
    const newUser = {
      id: newId(),
      email: normEmail,
      fullName: fullName.trim(),
      role: role || 'lawyer',
      barOrInstitution: barOrInstitution?.trim(),
      passwordHash: hashPassword(password),
      emailConfirmed: true,
      createdAt: now,
    };
    db.users.push(newUser);
    saveDb(db);

    const token = createSessionToken(newUser.id, newUser.email);
    res.json({ token, user: toPublicUser(newUser), confirmationRequired: false });
  });

  const loginSchema = z.object({
    email: z.string().email(),
    password: z.string().min(1),
  });

  router.post('/auth/login', async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter your email and password.' });
      return;
    }
    const normEmail = parsed.data.email.toLowerCase().trim();
    const env = getRuntimeEnv();

    if (env.supabaseConfigured) {
      const supabase = getSupabaseAdminClient()!;
      const { data, error } = await supabase.auth.signInWithPassword({
        email: normEmail,
        password: parsed.data.password,
      });
      if (error || !data.session || !data.user) {
        res.status(401).json({ error: error?.message || 'Invalid email or password.' });
        return;
      }
      res.json({
        token: data.session.access_token,
        user: {
          id: data.user.id,
          email: data.user.email || normEmail,
          fullName: (data.user.user_metadata?.full_name as string) || normEmail,
          role: (data.user.user_metadata?.role as UserProfile['role']) || 'lawyer',
          createdAt: data.user.created_at,
        },
      });
      return;
    }

    const db = readDb();
    const user = db.users.find((u) => u.email === normEmail);
    if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
      res.status(401).json({ error: 'Incorrect email or password.' });
      return;
    }
    const token = createSessionToken(user.id, user.email);
    res.json({ token, user: toPublicUser(user) });
  });

  router.post('/auth/reset-request', async (req, res) => {
    const email = String(req.body?.email || '').toLowerCase().trim();
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    const env = getRuntimeEnv();
    if (env.supabaseConfigured) {
      const supabase = getSupabaseAdminClient()!;
      const redirectTo = env.appUrl || `${req.protocol}://${req.get('host')}`;
      await supabase.auth.resetPasswordForEmail(email, { redirectTo });
    }
    // Always return generic success message to prevent email enumeration
    res.json({
      message:
        'If an account exists for that email, a password reset link has been prepared via your configured auth provider.',
    });
  });

  router.get('/auth/me', requireAuth, (req: AuthRequest, res) => {
    res.json({ user: req.user, settings: getUserSettings(req.user!.id) });
  });

  // ---- Settings & Gemini Model Discovery / Connection Test ----
  router.get('/settings', requireAuth, (req: AuthRequest, res) => {
    res.json({
      settings: getUserSettings(req.user!.id),
      models: AVAILABLE_MODELS,
      geminiConfigured: isGeminiConfigured(),
      supabaseConfigured: getRuntimeEnv().supabaseConfigured,
    });
  });

  router.patch('/settings', requireAuth, (req: AuthRequest, res) => {
    const schema = z.object({
      preferredModel: z.string().min(1).max(80).optional(),
      preferredLanguage: z.enum(['en', 'hi', 'hinglish']).optional(),
      citationStrictness: z.enum(['strict', 'balanced']).optional(),
      includeContraryEvidence: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid settings update.' });
      return;
    }
    const allowedModel = AVAILABLE_MODELS.some((m) => m.id === parsed.data.preferredModel);
    const patch = { ...parsed.data };
    if (patch.preferredModel && !allowedModel) delete patch.preferredModel;
    const next = updateUserSettings(req.user!.id, patch);
    res.json({ settings: next });
  });

  router.post('/settings/test-gemini', requireAuth, async (req: AuthRequest, res) => {
    const model = String(req.body?.model || getUserSettings(req.user!.id).preferredModel || 'gemini-helium');
    const result = await testGeminiConnection(model);
    res.status(result.ok ? 200 : 502).json(result);
  });

  // ---- Cases ----
  router.get('/cases', requireAuth, (req: AuthRequest, res) => {
    const db = readDb();
    const userId = req.user!.id;
    const memberIds = new Set(db.caseMembers.filter((m) => m.userId === userId).map((m) => m.caseId));
    const cases = db.cases
      .filter((c) => c.ownerId === userId || memberIds.has(c.id))
      .map((c) => ({
        ...c,
        sourceCount: db.sources.filter((s) => s.caseId === c.id && s.status !== 'deleted').length,
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    res.json({ cases });
  });

  router.post('/cases', requireAuth, (req: AuthRequest, res) => {
    const schema = z.object({
      title: z.string().min(2).max(160),
      matterNumber: z.string().max(80).optional(),
      jurisdiction: z.string().max(120).optional(),
      courtOrForum: z.string().max(120).optional(),
      description: z.string().max(1000).optional(),
      dateFrom: z.string().optional(),
      dateTo: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a case title.' });
      return;
    }
    const db = readDb();
    const now = new Date().toISOString();
    const created: CaseRecord = {
      id: newId(),
      ownerId: req.user!.id,
      title: parsed.data.title.trim(),
      matterNumber: parsed.data.matterNumber?.trim() || '',
      jurisdiction: parsed.data.jurisdiction?.trim() || 'India — Commercial / Civil',
      courtOrForum: parsed.data.courtOrForum?.trim() || '',
      description: parsed.data.description?.trim() || '',
      dateFrom: parsed.data.dateFrom || undefined,
      dateTo: parsed.data.dateTo || undefined,
      isSample: false,
      createdAt: now,
      updatedAt: now,
    };
    db.cases.unshift(created);
    db.caseMembers.push({ caseId: created.id, userId: req.user!.id, role: 'owner' });
    saveDb(db);
    res.status(201).json({ caseRecord: { ...created, sourceCount: 0 } });
  });

  router.post('/cases/load-sample', requireAuth, async (req: AuthRequest, res) => {
    try {
      const sample = await loadFictionalSampleCaseForUser(req.user!.id);
      const db = readDb();
      const sourceCount = db.sources.filter((s) => s.caseId === sample.id && s.status !== 'deleted').length;
      res.json({ caseRecord: { ...sample, sourceCount } });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load sample case.' });
    }
  });

  router.delete('/cases/:caseId', requireAuth, (req: AuthRequest, res) => {
    const { caseId } = req.params;
    const db = readDb();
    const target = db.cases.find((c) => c.id === caseId);
    if (!target || target.ownerId !== req.user!.id) {
      res.status(403).json({ error: 'Only the case owner can delete this matter.' });
      return;
    }
    const sourcesToDelete = db.sources.filter((s) => s.caseId === caseId);
    for (const s of sourcesToDelete) {
      deletePrivateSourceFiles(caseId, s.id);
    }
    db.cases = db.cases.filter((c) => c.id !== caseId);
    db.caseMembers = db.caseMembers.filter((m) => m.caseId !== caseId);
    db.collections = db.collections.filter((c) => c.caseId !== caseId);
    db.sources = db.sources.filter((s) => s.caseId !== caseId);
    db.sourceVersions = db.sourceVersions.filter((v) => !sourcesToDelete.some((s) => s.id === v.sourceId));
    db.sourcePages = db.sourcePages.filter((p) => !sourcesToDelete.some((s) => s.id === p.sourceId));
    db.evidenceChunks = db.evidenceChunks.filter((c) => c.caseId !== caseId);
    db.ingestionJobs = db.ingestionJobs.filter((j) => j.caseId !== caseId);
    db.threads = db.threads.filter((t) => t.caseId !== caseId);
    db.messages = db.messages.filter((m) => m.caseId !== caseId);
    db.savedAnswers = db.savedAnswers.filter((a) => a.caseId !== caseId);
    saveDb(db);
    res.json({ deleted: true });
  });

  // ---- Collections ----
  router.get('/cases/:caseId/collections', requireAuth, (req: AuthRequest, res) => {
    if (!assertMember(req, res, req.params.caseId)) return;
    const db = readDb();
    res.json({ collections: db.collections.filter((c) => c.caseId === req.params.caseId) });
  });

  router.post('/cases/:caseId/collections', requireAuth, (req: AuthRequest, res) => {
    if (!assertMember(req, res, req.params.caseId)) return;
    const name = String(req.body?.name || '').trim();
    if (!name) {
      res.status(400).json({ error: 'Collection name is required.' });
      return;
    }
    const db = readDb();
    const col = {
      id: newId(),
      caseId: req.params.caseId,
      name: name.slice(0, 80),
      description: String(req.body?.description || '').slice(0, 240),
      createdAt: new Date().toISOString(),
    };
    db.collections.push(col);
    saveDb(db);
    res.status(201).json({ collection: col });
  });

  // ---- Sources & Knowledge Base ----
  router.get('/cases/:caseId/sources', requireAuth, (req: AuthRequest, res) => {
    if (!assertMember(req, res, req.params.caseId)) return;
    const db = readDb();
    const sources = db.sources
      .filter((s) => s.caseId === req.params.caseId && s.status !== 'deleted')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const jobs = db.ingestionJobs
      .filter((j) => j.caseId === req.params.caseId)
      .slice(0, 25);
    res.json({
      sources,
      jobs,
      suggestedQuestions: suggestedQuestionsForSources(sources.filter((s) => s.selectedForChat)),
    });
  });

  // Multi-file drag-and-drop upload
  router.post(
    '/cases/:caseId/sources/upload',
    requireAuth,
    upload.array('files', 10),
    async (req: AuthRequest, res) => {
      const { caseId } = req.params;
      if (!assertMember(req, res, caseId)) return;
      const files = (req.files || []) as Express.Multer.File[];
      if (!files.length) {
        res.status(400).json({ error: 'Please select at least one file to upload.' });
        return;
      }

      const collectionId = req.body?.collectionId ? String(req.body.collectionId) : null;
      const tags = String(req.body?.tags || '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 8);
      const jurisdiction = String(req.body?.jurisdiction || 'India').trim();
      const docDate = req.body?.docDate ? String(req.body.docDate) : undefined;
      const modelId = getUserSettings(req.user!.id).preferredModel;

      const created: SourceRecord[] = [];
      const errors: Array<{ fileName: string; error: string }> = [];

      for (const file of files) {
        const validation = validateUploadedFile(file.originalname, file.mimetype, file.buffer);
        if (!validation.ok) {
          errors.push({ fileName: file.originalname, error: validation.error || 'Invalid file.' });
          continue;
        }
        const sha = computeSha256(file.buffer);
        const db = readDb();
        const duplicate = db.sources.find(
          (s) => s.caseId === caseId && s.status !== 'deleted' && s.sha256Hash === sha
        );
        const now = new Date().toISOString();
        const sourceId = newId();
        const safeName = sanitizeFileName(file.originalname);
        savePrivateBinaryFile(caseId, sourceId, 1, safeName, file.buffer);

        const src: SourceRecord = {
          id: sourceId,
          caseId,
          collectionId,
          uploadedBy: req.user!.id,
          title: file.originalname.replace(/\.[^.]+$/, ''),
          fileName: safeName,
          docType: classifyDocType(file.originalname, '', validation.normalizedMime, 'upload'),
          originKind: 'upload',
          jurisdiction,
          docDate,
          tags,
          mimeType: validation.normalizedMime,
          fileSizeBytes: file.size,
          sha256Hash: sha,
          duplicateOfSourceId: duplicate ? duplicate.id : null,
          currentVersion: 1,
          pageCount: 0,
          signatureStatus: 'unknown',
          status: 'queued',
          approvalStatus: 'approved',
          selectedForChat: true,
          createdAt: now,
          updatedAt: now,
          hasBinaryFile: true,
        };
        db.sources.unshift(src);
        saveDb(db);

        const job = enqueueIngestionJob(caseId, src.id, src.title, 'ingest');
        // Execute asynchronously in bounded turn so UI immediately tracks progress & finishes cleanly
        void runIngestionJob(job.id, modelId);
        created.push(src);
      }

      res.status(created.length ? 201 : 400).json({ sources: created, errors });
    }
  );

  // Paste text source
  router.post('/cases/:caseId/sources/paste', requireAuth, async (req: AuthRequest, res) => {
    const { caseId } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const schema = z.object({
      title: z.string().min(2).max(160),
      text: z.string().min(10).max(200000),
      tags: z.array(z.string()).optional(),
      jurisdiction: z.string().max(120).optional(),
      docDate: z.string().optional(),
      collectionId: z.string().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a title and at least 10 characters of text.' });
      return;
    }

    const db = readDb();
    const sha = computeSha256(parsed.data.text);
    const duplicate = db.sources.find(
      (s) => s.caseId === caseId && s.status !== 'deleted' && s.sha256Hash === sha
    );
    const now = new Date().toISOString();
    const srcId = newId();
    const src: SourceRecord = {
      id: srcId,
      caseId,
      collectionId: parsed.data.collectionId || null,
      uploadedBy: req.user!.id,
      title: parsed.data.title.trim(),
      fileName: sanitizeFileName(`${parsed.data.title}.txt`),
      docType: classifyDocType(parsed.data.title, parsed.data.text, 'text/plain', 'paste'),
      originKind: 'paste',
      jurisdiction: parsed.data.jurisdiction || 'India',
      docDate: parsed.data.docDate || undefined,
      tags: parsed.data.tags || [],
      mimeType: 'text/plain',
      fileSizeBytes: Buffer.byteLength(parsed.data.text, 'utf8'),
      sha256Hash: sha,
      duplicateOfSourceId: duplicate ? duplicate.id : null,
      currentVersion: 1,
      pageCount: 1,
      signatureStatus: detectSignatureStatus(parsed.data.text),
      status: 'queued',
      approvalStatus: 'approved',
      selectedForChat: true,
      createdAt: now,
      updatedAt: now,
      hasBinaryFile: false,
    };
    db.sources.unshift(src);
    db.sourceVersions.push({
      id: newId(),
      sourceId: src.id,
      versionNumber: 1,
      rawText: parsed.data.text,
      cleanedText: parsed.data.text,
      changeSummary: 'Initial pasted text',
      createdAt: now,
    });
    saveDb(db);

    const job = enqueueIngestionJob(caseId, src.id, src.title, 'ingest');
    await runIngestionJob(job.id, getUserSettings(req.user!.id).preferredModel);
    const updated = readDb().sources.find((s) => s.id === src.id);
    res.status(201).json({ source: updated });
  });

  // Public Web Page & Sitemap Import (SSRF Protected!)
  router.post('/cases/:caseId/sources/web-import', requireAuth, async (req: AuthRequest, res) => {
    const { caseId } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const schema = z.object({
      url: z.string().url().max(500),
      title: z.string().max(160).optional(),
      refreshIntervalHours: z.number().int().min(1).max(720).nullable().optional(),
      autoApprove: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid public https:// or http:// URL.' });
      return;
    }

    try {
      const fetched = await safeFetchPublicText(parsed.data.url);
      const isXmlSitemap = fetched.contentType.includes('xml') || fetched.body.includes('<urlset');

      if (isXmlSitemap) {
        const $ = cheerio.load(fetched.body, { xmlMode: true });
        const locs: string[] = [];
        $('url > loc').each((_, el) => {
          const loc = $(el).text().trim();
          if (loc && locs.length < 5) locs.push(loc);
        });
        if (!locs.length) {
          res.status(400).json({ error: 'No page URLs found in that sitemap.' });
          return;
        }
        const imported: SourceRecord[] = [];
        for (const pageUrl of locs) {
          try {
            const sub = await safeFetchPublicText(pageUrl);
            const extracted = extractTextFromHtml(sub.body);
            if (!extracted.text.trim()) continue;
            const db = readDb();
            const now = new Date().toISOString();
            const src: SourceRecord = {
              id: newId(),
              caseId,
              uploadedBy: req.user!.id,
              title: extracted.title.slice(0, 140),
              fileName: 'web_snapshot.txt',
              docType: 'web_snapshot',
              originKind: 'sitemap',
              sourceUrl: sub.finalUrl,
              jurisdiction: 'India',
              tags: ['web', 'sitemap'],
              mimeType: 'text/plain',
              fileSizeBytes: Buffer.byteLength(extracted.text, 'utf8'),
              sha256Hash: computeSha256(extracted.text),
              currentVersion: 1,
              pageCount: 1,
              signatureStatus: 'not_applicable',
              status: 'queued',
              approvalStatus: parsed.data.autoApprove ? 'approved' : 'pending',
              selectedForChat: Boolean(parsed.data.autoApprove),
              refreshIntervalHours: parsed.data.refreshIntervalHours ?? 168,
              lastFetchedAt: now,
              createdAt: now,
              updatedAt: now,
              hasBinaryFile: false,
            };
            db.sources.unshift(src);
            db.sourceVersions.push({
              id: newId(),
              sourceId: src.id,
              versionNumber: 1,
              rawText: extracted.text,
              cleanedText: extracted.text,
              changeSummary: `Imported from sitemap ${parsed.data.url}`,
              createdAt: now,
            });
            saveDb(db);
            const job = enqueueIngestionJob(caseId, src.id, src.title, 'ingest');
            await runIngestionJob(job.id);
            imported.push(readDb().sources.find((s) => s.id === src.id)!);
          } catch {
            // Skip individual blocked or failing sitemap entries safely
          }
        }
        res.status(201).json({ sources: imported, count: imported.length });
        return;
      }

      const extracted = extractTextFromHtml(fetched.body);
      if (!extracted.text.trim()) {
        res.status(400).json({ error: 'That web page did not contain readable article text.' });
        return;
      }

      const db = readDb();
      const now = new Date().toISOString();
      const src: SourceRecord = {
        id: newId(),
        caseId,
        uploadedBy: req.user!.id,
        title: (parsed.data.title || extracted.title).slice(0, 140),
        fileName: 'web_snapshot.txt',
        docType: 'web_snapshot',
        originKind: 'web',
        sourceUrl: fetched.finalUrl,
        jurisdiction: 'India',
        tags: ['web-snapshot'],
        mimeType: 'text/plain',
        fileSizeBytes: Buffer.byteLength(extracted.text, 'utf8'),
        sha256Hash: computeSha256(extracted.text),
        currentVersion: 1,
        pageCount: 1,
        signatureStatus: 'not_applicable',
        status: 'queued',
        approvalStatus: parsed.data.autoApprove ? 'approved' : 'pending',
        selectedForChat: Boolean(parsed.data.autoApprove),
        refreshIntervalHours: parsed.data.refreshIntervalHours ?? null,
        lastFetchedAt: now,
        createdAt: now,
        updatedAt: now,
        hasBinaryFile: false,
      };
      db.sources.unshift(src);
      db.sourceVersions.push({
        id: newId(),
        sourceId: src.id,
        versionNumber: 1,
        rawText: extracted.text,
        cleanedText: extracted.text,
        changeSummary: `Imported snapshot from ${fetched.finalUrl}`,
        createdAt: now,
      });
      saveDb(db);
      const job = enqueueIngestionJob(caseId, src.id, src.title, 'ingest');
      await runIngestionJob(job.id);
      res.status(201).json({ source: readDb().sources.find((s) => s.id === src.id) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to import that website URL.' });
    }
  });

  // Source detail, pages, versions, signed download URL
  router.get('/cases/:caseId/sources/:sourceId', requireAuth, (req: AuthRequest, res) => {
    const { caseId, sourceId } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const db = readDb();
    const source = db.sources.find((s) => s.id === sourceId && s.caseId === caseId && s.status !== 'deleted');
    if (!source) {
      res.status(404).json({ error: 'Source not found or deleted.' });
      return;
    }
    const pages = db.sourcePages
      .filter((p) => p.sourceId === sourceId && p.versionNumber === source.currentVersion)
      .sort((a, b) => a.pageNumber - b.pageNumber);
    const versions = db.sourceVersions
      .filter((v) => v.sourceId === sourceId)
      .sort((a, b) => b.versionNumber - a.versionNumber);

    let signedFileUrl: string | null = null;
    let signedExpiresAt: string | null = null;
    if (source.hasBinaryFile) {
      const signed = createSignedFileToken(req.user!.id, caseId, sourceId, source.currentVersion, 600);
      signedFileUrl = `/api/files/signed?token=${encodeURIComponent(signed.token)}`;
      signedExpiresAt = signed.expiresAt;
    }

    res.json({ source, pages, versions, signedFileUrl, signedExpiresAt });
  });

  // Private expiring file download endpoint (no unauthenticated access!)
  router.get('/files/signed', (req, res) => {
    const token = String(req.query.token || '');
    const verified = verifySignedFileToken(token);
    if (!verified) {
      res.status(403).json({ error: 'Download link expired or invalid.' });
      return;
    }
    if (!isUserCaseMember(verified.userId, verified.caseId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const db = readDb();
    const source = db.sources.find(
      (s) => s.id === verified.sourceId && s.caseId === verified.caseId && s.status !== 'deleted'
    );
    if (!source) {
      res.status(404).json({ error: 'Source was deleted or does not exist.' });
      return;
    }
    const buf = readPrivateBinaryFile(source.caseId, source.id, verified.versionNumber, source.fileName);
    if (!buf) {
      res.status(404).json({ error: 'File content unavailable.' });
      return;
    }
    res.setHeader('Content-Type', source.mimeType || 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Disposition', `inline; filename="${sanitizeFileName(source.fileName)}"`);
    res.send(buf);
  });

  // Update source metadata (selection toggle, approval, tags, collection, refresh)
  router.patch('/cases/:caseId/sources/:sourceId', requireAuth, (req: AuthRequest, res) => {
    const { caseId, sourceId } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const db = readDb();
    const source = db.sources.find((s) => s.id === sourceId && s.caseId === caseId && s.status !== 'deleted');
    if (!source) {
      res.status(404).json({ error: 'Source not found.' });
      return;
    }
    if (typeof req.body.selectedForChat === 'boolean') source.selectedForChat = req.body.selectedForChat;
    if (['pending', 'approved', 'rejected'].includes(req.body.approvalStatus)) {
      source.approvalStatus = req.body.approvalStatus;
      if (req.body.approvalStatus !== 'approved') source.selectedForChat = false;
    }
    if (Array.isArray(req.body.tags)) {
      source.tags = req.body.tags.map(String).map((t: string) => t.trim()).filter(Boolean).slice(0, 12);
    }
    if (typeof req.body.title === 'string' && req.body.title.trim()) {
      source.title = req.body.title.trim().slice(0, 160);
    }
    if (typeof req.body.refreshIntervalHours === 'number' || req.body.refreshIntervalHours === null) {
      source.refreshIntervalHours = req.body.refreshIntervalHours;
    }
    source.updatedAt = new Date().toISOString();
    saveDb(db);
    res.json({ source });
  });

  // Manual correction of extracted page text + re-indexing new chunk set
  router.patch('/cases/:caseId/sources/:sourceId/pages/:pageNumber', requireAuth, (req: AuthRequest, res) => {
    const { caseId, sourceId, pageNumber } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const cleanedText = String(req.body?.cleanedText ?? '').trim();
    if (!cleanedText) {
      res.status(400).json({ error: 'Corrected text cannot be empty.' });
      return;
    }
    const db = readDb();
    const source = db.sources.find((s) => s.id === sourceId && s.caseId === caseId && s.status !== 'deleted');
    if (!source) {
      res.status(404).json({ error: 'Source not found.' });
      return;
    }
    const page = db.sourcePages.find(
      (p) => p.sourceId === sourceId && p.versionNumber === source.currentVersion && p.pageNumber === Number(pageNumber)
    );
    if (!page) {
      res.status(404).json({ error: 'Page not found.' });
      return;
    }
    page.cleanedText = cleanedText;
    page.ocrMethod = 'manual_edit';
    page.qualityScore = 1;

    // Create updated version record and re-chunk
    const allPages = db.sourcePages
      .filter((p) => p.sourceId === sourceId && p.versionNumber === source.currentVersion)
      .sort((a, b) => a.pageNumber - b.pageNumber);

    db.evidenceChunks = db.evidenceChunks.filter(
      (c) => !(c.sourceId === sourceId && c.versionNumber === source.currentVersion)
    );
    const rechunked = chunkLegalPages(source, allPages);
    db.evidenceChunks.push(...rechunked);
    source.status = 'ready';
    source.updatedAt = new Date().toISOString();
    db.sourceVersions.push({
      id: newId(),
      sourceId: source.id,
      versionNumber: source.currentVersion,
      rawText: allPages.map((p) => p.rawText).join('\n\n'),
      cleanedText: allPages.map((p) => p.cleanedText).join('\n\n'),
      changeSummary: `Manual correction on page ${pageNumber}`,
      createdAt: new Date().toISOString(),
    });
    saveDb(db);
    res.json({ page, source });
  });

  // Reprocess / refresh web snapshot (creates new version if web)
  router.post('/cases/:caseId/sources/:sourceId/reprocess', requireAuth, async (req: AuthRequest, res) => {
    const { caseId, sourceId } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const db = readDb();
    const source = db.sources.find((s) => s.id === sourceId && s.caseId === caseId && s.status !== 'deleted');
    if (!source) {
      res.status(404).json({ error: 'Source not found.' });
      return;
    }
    const isWeb = source.originKind === 'web' && Boolean(source.sourceUrl);
    if (isWeb) {
      source.currentVersion += 1;
    }
    source.status = 'queued';
    saveDb(db);

    const job = enqueueIngestionJob(caseId, source.id, source.title, isWeb ? 'web_refresh' : 'reprocess');
    await runIngestionJob(job.id, getUserSettings(req.user!.id).preferredModel);
    res.json({ source: readDb().sources.find((s) => s.id === sourceId), job: readDb().ingestionJobs.find((j) => j.id === job.id) });
  });

  // Immediate disable & purge derived data on delete
  router.delete('/cases/:caseId/sources/:sourceId', requireAuth, (req: AuthRequest, res) => {
    const { caseId, sourceId } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const db = readDb();
    const source = db.sources.find((s) => s.id === sourceId && s.caseId === caseId);
    if (!source) {
      res.status(404).json({ error: 'Source not found.' });
      return;
    }
    // Disable immediately and purge all derived chunks, pages, versions, jobs, and binary files
    source.status = 'deleted';
    source.selectedForChat = false;
    deletePrivateSourceFiles(caseId, sourceId);
    db.sources = db.sources.filter((s) => s.id !== sourceId);
    db.sourcePages = db.sourcePages.filter((p) => p.sourceId !== sourceId);
    db.sourceVersions = db.sourceVersions.filter((v) => v.sourceId !== sourceId);
    db.evidenceChunks = db.evidenceChunks.filter((c) => c.sourceId !== sourceId);
    db.ingestionJobs = db.ingestionJobs.filter((j) => j.sourceId !== sourceId);
    for (const thread of db.threads) {
      if (thread.caseId === caseId) {
        thread.selectedSourceIds = thread.selectedSourceIds.filter((id) => id !== sourceId);
      }
    }
    saveDb(db);
    res.json({ deleted: true, purgedDerivedData: true });
  });

  // ---- Local Evidence Search (Separate from Gemini — works even when Gemini is unavailable!) ----
  router.post('/cases/:caseId/local-search', requireAuth, async (req: AuthRequest, res) => {
    const { caseId } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const query = String(req.body?.query || '').trim();
    const selectedSourceIds = Array.isArray(req.body?.selectedSourceIds)
      ? req.body.selectedSourceIds.map(String)
      : [];
    const results = await retrieveEvidenceChunks({
      caseId,
      selectedSourceIds,
      query,
      limit: 12,
    });
    res.json({
      query,
      totalPermittedChunks: results.totalPermittedChunks,
      matches: results.chunks.map((c) => ({
        evidenceId: c.id,
        sourceId: c.sourceId,
        sourceTitle: c.sourceTitle,
        docType: c.docType,
        versionNumber: c.versionNumber,
        pageNumber: c.pageNumber,
        clauseLabel: c.clauseLabel,
        snippet: c.cleanedText.slice(0, 420),
        hasProvisoOrException: c.hasProvisoOrException,
        hasNegation: c.hasNegation,
        uncertainFlags: c.uncertainFlags,
        timestampStartSec: c.timestampStartSec,
      })),
    });
  });

  // ---- Research Threads & Chat ----
  router.get('/cases/:caseId/threads', requireAuth, (req: AuthRequest, res) => {
    const { caseId } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const db = readDb();
    const q = String(req.query.q || '').toLowerCase().trim();
    let threads = db.threads
      .filter((t) => t.caseId === caseId && t.userId === req.user!.id)
      .map((t) => {
        const msgs = db.messages.filter((m) => m.threadId === t.id);
        return {
          ...t,
          messageCount: msgs.length,
          lastSnippet: msgs[msgs.length - 1]?.contentMarkdown.slice(0, 120) || '',
        };
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (q) {
      threads = threads.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          (t.lastSnippet || '').toLowerCase().includes(q)
      );
    }
    res.json({ threads });
  });

  router.get('/cases/:caseId/threads/:threadId', requireAuth, (req: AuthRequest, res) => {
    const { caseId, threadId } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const db = readDb();
    const thread = db.threads.find(
      (t) => t.id === threadId && t.caseId === caseId && t.userId === req.user!.id
    );
    if (!thread) {
      res.status(404).json({ error: 'Research thread not found.' });
      return;
    }
    const messages = db.messages
      .filter((m) => m.threadId === threadId && m.caseId === caseId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    res.json({ thread, messages });
  });

  router.delete('/cases/:caseId/threads/:threadId', requireAuth, (req: AuthRequest, res) => {
    const { caseId, threadId } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const db = readDb();
    const thread = db.threads.find(
      (t) => t.id === threadId && t.caseId === caseId && t.userId === req.user!.id
    );
    if (!thread) {
      res.status(404).json({ error: 'Thread not found.' });
      return;
    }
    db.threads = db.threads.filter((t) => t.id !== threadId);
    db.messages = db.messages.filter((m) => m.threadId !== threadId);
    saveDb(db);
    res.json({ deleted: true });
  });

  router.post('/cases/:caseId/chat', requireAuth, async (req: AuthRequest, res) => {
    const { caseId } = req.params;
    if (!assertMember(req, res, caseId)) return;

    const schema = z.object({
      threadId: z.string().optional(),
      question: z.string().min(1).max(4000),
      mode: z.enum([
        'research',
        'agreement_review',
        'legal_risks',
        'student_explanation',
        'timeline',
        'opposing_arguments',
        'summary',
        'custom',
      ]).optional(),
      language: z.enum(['en', 'hi', 'hinglish']).optional(),
      selectedSourceIds: z.array(z.string()).optional(),
      customInstruction: z.string().max(1500).optional(),
      enginePreference: z.enum(['gemini', 'local_search']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a valid research question.' });
      return;
    }

    const db = readDb();
    const settings = getUserSettings(req.user!.id);
    const mode: ResearchMode = parsed.data.mode || 'research';
    const language = parsed.data.language || settings.preferredLanguage || 'en';
    const activeSources = db.sources.filter(
      (s) => s.caseId === caseId && s.status !== 'deleted' && (s.status === 'ready' || s.status === 'ocr_review') && s.approvalStatus === 'approved'
    );
    const selectedIds = parsed.data.selectedSourceIds?.length
      ? parsed.data.selectedSourceIds.filter((id) => activeSources.some((s) => s.id === id))
      : activeSources.filter((s) => s.selectedForChat).map((s) => s.id);

    let thread: ResearchThread | undefined = parsed.data.threadId
      ? db.threads.find((t) => t.id === parsed.data.threadId && t.caseId === caseId && t.userId === req.user!.id)
      : undefined;

    const now = new Date().toISOString();
    if (!thread) {
      thread = {
        id: newId(),
        caseId,
        userId: req.user!.id,
        title: parsed.data.question.trim().slice(0, 64),
        mode,
        language,
        selectedSourceIds: selectedIds,
        createdAt: now,
        updatedAt: now,
      };
      db.threads.unshift(thread);
    } else {
      thread.selectedSourceIds = selectedIds;
      thread.mode = mode;
      thread.language = language;
      thread.updatedAt = now;
    }

    const priorMsgs = db.messages
      .filter((m) => m.threadId === thread!.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    const userMsg: ResearchMessage = {
      id: newId(),
      threadId: thread.id,
      caseId,
      role: 'user',
      contentMarkdown: parsed.data.question.trim(),
      language,
      mode,
      engine: parsed.data.enginePreference || 'gemini',
      citations: [],
      gaps: [],
      contraryNotes: [],
      suggestedQuestions: [],
      createdAt: now,
    };
    db.messages.push(userMsg);
    saveDb(db);

    const broadSummary = mode === 'summary' || mode === 'timeline' || /summari[sz]e|overview|all clauses/i.test(parsed.data.question);
    const retrieved = await retrieveEvidenceChunks({
      caseId,
      selectedSourceIds: selectedIds,
      query: `${priorMsgs.slice(-2).map((m) => m.contentMarkdown).join(' ')} ${parsed.data.question}`,
      broadSummary,
    });

    // Separate Local Search path (explicitly requested or offered when Gemini unavailable)
    if (parsed.data.enginePreference === 'local_search') {
      const top = retrieved.chunks.slice(0, 6);
      const localCitations = top.map((c, idx) => ({
        number: idx + 1,
        claimText: c.clauseLabel || `${c.sourceTitle}, p.${c.pageNumber}`,
        category: 'fact' as const,
        evidenceId: c.id,
        sourceId: c.sourceId,
        sourceTitle: c.sourceTitle,
        docType: c.docType,
        versionNumber: c.versionNumber,
        pageNumber: c.pageNumber,
        clauseLabel: c.clauseLabel,
        quote: c.cleanedText.slice(0, 260),
        charStart: 0,
        charEnd: Math.min(260, c.cleanedText.length),
        precisionLevel: (c.timestampStartSec !== undefined ? 'timestamp' : 'page_level') as 'timestamp' | 'page_level',
        timestampStartSec: c.timestampStartSec,
        verified: true,
      }));
      const localMd =
        top.length === 0
          ? 'No approved, indexed passages matched your selected sources.'
          : `**Local Evidence Search** (direct passage retrieval without AI synthesis):\n\n` +
            top
              .map(
                (c, i) =>
                  `**[${i + 1}] ${c.sourceTitle}** — p.${c.pageNumber}${c.clauseLabel ? ` · ${c.clauseLabel}` : ''}\n> ${c.cleanedText.slice(0, 320)}${c.cleanedText.length > 320 ? '…' : ''}`
              )
              .join('\n\n');
      const localMsg: ResearchMessage = {
        id: newId(),
        threadId: thread.id,
        caseId,
        role: 'assistant',
        contentMarkdown: localMd,
        language,
        mode,
        engine: 'local_search',
        citations: localCitations,
        gaps: ['Local Evidence Search displays matching source excerpts directly without Gemini reasoning.'],
        contraryNotes: [],
        suggestedQuestions: suggestedQuestionsForSources(Array.from(retrieved.sourcesById.values())),
        createdAt: new Date().toISOString(),
      };
      const db2 = readDb();
      db2.messages.push(localMsg);
      saveDb(db2);
      res.json({ thread, userMessage: userMsg, assistantMessage: localMsg });
      return;
    }

    // Gemini synthesis + server-side citation verification
    try {
      const synth = await synthesizeAndVerifyWithGemini({
        question: parsed.data.question.trim(),
        history: priorMsgs.map((m) => ({ role: m.role, text: m.contentMarkdown })),
        chunks: retrieved.chunks,
        sourcesById: retrieved.sourcesById,
        mode,
        language,
        modelId: settings.preferredModel || 'gemini-helium',
        customInstruction: parsed.data.customInstruction,
      });

      const assistantMsg: ResearchMessage = {
        id: newId(),
        threadId: thread.id,
        caseId,
        role: 'assistant',
        contentMarkdown: synth.answerMarkdown,
        language,
        mode,
        engine: 'gemini',
        modelUsed: synth.modelUsed,
        citations: synth.citations,
        gaps: synth.gaps,
        contraryNotes: synth.contraryNotes,
        suggestedQuestions:
          synth.suggestedQuestions.length > 0
            ? synth.suggestedQuestions
            : suggestedQuestionsForSources(Array.from(retrieved.sourcesById.values())),
        verificationStats: synth.verificationStats,
        createdAt: new Date().toISOString(),
      };
      const db2 = readDb();
      db2.messages.push(assistantMsg);
      saveDb(db2);
      res.json({ thread, userMessage: userMsg, assistantMessage: assistantMsg });
    } catch (err) {
      const formatted = formatGeminiError(err);
      const errMsg: ResearchMessage = {
        id: newId(),
        threadId: thread.id,
        caseId,
        role: 'assistant',
        contentMarkdown: formatted.message,
        language,
        mode,
        engine: 'error',
        citations: [],
        gaps: ['Use Local Evidence Search to inspect matching source passages directly while Gemini is unavailable.'],
        contraryNotes: [],
        suggestedQuestions: [],
        createdAt: new Date().toISOString(),
      };
      const db2 = readDb();
      db2.messages.push(errMsg);
      saveDb(db2);
      res.status(formatted.status).json({
        error: formatted.message,
        code: formatted.code,
        thread,
        userMessage: userMsg,
        assistantMessage: errMsg,
      });
    }
  });

  router.delete('/cases/:caseId/messages/:messageId', requireAuth, (req: AuthRequest, res) => {
    const { caseId, messageId } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const db = readDb();
    db.messages = db.messages.filter((m) => !(m.id === messageId && m.caseId === caseId));
    saveDb(db);
    res.json({ deleted: true });
  });

  // ---- Saved Answers ----
  router.get('/cases/:caseId/saved', requireAuth, (req: AuthRequest, res) => {
    const { caseId } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const db = readDb();
    const items = db.savedAnswers
      .filter((a) => a.caseId === caseId && a.userId === req.user!.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ savedAnswers: items });
  });

  router.post('/cases/:caseId/saved', requireAuth, (req: AuthRequest, res) => {
    const { caseId } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const title = String(req.body?.title || '').trim();
    const contentMarkdown = String(req.body?.contentMarkdown || '').trim();
    if (!title || !contentMarkdown) {
      res.status(400).json({ error: 'Title and content are required.' });
      return;
    }
    const db = readDb();
    const item = {
      id: newId(),
      caseId,
      userId: req.user!.id,
      messageId: req.body?.messageId || undefined,
      title: title.slice(0, 160),
      contentMarkdown,
      citations: Array.isArray(req.body?.citations) ? req.body.citations : [],
      tags: Array.isArray(req.body?.tags) ? req.body.tags.map(String) : [],
      createdAt: new Date().toISOString(),
    };
    db.savedAnswers.unshift(item);
    saveDb(db);
    res.status(201).json({ savedAnswer: item });
  });

  router.delete('/cases/:caseId/saved/:id', requireAuth, (req: AuthRequest, res) => {
    const { caseId, id } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const db = readDb();
    db.savedAnswers = db.savedAnswers.filter((a) => !(a.id === id && a.caseId === caseId && a.userId === req.user!.id));
    saveDb(db);
    res.json({ deleted: true });
  });

  // ---- Custom Research Templates ----
  router.get('/cases/:caseId/templates', requireAuth, (req: AuthRequest, res) => {
    const { caseId } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const db = readDb();
    const templates = db.templates.filter(
      (t) => t.userId === req.user!.id && (!t.caseId || t.caseId === caseId)
    );
    res.json({ templates });
  });

  router.post('/cases/:caseId/templates', requireAuth, (req: AuthRequest, res) => {
    const { caseId } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const name = String(req.body?.name || '').trim();
    const promptBody = String(req.body?.promptBody || '').trim();
    if (!name || !promptBody) {
      res.status(400).json({ error: 'Template name and instructions are required.' });
      return;
    }
    const db = readDb();
    const t = {
      id: newId(),
      caseId,
      userId: req.user!.id,
      name: name.slice(0, 100),
      mode: (req.body?.mode || 'custom') as ResearchMode,
      promptBody: promptBody.slice(0, 2000),
      createdAt: new Date().toISOString(),
    };
    db.templates.unshift(t);
    saveDb(db);
    res.status(201).json({ template: t });
  });

  router.delete('/cases/:caseId/templates/:id', requireAuth, (req: AuthRequest, res) => {
    const { caseId, id } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const db = readDb();
    db.templates = db.templates.filter((t) => !(t.id === id && t.userId === req.user!.id));
    saveDb(db);
    res.json({ deleted: true });
  });

  // ---- Exports (Real PDF & DOCX with References!) ----
  router.post('/cases/:caseId/export', requireAuth, async (req: AuthRequest, res) => {
    const { caseId } = req.params;
    if (!assertMember(req, res, caseId)) return;
    const db = readDb();
    const c = db.cases.find((item) => item.id === caseId)!;
    const format = req.body?.format === 'docx' ? 'docx' : 'pdf';
    const reportTitle = String(req.body?.title || 'Legal Research Memorandum').slice(0, 160);
    const contentMarkdown = String(req.body?.contentMarkdown || '').trim();
    if (!contentMarkdown) {
      res.status(400).json({ error: 'Nothing to export yet.' });
      return;
    }
    const citations = Array.isArray(req.body?.citations) ? req.body.citations : [];
    const gaps = Array.isArray(req.body?.gaps) ? req.body.gaps : [];
    const contraryNotes = Array.isArray(req.body?.contraryNotes) ? req.body.contraryNotes : [];

    // Guard against cross-case citations in export payload
    const safeCitations = citations.filter((cit: { sourceId?: string }) =>
      db.sources.some((s) => s.id === cit.sourceId && s.caseId === caseId && s.status !== 'deleted')
    );

    try {
      const payload = {
        caseTitle: c.title,
        matterNumber: c.matterNumber,
        reportTitle,
        contentMarkdown,
        citations: safeCitations,
        gaps,
        contraryNotes,
      };
      const fileSlug = sanitizeFileName(reportTitle).replace(/\.[^.]+$/, '') || 'caseleaf-report';
      if (format === 'docx') {
        const buf = await generateResearchDocx(payload);
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        );
        res.setHeader('Content-Disposition', `attachment; filename="${fileSlug}.docx"`);
        res.send(buf);
      } else {
        const buf = await generateResearchPdf(payload);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${fileSlug}.pdf"`);
        res.send(buf);
      }
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Export failed.' });
    }
  });

  // ---- Health endpoint ----
  router.get('/health', (_req, res) => {
    res.json({ ok: true, mode: getRuntimeEnv().mode });
  });

  return router;
}
