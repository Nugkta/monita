import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BridgeState } from '../bridge-core';
import { CodexRemoteObserver } from '../codex-remote';

// Feed the same NDJSON that the native app receives, without starting any providers.
const thread = '11111111-1111-4111-8111-111111111111';
const turn = '22222222-2222-4222-8222-222222222222';
const request = '33333333-3333-4333-8333-333333333333';
const path = join(process.argv[2], 'remote-catalog.db');
const db = new DatabaseSync(path);
try {
  db.exec(`
    CREATE TABLE local_thread_catalog_hosts(host_id TEXT, host_kind TEXT);
    CREATE TABLE local_thread_catalog(host_id TEXT, thread_id TEXT, display_title TEXT,
      missing_candidate INTEGER, source_kind TEXT, thread_source TEXT);
    INSERT INTO local_thread_catalog_hosts VALUES ('remote-control:env_fixture', 'remote-control');
    INSERT INTO local_thread_catalog VALUES
      ('remote-control:env_fixture', '${thread}', 'Synthetic remote task', 0, 'vscode', 'user');
  `);
} finally { db.close(); }

const lines: string[] = [];
const observer = new CodexRemoteObserver(path, {
  read(_now, emit) { for (const line of lines.splice(0)) emit(line); },
});
const bridge = new BridgeState(['codex']);
bridge.setHealth('codex', { state: 'offline' });

function poll(offset: number, event?: string) {
  const now = Date.UTC(2026, 0, 1) + offset;
  if (event) lines.push(`${new Date(now).toISOString()} ${event}`);
  bridge.setCodexRemote(observer.read(now));
  process.stdout.write(JSON.stringify(bridge.snapshot(now)) + '\n');
}

const manager = 'info [host-app-server-manager]';
const complete = (id: string) =>
  `info [electron-message-handler] [desktop-notifications] received turn-complete conversationId=${thread} turnId=${id}`;

poll(0, `info [AppServerConnection] response_routed broadcastFallback=false conversationId=${thread} ` +
  `durationMs=100 errorCode=null hadPending=true method=turn/start requestId=turn/start:${request}`);
poll(90_000);
poll(90_001);
poll(91_000, `${manager} Reasoning summary item completed itemId=example summary=PRIVATE_BODY ` +
  `summaryPartCount=1 threadId=${thread} turnId=${turn}`);
poll(92_000, `warning [host-app-server-manager] websocket_reconnect_thread_resume_failed conversationId=${thread}`);
poll(93_000, `${manager} maybe_resume_success conversationId=${thread} latestTurnId=${turn} ` +
  `latestTurnStatus=inProgress threadId=${thread}`);
poll(94_000, complete(request));
poll(95_000, complete(turn));
poll(96_000, complete(turn));
