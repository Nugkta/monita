import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CodexRemoteObserver } from '../codex-remote';
import { BridgeState } from '../bridge-core';
import type { Session } from '../../monitor-probe/source/src/shared/types';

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
const disconnected = (ms: number) =>
  `${stamp(ms)} warning [host-app-server-manager] websocket_reconnect_thread_resume_failed conversationId=${id} errorName=AppServerRequestDeliveryError`;
const reply = (ms: number, method = 'turn/start', duration = 500) =>
  `${stamp(ms)} info [AppServerConnection] response_routed broadcastFallback=false conversationId=${id} durationMs=${duration} errorCode=null hadInternalHandler=false hadPending=true method=${method} originWebcontentsId=null queueWaitMs=0 requestId=${method}:33333333-3333-4333-8333-333333333333 targetDestroyed=null`;
const part = (ms: number) =>
  `${stamp(ms)} info [host-app-server-manager] Reasoning summary part added payload={"threadId":"${id}","turnId":"${turn}","itemId":"rs_123","summaryIndex":0}`;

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
  assert.equal(bridge.snapshot(now + 89_000).tasks[0].state, 'running');
  const delayed = bridge.snapshot(now + 89_001).tasks[0];
  assert.equal(delayed.state, 'unknown');
  assert.equal(delayed.lastObservedState, 'running');
  assert.equal(delayed.observedAt, now - 1000);
  assert.equal(delayed.resultKey, null);
  assert.equal(poll(now + 95_000, resume(now + 94_000, 'inProgress')).tasks[0].state, 'running');
  assert.equal(poll(now + 7_295_000).tasks.length, 0);
});

test('a successful turn start shows Running immediately and only turn evidence can identify a result', t => {
  const { poll } = fixture(t);
  const early = poll(now, reply(now)).tasks[0];
  assert.equal(early.state, 'running');
  assert.equal(early.resultKey, null);
  assert.ok(!JSON.stringify(early).includes('33333333'));
  assert.equal(poll(now + 10, complete(now + 10)).tasks.length, 0);
  assert.equal(poll(now + 5000, reply(now + 5000)).tasks[0].state, 'running');
  const other = '44444444-4444-4444-8444-444444444444';
  assert.equal(poll(now + 6000, part(now + 6000).replace(turn, other)).tasks[0].observedAt, now + 6000);
  assert.equal(poll(now + 9000, reply(now + 9000, 'turn/steer')).tasks[0].observedAt, now + 9000);
  assert.equal(poll(now + 9100, complete(now + 9100, other)).tasks[0].resultKey, 'result:' + other);
  assert.equal(poll(now + 9200, reply(now + 9200, 'turn/start', 5000)).tasks[0].state, 'review');
});

test('reads, failed or orphaned RPCs, and requests without acknowledgment do not signal work', t => {
  const { poll } = fixture(t);
  const bad = [reply(now, 'thread/read'), reply(now, 'thread/resume'), reply(now, 'thread/turns/list'),
    reply(now).replace('errorCode=null', 'errorCode=-32000'), reply(now).replace('hadPending=true', 'hadPending=false'),
    reply(now) + ' errorCode=1', reply(now) + ' free text', reply(now).replace('durationMs=500', 'durationMs=-5'),
    reply(now).replace('requestId=turn/start', 'requestId=thread/read'), reply(now).replace('response_routed', 'request'),
    reply(now).replace(id, turn), part(now).replace(turn, 'bad-id'), 'text ' + reply(now), disconnected(now)];
  assert.equal(poll(now, ...bad).tasks.length, 0);
  assert.equal(poll(now + 1000, reply(now + 1000, 'turn/steer')).tasks[0].state, 'running');
  assert.equal(poll(now + 2000, reply(now + 2000, 'turn/interrupt')).tasks.length, 0);
});

test('an interrupt drops Running but preserves the matching identity for an observed ending', t => {
  const { poll } = fixture(t);
  poll(now, activity(now));
  assert.equal(poll(now + 1000, reply(now + 1000, 'turn/interrupt')).tasks.length, 0);
  assert.equal(poll(now + 2000, resume(now + 2000, 'interrupted')).tasks[0].resultKey, 'result:' + turn);
});

