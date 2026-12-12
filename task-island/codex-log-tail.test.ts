import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CodexLogTail } from './codex-log-tail';

const now = Date.UTC(2026, 11, 13, 10);
function fixture(t: { after: (fn: () => void) => void }) {
  const root = mkdtempSync(join(tmpdir(), 'monita-log-tail-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const day = (date = '13') => {
    const path = join(root, '2026', '12', date);
    mkdirSync(path, { recursive: true }); return path;
  };
  const file = (date = '13', name = 'one') => join(day(date), `codex-desktop-${name}.log`);
  return { root, day, file };
}

test('incremental reads emit complete lines once and preserve partial UTF-8', t => {
  const { root, file } = fixture(t), path = file();
  writeFileSync(path, 'first\npart');
  const tail = new CodexLogTail(root), lines: string[] = [];
  tail.read(now, line => lines.push(line));
  assert.deepEqual(lines, ['first']);
  const encoded = Buffer.from('ial 🐱\r\n');
  appendFileSync(path, encoded.subarray(0, 6));
  tail.read(now + 100, line => lines.push(line));
  assert.deepEqual(lines, ['first']);
  appendFileSync(path, encoded.subarray(6));
  tail.read(now + 200, line => lines.push(line));
  tail.read(now + 300, line => lines.push(line));
  assert.deepEqual(lines, ['first', 'partial 🐱']);
});

test('startup tail is bounded and drops an arbitrary leading fragment and oversized lines', t => {
  const { root, file } = fixture(t), path = file();
  writeFileSync(path, 'x'.repeat(200_000) + '\nrecent\n');
  const tail = new CodexLogTail(root), lines: string[] = [];
  tail.read(now, line => lines.push(line));
  assert.deepEqual(lines, ['recent']);
  appendFileSync(path, 'x'.repeat(70_000));
  tail.read(now + 100, line => lines.push(line));
  appendFileSync(path, 'tail\nafter\n');
  tail.read(now + 200, line => lines.push(line));
  assert.deepEqual(lines, ['recent', 'after']);
});

test('rotation neither replays renamed inode nor inherits the replaced path offset', t => {
  const { root, file } = fixture(t), path = file();
  writeFileSync(path, 'old\n');
  const tail = new CodexLogTail(root), lines: string[] = [];
  tail.read(now, line => lines.push(line));
  renameSync(path, file('13', 'rotated'));
  writeFileSync(path, 'new\n');
  tail.read(now + 6_000, line => lines.push(line));
  assert.deepEqual(lines, ['old', 'new']);
  writeFileSync(path, 'x\n');
  tail.read(now + 6_100, line => lines.push(line));
  assert.deepEqual(lines, ['old', 'new', 'x']);
  // Detect truncate-and-regrow even when size is unchanged by checking offset anchor.
  writeFileSync(path, 'y\n');
  tail.read(now + 6_200, line => lines.push(line));
  assert.deepEqual(lines, ['old', 'new', 'x', 'y']);
});

test('discovers recent existing dates and next UTC date after cached discovery expires', t => {
  const { root, file } = fixture(t);
  const old = file('10'); writeFileSync(old, 'older-date\n');
  const tail = new CodexLogTail(root), lines: string[] = [];
  tail.read(now, line => lines.push(line));
  appendFileSync(old, 'still-writing\n');
  const next = file('14'); writeFileSync(next, 'new-date\n');
  tail.read(now + 1_000, line => lines.push(line));
  assert.deepEqual(lines, ['older-date', 'still-writing']);
  tail.read(now + 86_400_000, line => lines.push(line));
  assert.deepEqual(lines, ['older-date', 'still-writing', 'new-date']);
});

test('symlinked files, date directories and root are ignored', t => {
  const { root, day, file } = fixture(t);
  const external = join(root, 'external'); mkdirSync(external);
  const outside = join(external, 'codex-desktop-secret.log'); writeFileSync(outside, 'not-allowed\n');
  symlinkSync(outside, file());
  symlinkSync(external, join(root, '2026', '12', '12'));
  mkdirSync(join(day(), 'codex-desktop-directory.log'));
  const lines: string[] = [];
  new CodexLogTail(root).read(now, line => lines.push(line));
  const rootLink = join(root, 'root-link'); symlinkSync(root, rootLink);
  new CodexLogTail(rootLink).read(now, line => lines.push(line));
  assert.deepEqual(lines, []);
});

test('throwing callback cannot replay bytes or prevent later lines', t => {
  const { root, file } = fixture(t); writeFileSync(file(), 'a\nb\n');
  const tail = new CodexLogTail(root), lines: string[] = [];
  tail.read(now, line => { lines.push(line); throw Error('parser'); });
  tail.read(now + 100, line => lines.push(line));
  assert.deepEqual(lines, ['a', 'b']);
});
