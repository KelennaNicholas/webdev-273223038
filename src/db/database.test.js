import test from 'node:test';
import assert from 'node:assert/strict';
import { initDb, getDb } from './database.js';

test('database initializes and seeds correctly', async () => {
  await initDb();
  const db = getDb();

  const users = await db.query('SELECT * FROM users');
  assert.ok(users.rows.length > 0, 'Users table should be seeded');

  const groups = await db.query('SELECT * FROM study_groups ORDER BY id');
  assert.ok(groups.rows.length >= 2, 'Study groups table should have at least 2 seeded groups');
  assert.strictEqual(groups.rows[0].name, 'Math Wizards');
  assert.strictEqual(groups.rows[1].name, 'Code Crafters');
});

test('database migrations are tracked and duplicate memberships are rejected', async () => {
  await initDb();
  const db = getDb();
  const migrationResult = await db.query('SELECT version FROM schema_migrations ORDER BY version');
  assert.deepStrictEqual(migrationResult.rows.map((row) => row.version), [
    '001_core.sql',
    '002_memberships.sql',
    '003_user_sessions.sql',
    '004_group_collaboration.sql',
    '005_google_accounts.sql'
  ]);

  await db.query('DELETE FROM memberships WHERE student_id = $1 AND study_group_id = $2', [1, 1]);
  try {
    await db.query('INSERT INTO memberships (student_id, study_group_id) VALUES ($1, $2)', [1, 1]);
    await assert.rejects(
      db.query('INSERT INTO memberships (student_id, study_group_id) VALUES ($1, $2)', [1, 1]),
      (error) => error.code === '23505'
    );
  } finally {
    await db.query('DELETE FROM memberships WHERE student_id = $1 AND study_group_id = $2', [1, 1]);
  }
});