test('a matching completion delayed across a disconnect is accepted exactly once', t => {
  const { poll } = fixture(t);
  poll(now, activity(now));
  poll(now + 2000, disconnected(now + 2000));
  const ending = poll(now + 4000, complete(now + 1000)).tasks[0];
  assert.equal(ending.state, 'review');
  assert.equal(ending.resultKey, 'result:' + turn);
  assert.equal(ending.observedAt, now + 1000);
  assert.deepEqual(poll(now + 6000, complete(now + 5000)).tasks[0], ending);
});

test('a start between catalog scans is recovered once a unique remote host is known', t => {
  const { poll, db } = fixture(t);
  const added = '44444444-4444-4444-8444-444444444444';
  poll(now);
  assert.equal(poll(now + 2000, reply(now + 1000).replace(id, added)).tasks.length, 0);
  db.prepare("INSERT INTO local_thread_catalog VALUES (?, ?, 'New', 0, 'vscode', 'user')").run(host, added);
  const task = poll(now + 6000).tasks[0];
  assert.equal(task.id, 'codex:' + added);
  assert.equal(task.observedAt, now + 1000);
  assert.equal(task.state, 'running');
});

test('a just-created thread can also start on the very first catalog poll', t => {
  const { poll, db } = fixture(t);
  db.exec('DELETE FROM local_thread_catalog');
  assert.equal(poll(now, reply(now - 100)).tasks.length, 0);
  db.prepare("INSERT INTO local_thread_catalog VALUES (?, ?, 'New', 0, 'vscode', 'user')").run(host, id);
  assert.equal(poll(now + 6000).tasks[0].state, 'running');
});

test('a reconnect failure keeps the last activity time, without renewing Running or losing the turn', t => {
  const { poll } = fixture(t);
  poll(now, activity(now));
  const lost = poll(now + 3000, disconnected(now + 3000)).tasks[0];
  assert.equal(lost.state, 'unknown');
  assert.equal(lost.evidence, 'history');
  assert.equal(lost.availabilityReason, 'remote-disconnected');
  assert.equal(lost.lastObservedState, 'running');
  assert.equal(lost.observedAt, now);
  assert.equal(lost.resultKey, null);
  assert.deepEqual(poll(now + 60_000, disconnected(now + 59_000), reply(now + 60_000, 'thread/read')).tasks[0], lost);
  assert.deepEqual(poll(now + 61_000, activity(now + 58_000)).tasks[0], lost);
  assert.equal(poll(now + 70_000, resume(now + 70_000, 'inProgress')).tasks[0].state, 'running');
  poll(now + 75_000, disconnected(now + 75_000));
  assert.equal(poll(now + 90_000, complete(now + 90_000)).tasks[0].resultKey, 'result:' + turn);
});

test('startup after repeated timeouts keeps unresolved activity for at most two hours, archive removes it', t => {
  const { poll } = fixture(t);
  const old = now - 600_000;
  assert.equal(poll(now, disconnected(now - 1), activity(old), disconnected(now - 30_000)).tasks[0].observedAt, old);
  assert.equal(poll(old + 7_200_001, disconnected(old + 7_200_001)).tasks.length, 0);
  const later = old + 7_201_000;
  poll(later, activity(later));
  assert.equal(poll(later + 1, `${stamp(later + 1)} info [host-app-server-manager] Archive requested conversationId=${id}`).tasks.length, 0);
});

test('a matching completion wins when both logs have the same millisecond', t => {
  const { poll } = fixture(t);
  assert.equal(poll(now, complete(now), activity(now)).tasks[0].state, 'review');
  assert.equal(poll(now + 1, part(now + 1)).tasks[0].state, 'review');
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

test('streaming flags, local lookalikes and unsupported snapshots never invent a running turn', t => {
  const { poll } = fixture(t);
  assert.equal(poll(now, resume(now - 1, 'completed', 'null'), activity(now).replace(id, turn),
    resume(now, 'inProgress', 'null'), activity(now + 9999), 'malformed').tasks.length, 0);
  assert.equal(poll(now + 10, activity(now + 10)).tasks.length, 1);
  assert.equal(poll(now + 20, disconnected(now + 20)).tasks[0].state, 'unknown');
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
