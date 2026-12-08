import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const testArguments = process.argv.slice(2);
const testEnvironment = { ...process.env, NODE_ENV: 'test' };
let containerName;

function runNodeTests(env) {
  const result = spawnSync(process.execPath, testArguments, { env, stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function docker(args, options = {}) {
  return execFileSync('docker', args, { encoding: 'utf8', ...options })?.trim() ?? '';
}

let exitCode;
try {
  if (testEnvironment.TEST_DATABASE_URL) {
    testEnvironment.DATABASE_URL = testEnvironment.TEST_DATABASE_URL;
    exitCode = runNodeTests(testEnvironment);
  } else {
    containerName = `study-groups-test-${randomUUID()}`;
    docker([
      'run', '--detach', '--rm',
      '--name', containerName,
      '--env', 'POSTGRES_USER=postgres',
      '--env', 'POSTGRES_PASSWORD=postgres',
      '--env', 'POSTGRES_DB=study_groups_test',
      '--publish', '127.0.0.1::5432',
      'postgres:16'
    ]);

    const portBinding = docker(['port', containerName, '5432/tcp']);
    const port = portBinding.slice(portBinding.lastIndexOf(':') + 1);
    const databaseUrl = `postgresql://postgres:postgres@127.0.0.1:${port}/study_groups_test`;
    testEnvironment.TEST_DATABASE_URL = databaseUrl;
    testEnvironment.DATABASE_URL = databaseUrl;

    let ready = false;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      try {
        const result = docker([
          'exec', containerName, 'psql',
          '-U', 'postgres',
          '-d', 'study_groups_test',
          '-Atqc', 'SELECT 1'
        ]);
        if (result !== '1') throw new Error('PostgreSQL is not ready.');
        ready = true;
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }

    if (!ready) throw new Error('The disposable PostgreSQL test database did not become ready.');
    testEnvironment.TEST_DATABASE_URL = databaseUrl;
    testEnvironment.DATABASE_URL = databaseUrl;
    exitCode = runNodeTests(testEnvironment);
  }
} catch (error) {
  console.error(error.message);
  exitCode = 1;
} finally {
  if (containerName) {
    try {
      docker(['rm', '--force', containerName], { stdio: 'ignore' });
    } catch (error) {
      console.error(`Could not remove disposable test database ${containerName}: ${error.message}`);
      exitCode = 1;
    }
  }
}

process.exitCode = exitCode;
