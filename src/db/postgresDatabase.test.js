import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPostgresPool,
  getPostgresMigrationVersions,
  initPostgresDb,
  runPostgresMigrations
} from './postgresDatabase.js';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

test('Postgres migrations apply once and are tracked in order', { skip: !testDatabaseUrl }, async () => {
  const pool = createPostgresPool(testDatabaseUrl);
  try {
    const expected = [
      '001_core.sql',
      '002_memberships.sql',
      '003_user_sessions.sql',
      '004_group_collaboration.sql'
    ];

    await runPostgresMigrations(pool);
    assert.deepStrictEqual(await runPostgresMigrations(pool), []);
    assert.deepStrictEqual(await getPostgresMigrationVersions(pool), expected);

    await initPostgresDb(pool);
    const users = await pool.query('SELECT email FROM users');
    assert.ok(users.rows.some((row) => row.email === 'student@example.com'));
  } finally {
    await pool.end();
  }
});