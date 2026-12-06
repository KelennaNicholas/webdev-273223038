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

export function insertUserSession(userId, tokenHash, expiresAt, database = getDb()) {
  return pgQuery(database,
    'INSERT INTO user_sessions (user_id, token_hash, expires_at) VALUES ($1, $2, $3)',
    [userId, tokenHash, expiresAt]
  );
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
