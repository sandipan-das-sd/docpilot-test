import crypto from 'node:crypto';
import { readDb } from './db.js';
import { config } from './config.js';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const check = crypto.scryptSync(password, salt, 32);
  return crypto.timingSafeEqual(check, Buffer.from(hash, 'hex'));
}

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function sign(payload) {
  return crypto.createHmac('sha256', config.authSecret).update(payload).digest('base64url');
}

// Token = base64url(JSON payload) + "." + HMAC signature of that payload.
// Forging one without authSecret is infeasible; tampering invalidates the signature.
export function issueToken(userId) {
  const payload = Buffer.from(JSON.stringify({ uid: userId, exp: Date.now() + TOKEN_TTL_MS })).toString(
    'base64url',
  );
  return `${payload}.${sign(payload)}`;
}

function parseToken(token) {
  const [payload, signature] = String(token).split('.');
  if (!payload || !signature) return null;

  const expectedSig = Buffer.from(sign(payload));
  const givenSig = Buffer.from(signature);
  if (givenSig.length !== expectedSig.length || !crypto.timingSafeEqual(givenSig, expectedSig)) return null;

  let data;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!data.uid || !data.exp || data.exp < Date.now()) return null;
  return data.uid;
}

export async function requireAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  const uid = token ? parseToken(token) : null;
  if (!uid) return res.status(401).json({ error: 'UNAUTHORIZED' });

  const db = await readDb();
  if (!db.users.some((u) => u.id === uid)) return res.status(401).json({ error: 'UNAUTHORIZED' });

  req.userId = uid;
  next();
}
