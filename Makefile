.PHONY: setup check install build typecheck test-bridge test-observers test-swift self-check test-installer

TSC = node monitor-probe/runtime/node_modules/typescript/bin/tsc --noEmit

setup:
	npm ci --prefix monitor-probe/runtime --ignore-scripts --no-audit --no-fund

# One check sequence for local builds, GitHub Actions and the Finder installer.
# Both consumers of the signed app use the same build, even with make -j.
check: typecheck test-bridge test-observers test-swift self-check test-installer
	@echo "All checks passed. Built task-island/Monita.app."

install: check
	python3 task-island/update-installed.py

typecheck:
	$(TSC) -p monitor-probe/tsconfig.json
	$(TSC) -p task-island/tsconfig.json

test-bridge:
	node task-island/test.mjs

test-observers:
	node monitor-probe/test.mjs

test-swift:
	sh task-island/test-swift.sh

build:
	sh task-island/build.sh

self-check: build
	task-island/Monita.app/Contents/MacOS/Monita --self-check

test-installer: build
	python3 -m unittest discover -s tests -v
