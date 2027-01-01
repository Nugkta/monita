# Contributing to Monita

Monita is an experimental, read-only task monitor. A missing observation should leave a task unconfirmed. File recency, a visible window or a successful metadata read alone cannot show that a task is running.

## Run the checks

Start with the [Mac requirements](README.md#build-and-install). Run `make setup` once and again after dependency changes. Run `make check` from the root before submitting a pull request. [GitHub Actions](.github/workflows/ci.yml) uses the same [Makefile](Makefile).

| Command | What it checks |
| --- | --- |
| `make typecheck` | Both TypeScript projects, including their tests |
| `make test-observers` | Codex protocol, projection, history and writer evidence |
| `make test-bridge` | Provider integration, remote activity, cache handling and snapshot mapping |
| `make test-swift` | Native model, review, alerts and panel behaviour, including the remote bridge replay |
| `sh task-island/test-swift.sh quiet-ui` | One Swift suite, selected by its filename without `-cases.swift` |
| `make build` | Bundle and sign the app for this Mac |
| `make self-check` | Build and run native geometry, validation and ledger checks |
| `make test-installer` | Build and exercise the installer against temporary projects with launch disabled |

Some fixtures use private Unix sockets and process listings. Run the checks in an environment that permits both. A blocked socket is a failed test. Keep it separate from a failure to connect to a real desktop session.

The original `sh task-island/release.sh` and individual `test-*-cases.sh` commands still work. Only use `make install` or `sh task-island/release.sh --install` when you intend to replace and launch the installed app. Both run the checks first.

## Trace a remote task

Run `sh task-island/test-swift.sh remote-bridge` to follow one synthetic turn. You can do this with Codex closed.

1. [The fixture](task-island/tests/remote-bridge.ts) creates a temporary catalog and supplies timestamped desktop events to [CodexRemoteObserver](task-island/codex-remote.ts). Production reads those events from a [bounded log tail](task-island/codex-log-tail.ts). Match the host and thread before attributing an event to a task.
2. [BridgeState](task-island/bridge-core.ts) reduces the observation to one newline-delimited JSON snapshot per poll. An accepted start establishes activity. Its request ID cannot identify a completed turn.
3. [The Swift suite](task-island/tests/remote-bridge-cases.swift) decodes each line and calls [LiveModel.apply](task-island/LiveModel.swift) at the simulated time. At 90 seconds the task still counts as Running. One millisecond later the same observation belongs in Awaiting sync. A failed reconnect also moves it there immediately.
4. After recovery, a completion for another ID changes nothing. A matching completion queues one review and one alert. Repeating the event must preserve both counts and the original host link.

When changing an expiry rule, check both the bridge and native model. Swift must be able to expire an old observation even when a heartbeat delivers the same snapshot again.

## Add a regression

- Place app and bridge tests in [task-island/tests](task-island/tests). The [TypeScript runner](tests/run-typescript.mjs) discovers `*.test.ts` recursively there and under [observer regressions](monitor-probe/tests) and [adapter tests](monitor-probe/source/tests). Each run bundles into a fresh temporary directory.
- Put each Swift `@main` suite directly in `task-island/tests/<name>-cases.swift`. Use a lowercase, hyphenated name. The [Swift runner](task-island/test-swift.sh) compiles it with `LiveModel.swift` by default. Add a source selection there if it needs different files.
- Keep [installer tests](tests/test_installer.py) isolated. The installer writes backups and a report beside its script, so a temporary destination alone does not isolate a test.
- Use the existing provider interface for source-specific logic. Preserve observation times, host isolation, result identities and review receipts. Keep UI changes compact and use synthetic fixtures to check them.

To inspect a panel without starting observers, run the following after a build.

```sh
task-island/Monita.app/Contents/MacOS/Monita --render-preview /tmp/monita-preview.png --floating
```

[The demo generator](docs/make-demo.py) uses these previews and requires Pillow. Run `python3 docs/make-demo.py` to rebuild the GIF. For an icon change, export [the SVG](task-island/assets/AppIcon.svg) as a 1024 × 1024 [PNG](task-island/assets/AppIcon.png) before building.

## Prepare a change for review

Describe the failure or use case, how to reproduce it, and any remaining limits. Give the commands you ran. Separate synthetic results from live checks and include the relevant desktop version and session surface for live observations.

Check the README against the full branch diff, including build commands and links. For a substantive change, add the decision, evidence and remaining questions to a dated file in [labbook](labbook) and link it from the [development log](meta-labbook.md). Extend an existing entry when continuing the same work.

Use synthetic fixtures or aggregate counts in published material. Exclude real transcripts, task titles, host IDs, source caches, desktop logs, credentials, review ledgers and screenshots of private tasks.
