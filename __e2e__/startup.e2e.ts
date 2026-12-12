import { describe, expect, it } from 'vitest'
import { createFixture } from './fixture.js'
import { isSelected, launch, rowOf, start } from './harness.js'

describe('startup', () => {
	it('renders a row per workspace with its status and URL, selecting the first', async () => {
		const { session } = await start([{ name: 'alpha' }, { name: 'beta' }, { name: 'gamma' }])

		const screen = session.screen()

		expect(screen.some((row) => row.includes('Hlidskjalf'))).toBe(true)

		for (const name of ['alpha', 'beta', 'gamma']) {
			expect(rowOf(screen, name)).toMatch(/ app +. (watching|ready) +http:\/\/localhost:\d+/)
		}

		expect(isSelected(screen, 'alpha')).toBe(true)
	})

	it('toggles help with ? and closes it with Esc', async () => {
		const { session } = await start([{ name: 'alpha' }])

		session.press('?')

		await session.waitFor('Keybindings')

		session.press('escape')

		await session.waitFor((s) => !s.some((row) => row.includes('Keybindings')))

		session.press('?')

		await session.waitFor('Keybindings')

		session.press('?')

		await session.waitFor((s) => rowOf(s, 'alpha') !== undefined)
	})

	it('exits 1 on the primary screen when no workspace matches', async () => {
		const fixture = createFixture([])

		const session = launch({ cwd: fixture.root })

		try {
			const { exitCode } = await session.exited

			expect(exitCode).toBe(1)

			expect(session.output()).toContain('No matching workspaces found.')

			await session.waitFor(() => session.onPrimaryScreen())
		} finally {
			await session.dispose()

			fixture.dispose()
		}
	})
})
