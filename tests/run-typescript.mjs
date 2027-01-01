import { spawnSync } from 'node:child_process';
import { globSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from '../monitor-probe/runtime/node_modules/esbuild/lib/main.js';

const modules = resolve(import.meta.dirname, '../monitor-probe/runtime/node_modules');

export async function runTests(project, directories) {
  // esbuild resolves entry paths before applying outbase (e.g. /var → /private/var).
  const root = realpathSync(project);
  const entries = directories.flatMap(directory => {
    const matches = globSync(directory + '/**/*.test.ts', { cwd: root }).sort();
    if (!matches.length) throw new Error('No TypeScript tests found in ' + join(root, directory));
    return matches;
  });
  // Keep identical names in different suites distinct. Never execute a bundle
  // left behind by a previous run or an in-progress parallel check.
  const outdir = mkdtempSync(join(tmpdir(), 'monita-tests-'));
  try {
    await build({
      absWorkingDir: root, entryPoints: entries, outbase: root, outdir,
      outExtension: { '.js': '.mjs' }, bundle: true, platform: 'node',
      format: 'esm', target: 'node22', nodePaths: [modules], logLevel: 'warning',
    });
    const files = entries.map(entry => join(outdir, entry.replace(/\.ts$/, '.mjs')));
    const run = spawnSync(process.execPath, ['--no-warnings', '--test', ...files], { stdio: 'inherit' });
    if (run.error) throw run.error;
    process.exitCode = run.status ?? 1;
  } finally {
    rmSync(outdir, { recursive: true, force: true });
  }
}
