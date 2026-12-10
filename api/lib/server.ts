import crypto from 'crypto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

let cachedClient: SupabaseClient | null = null;

export function getServiceSupabase(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    return null;
  }

  if (!cachedClient) {
    cachedClient = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  return cachedClient;
}

function getSessionSecret(): string {
  return process.env.SESSION_SECRET || 'dev-only-change-session-secret-in-vercel';
}

export function normalizeUsername(raw: string): string {
  return raw
    .toString()
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(
  password: string,
  storedHash: string
): {
  valid: boolean;
  needsUpgrade: boolean;
} {
  if (!storedHash) return { valid: false, needsUpgrade: false };

  if (storedHash.startsWith('scrypt:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 3) return { valid: false, needsUpgrade: false };

    const [, salt, originalHex] = parts;
    const derivedBuf = crypto.scryptSync(password, salt, 64);
    const originalBuf = Buffer.from(originalHex, 'hex');

    if (derivedBuf.length !== originalBuf.length) {
      return { valid: false, needsUpgrade: false };
    }

    return {
      valid: crypto.timingSafeEqual(derivedBuf, originalBuf),
      needsUpgrade: false,
    };
  }

  const left = Buffer.from(password, 'utf8');
  const right = Buffer.from(storedHash, 'utf8');
  const isMatch = left.length === right.length && crypto.timingSafeEqual(left, right);

  return {
    valid: isMatch,
    needsUpgrade: isMatch,
  };
}

export interface SessionPayload {
  username: string;
  displayName: string;
  exp: number;
}

export function signSessionToken(username: string, displayName: string): string {
  const payload: SessionPayload = {
    username: normalizeUsername(username),
    displayName: displayName.trim() || username,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');

  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(token?: string | null): SessionPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encodedPayload, signature] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');

  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    if (!parsed?.username || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null;
    }
    return {
      username: normalizeUsername(parsed.username),
      displayName: String(parsed.displayName || parsed.username),
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function extractBearerToken(req: any): string | null {
  const authHeader = req?.headers?.authorization || req?.headers?.Authorization;
  if (typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}
