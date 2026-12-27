// Measures keyword search on the reference profile. Needs Docker and the .NET SDK.
//   node ops/perf/run.mjs [--records 100000] [--seed 20261227] [--keep]
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2);
const option = (name, fallback) =>
  args.includes(name) ? args[args.indexOf(name) + 1] : fallback;

const run = (command, parameters, options = {}) =>
  execFileSync(command, parameters, { cwd: root, stdio: 'inherit', ...options });
const compose = (parameters, options) =>
  run('docker', ['compose', '-f', 'ops/perf/compose.yaml', ...parameters], options);

rmSync(`${root}TestResults/perf`, { recursive: true, force: true });
mkdirSync(`${root}TestResults/perf/results`, { recursive: true });
for (const [project, out] of [
  ['src/Host', 'host'],
  ['tests/Omnethry.Corpus', 'bench'],
]) {
  run('dotnet', ['publish', project, '-c', 'Release', '-o', `TestResults/perf/${out}`, '--nologo']);
}

compose(['down', '-v']);
let failed = false;
try {
  compose(['up', '-d', '--wait', 'postgres', 'host']);

  // The host migrates before it listens, so a code can be issued once it has.
  let printed = '';
  for (let attempt = 0; printed === ''; attempt++) {
    try {
      printed = compose(['exec', '-T', 'host', 'dotnet', 'Omnethry.Host.dll', 'setup-code'], {
        stdio: ['ignore', 'pipe', 'ignore'],
        encoding: 'utf8',
      });
    } catch (error) {
      if (attempt === 30) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
    }
  }
  const code = /Setup code: (\S+)/.exec(printed)?.[1];
  if (!code) throw new Error('No setup code was printed.');

  compose([
    'run',
    '--rm',
    '-T',
    'bench',
    'dotnet',
    'Omnethry.Corpus.dll',
    '--setup-code',
    code,
    '--database',
    'Host=postgres;Database=omnethry;Username=omnethry_migrator;Timeout=60;Command Timeout=600',
    '--records',
    option('--records', '100000'),
    '--seed',
    option('--seed', '20261227'),
    '--limits',
    'host and PostgreSQL on 2 CPUs, 512 MiB and 1536 MiB',
    '--out',
    '/results/search.json',
  ]);
} catch (error) {
  failed = true;
  console.error(error.message);
} finally {
  if (!args.includes('--keep')) compose(['down', '-v']);
}
process.exit(failed ? 1 : 0);
