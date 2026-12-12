import { describe, expect, it } from 'vitest'
import { isAlive } from './fixture.js'
import { isSelected, isUp, rowOf, start, until } from './harness.js'

const APPS = [
	{ name: 'alpha', lines: 3 },
	{ name: 'beta', lines: 3 },
	{ name: 'gamma', lines: 3 },
]

const posix = process.platform !== 'win32'

describe('navigation', () => {
	it('moves the selection with j/k and the arrows, and the log panel follows it', async () => {
		const { session } = await start(APPS)

		await session.waitFor('alpha line 003')

		session.press('j')

		await session.waitFor(
			(s) => isSelected(s, 'beta') && s.some((r) => r.includes('beta line 003')),
		)

		session.press('down')

		await session.waitFor((s) => isSelected(s, 'gamma'))

		session.press('up')

		await session.waitFor((s) => isSelected(s, 'beta'))

		session.press('k')

		await session.waitFor(
			(s) => isSelected(s, 'alpha') && s.some((r) => r.includes('alpha line 003')),
		)
	})

	it('applies keys that arrive in one read in order', async () => {
		const { fixture, session } = await start(APPS)

		// One write, so the bin reads all three keys as a single chunk.
		session.press('jjs')

		await session.waitFor(
			(s) => isSelected(s, 'gamma') && (rowOf(s, 'gamma')?.includes('stopped') ?? false),
		)

		await until(() => fixture.alive('gamma').length === 0, 'gamma to exit')

		expect(fixture.alive('alpha')).toHaveLength(1)
	})
})

describe('actions', () => {
	it('r restarts the selected server in a new process', async () => {
		const { fixture, session } = await start(APPS)

		const [before] = fixture.pids('alpha')

		session.press('r')

		await until(() => fixture.pids('alpha').length === 2, 'a second alpha server')

		await session.waitFor((s) => isUp(rowOf(s, 'alpha')))

		await until(() => !isAlive(before as number), 'the first alpha server to exit')

		expect(fixture.alive('alpha')).toHaveLength(1)

		expect(fixture.alive('beta')).toHaveLength(1)
	})

	it('s stops the selected server and starts it again', async () => {
		const { fixture, session } = await start(APPS)

		session.press('j')

		await session.waitFor((s) => isSelected(s, 'beta'))

		session.press('s')

		await session.waitFor((s) => rowOf(s, 'beta')?.includes('stopped') ?? false)

		await until(() => fixture.alive('beta').length === 0, 'beta to exit')

		expect(fixture.alive('alpha')).toHaveLength(1)

		session.press('s')

		await session.waitFor((s) => isUp(rowOf(s, 'beta')))

		expect(fixture.alive('beta')).toHaveLength(1)

		expect(fixture.pids('beta')).toHaveLength(2)
	})

	it('x kills the selected server', async () => {
		const { fixture, session } = await start(APPS)

		session.press('x')

		await session.waitFor((s) => rowOf(s, 'alpha')?.includes('stopped') ?? false)

		await until(() => fixture.alive('alpha').length === 0, 'alpha to exit')
	})

	it.runIf(posix)('p pauses the selected server and resumes it', async () => {
		const { session } = await start(APPS)

		session.press('p')

		await session.waitFor((s) => rowOf(s, 'alpha')?.includes('paused') ?? false)

		session.press('p')

		await session.waitFor((s) => isUp(rowOf(s, 'alpha')))
	})

	it('c clears the selected log', async () => {
		const { session } = await start(APPS)

		await session.waitFor('alpha line 003')

		session.press('c')

		await session.waitFor((s) => !s.some((r) => r.includes('alpha line')))

		// Only the selected log: beta's survives.
		session.press('j')

		await session.waitFor('beta line 003')
	})
})
