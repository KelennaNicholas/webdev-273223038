import {
  createPostgresPool,
  initPostgresDb
} from './postgresDatabase.js';

const testMode = process.env.NODE_ENV === 'test';
const postgresUrl = testMode ? process.env.TEST_DATABASE_URL : process.env.DATABASE_URL;
if (!postgresUrl) {
  throw new Error(
    testMode
      ? 'Missing required environment variable: TEST_DATABASE_URL'
      : 'Missing required environment variable: DATABASE_URL'
  );
}
const db = createPostgresPool(postgresUrl);

export async function initDb() {
  await initPostgresDb(db);
}

export function getDb() {
  return db;
}
