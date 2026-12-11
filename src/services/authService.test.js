import test from 'node:test';
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import { initDb, getDb } from '../db/database.js';
import {
  registerUser,
  authenticateUser,
  createUserSession,
  authenticateSession,
  findOrCreateGoogleUser,
  linkGoogleAccount
} from './authService.js';

function googleRaceDatabase({ subjects = [], emails = [], userSubjects = [], accountInserts = [] } = {}) {
  const nextRow = (queue) => queue.length > 0 ? queue.shift() : null;
  return {
    async query(sql) {
      if (sql.includes('JOIN users ON users.id = google_accounts.user_id')) {
        const row = nextRow(subjects);
        return { rows: row ? [row] : [] };
      }
      if (sql.startsWith('SELECT * FROM users WHERE email')) {
        const row = nextRow(emails);
        return { rows: row ? [row] : [] };
      }
      if (sql.startsWith('SELECT id, email FROM users WHERE id')) {
        return { rows: [{ id: 42, email: 'google-race@example.com' }] };
      }
      if (sql.startsWith('SELECT google_subject FROM google_accounts')) {
        const row = nextRow(userSubjects);
        return { rows: row ? [row] : [] };
      }
      if (sql.startsWith('INSERT INTO google_accounts')) {
        const row = nextRow(accountInserts);
        return { rows: row ? [row] : [] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
    async connect() {
      return {
        async query(sql) {
          if (sql.startsWith('INSERT INTO users')) {
            return { rows: [] };
          }
          return { rows: [] };
        },
        release() {}
      };
    }
  };
}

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

test('AC-2 Google sign-in creates a provider account and links only after explicit sign-in', async () => {
  await initDb();
  const suffix = randomUUID();
  const localEmail = `google-link-${suffix}@example.com`;
  const localUser = await registerUser(localEmail, 'securePassword123');

  await assert.rejects(
    findOrCreateGoogleUser(`google-${suffix}`, localEmail),
    (error) => error.code === 'account_not_linked'
  );

  const linkedUser = await linkGoogleAccount(localUser.id, `google-${suffix}`);
  assert.strictEqual(linkedUser.id, localUser.id);
  assert.deepStrictEqual(await findOrCreateGoogleUser(`google-${suffix}`, localEmail), {
    id: localUser.id,
    email: localEmail
  });

  const otherUser = await registerUser(`other-${suffix}@example.com`, 'securePassword123');
  await assert.rejects(
    linkGoogleAccount(otherUser.id, `google-${suffix}`),
    (error) => error.code === 'google_account_in_use'
  );
  await assert.rejects(
    linkGoogleAccount(localUser.id, `another-google-${suffix}`),
    (error) => error.code === 'google_already_linked'
  );
  await assert.rejects(
    linkGoogleAccount(2_147_483_647, `missing-google-${suffix}`),
    (error) => error.code === 'session_expired'
  );

  const newGoogleUser = await findOrCreateGoogleUser(
    `new-google-${suffix}`,
    `new-google-${suffix}@example.com`
  );
  assert.ok(newGoogleUser.id);
  assert.strictEqual(
    (await findOrCreateGoogleUser(`new-google-${suffix}`, `new-google-${suffix}@example.com`)).id,
    newGoogleUser.id
  );
});

test('Google account creation resolves concurrent provider and email conflicts', async () => {
  const linkedUser = { id: 42, email: 'google-race@example.com' };
  const racedLink = googleRaceDatabase({ subjects: [null, linkedUser], emails: [null] });
  assert.deepStrictEqual(await findOrCreateGoogleUser('race-subject', linkedUser.email, racedLink), linkedUser);

  const racedEmail = googleRaceDatabase({
    subjects: [null, null],
    emails: [null, { id: 43, email: linkedUser.email }]
  });
  await assert.rejects(
    findOrCreateGoogleUser('race-email-subject', linkedUser.email, racedEmail),
    (error) => error.code === 'account_not_linked'
  );

  await assert.rejects(
    findOrCreateGoogleUser('race-unresolved-subject', linkedUser.email, googleRaceDatabase()),
    /Google account could not be created/
  );
});

test('Google account linking resolves concurrent link conflicts without merging accounts', async () => {
  const user = { id: 42, email: 'google-race@example.com' };
  const linkedByRace = googleRaceDatabase({
    subjects: [null, user],
    userSubjects: [null],
    accountInserts: [null]
  });
  assert.deepStrictEqual(await linkGoogleAccount(user.id, 'race-subject', linkedByRace), user);

  const linkedElsewhere = googleRaceDatabase({
    subjects: [null, { id: 43, email: 'other@example.com' }],
    userSubjects: [null],
    accountInserts: [null]
  });
  await assert.rejects(
    linkGoogleAccount(user.id, 'race-subject', linkedElsewhere),
    (error) => error.code === 'google_account_in_use'
  );

  const userAlreadyLinked = googleRaceDatabase({
    subjects: [null, null],
    userSubjects: [null, { google_subject: 'another-subject' }],
    accountInserts: [null]
  });
  await assert.rejects(
    linkGoogleAccount(user.id, 'race-subject', userAlreadyLinked),
    (error) => error.code === 'google_already_linked'
  );

  await assert.rejects(
    linkGoogleAccount(user.id, 'race-subject', googleRaceDatabase({
      subjects: [null, null],
      userSubjects: [null, null],
      accountInserts: [null]
    })),
    /Google account could not be linked/
  );
});
