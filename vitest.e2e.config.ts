import { defineConfig } from 'vitest/config'

/**
 * End-to-end suite: the built bin in a real pty against fixture repos (`__e2e__/`). Kept
 * apart from the unit config because it needs `pnpm build` first, spawns real processes, and
 * loads a native addon, which the unit suite's `vmThreads` pool can't isolate. Forks run the
 * files in parallel; each test owns its repo and its servers bind ephemeral ports, so they
 * don't collide. No retries: a flaky end-to-end test should fail loudly, not hide.
 */
export default defineConfig({
	test: {
		include: ['__e2e__/**/*.e2e.ts'],
		pool: 'forks',
		testTimeout: 30_000,
		hookTimeout: 15_000,
	},
})
