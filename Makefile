.PHONY: setup check build dev test hooks
setup:
	LEFTHOOK=0 pnpm install --frozen-lockfile
check:
	pnpm exec stuhelper-check repository
	pnpm exec stuhelper-check standards --gates=sdk-domains
	pnpm run check:docs
	pnpm run check
	pnpm exec stuhelper-check workflows
build:
	pnpm run build
dev:
	pnpm run dev
test:
	pnpm test
hooks:
	pnpm run hooks
