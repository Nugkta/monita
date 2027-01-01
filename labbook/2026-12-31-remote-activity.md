# Keeping remote Codex tasks visible

Two remote conversations disappeared from Running during tool calls and reconnects. The previous observer waited for a reasoning event or a successful resume. A gap of 20 seconds made the activity stale. A failed reconnect then discarded it altogether.

## What changed

- [The observer](../task-island/codex-remote.ts) accepts successful turn starts and steering replies for a thread with a unique host. A request ID identifies a call to the server. Only a turn ID can identify a result.
- [The bridge](../task-island/bridge-core.ts) and [native model](../task-island/LiveModel.swift) allow 90 seconds between remote Codex activity events. Claude cache expiry stays at 20 seconds. A failed reconnect moves the task to Awaiting sync immediately. Further retries preserve the original activity time.
- [The log reader](../task-island/codex-log-tail.ts) can recover recent events buried by busy logs at startup. It reads up to 8 MiB per recent file within a 24 MiB startup budget. Normal polls stay bounded at 128 KiB per file.
- A terminal event must match the observed turn before it can enter Review. Repeated endings must keep the same identity. A disconnect alone leaves the outcome unknown.

## Evidence and limits

A local replay polled every two seconds during a fixed interval. For each of 16 turns in two conversations, we counted samples between the first and last recorded activity for that turn. Overlapping turns contributed separate samples.

| Build | Samples showing Running | Share of samples | Distinct review observations |
| --- | ---: | ---: | ---: |
| 0.2.18 | 2,211 / 3,275 | 67.5% | 13 |
| 0.2.19 | 3,032 / 3,275 | 92.6% | 13 |

These figures measure how consistently the panel showed Running within recorded activity intervals. They cannot establish what the remote process did during silence or measure false positives after an unobserved ending. A longer timeout can leave a finished task visible for longer if its ending was missed.

The installed 0.2.19 observer recovered both conversations under Awaiting sync while the remote host was timing out. Live recovery was unconfirmed. A later repeat of the replay needed the original thread set because the desktop catalog's workspace grouping had changed. Using a fixed catalog reproduced the table. Raw sessions and logs stay private.

The [remote observer tests](../task-island/tests/codex-remote.test.ts) cover event ordering, collisions and result identity. The [cross-language replay](2027-01-01-repository-checks.md) checks what the panel receives. Revisit the timeout if the desktop provides a reliable live status or users report stale Running rows.
