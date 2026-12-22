VALE_STYLES = .vale/styles
# Last good commit before upstream regenerated its rules on 2026-11-19.
WRITE_GOOD_SHA = c9ceca7f574248a201d5524b001099c5626c7519

.PHONY: lint ci ensure-styles ensure-rules check-records test-check-records hooks

lint: check-records ensure-styles ensure-rules
	vale README.md docs/adr/*.md tickets/README.md

ci: lint
	node --test packages/vale-rules/test/vale.test.js
	npm test
	npm run typecheck
	npm run build
	npm run check:package

ensure-rules:
	node packages/vale-rules/bin/vale-rules.js sync

ensure-styles:
	@[ -f $(VALE_STYLES)/write-good/Passive.yml ] || (git init -q $(VALE_STYLES)/write-good && git -C $(VALE_STYLES)/write-good fetch -q --depth=1 https://github.com/errata-ai/write-good $(WRITE_GOOD_SHA) && git -C $(VALE_STYLES)/write-good checkout -q FETCH_HEAD && cd $(VALE_STYLES)/write-good && if [ -d write-good ]; then mv write-good/* .; rmdir write-good; fi && find . -maxdepth 1 -name '*.yml' ! -name '*.rules.yml' | while read f; do grep -q extends $$f || rm $$f; done)

check-records:
	@scripts/check-records.sh

test-check-records:
	@bash scripts/test-check-records.sh

hooks:
	@git config --local core.hooksPath hooks
	@echo "hooks: core.hooksPath set to hooks"
