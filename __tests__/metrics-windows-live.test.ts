import { sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseWin32Processes } from '../src/metrics/parse.js'
import { createProcessTable } from '../src/metrics/windows.js'

// Runs the real PowerShell session, so only where it exists: the Windows CI job. Keyed on the
// path separator, fixed at startup, rather than `process.platform`, which other test files
// pin while they run.
describe.runIf(sep === '\\')('createProcessTable (live)', () => {
	it('reads this process, its parent link and its memory from Win32_Process', async () => {
		const table = createProcessTable()

		try {
			// The first read pays PowerShell's startup; later ones must reuse the session.
			const { stats, children } = parseWin32Processes(await table.read(30_000))

			const self = stats.get(process.pid)

			expect(self?.rss).toBeGreaterThan(0)

			expect(children.get(process.ppid)).toContain(process.pid)

			expect(parseWin32Processes(await table.read(10_000)).stats.has(process.pid)).toBe(true)
		} finally {
			table.close()
		}
	}, 60_000)
})
