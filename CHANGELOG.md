# Changelog

## Unreleased

- Show remote Codex work as soon as the desktop app logs an accepted turn.
  After a failed reconnect or more than 90 seconds between events, keep the
  last activity under Awaiting sync for up to two hours, including across a
  restart when the log still contains the event. Only a matching turn ending
  can add a remote result to Review.
- Keep the Review checkmarks clear of the scrollbar when the list fills up.
- Run the full CI checks with `make check`. Installer tests use temporary
  projects so their backups and reports stay separate from real updates.
- Rebuild and check the app before `make install` replaces an installed copy.
- Local Codex tasks stay visible in Running when the Mac changes time zones
  while Monita is open.
- Claude Code tasks that run over SSH are now detected. Their process runs on
  the remote machine, so it never appears in the local runtime registry, and
  Monita listed them as status unavailable. Monita now reads the desktop app's
  own attachment to the remote process: Running while a turn is in progress,
  then Review (or Read once opened) with the turn's own result identity. An
  approval prompt on the SSH host still shows as Running.
- Finished tasks stay in Review until you check them off in Monita. A result
  the source lists without its own identity (every Herdr result, and any
  source row without a result key) used to leave Review by itself once it was
  viewed in the source app or the row changed. Monita now holds it, once per
  ending, until you confirm it with its Reviewed button. Holding it adds no
  completion sound.
- Docked island: Running and Input now sit left of the notch and Review alone
  on the right, so the island takes less room among the menu-bar status icons
  (ears 88 points left, 52 right).
- Restore Running and published results for local Codex tasks when the desktop
  observer is offline.
- Herdr as a third source (green). Monita follows coding-agent terminals on this
  Mac and on every machine connected to the local herdr-core: Running, Input,
  Review and Error follow herdr-core's own status. Monita only reads: Open
  brings Herdr to the front (Herdr has no link to a single terminal). A Claude
  session in a local Herdr terminal is listed once.
- New app icon: the black island hangs from the top of the pale-yellow tile
  like the notch dock and peeks down with two eyes, one blue and one orange.
  The tile now uses the standard macOS icon size, so it matches its Dock
  neighbours.

## 0.2.16

- Added the new flat app icon: a pale-yellow background, a black floating
  capsule, and blue Running, amber Input, and lilac Review symbols. Official
  builds now include its full-resolution macOS icon in the app bundle.

## 0.2.15

- A task that starts running again is no longer listed under both Running and
  Review. While it is confirmed running, it is left out of Review (list and
  counts); its results stay pending, unacknowledged, and it returns to Review
  when it stops. A stale "last seen running" observation does not hide it.

## 0.2.14

- Renamed from Task Island to **Monita**. The app is now `Monita.app` (menu:
  Show, Hide and Quit Monita). The installer replaces an installed
  `Task Island.app` that has Monita's bundle identifier, keeps it in
  `task-island/backups/`, and leaves any other app of that name alone.
- Unchanged on purpose, so nothing is lost: the bundle identifier
  `local.taskisland.status` (which also holds settings such as docking and
  sounds) and the `~/Library/Application Support/TaskIsland` data folder with
  the review history.

## 0.2.13

- Drag the docked island off the camera housing to undock it; it becomes the
  floating panel under the pointer. A short press is still a click.
- Compact island ears fit their contents: 52 points for Running, 88 for Input
  and Review. Open, the list stays centred under the housing.
- Only a press in the ears can drag the island off, so a sloppy click in the
  open list still reaches its row. After a drag, only moving onto a tab
  switches it, and hover never switches tabs while an Open is in flight.

## 0.2.12

- Dragging the floating panel no longer opens or closes it, and its position is
  kept by its top centre, so it stays lined up open and closed. Dropped within
  24 points of the screen's centre line, it centres itself.
- Docked layout is now an island beside the camera housing at menu-bar height,
  replacing the bar that hung below it. Dock by pushing the panel into the menu
  bar over the housing; undock from the status menu ("Movable Panel").
- Removed the optional Claude chat probe and its cache inspection hook. Claude
  chat remains out of scope.

## 0.2.11

- Hovering Running, Input, or Review for 0.1 seconds selects it. Only the
  pointer's own movement counts, so tabs sliding under a still pointer while
  the panel opens never switch it.

## 0.2.10

- Spring-based expansion and collapse, with stable top-edge positioning,
  interruption/reversal handling, and Reduce Motion support.
- Last-observed running activity can use a hollow marker while awaiting sync;
  it remains distinct from confirmed live activity and is limited to two hours.
- Compact 216×34 English interface with provider colors, hover expansion,
  optional completion/input sounds, and task-grouped review acknowledgments.
- Claude persisted-turn/error metadata is separate from current runtime state;
  remote cache active-to-idle transitions can produce separately labeled
  inferred endings. Remote live-state coverage remains limited.

This is the initial public source snapshot. Earlier local development notes,
task histories, installed apps, and diagnostic dumps are intentionally excluded.
