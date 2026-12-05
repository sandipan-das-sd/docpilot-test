// Tiny JSON "database".
// readDb() returns a fresh copy of the data; writeDb() saves the whole copy back.
// The file on disk is updated after every write so data survives a restart.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';

let state = null;
let saving = Promise.resolve();

const REFERRAL_CODE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

export function generateReferralCode() {
  let code = '';
  for (let i = 0; i < 6; i++) 
    code += REFERRAL_CODE_CHARS[crypto.randomInt(REFERRAL_CODE_CHARS.length)];
  return code;
}

// Picks a code not already used by another user.
export function uniqueReferralCode(db) {
  const used = new Set(db.users.map((u) => u.referralCode).filter(Boolean));
  let code;
  do {
    code = generateReferralCode();
  } while (used.has(code));
  return code;
}

// Old seeded/live users may not have a referral code yet. Back-fill once on load.
function backfillReferralCodes(db) {
  let changed = false;
  for (const user of db.users) {
    if (!user.referralCode) {
      user.referralCode = uniqueReferralCode(db);
      changed = true;
    }
    if (user.referralCount === undefined) {
      user.referralCount = 0;
      changed = true;
    }
  }
  return changed;
}

async function load() {
  if (state) return;
  if (!existsSync(config.dbPath)) {
    throw new Error(`Database not found at ${config.dbPath}. Run "npm run seed" first.`);
  }
  state = JSON.parse(await readFile(config.dbPath, 'utf8'));
  if (backfillReferralCodes(state)) {
    await mkdir(path.dirname(config.dbPath), { recursive: true });
    await writeFile(config.dbPath, JSON.stringify(state, null, 2));
  }
}

export async function readDb() {
  await load();
  return structuredClone(state);
}

export async function writeDb(db) {
  state = structuredClone(db);
  const snapshot = JSON.stringify(state, null, 2);
  saving = saving.then(async () => {
    await mkdir(path.dirname(config.dbPath), { recursive: true });
    await writeFile(config.dbPath, snapshot);
  });
  await saving;
}

export function resetDbCache() {
  state = null;
}

export function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}
