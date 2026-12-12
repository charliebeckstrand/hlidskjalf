import { cleanup, render } from 'ink-testing-library'
import { afterEach, describe, expect, it } from 'vitest'
import { LOG_PANEL_FRAME_ROWS } from '../src/layout.js'
import { Log } from '../src/views/dashboard/log.js'

afterEach(cleanup)

/** The panel's rendered rows, with Ink's leading blank margin row dropped. */
function panelRows(frame: string | undefined): string[] {
	return (frame ?? '').split('\n').slice(1)
}

describe('Log', () => {
	it('fills its height with lines and keeps the blank row under the label', () => {
		const height = 5

		const lines = Array.from({ length: height }, (_, i) => `line ${i}`)

		const { lastFrame } = render(
			<Log lines={lines} height={height} startIndex={0} hiddenCount={0} atBottom />,
		)

		const rows = panelRows(lastFrame())

		// A box one row short of its content made Yoga squeeze the label's margin away.
		expect(rows).toHaveLength(height + LOG_PANEL_FRAME_ROWS)

		expect(rows[1]).toContain('Logs')

		expect(rows[2]?.replace(/[│\s]/g, '')).toBe('')

		expect(rows.slice(3, 3 + height).map((row) => row.replace(/[│\s]/g, ''))).toEqual(
			lines.map((line) => line.replace(/\s/g, '')),
		)
	})
})
