import { EventEmitter } from 'node:events'
import { render, Text } from 'ink'
import { memo } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type TerminalSize, useTerminalSize } from '../src/hooks/use-terminal-size.js'

/** A TTY-like stdout whose size the test sets. */
function fakeStdout(columns: number, rows: number) {
	return Object.assign(new EventEmitter(), { columns, rows, write: () => true })
}

/** Every size the hook handed out, one entry per change of the object it returns. */
let sizes: string[] = []

// Memoized on the size object, so it renders only when the hook returns a new one; Ink's own
// re-render on resize re-runs Harness but not this.
const Size = memo(function Size({ size }: { size: TerminalSize }) {
	sizes.push(`${size.columns}x${size.rows}`)

	return <Text>{`${size.columns}x${size.rows}`}</Text>
})

function Harness() {
	return <Size size={useTerminalSize()} />
}

function mount(stdout: ReturnType<typeof fakeStdout>) {
	return render(<Harness />, {
		stdout: stdout as unknown as NodeJS.WriteStream,
		patchConsole: false,
	})
}

/** Past the 120 ms settle window, on the real clock React's commits also run on. */
const pastSettle = () => new Promise<void>((resolve) => setTimeout(resolve, 250))

afterEach(() => {
	sizes = []
})

describe('useTerminalSize', () => {
	it('reflows once a burst of resizes settles, not on each one', async () => {
		const stdout = fakeStdout(100, 40)

		const instance = mount(stdout)

		expect(sizes).toEqual(['100x40'])

		// A window drag: resizes spaced well inside the settle window. Applied as they came, the
		// intermediate widths would each commit.
		for (const columns of [90, 80, 70]) {
			stdout.columns = columns

			stdout.emit('resize')

			await new Promise<void>((resolve) => setTimeout(resolve, 20))
		}

		expect(sizes).toEqual(['100x40'])

		await vi.waitFor(() => expect(sizes).toEqual(['100x40', '70x40']))

		instance.unmount()
	})

	it('keeps the same size when a resize leaves the dimensions unchanged', async () => {
		const stdout = fakeStdout(100, 40)

		const instance = mount(stdout)

		stdout.emit('resize')

		await pastSettle()

		expect(sizes).toEqual(['100x40'])

		instance.unmount()
	})

	it('cancels a pending reflow on unmount', async () => {
		const stdout = fakeStdout(100, 40)

		const instance = mount(stdout)

		stdout.columns = 60

		stdout.emit('resize')

		instance.unmount()

		await pastSettle()

		expect(sizes).toEqual(['100x40'])

		expect(stdout.listenerCount('resize')).toBe(0)
	})
	it('falls back to 80x24 on a stdout with no size, such as a pipe', () => {
		const piped = Object.assign(new EventEmitter(), { write: () => true })

		const instance = render(<Harness />, {
			stdout: piped as unknown as NodeJS.WriteStream,
			patchConsole: false,
		})

		expect(sizes).toEqual(['80x24'])

		instance.unmount()
	})
})
