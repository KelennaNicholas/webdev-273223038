import { getDb } from './database.js';

function pgQuery(database, sql, values = []) {
  return database.query(sql, values);
}

export function insertUser(email, passwordHash, database = getDb()) {
  const result = pgQuery(database,
    'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id',
    [email, passwordHash]
  );
  if (typeof result?.then === 'function') {
    return result.then((queryResult) => ({ id: queryResult.rows[0].id, email }));
  }
  return { id: result.rows[0].id, email };
}

export function findUserByEmail(email, database = getDb()) {
  const result = pgQuery(database,
    'SELECT * FROM users WHERE email = $1',
    [email]
  );
  if (typeof result?.then === 'function') {
    return result.then((queryResult) => queryResult.rows[0] || null);
  }
  return result.rows[0] || null;
}

export function findUserByGoogleSubject(googleSubject, database = getDb()) {
  const result = pgQuery(database,
    `SELECT users.id, users.email
     FROM google_accounts
     JOIN users ON users.id = google_accounts.user_id
     WHERE google_accounts.google_subject = $1`,
    [googleSubject]
  );
  if (typeof result?.then === 'function') {
    return result.then((queryResult) => queryResult.rows[0] || null);
  }
  return result.rows[0] || null;
}

export function findGoogleSubjectByUserId(userId, database = getDb()) {
  const result = pgQuery(database,
    'SELECT google_subject FROM google_accounts WHERE user_id = $1',
    [userId]
  );
  if (typeof result?.then === 'function') {
    return result.then((queryResult) => queryResult.rows[0] || null);
  }
  return result.rows[0] || null;
}

export async function insertGoogleAccount(googleSubject, userId, database = getDb()) {
  const result = await pgQuery(database,
    `INSERT INTO google_accounts (google_subject, user_id)
     VALUES ($1, $2)
     ON CONFLICT DO NOTHING
     RETURNING user_id`,
    [googleSubject, userId]
  );
  return result.rows[0] || null;
}

export async function insertGoogleUser(email, passwordHash, googleSubject, database = getDb()) {
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    const userResult = await client.query(
      'INSERT INTO users (email, password_hash) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING RETURNING id, email',
      [email, passwordHash]
    );
    if (!userResult.rows[0]) {
      await client.query('ROLLBACK');
      return null;
    }

    const accountResult = await client.query(
      `INSERT INTO google_accounts (google_subject, user_id)
       VALUES ($1, $2)
       ON CONFLICT DO NOTHING
       RETURNING user_id`,
      [googleSubject, userResult.rows[0].id]
    );
    if (!accountResult.rows[0]) {
      await client.query('ROLLBACK');
      return null;
    }

    await client.query('COMMIT');
    return userResult.rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export function insertUserSession(userId, tokenHash, expiresAt, database = getDb()) {
  return pgQuery(database,
    'INSERT INTO user_sessions (user_id, token_hash, expires_at) VALUES ($1, $2, $3)',
    [userId, tokenHash, expiresAt]
  );
}

export function deleteUserSession(tokenHash, database = getDb()) {
  return pgQuery(database, 'DELETE FROM user_sessions WHERE token_hash = $1', [tokenHash]);
}

export function findSessionUser(tokenHash, expiresAfter, database = getDb()) {
  const result = pgQuery(database,
    `SELECT users.id, users.email
     FROM user_sessions
     JOIN users ON users.id = user_sessions.user_id
     WHERE user_sessions.token_hash = $1 AND user_sessions.expires_at > $2`,
    [tokenHash, expiresAfter]
  );
  if (typeof result?.then === 'function') {
    return result.then((queryResult) => queryResult.rows[0] || null);
  }
  return result.rows[0] || null;
}
