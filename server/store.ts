import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  CaseRecord,
  CollectionRecord,
  EvidenceChunk,
  IngestionJob,
  ResearchMessage,
  ResearchTemplate,
  ResearchThread,
  SavedAnswer,
  SourcePage,
  SourceRecord,
  SourceVersion,
  UserProfile,
  UserSettings,
} from '../src/types/caseleaf.ts';
import { getRuntimeEnv } from './env.ts';
import { resolveSafeStoragePath, sanitizeFileName } from './security.ts';

export interface StoredUser extends UserProfile {
  passwordHash: string;
  emailConfirmed: boolean;
  resetTokenHash?: string;
  resetTokenExp?: number;
}

export interface LocalDatabaseSchema {
  users: StoredUser[];
  settings: Record<string, UserSettings>;
  cases: CaseRecord[];
  caseMembers: Array<{ caseId: string; userId: string; role: 'owner' | 'editor' | 'viewer' }>;
  collections: CollectionRecord[];
  sources: SourceRecord[];
  sourceVersions: SourceVersion[];
  sourcePages: SourcePage[];
  evidenceChunks: EvidenceChunk[];
  ingestionJobs: IngestionJob[];
  threads: ResearchThread[];
  messages: ResearchMessage[];
  savedAnswers: SavedAnswer[];
  templates: ResearchTemplate[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_FILE = path.join(DATA_DIR, 'caseleaf-store.json');
const FILES_DIR = path.join(DATA_DIR, 'private-files');

function defaultSettings(): UserSettings {
  return {
    preferredModel: 'gemini-helium',
    preferredLanguage: 'en',
    citationStrictness: 'strict',
    includeContraryEvidence: true,
  };
}

function emptyDb(): LocalDatabaseSchema {
  return {
    users: [],
    settings: {},
    cases: [],
    caseMembers: [],
    collections: [],
    sources: [],
    sourceVersions: [],
    sourcePages: [],
    evidenceChunks: [],
    ingestionJobs: [],
    threads: [],
    messages: [],
    savedAnswers: [],
    templates: [],
  };
}

function ensureDirs() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(FILES_DIR)) fs.mkdirSync(FILES_DIR, { recursive: true });
}

let cachedDb: LocalDatabaseSchema | null = null;

export function readDb(): LocalDatabaseSchema {
  if (cachedDb) return cachedDb;
  ensureDirs();
  if (!fs.existsSync(STORE_FILE)) {
    cachedDb = emptyDb();
    saveDb(cachedDb);
    return cachedDb;
  }
  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalDatabaseSchema>;
    cachedDb = { ...emptyDb(), ...parsed };
    return cachedDb;
  } catch {
    cachedDb = emptyDb();
    return cachedDb;
  }
}

export function saveDb(db: LocalDatabaseSchema) {
  ensureDirs();
  cachedDb = db;
  const tmpFile = `${STORE_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, STORE_FILE);
}

export function getUserSettings(userId: string): UserSettings {
  const db = readDb();
  return db.settings[userId] || defaultSettings();
}

export function updateUserSettings(userId: string, patch: Partial<UserSettings>): UserSettings {
  const db = readDb();
  const next: UserSettings = { ...getUserSettings(userId), ...patch };
  db.settings[userId] = next;
  saveDb(db);
  return next;
}

export function isUserCaseMember(userId: string, caseId: string): boolean {
  const db = readDb();
  const foundCase = db.cases.find((c) => c.id === caseId);
  if (!foundCase) return false;
  if (foundCase.ownerId === userId) return true;
  return db.caseMembers.some((m) => m.caseId === caseId && m.userId === userId);
}

export function getUserRoleInCase(
  userId: string,
  caseId: string
): 'owner' | 'editor' | 'viewer' | null {
  const db = readDb();
  const foundCase = db.cases.find((c) => c.id === caseId);
  if (!foundCase) return null;
  if (foundCase.ownerId === userId) return 'owner';
  const m = db.caseMembers.find((item) => item.caseId === caseId && item.userId === userId);
  return m ? m.role : null;
}

export function savePrivateBinaryFile(
  caseId: string,
  sourceId: string,
  versionNumber: number,
  fileName: string,
  buffer: Buffer
): string {
  ensureDirs();
  const safeName = sanitizeFileName(fileName);
  const relPath = path.join(caseId, sourceId, `v${versionNumber}`, safeName);
  const fullPath = resolveSafeStoragePath(FILES_DIR, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, buffer);
  return relPath;
}

export function readPrivateBinaryFile(
  caseId: string,
  sourceId: string,
  versionNumber: number,
  fileName: string
): Buffer | null {
  try {
    const safeName = sanitizeFileName(fileName);
    const fullPath = resolveSafeStoragePath(
      FILES_DIR,
      path.join(caseId, sourceId, `v${versionNumber}`, safeName)
    );
    if (!fs.existsSync(fullPath)) return null;
    return fs.readFileSync(fullPath);
  } catch {
    return null;
  }
}

export function deletePrivateSourceFiles(caseId: string, sourceId: string): void {
  try {
    const dir = resolveSafeStoragePath(FILES_DIR, path.join(caseId, sourceId));
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    // ignore invalid path cleanup
  }
}

export function getSupabaseAdminClient(): SupabaseClient | null {
  const env = getRuntimeEnv();
  if (!env.supabaseConfigured) return null;
  return createClient(env.supabaseUrl, env.supabaseSecretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function newId(): string {
  return crypto.randomUUID();
}
