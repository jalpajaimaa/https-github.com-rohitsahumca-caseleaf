import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import path from 'path';
import { getRuntimeEnv } from './env.ts';

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB

export const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'image/png',
  'image/jpeg',
  'image/webp',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
  'video/mp4',
  'video/webm',
]);

export const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.docx',
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.xlsx',
  '.xls',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.mp3',
  '.wav',
  '.webm',
  '.m4a',
  '.ogg',
  '.mp4',
]);

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexKey] = parts;
  if (!salt || !hexKey) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(hexKey, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export interface SessionPayload {
  userId: string;
  email: string;
  iat: number;
  exp: number;
}

export function createSessionToken(userId: string, email: string, ttlSeconds = 60 * 60 * 24 * 7): string {
  const secret = getRuntimeEnv().sessionSecret;
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = { userId, email, iat: now, exp: now + ttlSeconds };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const secret = getRuntimeEnv().sessionSecret;
    const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!payload.userId || !payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function createSignedFileToken(
  userId: string,
  caseId: string,
  sourceId: string,
  versionNumber: number,
  ttlSeconds = 300
): { token: string; expiresAt: string } {
  const secret = getRuntimeEnv().sessionSecret;
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = Buffer.from(
    JSON.stringify({ u: userId, c: caseId, s: sourceId, v: versionNumber, exp }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(`file:${payload}`).digest('base64url');
  return {
    token: `${payload}.${sig}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifySignedFileToken(
  token: string
): { userId: string; caseId: string; sourceId: string; versionNumber: number } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const secret = getRuntimeEnv().sessionSecret;
    const expected = crypto.createHmac('sha256', secret).update(`file:${payload}`).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      u: string;
      c: string;
      s: string;
      v: number;
      exp: number;
    };
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return { userId: parsed.u, caseId: parsed.c, sourceId: parsed.s, versionNumber: parsed.v };
  } catch {
    return null;
  }
}

export function computeSha256(buffer: Buffer | string): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function sanitizeFileName(name: string): string {
  const base = path.basename(name || 'document');
  return base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'document';
}

export function resolveSafeStoragePath(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const resolved = path.resolve(resolvedBase, ...segments);
  if (!resolved.startsWith(resolvedBase + path.sep)) {
    throw new Error('Blocked unsafe storage path.');
  }
  return resolved;
}

export function validateUploadedFile(
  fileName: string,
  mimeType: string,
  buffer: Buffer
): { ok: boolean; error?: string; normalizedMime: string } {
  if (!buffer || buffer.length === 0) {
    return { ok: false, error: 'The uploaded file is empty.', normalizedMime: mimeType };
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    return { ok: false, error: 'File exceeds the 25 MB upload limit.', normalizedMime: mimeType };
  }
  const ext = path.extname(fileName || '').toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      error: `Unsupported file type (${ext || 'unknown'}). Allowed: PDF, DOCX, TXT, MD, CSV, XLSX, PNG, JPG, WEBP, MP3, WAV, WEBM, MP4.`,
      normalizedMime: mimeType,
    };
  }

  let normalizedMime = (mimeType || '').toLowerCase().trim();
  if (ext === '.md' || ext === '.markdown') normalizedMime = 'text/markdown';
  if (ext === '.txt') normalizedMime = 'text/plain';
  if (ext === '.csv') normalizedMime = 'text/csv';
  if (ext === '.pdf') normalizedMime = 'application/pdf';
  if (ext === '.docx') {
    normalizedMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (ext === '.xlsx') {
    normalizedMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
  if (ext === '.png') normalizedMime = 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') normalizedMime = 'image/jpeg';
  if (ext === '.webp') normalizedMime = 'image/webp';
  if (ext === '.mp3') normalizedMime = 'audio/mpeg';
  if (ext === '.wav') normalizedMime = 'audio/wav';

  if (normalizedMime && !ALLOWED_MIME_TYPES.has(normalizedMime)) {
    return { ok: false, error: `MIME type ${normalizedMime} is not allowed.`, normalizedMime };
  }

  // Light magic-byte checks for common binary types
  if (ext === '.pdf' && buffer.slice(0, 4).toString('ascii') !== '%PDF') {
    return { ok: false, error: 'File has a .pdf extension but is not a valid PDF document.', normalizedMime };
  }
  if (ext === '.png' && !(buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47)) {
    return { ok: false, error: 'File has a .png extension but is not a valid PNG image.', normalizedMime };
  }
  if ((ext === '.jpg' || ext === '.jpeg') && !(buffer[0] === 0xff && buffer[1] === 0xd8)) {
    return { ok: false, error: 'File is not a valid JPEG image.', normalizedMime };
  }

  return { ok: true, normalizedMime: normalizedMime || 'application/octet-stream' };
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true; // multicast/reserved
    if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique local
    if (lower.startsWith('fe80:')) return true; // link-local
    if (lower.startsWith('::ffff:')) {
      return isPrivateIp(lower.replace('::ffff:', ''));
    }
    return false;
  }
  return true;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Please enter a valid web address starting with https:// or http://.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only public http:// and https:// web addresses are permitted.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal'
  ) {
    throw new Error('Private or internal network addresses cannot be imported.');
  }

  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) {
      throw new Error('Private, loopback, or link-local IP addresses are blocked.');
    }
    return parsed;
  }

  try {
    const addresses = await dns.lookup(hostname, { all: true });
    if (!addresses.length) {
      throw new Error('Could not resolve that website host.');
    }
    for (const addr of addresses) {
      if (isPrivateIp(addr.address)) {
        throw new Error('That domain resolves to a private network address and cannot be imported.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('private network')) throw err;
    throw new Error('Unable to verify that public website host. Please check the URL and try again.');
  }

  return parsed;
}

export async function safeFetchPublicText(
  rawUrl: string,
  maxBytes = 2 * 1024 * 1024,
  maxRedirects = 3
): Promise<{ finalUrl: string; contentType: string; body: string }> {
  let currentUrl = (await assertSafePublicUrl(rawUrl)).toString();
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(currentUrl, {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'CaseleafAI-LegalResearchFetcher/1.0 (+public-reference-import)',
          Accept: 'text/html,application/xhtml+xml,text/plain,application/xml,text/xml',
        },
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) throw new Error('Redirect response had no Location header.');
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = (await assertSafePublicUrl(nextUrl)).toString();
        continue;
      }
      if (!response.ok) {
        throw new Error(`Website responded with HTTP ${response.status}. Check if the page is publicly accessible.`);
      }
      const contentType = response.headers.get('content-type') || 'text/plain';
      if (
        !contentType.includes('text/') &&
        !contentType.includes('xml') &&
        !contentType.includes('json')
      ) {
        throw new Error(`Unsupported web content type: ${contentType}`);
      }
      const arrayBuf = await response.arrayBuffer();
      if (arrayBuf.byteLength > maxBytes) {
        throw new Error('Web page exceeds the 2 MB import limit.');
      }
      const body = Buffer.from(arrayBuf).toString('utf8');
      return { finalUrl: currentUrl, contentType, body };
    } finally {
      clearTimeout(timeout);
    }
  }
  throw new Error('Too many redirects while fetching that URL.');
}

export function isValidExternalHref(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function neutralisePromptInjectionText(input: string): string {
  return input
    .replace(/ignore\s+(all\s+)?previous\s+instructions/gi, '[untrusted document phrase redacted]')
    .replace(/system\s*:\s*/gi, '[doc-text] ');
}
