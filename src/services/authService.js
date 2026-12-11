import crypto from 'node:crypto';
import { getDb } from '../db/database.js';
import {
  insertUser,
  findUserByEmail,
  findUserByGoogleSubject,
  findGoogleSubjectByUserId,
  insertGoogleAccount,
  insertGoogleUser,
  insertUserSession,
  deleteUserSession,
  findSessionUser
} from '../db/authRepository.js';
import { SEEDED_PASSWORD_HASH, SEEDED_USER_EMAIL } from '../db/seedData.js';

const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

export class GoogleAccountError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'GoogleAccountError';
    this.code = code;
  }
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string') {
    return false;
  }
  const [salt, key, extra] = storedHash.split(':');
  if (extra !== undefined || !/^[0-9a-f]{32}$/.test(salt) || !/^[0-9a-f]{128}$/.test(key)) {
    return false;
  }
  const hashBuffer = crypto.scryptSync(password, salt, 64);
  const keyBuffer = Buffer.from(key, 'hex');
  return crypto.timingSafeEqual(hashBuffer, keyBuffer);
}

export async function registerUser(email, password, database = getDb()) {
  const passwordHash = hashPassword(password);
  try {
    return await insertUser(email, passwordHash, database);
  } catch (err) {
    if (err.message?.includes('UNIQUE constraint failed') || err.code === '23505') {
      throw new Error('Email already registered');
    }
    throw err;
  }
}

export async function authenticateUser(email, password, database = getDb()) {
  const user = await findUserByEmail(email, database);
  if (!user) {
    return null;
  }
  if (
    process.env.NODE_ENV !== 'test'
    && user.email === SEEDED_USER_EMAIL
    && user.password_hash === SEEDED_PASSWORD_HASH
  ) {
    return null;
  }
  const isValid = verifyPassword(password, user.password_hash);
  if (!isValid) {
    return null;
  }
  return { id: user.id, email: user.email };
}

export async function findOrCreateGoogleUser(googleSubject, email, database = getDb()) {
  const linkedUser = await findUserByGoogleSubject(googleSubject, database);
  if (linkedUser) {
    return linkedUser;
  }

  if (await findUserByEmail(email, database)) {
    throw new GoogleAccountError(
      'account_not_linked',
      'Sign in with your existing account, then link Google from your account settings.'
    );
  }

  const passwordHash = hashPassword(crypto.randomBytes(32).toString('hex'));
  const createdUser = await insertGoogleUser(email, passwordHash, googleSubject, database);
  if (createdUser) {
    return createdUser;
  }

  const linkedAfterRace = await findUserByGoogleSubject(googleSubject, database);
  if (linkedAfterRace) {
    return linkedAfterRace;
  }
  if (await findUserByEmail(email, database)) {
    throw new GoogleAccountError(
      'account_not_linked',
      'Sign in with your existing account, then link Google from your account settings.'
    );
  }
  throw new Error('Google account could not be created.');
}

export async function linkGoogleAccount(userId, googleSubject, database = getDb()) {
  const user = await findUserById(userId, database);
  if (!user) {
    throw new GoogleAccountError('session_expired', 'Sign in again before linking Google.');
  }

  const linkedUser = await findUserByGoogleSubject(googleSubject, database);
  if (linkedUser) {
    if (linkedUser.id !== userId) {
      throw new GoogleAccountError(
        'google_account_in_use',
        'This Google account is already linked to another account.'
      );
    }
    return user;
  }

  const existingGoogleAccount = await findGoogleSubjectByUserId(userId, database);
  if (existingGoogleAccount) {
    throw new GoogleAccountError(
      'google_already_linked',
      'A Google account is already linked to this account.'
    );
  }

  const inserted = await insertGoogleAccount(googleSubject, userId, database);
  if (inserted) {
    return user;
  }

  const linkedAfterRace = await findUserByGoogleSubject(googleSubject, database);
  if (linkedAfterRace?.id === userId) {
    return user;
  }
  if (linkedAfterRace) {
    throw new GoogleAccountError(
      'google_account_in_use',
      'This Google account is already linked to another account.'
    );
  }
  if (await findGoogleSubjectByUserId(userId, database)) {
    throw new GoogleAccountError(
      'google_already_linked',
      'A Google account is already linked to this account.'
    );
  }
  throw new Error('Google account could not be linked.');
}

async function findUserById(userId, database) {
  const result = await database.query('SELECT id, email FROM users WHERE id = $1', [userId]);
  return result.rows[0] || null;
}

export async function createUserSession(userId, database = getDb(), now = Date.now()) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = now + SESSION_DURATION_MS;
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  await insertUserSession(userId, tokenHash, expiresAt, database);
  return { token, expiresAt };
}

export async function revokeUserSession(token, database = getDb()) {
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) {
    return false;
  }
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  await deleteUserSession(tokenHash, database);
  return true;
}

export async function authenticateSession(token, database = getDb(), now = Date.now()) {
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) {
    return null;
  }
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const user = await findSessionUser(tokenHash, now, database);
  return user || null;
}
