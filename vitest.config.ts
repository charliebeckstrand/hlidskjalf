import { defineConfig } from 'vitest/config'

export default defineConfig({
	test: {
		include: ['__tests__/**/*.test.{ts,tsx}'],
		pool: 'vmThreads',
		sequence: { shuffle: true },
		coverage: {
			provider: 'v8',
			include: ['src/**'],
			// Views and hooks are measured too: ink-testing-library renders them in-process. The CLI
			// entry is left out because only the e2e suite (`pnpm test:e2e`) runs it, in a child
			// process this report can't see. Type-only files and re-export barrels have no
			// executable lines.
			exclude: [
				'src/index.tsx',
				'src/**/types.ts',
				'src/hooks/index.ts',
				'src/ui/index.ts',
				'src/metrics/index.ts',
				'src/platform/index.ts',
				'src/views/**/index.ts',
			],
			// lcov is what CI uploads to Codecov.
			reporter: ['text', 'html', 'lcov'],
			thresholds: {
				statements: 99,
				branches: 97,
				functions: 98,
				lines: 99,
			},
		},
	},
})
