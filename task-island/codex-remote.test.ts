import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CodexRemoteObserver } from './codex-remote';
import { BridgeState } from './bridge-core';
import type { Session } from '../monitor-probe/source/src/shared/types';

const id = '11111111-1111-4111-8111-111111111111';
const turn = '22222222-2222-4222-8222-222222222222';
const host = 'remote-control:env_example';
const now = Date.UTC(2026, 0, 2);
const stamp = (ms: number) => new Date(ms).toISOString();
const activity = (ms: number) => `${stamp(ms)} info [host-app-server-manager] Reasoning summary item completed itemId=example summary=PRIVATE summaryPartCount=1 threadId=${id} turnId=${turn}`;
const resume = (ms: number, status: string, turnId = turn) =>
  `${stamp(ms)} info [host-app-server-manager] maybe_resume_success conversationId=${id} latestTurnId=${turnId} latestTurnStatus=${status} markedStreaming=true threadId=${id} vmEvent=thread_resumed`;
const complete = (ms: number, turnId = turn) =>
  `${stamp(ms)} info [electron-message-handler] [desktop-notifications] received turn-complete conversationId=${id} rendererWindowFocused=false turnId=${turnId}`;

function fixture(t: { after: (fn: () => void) => void }) {
  const root = mkdtempSync(join(tmpdir(), 'monita-remote-'));
  const path = join(root, 'catalog.db');
  const db = new DatabaseSync(path);
  t.after(() => { db.close(); rmSync(root, { recursive: true, force: true }); });
  db.exec(`
    CREATE TABLE local_thread_catalog_hosts(host_id TEXT PRIMARY KEY, host_kind TEXT);
    CREATE TABLE local_thread_catalog(host_id TEXT, thread_id TEXT, display_title TEXT,
      missing_candidate INTEGER, source_kind TEXT, thread_source TEXT);
  `);
  db.prepare('INSERT INTO local_thread_catalog_hosts VALUES (?, ?)').run(host, 'remote-control');
  db.prepare('INSERT INTO local_thread_catalog VALUES (?, ?, ?, 0, ?, ?)').run(host, id, 'Remote task', 'vscode', 'user');
  const lines: string[] = [];
  const observer = new CodexRemoteObserver(path, {
    read(_at, onLine) { for (const line of lines.splice(0)) onLine(line); },
  });
  const bridge = new BridgeState(['codex']);
  bridge.setHealth('codex', { state: 'offline' });
  function poll(at: number, ...events: string[]) {
    lines.push(...events);
    bridge.setCodexRemote(observer.read(at));
    return bridge.snapshot(at);
  }
  return { db, bridge, poll };
}

test('Remote Control activity survives an offline observer, expires and recovers without renewed timestamps', t => {
  const { poll, bridge } = fixture(t);
  assert.equal(poll(now).tasks.length, 0);
  const snapshot = poll(now, activity(now - 1000));
  assert.equal(snapshot.providers[0].health, 'degraded');
  assert.equal(snapshot.tasks[0].title, 'Remote task');
  assert.equal(snapshot.tasks[0].state, 'running');
  assert.equal(snapshot.tasks[0].sourceURL, `codex://threads/${id}?hostId=remote-control%3Aenv_example`);
  assert.equal(snapshot.tasks[0].observationSource, 'codex-remote');
  assert.ok(!JSON.stringify(snapshot).includes('PRIVATE'));
  const delayed = bridge.snapshot(now + 20_000).tasks[0];
  assert.equal(delayed.state, 'unknown');
  assert.equal(delayed.lastObservedState, 'running');
  assert.equal(delayed.observedAt, now - 1000);
  assert.equal(delayed.resultKey, null);
  assert.equal(poll(now + 25_000, resume(now + 24_000, 'inProgress')).tasks[0].state, 'running');
  assert.equal(poll(now + 7_225_000).tasks.length, 0);
});

test('only a matching observed ending queues a result, including out-of-order renderer and main logs', t => {
  const { poll } = fixture(t);
  assert.equal(poll(now, activity(now - 2000), complete(now - 1000)).tasks.length, 0);
  assert.equal(poll(now + 10, activity(now + 10)).tasks.length, 0);
});

test('a terminal turn stays finished after duplicate notifications or a replay from another renderer', t => {
  const { poll } = fixture(t);
  assert.equal(poll(now, activity(now)).tasks[0].state, 'running');
  assert.equal(poll(now + 20, complete(now + 20, id)).tasks[0].state, 'running');
  const task = poll(now + 50, complete(now + 50), activity(now + 30)).tasks[0];
  assert.equal(task.state, 'review');
  assert.equal(task.resultKey, 'result:' + turn);
  assert.equal(poll(now + 60, activity(now + 40)).tasks[0].state, 'review');
  assert.equal(poll(now + 70, complete(now + 70)).tasks[0].observedAt, now + 50);
  assert.equal(poll(now + 80, resume(now + 80, 'inProgress')).tasks[0].state, 'review');
  assert.equal(poll(now + 90, activity(now + 90).replace(turn, '33333333-3333-4333-8333-333333333333')).tasks[0].state, 'running');
});

test('streaming flags, local lookalikes, unsupported snapshots and disconnects never invent a running turn', t => {
  const { poll } = fixture(t);
  assert.equal(poll(now, resume(now - 1, 'completed', 'null'), activity(now).replace(id, turn),
    resume(now, 'inProgress', 'null'), activity(now + 9999), 'malformed').tasks.length, 0);
  assert.equal(poll(now + 10, activity(now + 10)).tasks.length, 1);
  assert.equal(poll(now + 20, `${stamp(now + 20)} warning [host-app-server-manager] websocket_reconnect_thread_resume_failed conversationId=${id} errorName=unknown`).tasks.length, 0);
});

test('a missing catalog row or colliding host cannot inherit previous remote activity', t => {
  const { poll, db } = fixture(t);
  assert.equal(poll(now, activity(now)).tasks.length, 1);
  db.exec('UPDATE local_thread_catalog SET missing_candidate = 1');
  assert.equal(poll(now + 5000).tasks.length, 0);
  db.exec('UPDATE local_thread_catalog SET missing_candidate = 0');
  assert.equal(poll(now + 10_000).tasks.length, 0);
  db.prepare("INSERT INTO local_thread_catalog VALUES ('local', ?, 'Local', 0, 'vscode', 'user')").run(id);
  assert.equal(poll(now + 15_000, activity(now + 15_000)).tasks.length, 0);
});

test('live IPC wins over remote observations, and a conflicting local task never gets a remote URL', t => {
  const { poll, bridge } = fixture(t);
  const session: Session = {
    id: 'codex:' + id, externalId: id, hostId: host, provider: 'codex', title: 'IPC',
    status: 'review', evidence: 'live', awaitingInput: true, activityAt: now, observedAt: now,
    updatedAt: now, detail: 'Waiting for input', attentionKey: null, directory: null, archived: false,
  };
  bridge.setHealth('codex', { state: 'live' });
  bridge.setSessions('codex', [session], () => {});
  const snapshot = poll(now, activity(now));
  assert.equal(snapshot.tasks.length, 1);
  assert.equal(snapshot.tasks[0].state, 'input');
  bridge.setSessions('codex', [{ ...session, hostId: 'local', evidence: 'unavailable' }], () => {});
  const local = poll(now + 1).tasks;
  assert.equal(local.length, 1);
  assert.equal(local[0].state, 'unknown');
  assert.equal(local[0].sourceURL, 'codex://threads/' + id);
});
