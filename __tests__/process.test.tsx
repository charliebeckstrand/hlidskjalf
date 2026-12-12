import { cleanup, render } from 'ink-testing-library'
import { afterEach, describe, expect, it } from 'vitest'
import { SPINNER_FRAMES } from '../src/ui/spinner.js'
import { Process } from '../src/views/dashboard/process.js'

afterEach(cleanup)

const row = {
	name: 'web',
	kind: 'app',
	status: 'ready',
	selected: false,
	nameWidth: 10,
	showMetrics: false,
	urlWidth: 40,
} as const

describe('Process', () => {
	it('shows a dash for each metric until the first sample, then the reading', () => {
		const { lastFrame, rerender } = render(<Process {...row} showMetrics />)

		expect(lastFrame()?.match(/—/g)).toHaveLength(2)

		// A reading of 0 is real: it must not read as "no sample yet".
		rerender(<Process {...row} showMetrics cpu={0} mem={512 * 1024 * 1024} />)

		expect(lastFrame()).not.toContain('—')

		expect(lastFrame()).toContain('0.0%')

		expect(lastFrame()).toContain('512.0 M')
	})

	it('shows the URL, or a port conflict in its place', () => {
		const { lastFrame, rerender } = render(<Process {...row} url="http://localhost:3000" />)

		expect(lastFrame()).toContain('http://localhost:3000')

		rerender(<Process {...row} status="conflict" conflict=":3000 in use by node (pid 4123)" />)

		expect(lastFrame()).toContain(':3000 in use by node (pid 4123)')
	})

	it('drops the URL column when the terminal leaves it no width', () => {
		const { lastFrame } = render(
			<Process {...row} urlWidth={0} url="http://localhost:3000" conflict=":3000 in use" />,
		)

		expect(lastFrame()).not.toContain('localhost')

		expect(lastFrame()).not.toContain('in use')
	})

	it('shows the first spinner glyph, still, when rendered outside the app', () => {
		// No frame scheduler is provided, so nothing animates the building spinner.
		const { lastFrame } = render(<Process {...row} status="building" />)

		expect(lastFrame()).toContain(SPINNER_FRAMES[0])
	})
})
