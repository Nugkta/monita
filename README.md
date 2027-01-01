# Monita

<img src="task-island/assets/AppIcon.png" width="96" height="96" alt="Monita app icon">

Monita puts **Codex**, **Claude Code** and **Herdr** tasks in the macOS menu bar. Hover over **Running**, **Input** or **Review** to see the tasks behind each count. Open the source app from a task, or check off a finished result when you have reviewed it.

<img src="docs/assets/demo.gif" alt="Hovering over the docked panel switches between Running, Input and Review" width="600">

Task badges are blue for Codex, orange for Claude and green for Herdr. Drag the panel anywhere or push it up to the camera housing to dock it. On a Mac with a notch, Running and Input sit on the left and Review sits on the right. The status menu lets you move the panel, toggle sounds and reconnect the observer. Monita respects Reduce Motion.

## Build and install

You need macOS 13 or newer, Apple Command Line Tools (`xcode-select --install`), Node.js 22.19+ with npm, and Python 3. Use the Node version in [`.node-version`](.node-version) to match CI. The app bundles Node at build time.

To build and test without installing, run these commands from the repository root.

```sh
make setup
make check
```

`make check` runs the same checks as CI and builds `task-island/Monita.app`. It leaves the installed app alone. The build targets your Mac's architecture and is ad-hoc signed. It has no Apple notarization.

To install, use `make install` after setup. This runs the checks, builds, backs up the previous matching app under `task-island/backups/`, and launches `~/Applications/Monita.app`. You can also double-click [Install Monita.command](task-island/Install%20Monita.command) in Finder after setup.

## Reading the panel

- **Running** shows work with current evidence. Expand it to see **Awaiting sync** below the confirmed tasks. The timestamp tells you when Monita last saw activity.
- **Input** shows requests the source reports. Some remote approval prompts still appear as running.
- **Review** keeps results until you check them off in Monita. Opening the source app leaves them pending. While a task runs again, its older results stay in the queue and reappear when it stops.

<details>
<summary><b>What each source reports</b></summary>

| Source | Coverage and limits |
| --- | --- |
| Codex desktop | The desktop observer can report running tasks, input requests and results. If it is offline, local turn metadata and a verified writer recover running work. Published turns and read receipts identify results. |
| Codex Remote Control | An accepted start or fresh activity shows Running. A failed reconnect or more than 90 seconds of silence moves the task to Awaiting sync, for up to two hours from the last activity. Review requires a matching turn ending. The Mac may miss events while disconnected. |
| Claude Code | Local processes, SSH sessions attached to the desktop app, and recorded turn endings. An SSH approval prompt may still appear as Running. |
| Claude Remote Control | The desktop list cache supplies recent activity. Monita can infer an ending when an active session becomes idle. |
| Herdr | Local and remote terminals reported by a running `herdr-core` at `~/.local/bin/herdr-core`. Open brings Herdr to the front. A Claude CLI session in a local Herdr terminal appears once. |

Herdr is optional. Monita works with the other sources when Herdr is absent. Remote Control tracks coding sessions visible to the Mac. A separate process on the remote machine needs its own monitoring.

</details>

## Privacy

Monita never calls a model, sends prompts, answers approvals or uploads task content. A local observer passes task metadata to the native app over a private pipe. The Codex Remote Control fallback matches the local catalog against a bounded tail of desktop logs. The Claude fallback decodes a temporary copy of its local cache. The Herdr observer runs read-only commands only when the core is already running.

The review ledger at `~/Library/Application Support/TaskIsland/review-ledger.json` contains task titles and receipts. Keep this file, desktop logs, source caches and screenshots of real tasks out of issues and pull requests.

## Working on Monita

| If you are changing… | Start here |
| --- | --- |
| How a source is observed | [Provider adapters](monitor-probe/source/src/providers), [Codex Remote Control](task-island/codex-remote.ts) and [Claude cache](task-island/claude-cache.ts) |
| Which state reaches the panel | [Bridge process](task-island/bridge.ts) → [snapshot mapping](task-island/bridge-core.ts) → [native model and review ledger](task-island/LiveModel.swift) |
| Panel layout, hover or motion | [App and views](task-island/TaskIsland.swift), [hover](task-island/HoverExpansion.swift), [motion](task-island/PanelMotion.swift) |
| Tests or packaging | [App tests](task-island/tests), [observer tests](monitor-probe/tests), [build and check targets](Makefile), [installer tests](tests/test_installer.py) |

See [Contributing](CONTRIBUTING.md) for focused checks and a worked example of tracing a remote task from a log event to Review. The [development log](meta-labbook.md) links decisions to test evidence. User-facing changes are in the [changelog](CHANGELOG.md).

## License

[MIT](LICENSE). The observer adapters derive from [Monitor](https://github.com/JustinTervala/monitor) by Justin Tervala (MIT). See [third-party notices](THIRD_PARTY_NOTICES.md) for Node.js, Immer and other licenses. Monita is independent of OpenAI, Anthropic and Herdr.
