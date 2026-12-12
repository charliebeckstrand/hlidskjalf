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
	it('re-renders when a line in the window changes, even at the same length', () => {
		const props = { height: 3, startIndex: 0, hiddenCount: 0, atBottom: true }

		const { lastFrame, rerender } = render(<Log {...props} lines={['a1', 'b1', 'c1']} />)

		rerender(<Log {...props} lines={['a1', 'b1', 'c2']} />)

		expect(lastFrame()).toContain('c2')

		rerender(<Log {...props} lines={['a1', 'b1']} />)

		expect(lastFrame()).not.toContain('c2')

		// A fresh array holding the same lines renders the same.
		rerender(<Log {...props} lines={['a1', 'b1']} />)

		expect(lastFrame()).toContain('b1')
	})

	it('says how many lines sit below a scrolled-up window', () => {
		const { lastFrame } = render(
			<Log lines={['a']} height={1} startIndex={0} hiddenCount={42} atBottom={false} />,
		)

		expect(lastFrame()).toContain('scrolled · 42 below · End to follow')
	})
})
