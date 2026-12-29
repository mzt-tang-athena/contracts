include template.mk

.PHONY: lint lint-docs ci deps test typecheck build check-package ensure-vale sync-styles \
	test-vale-rules hooks test-worktree-setup

lint: sync-styles lint-docs

lint-docs:
	vale $(DOCS_MD) packages/browser-driver/README.md packages/vale-rules/README.md

ci: check-secrets check-records check-doc-layout test-check-doc-layout test-worktree-setup deps test typecheck \
	build check-package ensure-vale sync-packages sync-styles test-vale-rules lint-docs

deps:
	npm ci

test:
	npm test

typecheck:
	npm run typecheck

build:
	npm run build

check-package:
	npm run check:package

ensure-vale:
	@command -v vale >/dev/null || { echo "vale is not installed; see docs/guides/toolchain.md"; exit 1; }
	@vale --version

sync-styles:
	node packages/vale-rules/bin/vale-rules.js sync

test-vale-rules:
	node --test packages/vale-rules/test/vale.test.js

hooks:
	@git config --local core.hooksPath hooks
	@echo "hooks: core.hooksPath set to hooks"

test-worktree-setup:
	@bash scripts/test-worktree-setup.sh
