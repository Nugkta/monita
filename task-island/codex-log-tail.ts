import { constants, closeSync, fstatSync, lstatSync, openSync, opendirSync, readSync } from 'node:fs';
import { join } from 'node:path';

const DISCOVERY_MS = 5_000;
const FILE_LIMIT = 16;
const READ_BYTES = 128 * 1024;
const PARTIAL_BYTES = 64 * 1024;
const STARTUP_FILE_BYTES = 8 * 1024 * 1024;
const STARTUP_TOTAL_BYTES = 24 * 1024 * 1024;
const STARTUP_AGE_MS = 2 * 60 * 60 * 1000;
interface Cursor {
  identity: string;
  offset: number;
  partial: Buffer;
  dropping: boolean;
  anchor: Buffer;
  touched: number;
}

function directory(path: string): boolean {
  try { return lstatSync(path).isDirectory(); } catch { return false; }
}
function names(path: string, pattern: RegExp, limit: number): string[] {
  if (!directory(path)) return [];
  let dir: ReturnType<typeof opendirSync> | undefined;
  const result: string[] = [];
  try {
    dir = opendirSync(path);
    for (let count = 0; count < limit; count++) {
      const entry = dir.readSync();
      if (!entry) break;
      if (pattern.test(entry.name)) result.push(entry.name);
    }
  } catch { /* A disappearing log directory is normal during rotation. */ }
  finally { dir?.closeSync(); }
  return result;
}

function consume(cursor: Cursor, data: Buffer, onLine: (line: string) => void): void {
  const input = cursor.partial.length ? Buffer.concat([cursor.partial, data]) : data;
  cursor.partial = Buffer.alloc(0);
  let start = 0;
  for (let end = input.indexOf(10); end !== -1; end = input.indexOf(10, start)) {
    if (!cursor.dropping && end - start <= PARTIAL_BYTES) {
      const line = input.subarray(start, end).toString('utf8').replace(/\r$/, '');
      try { onLine(line); } catch { /* A parser failure must not stop other files. */ }
    }
    cursor.dropping = false;
    start = end + 1;
  }
  const remainder = input.subarray(start);
  if (remainder.length > PARTIAL_BYTES) cursor.dropping = true;
  else if (!cursor.dropping) cursor.partial = Buffer.from(remainder);
}

/** Bounded, read-only desktop log tail. Callbacks are ephemeral; only an unfinished
 * line (at most 64 KiB) and a 64-byte offset anchor are retained per file.
 * root is the directory containing YYYY/MM/DD, not the Codex home directory.
 */
export class CodexLogTail {
  private startup = true;
  private discoveredAt = -Infinity;
  private files: string[] = [];
  private cursors = new Map<string, Cursor>();
  constructor(private readonly root: string) {}

