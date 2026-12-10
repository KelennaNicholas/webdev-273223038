import test from 'node:test';
import assert from 'node:assert';
import { initDb, getDb } from '../db/database.js';
import {
  registerUser,
  authenticateUser,
  createUserSession,
  authenticateSession
} from './authService.js';

test('AC-1 & sign-in: register and authenticate user successfully', async () => {
  await initDb();
  const email = `test_${Date.now()}@example.com`;
  const password = 'securePassword123';

  const user = await registerUser(email, password);
  assert.ok(user.id, 'Registered user should have an ID');
  assert.strictEqual(user.email, email);

  const authUser = await authenticateUser(email, password);
  assert.ok(authUser, 'Authentication should succeed with correct credentials');
  assert.strictEqual(authUser.email, email);

  const failedAuth = await authenticateUser(email, 'wrongPassword');
  assert.strictEqual(failedAuth, null, 'Authentication should fail with incorrect password');
});

test('AC-1 authentication rejects missing users and malformed password hashes', async () => {
  let storedUser;
  const sessions = new Map();
  const database = {
    async query(sql, values) {
      if (sql.startsWith('INSERT INTO users')) {
        storedUser = { id: 17, email: values[0], password_hash: values[1] };
        return { rows: [{ id: storedUser.id }] };
      }
      if (sql.startsWith('SELECT * FROM users')) {
        return { rows: storedUser?.email === values[0] ? [storedUser] : [] };
      }
      if (sql.startsWith('INSERT INTO user_sessions')) {
        sessions.set(values[1], { user_id: values[0], expires_at: values[2] });
        return { rows: [] };
      }
      if (sql.includes('FROM user_sessions')) {
        const session = sessions.get(values[0]);
        return {
          rows: session && session.expires_at > values[1]
            ? [{ id: session.user_id, email: storedUser.email }]
            : []
        };
      }
      throw new Error(`Unexpected query: ${sql}`);
    }
  };

  assert.strictEqual(await authenticateUser('missing@example.com', 'password', database), null);
  const registered = await registerUser('auth-coverage@example.com', 'password', database);
  assert.strictEqual(registered.id, 17);
  assert.ok(await authenticateUser(registered.email, 'password', database));
  assert.strictEqual(await authenticateUser(registered.email, 'incorrect', database), null);

  const validHash = storedUser.password_hash;
  for (const passwordHash of [
    null,
    'malformed',
    `not-a-salt:${validHash.split(':')[1]}`,
    `${validHash.split(':')[0]}:short`,
    `${validHash}:extra`
  ]) {
    storedUser.password_hash = passwordHash;
    assert.strictEqual(await authenticateUser(registered.email, 'password', database), null);
  }
  storedUser.password_hash = validHash;

  const session = await createUserSession(registered.id, database, 1000);
  assert.strictEqual(session.expiresAt, 1000 + 7 * 24 * 60 * 60 * 1000);
  assert.strictEqual(await authenticateSession(null, database, 1000), null);
  assert.strictEqual(await authenticateSession('not-a-token', database, 1000), null);
  assert.deepStrictEqual(await authenticateSession(session.token, database, 1000), {
    id: registered.id,
    email: registered.email
  });
  assert.strictEqual(
    await authenticateSession(session.token, database, session.expiresAt),
    null
  );
});

test('AC-1 registration reports duplicate emails and rethrows unrelated database errors', async () => {
  for (const duplicateError of [
    Object.assign(new Error('UNIQUE constraint failed: users.email')),
    { code: '23505' }
  ]) {
    await assert.rejects(
      registerUser('duplicate@example.com', 'password', {
        query: async () => { throw duplicateError; }
      }),
      /Email already registered/
    );
  }

  const databaseError = new Error('database unavailable');
  await assert.rejects(
    registerUser('error@example.com', 'password', {
      query: async () => { throw databaseError; }
    }),
    (error) => error === databaseError
  );
});
