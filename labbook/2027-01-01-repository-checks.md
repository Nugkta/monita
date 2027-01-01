# One set of checks for contributors and CI

## Why this changed

The old local check skipped the observer and installer suites. Both TypeScript test runners maintained file lists, and adding a Swift suite required editing the release script. A contributor could run a successful check without exercising a new regression. The installer tests also wrote to the checkout's installation report and deleted any newly observed backup during cleanup, including one a concurrent real install could have created.

## Decisions

[The Makefile](../Makefile) owns the check sequence. [GitHub Actions](../.github/workflows/ci.yml) and the [release script](../task-island/release.sh) call it. Installation depends on a checked build so that an old bundle cannot be installed just because it has the same version. The installer runs only when explicitly requested.

[App tests](../task-island/tests) now have their own directory. [TypeScript discovery](../tests/run-typescript.mjs) and [Swift discovery](../task-island/test-swift.sh) replace the suite lists. The previous focused shell commands still select their original suites. The provider adapters and the native app keep their existing locations and imports.

[Installer tests](../tests/test_installer.py) copy the script, version metadata and signed app into a temporary project for each case. This isolates both the installation destination and the directory where the installer stores reports and backups. The production installer needs no test-only flags.

## A regression that crosses the language boundary

The [generator](../task-island/tests/remote-bridge.ts) feeds synthetic events to the real remote observer and bridge. The [Swift reader](../task-island/tests/remote-bridge-cases.swift) decodes the resulting nine snapshots and verifies the panel state, original timestamp, remote link, alert and review counts. It catches inconsistent timeouts and incompatible JSON fields even if each side passes tests built from its own fixtures.

Run `sh task-island/test-swift.sh remote-bridge` for this case. It uses an artificial clock and a temporary catalog. It starts no source application.

## Verification

Local checks used macOS 26.7.5 on Apple silicon, Node.js 22.19.0 and Apple Swift 6.3.3.

| Check | Result |
| --- | --- |
| `make check` | Both typechecks, 92 bridge tests, 51 observer tests, nine Swift suites, signed build, native self-checks and four packaging tests passed. |
| Clean source export | `make setup` installed locked packages from the local npm cache. The legacy release command passed in a directory containing a space. |
| Test discovery | Two nested suites with the same filename both ran. An empty TypeScript test directory and an unknown Swift suite failed as expected. The first run under the macOS temporary path exposed an alias mismatch, fixed by resolving the project path before bundling. |
| Installation isolation | The existing report was byte-for-byte unchanged. The names and filesystem identities of the existing backups were unchanged. A dry run of `make install` placed the update after all checks and a single build. |

The checks used synthetic sessions and temporary installs. The existing application stayed in place. Hosted CI has yet to run on this branch. After a change to the snapshot schema, run the cross-language case and add a failing example for any new rejection rule.
