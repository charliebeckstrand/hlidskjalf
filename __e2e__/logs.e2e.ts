import { describe, expect, it } from 'vitest'
import { start } from './harness.js'

const APPS = [{ name: 'alpha', lines: 60 }, { name: 'beta' }, { name: 'gamma' }]

/**
 * The dashboard spends 12 rows on chrome (header 4, table header 2, the panel's top margin 1,
 * its frame 4, one row of bottom slack) and one per workspace; the log panel gets the rest.
 * Spelled out here rather than imported from `layout.ts`, so a drift between the layout
 * maths and what Ink actually draws fails this suite instead of moving with it.
 */
const logRows = (rows: number) => rows - APPS.length - 12

interface Panel {
	top: number
	bottom: number
	/** The scrollback rows: between the label's blank row and the bottom border. */
	lines: string[]
}

function panel(screen: string[]): Panel {
	const top = screen.findIndex((row) => row.startsWith(' ╭'))

	const bottom = screen.findIndex((row) => row.startsWith(' ╰'))

	if (top === -1 || bottom <= top || !screen[top + 1]?.startsWith(' │ Logs')) {
		return { top, bottom, lines: [] }
	}

	const lines = screen.slice(top + 3, bottom).map((row) => row.slice(3, -2).trimEnd())

	return { top, bottom, lines }
}

/**
 * Whether the frame has been redrawn for a terminal of `rows`: right after a resize the
 * emulator still holds the old frame, reflowed, until Ink's redraw lands.
 */
const laidOutFor = (rows: number) => (screen: string[]) => {
	const { bottom, lines } = panel(screen)

	return screen.length === rows && bottom === rows - 2 && lines.length === logRows(rows)
}

const numbered = (from: number, to: number) =>
	Array.from({ length: to - from + 1 }, (_, i) => `alpha line ${String(from + i).padStart(3, '0')}`)

describe('log panel', () => {
	it('fills its budgeted rows exactly, one row clear of the bottom', async () => {
		const { session } = await start(APPS, { rows: 30 })

		const screen = await session.waitFor('alpha line 060')

		const { bottom, lines } = panel(screen)

		expect(bottom).toBe(30 - 2)

		expect(lines).toEqual(numbered(60 - logRows(30) + 1, 60))
	})

	it('re-lays out on a live resize', async () => {
		const { session } = await start(APPS, { rows: 30 })

		await session.waitFor('alpha line 060')

		session.resize(100, 24)

		let { lines } = panel(await session.waitFor(laidOutFor(24)))

		expect(lines).toEqual(numbered(60 - logRows(24) + 1, 60))

		session.resize(100, 40)

		;({ lines } = panel(await session.waitFor(laidOutFor(40))))

		expect(lines).toEqual(numbered(60 - logRows(40) + 1, 60))
	})

	it('scrolls a page with PgUp/PgDn and jumps with Home/End', async () => {
		const { session } = await start(APPS, { rows: 30 })

		await session.waitFor('alpha line 060')

		const page = logRows(30)

		const showing = (from: number, to: number) => (s: string[]) =>
			panel(s).lines.join('\n') === numbered(from, to).join('\n')

		session.press('pageUp')

		await session.waitFor(showing(60 - 2 * page + 1, 60 - page))

		session.press('pageDown')

		await session.waitFor(showing(60 - page + 1, 60))

		// The oldest entries are pnpm's command echo and the ready line, then line 001.
		session.press('home')

		await session.waitFor((s) =>
			panel(s)
				.lines.slice(0, 4)
				.some((l) => l === 'alpha line 001'),
		)

		session.press('end')

		await session.waitFor(showing(60 - page + 1, 60))
	})

	it('searches with /, jumps between matches with n/N and clears with Esc', async () => {
		const { session } = await start(APPS, { rows: 30 })

		await session.waitFor('alpha line 060')

		const label = (s: string[]) => s[panel(s).top + 1] ?? ''

		const showing = (line: string) => (s: string[]) => panel(s).lines.includes(line)

		session.press('/')

		await session.waitFor((s) => label(s).includes('/▏'))

		// One chunk: the prompt appends whatever arrives together, and none of these keys act.
		session.press('line 01')

		await session.waitFor((s) => label(s).includes('/line 01▏'))

		// Enter keeps the search and lands on the newest match, scrolled into view.
		session.press('\r')

		let screen = await session.waitFor((s) => label(s).includes('/line 01 10/10'))

		expect(panel(screen).lines).toContain('alpha line 019')

		session.press('N')

		await session.waitFor((s) => label(s).includes('9/10') && showing('alpha line 018')(s))

		session.press('n')

		await session.waitFor((s) => label(s).includes('10/10'))

		// Past the newest match, n wraps to the oldest.
		session.press('n')

		screen = await session.waitFor((s) => label(s).includes('1/10'))

		expect(panel(screen).lines).toContain('alpha line 010')

		session.press('escape')

		await session.waitFor((s) => !label(s).includes('/line 01') && label(s).includes('Logs'))

		session.press('end')

		await session.waitFor(showing('alpha line 060'))
	})
})
