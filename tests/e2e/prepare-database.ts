import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { database } from './environment.ts';

// Drops and recreates the end-to-end database with the same role grants as development.
const grants = readFileSync(new URL('../../ops/postgres/init.sql', import.meta.url), 'utf8')
  .split('\n')
  .filter((line) => line.startsWith('ALTER DEFAULT PRIVILEGES'));

const script = [
  `DROP DATABASE IF EXISTS ${database} WITH (FORCE);`,
  `CREATE DATABASE ${database} OWNER omnethry_migrator;`,
  `\\connect ${database}`,
  ...grants,
].join('\n');

const composeFile = fileURLToPath(new URL('../../ops/compose.dev.yaml', import.meta.url));
const compose = ['compose', '-f', composeFile, 'exec', '-T', 'postgres'];
execFileSync('docker', [...compose, 'psql', '-q', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], {
  input: script,
  stdio: ['pipe', 'inherit', 'inherit'],
});
