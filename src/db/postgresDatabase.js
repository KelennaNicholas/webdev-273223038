import { Pool } from 'pg';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const migrationsDirectory = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'migrations',
  'postgres'
);

const seededPasswordHash = '737475647967726f7570737365656421:faadcb76da7362749289bd2adf0f0c52cb358d4735909218a2475d9d09514abf26fe7acc5903e579592cbc894a4418e716fc5d9f601534522afaa8de3eb47b76';

export function createPostgresPool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) {
    throw new Error('Missing required environment variable: DATABASE_URL');
  }
  return new Pool({ connectionString });
}

export async function getPostgresMigrationVersions(pool) {
  const result = await pool.query('SELECT version FROM schema_migrations ORDER BY version');
  return result.rows.map((row) => row.version);
}

export async function runPostgresMigrations(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const appliedVersions = new Set(await getPostgresMigrationVersions(pool));
  const migrationFiles = (await fs.readdir(migrationsDirectory))
    .filter((file) => file.endsWith('.sql'))
    .sort();
  const appliedNow = [];

  for (const migrationFile of migrationFiles) {
    if (appliedVersions.has(migrationFile)) continue;

    const sql = await fs.readFile(path.join(migrationsDirectory, migrationFile), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const idempotentSql = sql.replace(
        /\bCREATE TABLE\s+(?!IF NOT EXISTS\b)/gi,
        'CREATE TABLE IF NOT EXISTS '
      );
      await client.query(idempotentSql);
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [migrationFile]);
      await client.query('COMMIT');
      appliedNow.push(migrationFile);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  return appliedNow;
}

export async function initPostgresDb(pool = createPostgresPool()) {
  await runPostgresMigrations(pool);

  const userCount = await pool.query('SELECT COUNT(*)::int AS count FROM users');
  if (userCount.rows[0].count === 0) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const user = await client.query(
        'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id',
        ['student@example.com', seededPasswordHash]
      );
      await client.query(
        `INSERT INTO study_groups (name, subject, description, creator_id)
         VALUES ($1, $2, $3, $4), ($5, $6, $7, $4)`,
        [
          'Math Wizards',
          'Mathematics',
          'Calculus and linear algebra study group',
          user.rows[0].id,
          'Code Crafters',
          'Computer Science',
          'Algorithms and web development practice'
        ]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  await pool.query(
    `UPDATE users
     SET password_hash = $1
     WHERE email = $2 AND password_hash = $3`,
    [seededPasswordHash, 'student@example.com', 'hashed_password_123']
  );
}