import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CodexLogTail } from './codex-log-tail';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const remoteHost = /^remote-control:[a-zA-Z0-9_-]{1,112}$/;
const activityWindow = 2 * 60 * 60 * 1000;
interface RemoteThread { id: string; hostId: string; title: string }
interface Observation {
  state: 'running' | 'finished' | 'unknown';
  observedAt: number;
  turnId?: string;
}
export type RemoteCodexTask = RemoteThread & Observation;

/** The desktop catalog identifies hosts and tasks. Its update times include
 * non-turn changes, so none of them are evidence that a task is running. */
function remoteCatalog(path: string): Map<string, RemoteThread> {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const rows = db.prepare(`
      SELECT c.host_id, c.thread_id, c.display_title
      FROM local_thread_catalog c
      JOIN local_thread_catalog_hosts h ON h.host_id = c.host_id
      WHERE h.host_kind = 'remote-control' AND c.missing_candidate = 0
        AND (c.thread_source IS NULL OR c.thread_source = 'user')
        AND c.source_kind IN ('vscode', 'cli')
        AND NOT EXISTS (
          SELECT 1 FROM local_thread_catalog other
          WHERE other.thread_id = c.thread_id AND other.host_id <> c.host_id
        )
      LIMIT 1000`).all();
    const catalog = new Map<string, RemoteThread>();
    for (const { host_id, thread_id, display_title } of rows) {
      if (typeof host_id !== 'string' || !remoteHost.test(host_id) ||
          typeof thread_id !== 'string' || !uuid.test(thread_id)) continue;
      catalog.set(thread_id, { id: thread_id, hostId: host_id,
        title: typeof display_title === 'string' ? display_title : 'Remote Codex task' });
    }
    return catalog;
  } finally { db.close(); }
}

interface Event extends Observation { id: string }

/** Match only known desktop event shapes. Never collect message/summary bodies. */
function parseEvent(line: string): Event | undefined {
  const prefix = line.slice(24);
  const observedAt = Date.parse(line.slice(0, 24));
  if (!Number.isFinite(observedAt) || line[23] !== 'Z') return;
  if (prefix.startsWith(' info [host-app-server-manager] Reasoning summary item completed itemId=')) {
    const match = / summaryPartCount=\d+ threadId=([\da-f-]{36}) turnId=([\da-f-]{36})$/i.exec(line.slice(-170));
    if (match && uuid.test(match[2])) return { id: match[1], turnId: match[2], observedAt, state: 'running' };
    return;
  }
  if (prefix.startsWith(' info [host-app-server-manager] maybe_resume_success ')) {
    const id = / threadId=([^ ]+)/.exec(line)?.[1];
    if (!id || !uuid.test(id) || !line.includes(` conversationId=${id} `)) return;
    const status = / latestTurnStatus=([^ ]+)/.exec(line)?.[1];
    const turnId = / latestTurnId=([^ ]+)/.exec(line)?.[1];
    if (status === 'inProgress' && turnId && uuid.test(turnId))
      return { id, observedAt, state: 'running', turnId };
    if (status && ['completed', 'failed', 'interrupted'].includes(status))
      return { id, observedAt, state: 'finished', turnId: turnId && uuid.test(turnId) ? turnId : undefined };
    return;
  }
  if (prefix.startsWith(' info [electron-message-handler] [desktop-notifications] received turn-complete ')) {
    const id = / conversationId=([^ ]+)/.exec(line)?.[1];
    const turnId = / turnId=([\da-f-]{36})$/i.exec(line)?.[1];
    if (id && turnId && uuid.test(turnId)) return { id, observedAt, state: 'finished', turnId };
  }
  if (prefix.startsWith(' info [host-app-server-manager] inactive_thread_unsubscribed ') ||
      prefix.startsWith(' info [host-app-server-manager] Archive requested ') ||
      prefix.startsWith(' warning [host-app-server-manager] websocket_reconnect_thread_resume_failed ')) {
    const id = / conversationId=([^ ]+)/.exec(line)?.[1];
    if (id) return { id, observedAt, state: 'unknown' };
  }
}

export class CodexRemoteObserver {
  private catalog = new Map<string, RemoteThread>();
  private latest = new Map<string, Observation>();
  private ended = new Map<string, number>();
  private refreshedAt = 0;
  private startedAt?: number;

  constructor(
    private readonly dbPath = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sqlite', 'codex.db'),
    private readonly tail: Pick<CodexLogTail, 'read'> = new CodexLogTail(join(homedir(), 'Library', 'Logs', 'com.openai.codex')),
  ) {}

  read(now = Date.now()): RemoteCodexTask[] {
    this.startedAt ??= now;
    for (const [key, at] of this.ended) {
      if (at > now || now - at > activityWindow) this.ended.delete(key);
    }
    if (!this.refreshedAt || now - this.refreshedAt >= 5000 || now < this.refreshedAt) {
      const catalog = remoteCatalog(this.dbPath);
      for (const [id, old] of this.catalog) {
        if (catalog.get(id)?.hostId !== old.hostId) this.latest.delete(id);
      }
      this.catalog = catalog;
      this.refreshedAt = now;
    }
    if (!this.catalog.size) return [];
    const events: Event[] = [];
    this.tail.read(now, line => {
      if (!line.includes('host-app-server-manager') && !line.includes('received turn-complete')) return;
      const event = parseEvent(line);
      if (event && this.catalog.has(event.id) && event.observedAt <= now &&
          now - event.observedAt <= activityWindow) events.push(event);
    });
    // Desktop renderer and main process write separate, independently rotated logs.
    for (const event of events.sort((a, b) => a.observedAt - b.observedAt)) {
      const previous = this.latest.get(event.id);
      if (event.turnId) {
        // A reconnect can replay the same turn in a different renderer log
        // with a newer log timestamp. A terminal turn cannot become live again.
        const key = `${this.catalog.get(event.id)!.hostId}/${event.id}/${event.turnId}`;
        if (this.ended.has(key)) continue;
        if (event.state === 'finished') this.ended.set(key, event.observedAt);
      }
      if (previous && previous.observedAt >= event.observedAt) continue;
      if (event.state === 'finished') {
        if (previous?.state === 'running' && event.turnId && event.turnId !== previous.turnId) continue;
        // Opening an old conversation can emit a completed snapshot. Only queue
        // an ending when we observed that same turn working during this run.
        if (!event.turnId || previous?.turnId !== event.turnId || previous.state !== 'running' ||
            event.observedAt < this.startedAt)
          event.state = 'unknown';
      }
      this.latest.set(event.id, event);
    }
    const tasks: RemoteCodexTask[] = [];
    for (const [id, observation] of this.latest) {
      const thread = this.catalog.get(id);
      if (!thread || observation.observedAt > now || now - observation.observedAt > activityWindow) {
        this.latest.delete(id);
      } else if (observation.state !== 'unknown') {
        tasks.push({ ...thread, ...observation });
      }
    }
    return tasks;
  }
}
