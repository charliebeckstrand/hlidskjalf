import { Text } from 'ink'
import { render } from 'ink-testing-library'
import { describe, expect, it } from 'vitest'
import { useLogScroll } from '../src/hooks/use-log-scroll.js'

// Drive the hook through Ink's real input pipeline: a fake stdin write is parsed into the same
// keypress `useInput` hands the hook, so the Home/End and PgUp bindings are exercised end to end.
function Harness({
	total,
	size = total,
	height,
	selection = 'sel',
}: {
	total: number
	size?: number
	height: number
	selection?: string
}) {
	const { start, end, atBottom } = useLogScroll(total, size, height, selection, true)

	return <Text>{`${start}|${end}|${atBottom}`}</Text>
}

const HOME = '[H'
const END = '[F'
const PAGE_UP = '[5~'
const PAGE_DOWN = '[6~'

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('useLogScroll Home/End', () => {
	it('jumps to the oldest lines on Home and back to follow on End', async () => {
		const { stdin, lastFrame, unmount } = render(<Harness total={100} height={10} />)

		// Let the input effects (raw mode + input subscription) mount before writing.
		await flush()

		// Starts in follow mode: newest 10 lines, pinned to the bottom.
		expect(lastFrame()).toBe('90|100|true')

		stdin.write(HOME)

		await flush()

		// Home scrolls to the maximum offset: the oldest 10 lines, no longer at the bottom.
		expect(lastFrame()).toBe('0|10|false')

		stdin.write(END)

		await flush()

		// End returns to follow mode.
		expect(lastFrame()).toBe('90|100|true')

		unmount()
	})

	it('pages back one viewport on PgUp', async () => {
		const { stdin, lastFrame, unmount } = render(<Harness total={100} height={10} />)

		// Let the input effects mount before writing (as the Home/End case does).
		await flush()

		expect(lastFrame()).toBe('90|100|true')

		stdin.write(PAGE_UP)

		await flush()

		// One page back from the tail: a 10-line window ending 10 lines above the bottom.
		expect(lastFrame()).toBe('80|90|false')

		unmount()
	})
})

describe('useLogScroll as output arrives', () => {
	it('follows new lines at the bottom, and pages back down on PgDn', async () => {
		const { stdin, lastFrame, rerender, unmount } = render(<Harness total={100} height={10} />)

		await flush()

		rerender(<Harness total={101} height={10} />)

		expect(lastFrame()).toBe('91|101|true')

		stdin.write(PAGE_UP)

		await flush()

		expect(lastFrame()).toBe('81|91|false')

		stdin.write(PAGE_DOWN)

		await flush()

		expect(lastFrame()).toBe('91|101|true')

		unmount()
	})

	it('keeps a scrolled-up viewport on the same lines as output arrives', async () => {
		const { stdin, lastFrame, rerender, unmount } = render(<Harness total={100} height={10} />)

		await flush()

		stdin.write(PAGE_UP)

		await flush()

		expect(lastFrame()).toBe('80|90|false')

		rerender(<Harness total={105} height={10} />)

		expect(lastFrame()).toBe('80|90|false')

		unmount()
	})

	it('falls back to follow mode when the buffer is cleared under a scrolled viewport', async () => {
		const { stdin, lastFrame, rerender, unmount } = render(<Harness total={100} height={10} />)

		await flush()

		stdin.write(HOME)

		await flush()

		expect(lastFrame()).toBe('0|10|false')

		// Clearing empties the ring without rewinding its running count.
		rerender(<Harness total={100} size={0} height={10} />)

		expect(lastFrame()).toBe('0|0|true')

		unmount()
	})

	it('snaps back to follow mode when the selection changes', async () => {
		const { stdin, lastFrame, rerender, unmount } = render(<Harness total={100} height={10} />)

		await flush()

		stdin.write(HOME)

		await flush()

		rerender(<Harness total={40} height={10} selection="other" />)

		expect(lastFrame()).toBe('30|40|true')

		unmount()
	})
})
