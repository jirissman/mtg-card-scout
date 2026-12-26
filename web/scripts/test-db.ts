// Starts a disposable, real PostgreSQL server for the database tests and prints its TEST_DATABASE_URL.
// The server binaries install on first run into web/.cache, so normal installs and deploys never fetch them.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const VERSION = '17.9.0-beta.16';
const cacheDir = join(import.meta.dirname, '..', '.cache', `embedded-postgres-${VERSION}`);
const port = Number(process.env.TEST_DATABASE_PORT ?? 35472);
const user = 'scout';
const password = 'local-test-only';
const database = 'scout_test';

type EmbeddedPostgres = {
  initialise(): Promise<void>;
  start(): Promise<void>;
  createDatabase(name: string): Promise<void>;
  stop(): Promise<void>;
};
type EmbeddedPostgresClass = new (options: Record<string, unknown>) => EmbeddedPostgres;

// Builds the install beside the cache and renames it into place only when complete,
// so an interrupted or failed install never leaves a cache that looks ready.
function install(): void {
  console.log(`Installing embedded-postgres ${VERSION} into ${cacheDir} (first run only)…`);
  const partial = `${cacheDir}.partial`;
  rmSync(partial, { recursive: true, force: true });
  try {
    execFileSync('npm', ['install', '--prefix', partial, '--no-audit', '--no-fund', '--ignore-scripts', `embedded-postgres@${VERSION}`], {
      stdio: 'inherit'
    });
    const binaries = join(partial, 'node_modules', '@embedded-postgres', `${process.platform}-${process.arch}`);
    const hydrate = join(binaries, 'scripts', 'hydrate-symlinks.js');
    if (existsSync(hydrate)) execFileSync(process.execPath, [hydrate], { cwd: binaries, stdio: 'inherit' });
    renameSync(partial, cacheDir);
  } finally {
    rmSync(partial, { recursive: true, force: true });
  }
}

const manifest = join(cacheDir, 'node_modules', 'embedded-postgres', 'package.json');
if (!existsSync(manifest)) {
  rmSync(cacheDir, { recursive: true, force: true });
  install();
}
const entry = createRequire(manifest).resolve('embedded-postgres');
const { default: Postgres } = (await import(pathToFileURL(entry).href)) as { default: EmbeddedPostgresClass };

const server = new Postgres({
  databaseDir: mkdtempSync(join(tmpdir(), 'scout-test-postgres-')),
  user,
  password,
  port,
  persistent: false,
  initdbFlags: ['--auth-host=scram-sha-256', '--encoding=UTF8'],
  postgresFlags: ['-h', '127.0.0.1', '-k', ''],
  onLog: () => undefined
});
await server.initialise();
await server.start();
await server.createDatabase(database);

console.log(`\nexport TEST_DATABASE_URL=postgresql://${user}:${password}@127.0.0.1:${String(port)}/${database}`);
console.log('Ready. The data is temporary and is deleted when you stop this with Ctrl-C.');

const shutdown = (): void => {
  void server.stop().then(() => process.exit(0));
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