  private discover(now: number): void {
    if (now >= this.discoveredAt && now - this.discoveredAt < DISCOVERY_MS) return;
    this.discoveredAt = now;
    if (!directory(this.root)) { this.files = []; return; }
    const days = new Set<string>();
    // Explicit UTC/local dates handle midnight and the desktop's date convention.
    for (const delta of [0, -86_400_000]) {
      const date = new Date(now + delta);
      for (const local of [false, true]) {
        const year = local ? date.getFullYear() : date.getUTCFullYear();
        const month = (local ? date.getMonth() : date.getUTCMonth()) + 1;
        const day = local ? date.getDate() : date.getUTCDate();
        days.add(join(this.root, String(year), String(month).padStart(2, '0'), String(day).padStart(2, '0')));
      }
    }
    // Recent existing days also cover desktops still writing a previous date's
    // file after sleep. Every directory enumeration and candidate set is capped.
    for (const year of names(this.root, /^\d{4}$/, 64).sort().slice(-2)) {
      const yp = join(this.root, year);
      for (const month of names(yp, /^(0[1-9]|1[0-2])$/, 32).sort().slice(-2)) {
        const mp = join(yp, month);
        for (const day of names(mp, /^(0[1-9]|[12]\d|3[01])$/, 64).sort().slice(-4))
          days.add(join(mp, day));
      }
    }
    const candidates: Array<{ path: string; mtime: number }> = [];
    for (const day of [...days].sort().slice(-12)) {
      // Check all ancestors so discovery never traverses a directory symlink.
      const relative = day.slice(this.root.length).split('/').filter(Boolean);
      if (relative.some((_, index) => !directory(join(this.root, ...relative.slice(0, index + 1))))) continue;
      for (const name of names(day, /^codex-desktop-[A-Za-z0-9_-]+\.log$/, 512)) {
        const path = join(day, name);
        try {
          const stat = lstatSync(path);
          if (stat.isFile()) candidates.push({ path, mtime: stat.mtimeMs });
        } catch { /* Rotated between enumeration and stat. */ }
      }
    }
    this.files = candidates.sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path))
      .slice(0, FILE_LIMIT).map(row => row.path);
  }

  read(now: number, onLine: (line: string) => void): void {
    if (!Number.isFinite(now)) return;
    this.discover(now);
    // A busy renderer can bury the active turn well before restart. Reserve the
    // normal tail for every file (including main-process endings), then spend
    // the one-time lookback on the newest logs first.
    let extra = this.startup ? STARTUP_TOTAL_BYTES - this.files.length * READ_BYTES : 0;
    if (this.files.length) this.startup = false;
    for (const path of this.files) {
      let fd: number | undefined;
      try {
        fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        const stat = fstatSync(fd);
        if (!stat.isFile()) continue;
        const identity = `${stat.dev}:${stat.ino}`;
        let cursor = this.cursors.get(identity);
        let reset = !cursor || cursor.identity !== identity || stat.size < cursor.offset;
        if (!reset && cursor && cursor.anchor.length) {
          const anchor = Buffer.alloc(cursor.anchor.length);
          const count = readSync(fd, anchor, 0, anchor.length, cursor.offset - anchor.length);
          reset = count !== anchor.length || !anchor.equals(cursor.anchor);
        }
        let budget = READ_BYTES;
        if (!cursor && extra > 0 && stat.mtimeMs >= now - STARTUP_AGE_MS && stat.mtimeMs <= now + DISCOVERY_MS) {
          const more = Math.min(extra, STARTUP_FILE_BYTES - READ_BYTES, Math.max(0, stat.size - READ_BYTES));
          budget += more;
          extra -= more;
        }
        if (reset || !cursor) {
          const offset = Math.max(0, stat.size - budget);
          cursor = { identity, offset, partial: Buffer.alloc(0), dropping: offset > 0,
            anchor: Buffer.alloc(0), touched: now };
          this.cursors.set(identity, cursor);
        }
        cursor.touched = now;
        // If a burst exceeds the budget, keep a recent tail rather than build an
        // unbounded backlog. Discard the first fragment at the arbitrary boundary.
        if (stat.size - cursor.offset > budget) {
          cursor.offset = stat.size - budget;
          cursor.partial = Buffer.alloc(0); cursor.dropping = true;
        }
        const data = Buffer.alloc(Math.min(READ_BYTES, stat.size - cursor.offset));
        while (cursor.offset < stat.size) {
          const count = readSync(fd, data, 0, Math.min(data.length, stat.size - cursor.offset), cursor.offset);
          if (!count) break;
          // Advance before callbacks so a throwing parser cannot replay bytes.
          cursor.offset += count;
          consume(cursor, data.subarray(0, count), onLine);
        }
        const anchorSize = Math.min(64, cursor.offset);
        cursor.anchor = Buffer.alloc(anchorSize);
        if (anchorSize) {
          const anchorCount = readSync(fd, cursor.anchor, 0, anchorSize, cursor.offset - anchorSize);
          if (anchorCount !== anchorSize) this.cursors.delete(identity);
        }
      } catch { /* Unavailable files yield no observation. */ }
      finally { if (fd !== undefined) closeSync(fd); }
    }
    // Retain cursors across brief discovery exclusions, with bounded metadata.
    if (this.cursors.size > 64) {
      for (const [identity] of [...this.cursors].sort((a, b) => a[1].touched - b[1].touched)
        .slice(0, this.cursors.size - 64)) this.cursors.delete(identity);
    }
  }
}
