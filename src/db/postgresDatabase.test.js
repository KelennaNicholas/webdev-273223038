import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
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
      '004_group_collaboration.sql',
      '005_google_accounts.sql'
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

test('Postgres migrations handle existing tables without migration tracking', { skip: !testDatabaseUrl }, async () => {
  const adminPool = createPostgresPool(testDatabaseUrl);
  const schemaName = `migration_test_${randomUUID().replaceAll('-', '')}`;
  const pool = new Pool({
    connectionString: testDatabaseUrl,
    options: `-c search_path=${schemaName}`
  });

  try {
    await adminPool.query(`CREATE SCHEMA "${schemaName}"`);
    const coreMigration = await readFile(
      new URL('./migrations/postgres/001_core.sql', import.meta.url),
      'utf8'
    );
    await pool.query(coreMigration);

    await initPostgresDb(pool);

    assert.deepStrictEqual(await getPostgresMigrationVersions(pool), [
      '001_core.sql',
      '002_memberships.sql',
      '003_user_sessions.sql',
      '004_group_collaboration.sql',
      '005_google_accounts.sql'
    ]);
  } finally {
    await pool.end();
    await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    await adminPool.end();
  }
});
